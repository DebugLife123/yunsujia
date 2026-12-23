package com.decoration.design;

import com.decoration.shared.api.BusinessApiException;
import com.decoration.saas.PersonalCreditService;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.List;
import java.util.UUID;

import static com.decoration.design.AiStudioAdminController.GenerateRequest;

@Service
@ConditionalOnProperty(prefix = "app.ai-studio", name = "enabled", havingValue = "true")
public class AiStudioGenerationJobs {
    private static final String JOB_COLUMNS = "id, message_index, status, version, error, updated_at";
    private static final RowMapper<Job> READ_JOB = (row, index) -> new Job(row.getObject("id", UUID.class),
            row.getInt("message_index"), row.getString("status"), row.getInt("version"),
            row.getString("error"), row.getTimestamp("updated_at").toInstant());
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final PersonalCreditService credits;
    private final AiStudioAdminService admin;

    public AiStudioGenerationJobs(JdbcTemplate jdbc, ObjectMapper mapper, PersonalCreditService credits, AiStudioAdminService admin) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.credits = credits;
        this.admin = admin;
    }

    public List<Job> list(UUID ownerId, UUID sessionId) {
        requireSession(ownerId, sessionId, false);
        return jdbc.query("select " + JOB_COLUMNS
                + " from ai_studio_generation_jobs where session_id = ? order by created_at, id", READ_JOB, sessionId);
    }

    @Transactional
    public Job enqueue(UUID ownerId, UUID sessionId, Submission submission) {
        int messageCount = requireSession(ownerId, sessionId, true);
        Job existing = find(sessionId, submission.id());
        if (existing != null) return existing;
        if (submission.messageIndex() > messageCount) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "AI_STUDIO_TURN_MISSING", "原消息尚未保存，请重试提交。");
        }
        ensureIdle(sessionId);
        enforceLimits(ownerId);
        int cost = admin.generationCreditCost();
        requireExpectedCost(submission.expectedCreditCost(), cost);
        var operation = cost == 0 ? null : credits.reserve(ownerId, creditKey(submission.id(), 1), cost);
        List<Job> created = jdbc.query("""
                insert into ai_studio_generation_jobs(id, session_id, payload_json, message_index, status, credit_operation_id)
                values (?, ?, ?::jsonb, ?, 'queued', ?) on conflict (id) do nothing
                returning
                """ + JOB_COLUMNS, READ_JOB, submission.id(), sessionId, mapper.valueToTree(submission).toString(),
                submission.messageIndex(), operation == null ? null : operation.id());
        if (created.isEmpty()) throw missingJob();
        recordAttempt(ownerId, submission.id());
        return created.getFirst();
    }

    @Transactional
    public Job retry(UUID ownerId, UUID sessionId, UUID jobId, int version, Integer expectedCreditCost) {
        requireSession(ownerId, sessionId, true);
        Job existing = find(sessionId, jobId);
        if (existing == null) throw missingJob();
        if (!"failed".equals(existing.status()) || existing.version() != version) return existing;
        ensureIdle(sessionId);
        enforceLimits(ownerId);
        int cost = admin.generationCreditCost();
        requireExpectedCost(expectedCreditCost, cost);
        var operation = cost == 0 ? null : credits.reserve(ownerId, creditKey(jobId, version + 1), cost);
        Job retried = jdbc.queryForObject("""
                update ai_studio_generation_jobs
                set status = 'queued', error = null, version = version + 1,
                    credit_operation_id = ?, updated_at = now()
                where id = ? returning
                """ + JOB_COLUMNS, READ_JOB, operation == null ? null : operation.id(), jobId);
        recordAttempt(ownerId, jobId);
        return retried;
    }

    Work claim() {
        return jdbc.query("""
                with next_job as (
                    select id from ai_studio_generation_jobs where status = 'queued'
                    order by created_at, id limit 1 for update skip locked
                )
                update ai_studio_generation_jobs job
                set status = 'running', version = job.version + 1, updated_at = now(), lease_until = now() + interval '60 seconds'
                from next_job where job.id = next_job.id
                returning job.id, job.session_id, job.version, job.payload_json::text, job.credit_operation_id,
                    (select owner_id from ai_studio_sessions where id = job.session_id) as owner_id
                """, (row, index) -> new Work(row.getObject("id", UUID.class), row.getObject("session_id", UUID.class),
                row.getInt("version"), row.getString("payload_json"), row.getObject("owner_id", UUID.class),
                row.getObject("credit_operation_id", UUID.class))).stream().findFirst().orElse(null);
    }

    @Transactional
    public void complete(Work work, Submission submission, AiStudioGenerationService.GenerationResponse response) {
        // Keep the lock order the same as submission and retry, including during session deletion.
        if (jdbc.query("select id from ai_studio_sessions where id = ? for update",
                (row, index) -> row.getObject(1, UUID.class), work.sessionId()).isEmpty()) return;
        int updated = jdbc.update("""
                update ai_studio_generation_jobs set status = 'succeeded', version = version + 1,
                    updated_at = now(), lease_until = null, payload_json = '{}'::jsonb
                where id = ? and status = 'running' and version = ?
                """, work.id(), work.version());
        if (updated == 0) return;

        var results = mapper.createArrayNode();
        var request = submission.request();
        var generation = mapper.createObjectNode().put("model", request.model()).put("ratio", request.ratio())
                .put("count", request.count()).put("resolution", request.resolution())
                .put("transparent", request.transparent());
        String date = Instant.now().toString();
        for (int index = 0; index < response.images().size(); index++) {
            var result = results.addObject()
                    .put("id", UUID.randomUUID().toString())
                    .put("generationJobId", work.id().toString())
                    .put("scene", submission.scenes().get(Math.min(index, submission.scenes().size() - 1)))
                    .put("imageUrl", response.images().get(index).imageUrl())
                    .put("generationPrompt", request.prompt())
                    .put("messageIndex", submission.messageIndex())
                    .put("favorite", false)
                    .put("date", date);
            result.set("brief", mapper.valueToTree(submission.brief()));
            result.set("generation", generation);
            if (submission.parentId() != null) {
                result.put("parent", submission.parentId());
            }
            if (submission.referenceImage() != null) result.set("referenceImage", mapper.valueToTree(submission.referenceImage()));
        }
        jdbc.update("""
                update ai_studio_sessions
                set payload_json = payload_json || jsonb_build_object(
                        'results', (case when jsonb_typeof(payload_json->'results') = 'array'
                            then payload_json->'results' else '[]'::jsonb end) || ?::jsonb,
                        'date', ?::text),
                    updated_at = now()
                where id = ?
                """, results.toString(), date, work.sessionId());
        if (work.creditOperationId() != null) credits.finalizeOperation(work.ownerId(), work.creditOperationId(), true);
    }

    @Transactional
    void fail(Work work, String message) {
        fail(work, message, false);
    }

    private void fail(Work work, String message, boolean interrupted) {
        if (!lockSession(work.sessionId())) return;
        int updated = jdbc.update("""
                update ai_studio_generation_jobs set status = 'failed', version = version + 1, error = ?,
                    updated_at = now(), lease_until = null
                where id = ? and status = 'running' and version = ?
                """ + (interrupted ? " and lease_until < now()" : ""), message, work.id(), work.version());
        if (updated == 1 && work.creditOperationId() != null)
            credits.finalizeOperation(work.ownerId(), work.creditOperationId(), false);
    }

    void renew(Work work) {
        jdbc.update("""
                update ai_studio_generation_jobs set lease_until = now() + interval '60 seconds'
                where id = ? and status = 'running' and version = ? and lease_until >= now()
                """, work.id(), work.version());
    }

    @Transactional
    void expireInterruptedJobs() {
        var expired = jdbc.query("""
                select job.id, job.session_id, job.version, job.credit_operation_id, session.owner_id
                from ai_studio_generation_jobs job join ai_studio_sessions session on session.id = job.session_id
                where job.status = 'running' and job.lease_until < now()
                """, (row, index) -> new Work(row.getObject("id", UUID.class), row.getObject("session_id", UUID.class),
                row.getInt("version"), null, row.getObject("owner_id", UUID.class),
                row.getObject("credit_operation_id", UUID.class)));
        for (var work : expired) fail(work, "生成任务已中断，可以在原消息下重试。", true);
    }

    @Transactional
    public void refundBeforeDelete(UUID ownerId, UUID sessionId) {
        requireSession(ownerId, sessionId, true);
        var pending = jdbc.query("""
                select credit_operation_id from ai_studio_generation_jobs
                where session_id = ? and status in ('queued', 'running') and credit_operation_id is not null
                """, (row, index) -> row.getObject(1, UUID.class), sessionId);
        for (var operationId : pending) credits.finalizeOperation(ownerId, operationId, false);
    }

    private boolean lockSession(UUID sessionId) {
        return !jdbc.query("select id from ai_studio_sessions where id = ? for update",
                (row, index) -> row.getObject(1, UUID.class), sessionId).isEmpty();
    }

    private static String creditKey(UUID jobId, int attempt) {
        return "ai-studio:" + jobId + ":" + attempt;
    }

    private static void requireExpectedCost(Integer expected, int actual) {
        if (expected != null && expected != actual)
            throw new BusinessApiException(HttpStatus.CONFLICT, "AI_STUDIO_CREDIT_COST_CHANGED",
                    "生成积分价格已调整，请刷新页面确认后重试。");
    }

    private Job find(UUID sessionId, UUID jobId) {
        return jdbc.query("select " + JOB_COLUMNS + " from ai_studio_generation_jobs where session_id = ? and id = ?",
                READ_JOB, sessionId, jobId).stream().findFirst().orElse(null);
    }

    private int requireSession(UUID ownerId, UUID sessionId, boolean lock) {
        return jdbc.query("""
                select case when jsonb_typeof(payload_json->'messages') = 'array'
                    then jsonb_array_length(payload_json->'messages') else 0 end as message_count
                from ai_studio_sessions where id = ? and owner_id = ?
                """ + (lock ? " for update" : ""), (row, index) -> row.getInt("message_count"),
                sessionId, ownerId).stream().findFirst().orElseThrow(() ->
                new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "创作会话不存在"));
    }

    private void ensureIdle(UUID sessionId) {
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from ai_studio_generation_jobs
                    where session_id = ? and status in ('queued', 'running'))
                """, Boolean.class, sessionId))) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "AI_STUDIO_GENERATION_BUSY", "这段对话已有生成任务，请等待完成。");
        }
    }

    private void enforceLimits(UUID ownerId) {
        jdbc.queryForObject("select pg_advisory_xact_lock(hashtextextended(?::text, 0))", Object.class, ownerId.toString());
        var limits = admin.generationLimits();
        Integer active = jdbc.queryForObject("""
                select count(*) from ai_studio_generation_jobs job
                join ai_studio_sessions session on session.id = job.session_id
                where session.owner_id = ? and job.status in ('queued', 'running')
                """, Integer.class, ownerId);
        if (active != null && active >= limits.concurrentLimit()) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "AI_STUDIO_CONCURRENT_LIMIT",
                    "同时进行的生成任务已达上限，请等待已有任务完成。");
        }
        if (limits.dailyLimit() == 0) return;
        Integer today = jdbc.queryForObject("""
                select count(*) from ai_studio_generation_attempts
                where owner_id = ? and created_at >= (date_trunc('day', now() at time zone 'Asia/Shanghai') at time zone 'Asia/Shanghai')
                """, Integer.class, ownerId);
        if (today != null && today >= limits.dailyLimit()) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "AI_STUDIO_DAILY_LIMIT",
                    "今日生成次数已达上限，请明天再试。");
        }
    }

    private void recordAttempt(UUID ownerId, UUID jobId) {
        jdbc.update("insert into ai_studio_generation_attempts(owner_id, job_id) values (?, ?)", ownerId, jobId);
    }

    private static BusinessApiException missingJob() {
        return new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "生成任务不存在");
    }

    public record Submission(@NotNull UUID id, @NotNull @Valid GenerateRequest request,
            @NotNull @Valid Brief brief, @NotNull @Size(min = 1, max = 3) List<@NotNull @Pattern(
                    regexp = "daylight|cream|walnut|nordic|linen|reading|kitchen|lounge") String> scenes,
            @Valid ReferenceImage referenceImage, @Size(max = 100) String parentId,
            @Min(1) int messageIndex, @Min(0) Integer expectedCreditCost) { }
    public record Brief(@NotNull @Size(max = 12000) String space, @NotNull @Size(max = 12000) String style,
            @NotNull @Size(max = 12000) String mood, @NotNull @Size(max = 12000) String notes) { }
    public record ReferenceImage(@NotBlank @Size(max = 14_000_000) String url, @NotBlank @Size(max = 500) String label) { }
    public record Job(UUID id, int messageIndex, String status, int version, String error, Instant updatedAt) { }
    record Work(UUID id, UUID sessionId, int version, String payload, UUID ownerId, UUID creditOperationId) { }
}
