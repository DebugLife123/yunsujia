package com.decoration.design;

import com.decoration.shared.api.ApiResponse;
import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.validation.constraints.NotNull;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/ai-studio/sessions")
@PreAuthorize("hasRole('PERSONAL_USER')")
@ConditionalOnProperty(prefix = "app.ai-studio", name = "enabled", havingValue = "true")
public class AiStudioController {
    private final JdbcTemplate jdbc;
    private final ObjectMapper objectMapper;
    private final AiStudioGenerationJobs generationJobs;

    public AiStudioController(JdbcTemplate jdbc, ObjectMapper objectMapper, AiStudioGenerationJobs generationJobs) {
        this.jdbc = jdbc; this.objectMapper = objectMapper; this.generationJobs = generationJobs;
    }

    @GetMapping("/{sessionId}")
    public ApiResponse<JsonNode> get(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID sessionId) {
        return ApiResponse.success(storedSession(sessionId, ownerId(jwt), false));
    }

    @GetMapping
    public ApiResponse<List<JsonNode>> list(@AuthenticationPrincipal Jwt jwt) {
        UUID ownerId = ownerId(jwt);
        return ApiResponse.success(jdbc.query(
                "select payload_json from ai_studio_sessions where owner_id = ? order by updated_at desc, id",
                (rs, row) -> readJson(rs.getString("payload_json")), ownerId));
    }

    @PutMapping("/{sessionId}")
    @Transactional
    public ApiResponse<JsonNode> save(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID sessionId,
                                      @NotNull @RequestBody JsonNode payload) {
        if (!payload.isObject() || !sessionId.toString().equals(payload.path("id").asText())) {
            throw invalid("会话 ID 无效");
        }
        UUID ownerId = ownerId(jwt);
        Timestamp now = Timestamp.from(Instant.now());
        int inserted = jdbc.update("""
                insert into ai_studio_sessions(id, owner_id, payload_json, created_at, updated_at)
                values (?, ?, ?::jsonb, ?, ?)
                on conflict (id) do nothing
                """, sessionId, ownerId, payload.toString(), now, now);
        if (inserted == 1) return ApiResponse.success(payload);

        var saved = preserveGeneratedResults((ObjectNode) payload, storedSession(sessionId, ownerId, true));
        jdbc.update("update ai_studio_sessions set payload_json = ?::jsonb, updated_at = ? where id = ? and owner_id = ?",
                saved.toString(), now, sessionId, ownerId);
        return ApiResponse.success(saved);
    }

    @DeleteMapping("/{sessionId}")
    @Transactional
    public ApiResponse<Void> delete(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID sessionId) {
        generationJobs.refundBeforeDelete(ownerId(jwt), sessionId);
        int deleted = jdbc.update("delete from ai_studio_sessions where id = ? and owner_id = ?", sessionId, ownerId(jwt));
        if (deleted == 0) throw notFound();
        return ApiResponse.success(null);
    }

    private JsonNode storedSession(UUID sessionId, UUID ownerId, boolean lock) {
        return jdbc.query("select payload_json from ai_studio_sessions where id = ? and owner_id = ?"
                        + (lock ? " for update" : ""), (rs, row) -> readJson(rs.getString("payload_json")), sessionId, ownerId)
                .stream().findFirst().orElseThrow(AiStudioController::notFound);
    }

    private ObjectNode preserveGeneratedResults(ObjectNode payload, JsonNode stored) {
        JsonNode storedResults = stored.path("results");
        if (!storedResults.isArray() || storedResults.valueStream().noneMatch(result -> result.hasNonNull("generationJobId"))) {
            return payload;
        }
        Map<String, JsonNode> incoming = new LinkedHashMap<>();
        payload.path("results").forEach(result -> incoming.put(result.path("id").asText(), result));
        var results = objectMapper.createArrayNode();
        for (JsonNode previous : storedResults) {
            JsonNode requested = incoming.remove(previous.path("id").asText());
            if (previous instanceof ObjectNode generated && generated.hasNonNull("generationJobId")) {
                var updated = generated.deepCopy();
                if (requested != null) {
                    for (String field : List.of("favorite", "project", "projectId")) {
                        if (requested.has(field)) updated.set(field, requested.get(field));
                    }
                }
                results.add(updated);
            } else if (requested != null) {
                results.add(requested);
            }
        }
        incoming.values().forEach(results::add);
        payload.set("results", results);
        if (stored.path("date").asText().compareTo(payload.path("date").asText()) > 0) {
            payload.set("date", stored.get("date"));
        }
        return payload;
    }

    private static UUID ownerId(Jwt jwt) { return UUID.fromString(jwt.getSubject()); }

    private JsonNode readJson(String value) {
        try { return objectMapper.readTree(value); }
        catch (Exception exception) { throw new IllegalStateException("Stored AI studio session is invalid", exception); }
    }

    private static BusinessApiException invalid(String message) {
        return new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", message);
    }

    private static BusinessApiException notFound() {
        return new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "创作会话不存在");
    }
}
