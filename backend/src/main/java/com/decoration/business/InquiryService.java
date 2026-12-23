package com.decoration.business;

import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

import static com.decoration.business.InquiryDtos.*;

@Service
public class InquiryService {
    enum Reader {
        CONSUMER("consumer_id", "consumer_read_through", "COMPANY"),
        COMPANY("company_id", "company_read_through", "CONSUMER");

        final String ownerColumn;
        final String cursorColumn;
        final String incomingActor;

        Reader(String ownerColumn, String cursorColumn, String incomingActor) {
            this.ownerColumn = ownerColumn;
            this.cursorColumn = cursorColumn;
            this.incomingActor = incomingActor;
        }
    }

    private static final ZoneId QUOTE_ZONE = ZoneId.of("Asia/Shanghai");

    private static final RowMapper<CompanyInquiry> INQUIRY_ROW = (rs, row) -> new CompanyInquiry(
            rs.getObject("id", UUID.class), rs.getObject("material_quote_id", UUID.class), rs.getString("material_name"),
            rs.getString("company_name"), rs.getString("contact_name"), rs.getString("contact_info"), rs.getString("message"),
            InquiryStatus.valueOf(rs.getString("status")), rs.getInt("version"),
            instant(rs.getTimestamp("created_at")), instant(rs.getTimestamp("updated_at")),
            rs.getLong("consumer_read_through"), rs.getLong("company_read_through"), false, List.of(),
            rs.getObject("project_id", UUID.class) != null);

    private final JdbcTemplate jdbc;
    private final IdempotencyStore idempotency;
    private final InquirySubjectService subjects;

    private final ProjectInquiryData projectInquiries;
    private final ObjectMapper mapper;

    public InquiryService(JdbcTemplate jdbc, IdempotencyStore idempotency, InquirySubjectService subjects,
                          ProjectInquiryData projectInquiries, ObjectMapper mapper) {
        this.jdbc = jdbc;
        this.idempotency = idempotency;
        this.subjects = subjects;
        this.projectInquiries = projectInquiries;
        this.mapper = mapper;
    }

    @Transactional
    public CompanyInquiry create(UUID consumerId, String key, CreateInquiryRequest request) {
        var materials = jdbc.query("""
                select m.company_id, m.name
                from material_quotes m
                join company_certifications cert on cert.company_id = m.company_id and cert.status = 'APPROVED'
                where m.id = ? and m.admin_hidden = false and m.review_status = 'APPROVED' and m.valid_until >= current_date
                  and not exists (select 1 from auth_users u where u.company_id = m.company_id and u.role = 'COMPANY_ADMIN' and u.account_status <> 'ACTIVE')
                """, (rs, row) -> new MaterialOwner(rs.getObject("company_id", UUID.class), rs.getString("name")),
                request.materialId());
        if (materials.isEmpty()) throw notFound("材料当前不可咨询");
        var owner = materials.getFirst();
        // 幂等键按消费者个人作用域登记，重放时直接返回首次创建的咨询，不重复打扰企业。
        var id = idempotency.reserve(consumerId, key, "inquiry", request, UUID.randomUUID());
        var replay = find(Reader.CONSUMER, consumerId, id);
        if (replay != null) return replay;
        var now = Timestamp.from(Instant.now());
        jdbc.update("""
                insert into company_inquiries(id, company_id, consumer_id, material_quote_id, material_name,
                    contact_name, contact_info, message, status, version, created_at, updated_at)
                values (?, ?, ?, ?, ?, ?, ?, ?, 'NEW', 0, ?, ?)
                """, id, owner.companyId(), consumerId, request.materialId(), owner.materialName(),
                clean(request.contactName()), clean(request.contactInfo()), clean(request.message()), now, now);
        addEvent(id, "CONSUMER", "CREATED", InquiryStatus.NEW, null, now.toInstant());
        return find(Reader.CONSUMER, consumerId, id);
    }

    @Transactional
    public CompanyInquiry createStyleTemplateInquiry(UUID consumerId, String key, UUID submissionId,
                                                     CreateStyleTemplateInquiryRequest request) {
        var templates = jdbc.query("""
                select s.company_id, s.title
                from inspiration_submissions s
                join company_certifications cert on cert.company_id = s.company_id and cert.status = 'APPROVED'
                where s.id = ? and s.submitter_type = 'BUSINESS' and s.status = 'APPROVED'
                  and s.company_id is not null
                  and not exists (select 1 from auth_users u where u.company_id = s.company_id and u.role = 'COMPANY_ADMIN' and u.account_status <> 'ACTIVE')
                """, (rs, row) -> new MaterialOwner(rs.getObject("company_id", UUID.class), "风格模板：" + rs.getString("title")), submissionId);
        if (templates.isEmpty()) throw notFound("风格模板当前不可咨询");
        var owner = templates.getFirst();
        var id = idempotency.reserve(consumerId, key, "style-template-inquiry",
                new StyleTemplateRequest(submissionId, request), UUID.randomUUID());
        var replay = find(Reader.CONSUMER, consumerId, id);
        if (replay != null) return replay;
        var now = Timestamp.from(Instant.now());
        jdbc.update("""
                insert into company_inquiries(id, company_id, consumer_id, style_submission_id, material_name,
                    contact_name, contact_info, message, status, version, created_at, updated_at)
                values (?, ?, ?, ?, ?, ?, ?, ?, 'NEW', 0, ?, ?)
                """, id, owner.companyId(), consumerId, submissionId, owner.materialName(), clean(request.contactName()),
                clean(request.contactInfo()), clean(request.message()), now, now);
        addEvent(id, "CONSUMER", "CREATED", InquiryStatus.NEW, null, now.toInstant());
        return find(Reader.CONSUMER, consumerId, id);
    }

    @Transactional
    public CompanyInquiry createProjectInquiry(UUID consumerId, UUID projectId, String key, CreateProjectInquiryRequest request) {
        var id = idempotency.reserve(consumerId, key, "project-inquiry",
                new ProjectInquiryRequest(projectId, request), UUID.randomUUID());
        var replay = find(Reader.CONSUMER, consumerId, id);
        if (replay != null) return replay;

        var preview = projectInquiries.preview(consumerId, projectId, request.companyId(), request.versionId(), request.budgetId());
        if (!preview.fingerprint().equals(request.previewFingerprint())) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "PROJECT_INQUIRY_PREVIEW_CHANGED", "询价资料有更新，请重新预览后发送");
        }
        var projectName = preview.snapshot().projectName();
        var title = "整装询价：" + (projectName.isBlank() ? "我的项目" : projectName);
        if (title.codePointCount(0, title.length()) > 160) title = title.substring(0, title.offsetByCodePoints(0, 160));
        var now = Instant.now();
        jdbc.update("""
                insert into company_inquiries(id, company_id, consumer_id, project_id, project_snapshot, material_name,
                    contact_name, contact_info, message, status, version, created_at, updated_at)
                values (?, ?, ?, ?, ?::jsonb || jsonb_build_object('budgetId', ?::uuid), ?, ?, ?, ?, 'NEW', 0, ?, ?)
                """, id, request.companyId(), consumerId, projectId, projectInquiries.serialize(preview.snapshot()),
                request.budgetId(), title,
                clean(request.contactName()), clean(request.contactInfo()), clean(request.message()), Timestamp.from(now), Timestamp.from(now));
        addEvent(id, "CONSUMER", "CREATED", InquiryStatus.NEW, null, now);
        return find(Reader.CONSUMER, consumerId, id);
    }

    @Transactional(readOnly = true)
    public CompanyInquiry getForConsumer(UUID consumerId, UUID inquiryId) {
        var inquiry = find(Reader.CONSUMER, consumerId, inquiryId);
        if (inquiry == null) throw notFound("咨询记录不存在");
        return inquiry;
    }

    private record ProjectInquiryRequest(UUID projectId, CreateProjectInquiryRequest request) { }

    @Transactional(readOnly = true)
    public List<CompanyInquiry> list(UUID companyId, InquiryStatus status) {
        var hasStatus = status != null;
        var sql = """
                select i.*, coalesce(p.name, c.name) as company_name
                from company_inquiries i
                join auth_companies c on c.id = i.company_id
                left join company_profiles p on p.company_id = i.company_id
                where i.company_id = ?
                """ + (hasStatus ? " and i.status = ?" : "") + " order by i.updated_at desc, i.id limit 500";
        var inquiries = hasStatus ? jdbc.query(sql, INQUIRY_ROW, companyId, status.name()) : jdbc.query(sql, INQUIRY_ROW, companyId);
        return attachEvents(Reader.COMPANY, inquiries);
    }

    @Transactional(readOnly = true)
    public List<CompanyInquiry> listForConsumer(UUID consumerId) {
        var inquiries = jdbc.query("""
                select i.*, coalesce(p.name, c.name) as company_name
                from company_inquiries i
                join auth_companies c on c.id = i.company_id
                left join company_profiles p on p.company_id = i.company_id
                where i.consumer_id = ?
                order by i.updated_at desc, i.id limit 500
                """, INQUIRY_ROW, consumerId);
        return attachEvents(Reader.CONSUMER, inquiries);
    }

    @Transactional(readOnly = true)
    public InquiryUnreadCount unreadCount(Reader reader, UUID ownerId) {
        var count = jdbc.queryForObject("""
                select count(*) from company_inquiries i
                where i.%s = ? and exists (
                    select 1 from company_inquiry_events e
                    where e.inquiry_id = i.id and e.actor_type = ? and e.id > i.%s
                )
                """.formatted(reader.ownerColumn, reader.cursorColumn), Long.class, ownerId, reader.incomingActor);
        return new InquiryUnreadCount(count);
    }

    @Transactional
    public CompanyInquiry markRead(Reader reader, UUID ownerId, UUID inquiryId, long throughEventId) {
        // A cursor can only acknowledge a real event in this inquiry, and never moves backward.
        var changed = jdbc.update("""
                update company_inquiries i
                set %1$s = greatest(i.%1$s, ?)
                where i.%2$s = ? and i.id = ? and exists (
                    select 1 from company_inquiry_events e where e.id = ? and e.inquiry_id = i.id
                )
                """.formatted(reader.cursorColumn, reader.ownerColumn), throughEventId, ownerId, inquiryId, throughEventId);
        if (changed == 0) throw notFound("咨询记录或消息不存在");
        return find(reader, ownerId, inquiryId);
    }

    @Transactional
    public CompanyInquiry updateStatus(UUID companyId, UUID inquiryId, UpdateInquiryStatusRequest request) {
        // 状态机单向推进：NEW → CONTACTED → QUOTED → CLOSED，不允许回退、跳过或同态重设。
        // 先读当前状态，非法流转返回 409，避免和「版本冲突」共用同一个错误码让人分不清。
        var current = jdbc.query("""
                select status, version from company_inquiries where company_id = ? and id = ?
                """, (org.springframework.jdbc.core.ResultSetExtractor<CurrentStatus>) rs -> rs.next()
                ? new CurrentStatus(InquiryStatus.valueOf(rs.getString("status")), rs.getInt("version"))
                : null, companyId, inquiryId);
        if (current == null) throw notFound("咨询记录不存在");
        var target = request.status();
        if (current.version() != request.version()) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "VERSION_CONFLICT", "咨询记录已更新，请刷新后重试");
        }
        if (!allowedNext(current.status()).contains(target)) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "INVALID_STATUS_TRANSITION",
                    "咨询状态只能按 NEW → CONTACTED → QUOTED → CLOSED 顺序推进，当前为 " + current.status());
        }
        var now = Instant.now();
        var updated = jdbc.update("""
                update company_inquiries set status = ?, version = version + 1, updated_at = ?
                where company_id = ? and id = ? and version = ?
                """, target.name(), Timestamp.from(now), companyId, inquiryId, request.version());
        if (updated == 0) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "VERSION_CONFLICT", "咨询记录已更新，请刷新后重试");
        }
        markReaderThroughLatestEvent(Reader.COMPANY, inquiryId);
        addEvent(inquiryId, "COMPANY", "STATUS_CHANGED", target, null, now);
        return find(Reader.COMPANY, companyId, inquiryId);
    }

    @Transactional
    public CompanyInquiry reply(UUID companyId, UUID inquiryId, CreateInquiryReplyRequest request) {
        var rows = jdbc.query("""
                select status from company_inquiries where company_id = ? and id = ? and status <> 'CLOSED' for update
                """, (rs, row) -> InquiryStatus.valueOf(rs.getString("status")), companyId, inquiryId);
        if (rows.isEmpty()) throw notFound("咨询记录不存在或已完成");
        var previous = rows.getFirst();
        var next = previous == InquiryStatus.NEW ? InquiryStatus.CONTACTED : previous;
        var now = Instant.now();
        markReaderThroughLatestEvent(Reader.COMPANY, inquiryId);
        jdbc.update("""
                update company_inquiries set status = ?, version = version + 1, updated_at = ? where id = ?
                """, next.name(), Timestamp.from(now), inquiryId);
        if (next != previous) addEvent(inquiryId, "SYSTEM", "STATUS_CHANGED", next, null, now);
        addEvent(inquiryId, "COMPANY", "REPLY", null, clean(request.content()), now);
        return find(Reader.COMPANY, companyId, inquiryId);
    }

    @Transactional
    public CompanyInquiry replyAsConsumer(UUID consumerId, UUID inquiryId, CreateInquiryReplyRequest request) {
        var now = Instant.now();
        var updated = jdbc.update("""
                update company_inquiries set version = version + 1, updated_at = ?
                where consumer_id = ? and id = ? and status <> 'CLOSED'
                """, Timestamp.from(now), consumerId, inquiryId);
        if (updated == 0) throw notFound("咨询记录不存在或已完成");
        markReaderThroughLatestEvent(Reader.CONSUMER, inquiryId);
        addEvent(inquiryId, "CONSUMER", "REPLY", null, clean(request.content()), now);
        return find(Reader.CONSUMER, consumerId, inquiryId);
    }

    @Transactional
    public CompanyInquiry sendMaterial(UUID companyId, UUID inquiryId, String key, SendMaterialRequest request) {
        var rows = jdbc.query("select status from company_inquiries where company_id=? and id=? for update",
                (rs, row) -> InquiryStatus.valueOf(rs.getString(1)), companyId, inquiryId);
        if (rows.isEmpty()) throw notFound("咨询记录不存在");
        var requestId = idempotency.reserve(companyId, key, "inquiry-material",
                new MaterialMessageRequest(inquiryId, request.materialId()), UUID.randomUUID());
        if (Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from company_inquiry_events where request_id=?)",
                Boolean.class, requestId))) return find(Reader.COMPANY, companyId, inquiryId);
        if (rows.getFirst() == InquiryStatus.CLOSED) throw notFound("咨询已完成，不能发送材料");
        var material = subjects.materialForSending(companyId, request.materialId());
        if (!material.available()) throw notFound("材料未上架、已过期或不属于当前企业");
        var now = Instant.now();
        var next = rows.getFirst() == InquiryStatus.NEW ? InquiryStatus.CONTACTED : rows.getFirst();
        markReaderThroughLatestEvent(Reader.COMPANY, inquiryId);
        jdbc.update("update company_inquiries set status=?, version=version+1, updated_at=? where id=?",
                next.name(), Timestamp.from(now), inquiryId);
        if (next != rows.getFirst()) addEvent(inquiryId, "SYSTEM", "STATUS_CHANGED", next, null, now);
        jdbc.update("""
                insert into company_inquiry_events(inquiry_id, actor_type, event_type, content, created_at,
                    material_quote_id, material_name, request_id)
                values (?, 'COMPANY', 'MATERIAL', ?, ?, ?, ?, ?)
                """, inquiryId, "推荐材料：" + material.title(), Timestamp.from(now), material.id(), material.title(), requestId);
        return find(Reader.COMPANY, companyId, inquiryId);
    }

    @Transactional
    public CompanyInquiry sendShowcase(UUID companyId, UUID inquiryId, String key, SendShowcaseRequest request) {
        var rows = jdbc.query("select status from company_inquiries where company_id=? and id=? for update",
                (rs, row) -> InquiryStatus.valueOf(rs.getString(1)), companyId, inquiryId);
        if (rows.isEmpty()) throw notFound("咨询记录不存在");
        var requestId = idempotency.reserve(companyId, key, "inquiry-showcase",
                new ShowcaseMessageRequest(inquiryId, request.type(), request.subjectId()), UUID.randomUUID());
        if (Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from company_inquiry_events where request_id=?)",
                Boolean.class, requestId))) return find(Reader.COMPANY, companyId, inquiryId);
        if (rows.getFirst() == InquiryStatus.CLOSED) throw notFound("咨询已完成，不能发送案例或模板");
        var subject = subjects.showcaseForSending(companyId, request.type(), request.subjectId());
        if (!subject.available()) throw notFound("案例或模板未公开、已下架或不属于当前企业");
        var now = Instant.now();
        var next = rows.getFirst() == InquiryStatus.NEW ? InquiryStatus.CONTACTED : rows.getFirst();
        markReaderThroughLatestEvent(Reader.COMPANY, inquiryId);
        jdbc.update("update company_inquiries set status=?, version=version+1, updated_at=? where id=?",
                next.name(), Timestamp.from(now), inquiryId);
        if (next != rows.getFirst()) addEvent(inquiryId, "SYSTEM", "STATUS_CHANGED", next, null, now);
        jdbc.update("""
                insert into company_inquiry_events(inquiry_id, actor_type, event_type, content, created_at,
                    showcase_id, showcase_name, request_id)
                values (?, 'COMPANY', ?, ?, ?, ?, ?, ?)
                """, inquiryId, request.type().name(),
                (request.type() == ShowcaseType.CASE ? "推荐案例：" : "推荐风格模板：") + subject.title(),
                Timestamp.from(now), subject.id(), subject.title(), requestId);
        return find(Reader.COMPANY, companyId, inquiryId);
    }

    @Transactional
    public CompanyInquiry sendProjectQuote(UUID companyId, UUID inquiryId, String key, SendProjectQuoteRequest request) {
        var rows = jdbc.query("""
                select status, (project_snapshot - 'coverImageUrl' - 'budgetId')::text as snapshot
                from company_inquiries where company_id = ? and id = ? and project_id is not null for update
                """, (rs, row) -> new QuoteInquiry(InquiryStatus.valueOf(rs.getString("status")), rs.getString("snapshot")),
                companyId, inquiryId);
        if (rows.isEmpty()) throw notFound("整装询价记录不存在");
        var inquiry = rows.getFirst();
        var requestId = idempotency.reserve(companyId, key, "inquiry-project-quote",
                new QuoteMessageRequest(inquiryId, request), UUID.randomUUID());
        if (Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from company_inquiry_events where request_id = ?)",
                Boolean.class, requestId))) return find(Reader.COMPANY, companyId, inquiryId);
        if (inquiry.status() == InquiryStatus.CLOSED) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "INQUIRY_CLOSED", "咨询已完成，无法发送报价");
        }

        int latest = jdbc.queryForObject("""
                select coalesce(max(quote_revision), 0) from company_inquiry_events
                where inquiry_id = ? and quote_revision is not null
                """, Integer.class, inquiryId);
        if (latest != request.previousRevision()) {
            throw new BusinessApiException(HttpStatus.CONFLICT, "QUOTE_VERSION_CONFLICT", "已有更新的报价，请返回会话查看最新版本");
        }

        var now = Instant.now();
        if (request.validUntil().isBefore(now.atZone(QUOTE_ZONE).toLocalDate()) || request.validUntil().getYear() > 9999) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_QUOTE_DATE", "报价有效期须为今天或之后的日期");
        }

        var lines = request.lines().stream()
                .map(line -> new ProjectQuoteLine(clean(line.name()), clean(line.scope()), line.amount().setScale(2)))
                .toList();
        var total = lines.stream().map(ProjectQuoteLine::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        var snapshot = projectInquiries.deserialize(inquiry.snapshot());
        var context = new ProjectQuoteContext(snapshot.projectName(), snapshot.versionNumber(), snapshot.versionName(), snapshot.budget());
        var quote = new ProjectQuote(lines, total, request.extras() == null ? "" : clean(request.extras()),
                request.workDays(), request.validUntil(), context);
        int revision = latest + 1;

        markReaderThroughLatestEvent(Reader.COMPANY, inquiryId);
        jdbc.update("update company_inquiries set status = 'QUOTED', version = version + 1, updated_at = ? where id = ?",
                Timestamp.from(now), inquiryId);
        if (inquiry.status() != InquiryStatus.QUOTED) {
            addEvent(inquiryId, "SYSTEM", "STATUS_CHANGED", InquiryStatus.QUOTED, null, now);
        }
        jdbc.update("""
                insert into company_inquiry_events(inquiry_id, actor_type, event_type, content, created_at,
                    request_id, quote_revision, quote_payload)
                values (?, 'COMPANY', 'PROJECT_QUOTE', ?, ?, ?, ?, ?::jsonb)
                """, inquiryId, "整装报价单 · 第 " + revision + " 版", Timestamp.from(now), requestId, revision, writeQuote(quote));
        return find(Reader.COMPANY, companyId, inquiryId);
    }

    @Transactional
    public CompanyInquiry updateSiteVisit(Reader reader, UUID ownerId, UUID inquiryId, String key, SiteVisitRequest request) {
        var rows = jdbc.queryForList("""
                select status from company_inquiries where id = ? and %s = ? and project_id is not null for update
                """.formatted(reader.ownerColumn), String.class, inquiryId, ownerId);
        if (rows.isEmpty()) throw notFound("整装询价记录不存在");
        var requestId = idempotency.reserve(ownerId, key, "inquiry-site-visit",
                new SiteVisitMessageRequest(inquiryId, reader, request), UUID.randomUUID());
        if (Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from company_inquiry_events where request_id = ?)",
                Boolean.class, requestId))) return find(reader, ownerId, inquiryId);
        if ("CLOSED".equals(rows.getFirst())) throw visitConflict("咨询已完成，无法更新量房预约");

        var previous = jdbc.query("""
                select id, site_visit_payload::text from company_inquiry_events
                where inquiry_id = ? and event_type = 'SITE_VISIT' order by id desc limit 1
                """, (rs, row) -> new VisitEvent(rs.getLong("id"), readSiteVisit(rs.getString("site_visit_payload"))), inquiryId)
                .stream().findFirst().orElse(null);
        if (request.previousEventId() != (previous == null ? 0L : previous.id())) {
            throw visitConflict("量房预约已有更新，请刷新会话后重试");
        }

        var now = Instant.now();
        var localNow = now.atZone(QUOTE_ZONE).toLocalDateTime();
        SiteVisitStatus next;
        switch (request.action()) {
            case REQUEST -> {
                if (reader != Reader.CONSUMER || previous != null) throw visitConflict("该会话已有量房预约");
                var quotes = jdbc.query("""
                        select quote_revision, quote_payload ->> 'validUntil' as valid_until
                        from company_inquiry_events where inquiry_id = ? and quote_revision is not null
                        order by quote_revision desc limit 1
                        """, (rs, row) -> new VisitQuote(rs.getInt("quote_revision"),
                        java.time.LocalDate.parse(rs.getString("valid_until"))), inquiryId);
                if (quotes.isEmpty() || quotes.getFirst().revision() != request.quoteRevision()
                        || quotes.getFirst().validUntil().isBefore(localNow.toLocalDate())) {
                    throw visitConflict("请用当前有效的报价发起预约");
                }
                next = SiteVisitStatus.REQUESTED;
            }
            case PROPOSE, CONFIRM -> {
                var expected = reader == Reader.COMPANY ? SiteVisitStatus.REQUESTED : SiteVisitStatus.PROPOSED;
                if (previous == null || previous.visit().status() != expected
                        || previous.visit().quoteRevision() != request.quoteRevision()) {
                    throw visitConflict("当前预约状态已变化，请查看会话中的最新预约");
                }
                next = request.action() == SiteVisitAction.CONFIRM ? SiteVisitStatus.CONFIRMED
                        : reader == Reader.COMPANY ? SiteVisitStatus.PROPOSED : SiteVisitStatus.REQUESTED;
            }
            default -> throw new IllegalStateException("Unsupported site visit action");
        }
        var scheduledAt = next == SiteVisitStatus.CONFIRMED ? previous.visit().scheduledAt() : request.scheduledAt();
        if (scheduledAt == null || !scheduledAt.isAfter(localNow) || scheduledAt.getYear() > 9999) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_SITE_VISIT_TIME", "请选择尚未过去的量房时间");
        }
        var visit = new SiteVisit(request.quoteRevision(), next, scheduledAt, request.note() == null ? "" : clean(request.note()));
        var content = switch (next) {
            case REQUESTED -> previous == null ? "发起量房预约" : "业主提出新的量房时间";
            case PROPOSED -> "企业建议更改量房时间";
            case CONFIRMED -> "已确认量房时间";
        };
        markReaderThroughLatestEvent(reader, inquiryId);
        jdbc.update("update company_inquiries set updated_at = ?, version = version + 1 where id = ?", Timestamp.from(now), inquiryId);
        jdbc.update("""
                insert into company_inquiry_events(inquiry_id, actor_type, event_type, content, created_at, request_id, site_visit_payload)
                values (?, ?, 'SITE_VISIT', ?, ?, ?, ?::jsonb)
                """, inquiryId, reader.name(), content, Timestamp.from(now), requestId, mapper.valueToTree(visit).toString());
        return find(reader, ownerId, inquiryId);
    }

    private SiteVisit readSiteVisit(String payload) {
        if (payload == null) return null;
        try {
            return mapper.readValue(payload, SiteVisit.class);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to read site visit", exception);
        }
    }

    private static BusinessApiException visitConflict(String message) {
        return new BusinessApiException(HttpStatus.CONFLICT, "SITE_VISIT_CONFLICT", message);
    }

    private record SiteVisitMessageRequest(UUID inquiryId, Reader reader, SiteVisitRequest request) { }
    private record VisitEvent(long id, SiteVisit visit) { }
    private record VisitQuote(int revision, java.time.LocalDate validUntil) { }

    private String writeQuote(ProjectQuote quote) {
        try {
            return mapper.writeValueAsString(quote);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to save project quote", exception);
        }
    }

    private record QuoteInquiry(InquiryStatus status, String snapshot) { }
    private record QuoteMessageRequest(UUID inquiryId, SendProjectQuoteRequest request) { }

    /** 允许的下一个状态；CLOSED 是终态。 */
    private static List<InquiryStatus> allowedNext(InquiryStatus current) {
        return switch (current) {
            case NEW -> List.of(InquiryStatus.CONTACTED);
            case CONTACTED -> List.of(InquiryStatus.QUOTED);
            case QUOTED -> List.of(InquiryStatus.CLOSED);
            case CLOSED -> List.of();
        };
    }

    private record CurrentStatus(InquiryStatus status, int version) { }
    private record EventRow(UUID inquiryId, InquiryEvent event) { }

    private CompanyInquiry find(Reader reader, UUID ownerId, UUID inquiryId) {
        var inquiries = jdbc.query("select i.*, coalesce(p.name, c.name) as company_name from company_inquiries i "
                        + "join auth_companies c on c.id = i.company_id left join company_profiles p on p.company_id = i.company_id "
                        + "where i." + reader.ownerColumn + " = ? and i.id = ?",
                INQUIRY_ROW, ownerId, inquiryId);
        return inquiries.isEmpty() ? null : attachEvents(reader, inquiries).getFirst();
    }

    private void markReaderThroughLatestEvent(Reader reader, UUID inquiryId) {
        var incomingActor = reader.incomingActor;
        jdbc.update("""
                update company_inquiries set %s = greatest(%s, coalesce((
                    select max(id) from company_inquiry_events where inquiry_id = ? and actor_type = ?
                ), 0)) where id = ?
                """.formatted(reader.cursorColumn, reader.cursorColumn), inquiryId, incomingActor, inquiryId);
    }

    private List<CompanyInquiry> attachEvents(Reader reader, List<CompanyInquiry> inquiries) {
        if (inquiries.isEmpty()) return inquiries;
        var ids = inquiries.stream().map(CompanyInquiry::id).toList();
        var placeholders = String.join(",", java.util.Collections.nCopies(ids.size(), "?"));
        var events = jdbc.query("""
                select id, inquiry_id, actor_type, event_type, status, content, created_at, material_quote_id, material_name,
                    showcase_id, showcase_name, quote_revision, quote_payload::text, site_visit_payload::text
                from company_inquiry_events where inquiry_id in (%s) order by id
                """.formatted(placeholders), (rs, row) -> new EventRow(rs.getObject("inquiry_id", UUID.class),
                new InquiryEvent(rs.getLong("id"), rs.getString("actor_type"), rs.getString("event_type"),
                        rs.getString("status") == null ? null : InquiryStatus.valueOf(rs.getString("status")),
                        rs.getString("content"), instant(rs.getTimestamp("created_at")),
                        rs.getObject("material_quote_id", UUID.class), rs.getString("material_name"),
                        rs.getObject("showcase_id", UUID.class), rs.getString("showcase_name"),
                        rs.getObject("quote_revision", Integer.class), projectInquiries.readQuote(rs.getString("quote_payload")),
                        readSiteVisit(rs.getString("site_visit_payload")))), ids.toArray());
        var grouped = events.stream().collect(java.util.stream.Collectors.groupingBy(EventRow::inquiryId,
                java.util.stream.Collectors.mapping(EventRow::event, java.util.stream.Collectors.toList())));
        return inquiries.stream().map(item -> {
            var cursor = reader == Reader.CONSUMER ? item.consumerReadThrough() : item.companyReadThrough();
            var timeline = grouped.getOrDefault(item.id(), List.of());
            var unread = timeline.stream().anyMatch(event -> event.id() > cursor && reader.incomingActor.equals(event.actorType()));
            return new CompanyInquiry(item.id(), item.materialId(), item.materialName(), item.companyName(), item.contactName(),
                    item.contactInfo(), item.message(), item.status(), item.version(), item.createdAt(), item.updatedAt(),
                    item.consumerReadThrough(), item.companyReadThrough(), unread, timeline, item.projectInquiry());
        }).toList();
    }

    private void addEvent(UUID inquiryId, String actor, String type, InquiryStatus status, String content, Instant at) {
        jdbc.update("""
                insert into company_inquiry_events(inquiry_id, actor_type, event_type, status, content, created_at)
                values (?, ?, ?, ?, ?, ?)
                """, inquiryId, actor, type, status == null ? null : status.name(), content, Timestamp.from(at));
    }

    private static Instant instant(Timestamp timestamp) { return timestamp == null ? null : timestamp.toInstant(); }
    private static String clean(String value) { return value.trim(); }
    private static BusinessApiException notFound(String message) {
        return new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", message);
    }
    private record MaterialOwner(UUID companyId, String materialName) { }
    private record StyleTemplateRequest(UUID submissionId, CreateStyleTemplateInquiryRequest request) { }
    private record MaterialMessageRequest(UUID inquiryId, UUID materialId) { }
    private record ShowcaseMessageRequest(UUID inquiryId, ShowcaseType type, UUID subjectId) { }
}
