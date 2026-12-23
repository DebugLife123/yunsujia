package com.decoration.business;

import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import java.util.regex.Pattern;

import static com.decoration.business.InquiryDtos.*;

@Service
public class ProjectInquiryData {
    private static final Pattern LOCAL_IMAGE = Pattern.compile(
            "/(?:ai-studio/examples/[a-zA-Z0-9_-]+\\.(?:webp|png|jpg)|api/v1/ai-studio/templates/images/[a-fA-F0-9-]{36})");
    private static final Pattern INLINE_IMAGE = Pattern.compile("data:image/(?:png|jpeg|webp|gif);base64,[a-zA-Z0-9+/=]+");

    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final PublicCompanyService companies;

    public ProjectInquiryData(JdbcTemplate jdbc, ObjectMapper mapper, PublicCompanyService companies) {
        this.jdbc = jdbc;
        this.mapper = mapper;
        this.companies = companies;
    }

    ProjectInquiryPreview preview(UUID ownerId, UUID projectId, UUID companyId, UUID versionId, UUID budgetId) {
        var project = project(ownerId, projectId);
        JsonNode version = null;
        int versionNumber = 0;
        for (var item : project.path("versions")) {
            versionNumber++;
            if (versionId.toString().equalsIgnoreCase(item.path("id").asText())) {
                version = item;
                break;
            }
        }
        if (version == null) throw notFound("所选方案版本不属于此项目或已移除");

        var budgets = jdbc.query("""
                select result_json->>'styleName' as style_name, total_low, total_high, data_quality, created_at
                from project_budget_estimates where owner_id = ? and project_id = ? and id = ?
                """, (rs, row) -> new ProjectBudgetSummary(rs.getString("style_name"), rs.getBigDecimal("total_low"),
                rs.getBigDecimal("total_high"), rs.getString("data_quality"), rs.getTimestamp("created_at").toInstant()),
                ownerId, projectId, budgetId);
        if (budgets.isEmpty()) throw notFound("所选预算快照不属于此项目或已移除");

        var company = companies.requireInquiryCompany(companyId);
        var versionName = text(version, "name");
        if (versionName.isBlank()) versionName = "photo".equals(text(version, "mode")) ? "现场效果图" : "全屋方案";
        var cover = shareableImage(text(version, "coverImageUrl"));
        var area = project.path("area");
        var snapshot = new ProjectInquirySnapshot(text(project, "name"), text(project, "spaceType"), text(version, "style"),
                area.isNumber() ? area.decimalValue() : null, versionNumber, versionName, cover, budgets.getFirst());
        return new ProjectInquiryPreview(company, snapshot,
                fingerprint(List.of(projectId, versionId, budgetId, company, snapshot)));
    }

    List<ProjectInquiryLink> links(UUID ownerId, UUID projectId) {
        project(ownerId, projectId);
        return jdbc.query("""
                select i.id, coalesce(p.name, c.name) company_name, i.status, i.created_at,
                       visit.payload->>'status' visit_status,
                       (visit.payload->>'scheduledAt')::timestamp visit_at
                from company_inquiries i join auth_companies c on c.id = i.company_id
                left join company_profiles p on p.company_id = c.id
                left join lateral (
                    select site_visit_payload as payload from company_inquiry_events
                    where inquiry_id = i.id and event_type = 'SITE_VISIT'
                    order by id desc limit 1
                ) visit on true
                where i.consumer_id = ? and i.project_id = ?
                order by i.created_at desc, i.id
                """, (rs, row) -> {
            var visitStatus = rs.getString("visit_status");
            return new ProjectInquiryLink(rs.getObject("id", UUID.class), rs.getString("company_name"),
                    InquiryStatus.valueOf(rs.getString("status")), rs.getTimestamp("created_at").toInstant(),
                    visitStatus == null ? null : SiteVisitStatus.valueOf(visitStatus),
                    rs.getObject("visit_at", LocalDateTime.class));
        }, ownerId, projectId);
    }

    List<ProjectCompanyQuote> latestQuotes(UUID ownerId, UUID projectId) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from workspace_project_aggregates where company_id = ? and project_id = ?)
                """, Boolean.class, ownerId, projectId))) {
            throw notFound("项目不存在或不属于当前账号");
        }
        return jdbc.query("""
                select latest.company_id, coalesce(p.name, c.name) as company_name, latest.inquiry_id,
                       latest.quote_revision, latest.created_at, latest.quote_payload::text as quote_payload
                from (
                    select distinct on (i.company_id) i.company_id, i.id as inquiry_id,
                           q.id as event_id, q.quote_revision, q.created_at, q.quote_payload
                    from company_inquiries i
                    join lateral (
                        select id, quote_revision, created_at, quote_payload
                        from company_inquiry_events
                        where inquiry_id = i.id and quote_revision is not null
                        order by quote_revision desc limit 1
                    ) q on true
                    where i.consumer_id = ? and i.project_id = ?
                    order by i.company_id, q.created_at desc, q.id desc
                ) latest
                join auth_companies c on c.id = latest.company_id
                left join company_profiles p on p.company_id = c.id
                order by latest.created_at desc, latest.event_id desc
                """, (rs, row) -> new ProjectCompanyQuote(rs.getObject("company_id", UUID.class),
                rs.getString("company_name"), rs.getObject("inquiry_id", UUID.class), rs.getInt("quote_revision"),
                rs.getTimestamp("created_at").toInstant(), readQuote(rs.getString("quote_payload"))), ownerId, projectId);
    }

    ProjectQuote readQuote(String payload) {
        if (payload == null) return null;
        try {
            return mapper.readValue(payload, ProjectQuote.class);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to read project quote", exception);
        }
    }

    String serialize(ProjectInquirySnapshot snapshot) {
        try {
            return mapper.writeValueAsString(snapshot);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to serialize project inquiry snapshot", exception);
        }
    }

    ProjectInquirySnapshot deserialize(String value) {
        try {
            return mapper.readValue(value, ProjectInquirySnapshot.class);
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to read project inquiry snapshot", exception);
        }
    }

    private JsonNode project(UUID ownerId, UUID projectId) {
        var rows = jdbc.queryForList("""
                select project_json::text from workspace_project_aggregates where company_id = ? and project_id = ?
                """, String.class, ownerId, projectId);
        if (rows.isEmpty()) throw notFound("项目不存在或不属于当前账号");
        try {
            return mapper.readTree(rows.getFirst());
        } catch (JsonProcessingException exception) {
            throw new IllegalStateException("Unable to read project data", exception);
        }
    }

    private String fingerprint(Object value) {
        try {
            var hash = MessageDigest.getInstance("SHA-256").digest(mapper.writeValueAsBytes(value));
            return HexFormat.of().formatHex(hash);
        } catch (JsonProcessingException | NoSuchAlgorithmException exception) {
            throw new IllegalStateException("Unable to validate the project inquiry preview", exception);
        }
    }

    private static String text(JsonNode node, String key) {
        return node.path(key).isTextual() ? node.path(key).textValue().trim() : "";
    }

    private static String shareableImage(String value) {
        if (LOCAL_IMAGE.matcher(value).matches()) return value;
        if (value.length() <= 15_000_000 && INLINE_IMAGE.matcher(value).matches()) return value;
        if (value.length() <= 4096) {
            try {
                var uri = java.net.URI.create(value);
                if (("https".equalsIgnoreCase(uri.getScheme()) || "http".equalsIgnoreCase(uri.getScheme()))
                        && uri.getHost() != null && uri.getUserInfo() == null) return value;
            } catch (IllegalArgumentException ignored) { }
        }
        return null;
    }

    private static BusinessApiException notFound(String message) {
        return new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", message);
    }
}
