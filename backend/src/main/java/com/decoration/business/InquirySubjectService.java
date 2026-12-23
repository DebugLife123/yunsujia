package com.decoration.business;

import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

@Service
public class InquirySubjectService {
    public record Image(UUID id, String path) { }
    public record ProjectBudgetLink(UUID projectId, UUID budgetId) { }
    public record Subject(String type, UUID id, String title, boolean available, String unavailableReason,
                          String companyName, String specification, String brand, String unit, BigDecimal price,
                          String region, LocalDate validUntil, String style, BigDecimal area, String description,
                          List<Image> images, BigDecimal budget, InquiryDtos.ProjectInquirySnapshot projectSnapshot,
                          ProjectBudgetLink projectBudgetLink) {
        public Subject(String type, UUID id, String title, boolean available, String unavailableReason,
                       String companyName, String specification, String brand, String unit, BigDecimal price,
                       String region, LocalDate validUntil, String style, BigDecimal area, String description,
                       List<Image> images, BigDecimal budget) {
            this(type, id, title, available, unavailableReason, companyName, specification, brand, unit, price,
                    region, validUntil, style, area, description, images, budget, null, null);
        }
    }
    private record Origin(UUID companyId, UUID materialId, UUID templateId, String title, String companyName) { }
    private static final String COMPANY_VISIBLE = """
            c.is_demo = false
            and exists (select 1 from company_certifications cert where cert.company_id = c.id and cert.status = 'APPROVED')
            and not exists (select 1 from auth_users a where a.company_id = c.id and a.role = 'COMPANY_ADMIN' and a.account_status <> 'ACTIVE')
            """;
    private final JdbcTemplate jdbc;

    private final ProjectInquiryData projectInquiries;

    public InquirySubjectService(JdbcTemplate jdbc, ProjectInquiryData projectInquiries) {
        this.jdbc = jdbc;
        this.projectInquiries = projectInquiries;
    }

    @Transactional(readOnly = true)
    public Subject load(InquiryService.Reader reader, UUID ownerId, UUID inquiryId) {
        var origins = jdbc.query("""
                select i.company_id, i.material_quote_id, i.style_submission_id, i.material_name,
                       coalesce(p.name, c.name) company_name, i.project_id,
                       (i.project_snapshot - 'budgetId')::text as project_snapshot,
                       (i.project_snapshot->>'budgetId')::uuid as budget_id
                from company_inquiries i join auth_companies c on c.id = i.company_id
                left join company_profiles p on p.company_id = c.id
                where i.%s = ? and i.id = ?
                """.formatted(reader.ownerColumn), (rs, row) -> new InquiryOrigin(
                new Origin(rs.getObject("company_id", UUID.class), rs.getObject("material_quote_id", UUID.class),
                        rs.getObject("style_submission_id", UUID.class), rs.getString("material_name"), rs.getString("company_name")),
                rs.getString("project_snapshot"), rs.getObject("project_id", UUID.class),
                rs.getObject("budget_id", UUID.class)), ownerId, inquiryId);
        if (origins.isEmpty()) throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "咨询记录不存在");
        var source = origins.getFirst();
        var origin = source.origin();
        if (source.projectSnapshot() != null) {
            var snapshot = projectInquiries.deserialize(source.projectSnapshot());
            var budgetLink = reader == InquiryService.Reader.CONSUMER
                    ? projectBudgetLink(ownerId, source, snapshot.budget()) : null;
            return new Subject("PROJECT_INQUIRY", inquiryId, snapshot.projectName(), true, null, origin.companyName(),
                    null, null, null, null, null, null, snapshot.style(), snapshot.area(), null, List.of(), null,
                    snapshot, budgetLink);
        }
        if (origin.templateId() != null) return template(origin);
        if (origin.materialId() != null) return material(origin);
        var legacyTemplate = origin.title().startsWith("风格模板：");
        return unavailable(origin, legacyTemplate ? "STYLE_TEMPLATE" : "MATERIAL", null,
                legacyTemplate ? "历史咨询未关联原模板" : "原材料已删除");
    }

    @Transactional(readOnly = true)
    public Subject loadMessage(InquiryService.Reader reader, UUID ownerId, UUID inquiryId, long eventId) {
        var rows = jdbc.query("""
                select i.company_id, e.event_type, e.material_quote_id, e.showcase_id,
                    coalesce(e.showcase_name,e.material_name) title, coalesce(p.name, c.name) company_name
                from company_inquiries i join company_inquiry_events e on e.inquiry_id=i.id
                join auth_companies c on c.id=i.company_id left join company_profiles p on p.company_id=c.id
                where i.%s=? and i.id=? and e.id=? and e.event_type in ('MATERIAL','CASE','STYLE_TEMPLATE')
                """.formatted(reader.ownerColumn), (rs, row) -> new MessageSource(rs.getString("event_type"),
                rs.getObject("company_id", UUID.class), rs.getObject("material_quote_id", UUID.class),
                rs.getObject("showcase_id", UUID.class), rs.getString("title"), rs.getString("company_name")),
                ownerId, inquiryId, eventId);
        if (rows.isEmpty()) throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "推荐消息不存在");
        var source = rows.getFirst();
        return switch (source.type()) {
            case "CASE" -> caseSubject(source.companyId(), source.subjectId(), source.title(), source.companyName());
            case "STYLE_TEMPLATE" -> template(new Origin(source.companyId(), null, source.subjectId(), source.title(), source.companyName()));
            default -> material(new Origin(source.companyId(), source.materialId(), null, source.title(), source.companyName()));
        };
    }

    private ProjectBudgetLink projectBudgetLink(UUID ownerId, InquiryOrigin source, InquiryDtos.ProjectBudgetSummary summary) {
        if (source.budgetId() != null) return new ProjectBudgetLink(source.projectId(), source.budgetId());
        if (summary == null || summary.createdAt() == null) return null;

        // Older inquiries stored the summary only. Link it when exactly one saved budget matches.
        var matches = jdbc.query("""
                select id from project_budget_estimates
                where owner_id = ? and project_id = ? and created_at = ?
                    and total_low = ? and total_high = ? and data_quality = ?
                    and (result_json->>'styleName') is not distinct from cast(? as text)
                limit 2
                """, (rs, row) -> rs.getObject("id", UUID.class), ownerId, source.projectId(),
                Timestamp.from(summary.createdAt()), summary.totalLow(), summary.totalHigh(),
                summary.dataQuality(), summary.styleName());
        return matches.size() == 1 ? new ProjectBudgetLink(source.projectId(), matches.getFirst()) : null;
    }

    private record InquiryOrigin(Origin origin, String projectSnapshot, UUID projectId, UUID budgetId) { }

    private record MessageSource(String type, UUID companyId, UUID materialId, UUID subjectId, String title, String companyName) { }

    public Subject materialForSending(UUID companyId, UUID materialId) {
        return material(new Origin(companyId, materialId, null, "材料", ""));
    }

    @Transactional(readOnly = true)
    public List<Subject> shareableMaterials(UUID companyId, String query) {
        var pattern = "%" + (query == null ? "" : query.trim().toLowerCase()).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
        return jdbc.query("""
                select m.*, coalesce(p.name,c.name) company_name,
                  (select mi.image_id from material_quote_images mi where mi.quote_id=m.id order by mi.position limit 1) cover_id
                from material_quotes m join auth_companies c on c.id=m.company_id
                left join company_profiles p on p.company_id=c.id
                where m.company_id=? and m.admin_hidden=false and m.review_status='APPROVED'
                  and m.valid_until>=current_date and (lower(m.name) like ? or lower(m.specification) like ?) and
                """ + COMPANY_VISIBLE + " order by m.updated_at desc, m.id limit 100", (rs, row) -> {
            var id = rs.getObject("id", UUID.class);
            var imageId = rs.getObject("cover_id", UUID.class);
            return new Subject("MATERIAL", id, rs.getString("name"), true, null, rs.getString("company_name"),
                    rs.getString("specification"), rs.getString("brand"), rs.getString("unit"), rs.getBigDecimal("price"),
                    rs.getString("region"), rs.getObject("valid_until", LocalDate.class), null, null, null,
                    imageId == null ? List.of() : List.of(new Image(imageId, "/api/v1/business/assets/public/materials/" + id + "/images/" + imageId)), null);
        }, companyId, pattern, pattern);
    }

    public Subject showcaseForSending(UUID companyId, InquiryDtos.ShowcaseType type, UUID id) {
        return type == InquiryDtos.ShowcaseType.CASE ? caseSubject(companyId, id, "案例", "")
                : template(new Origin(companyId, null, id, "风格模板", ""));
    }

    @Transactional(readOnly = true)
    public List<Subject> shareableShowcases(UUID companyId, InquiryDtos.ShowcaseType type, String query) {
        var pattern = "%" + (query == null ? "" : query.trim().toLowerCase(java.util.Locale.ROOT))
                .replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_") + "%";
        if (type == InquiryDtos.ShowcaseType.CASE) {
            return jdbc.query("""
                    select s.*, coalesce(p.name,c.name) company_name, p.city, coalesce(d.style_name,s.style) display_style,
                      (select a.id from business_case_files f join business_assets a
                       on a.id=f.file_id and a.company_id=f.company_id where f.case_id=s.id
                       and (a.media_type like 'image/%' or lower(a.file_name) like '%.bmp') order by f.position limit 1) cover_id
                    from business_cases s join auth_companies c on c.id=s.company_id
                    left join company_profiles p on p.company_id=c.id
                    left join design_style_prompts d on d.style_key=s.style
                    where s.company_id=? and s.status='published'
                      and (lower(s.title) like ? or lower(coalesce(d.style_name,s.style,'')) like ?) and
                    """ + COMPANY_VISIBLE + " order by s.updated_at desc,s.id limit 100", (rs,row) -> {
                var id = rs.getObject("id",UUID.class);
                var cover = rs.getObject("cover_id",UUID.class);
                return new Subject("CASE",id,rs.getString("title"),true,null,rs.getString("company_name"),
                        null,null,null,null,rs.getString("city"),null,rs.getString("display_style"),rs.getBigDecimal("area"),
                        null,cover == null ? List.of() : List.of(caseImage(id,cover)),rs.getBigDecimal("budget"));
            },companyId,pattern,pattern);
        }
        return jdbc.query("""
                select s.*, coalesce(p.name,c.name) company_name, coalesce(d.style_name,s.style) display_style,
                  (select i.id from inspiration_submission_images i where i.submission_id=s.id order by i.position limit 1) cover_id
                from inspiration_submissions s join auth_companies c on c.id=s.company_id
                join auth_users u on u.id=s.owner_id left join company_profiles p on p.company_id=c.id
                left join design_style_prompts d on d.style_key=s.style
                where s.company_id=? and s.submitter_type='BUSINESS' and s.status='APPROVED' and u.account_status='ACTIVE'
                  and (lower(s.title) like ? or lower(coalesce(d.style_name,s.style)) like ?) and
                """ + COMPANY_VISIBLE + " order by s.updated_at desc,s.id limit 100", (rs,row) -> {
            var id = rs.getObject("id",UUID.class);
            var cover = rs.getObject("cover_id",UUID.class);
            return new Subject("STYLE_TEMPLATE",id,rs.getString("title"),true,null,rs.getString("company_name"),
                    null,null,null,null,null,null,rs.getString("display_style"),rs.getBigDecimal("area"),rs.getString("description"),
                    cover == null ? List.of() : List.of(new Image(cover,"/api/v1/inspiration/submissions/" + id + "/images/" + cover)),null);
        },companyId,pattern,pattern);
    }

    private Subject caseSubject(UUID companyId, UUID id, String title, String companyName) {
        var rows = jdbc.query("""
                select s.*, p.city, coalesce(p.name,c.name) company_name, coalesce(d.style_name,s.style) display_style
                from business_cases s join auth_companies c on c.id=s.company_id
                left join company_profiles p on p.company_id=c.id left join design_style_prompts d on d.style_key=s.style
                where s.id=? and s.company_id=? and s.status='published' and
                """ + COMPANY_VISIBLE, (rs,row) -> new Subject("CASE",id,rs.getString("title"),true,null,rs.getString("company_name"),
                null,null,null,null,rs.getString("city"),null,rs.getString("display_style"),rs.getBigDecimal("area"),null,List.of(),
                rs.getBigDecimal("budget")), id,companyId);
        if (rows.isEmpty()) return unavailable(new Origin(companyId,null,null,title,companyName),"CASE",id,"案例已下架或暂不可查看");
        var images = jdbc.query("""
                select a.id from business_case_files f join business_assets a on a.id=f.file_id and a.company_id=f.company_id
                where f.case_id=? and f.company_id=? and (a.media_type like 'image/%' or lower(a.file_name) like '%.bmp')
                order by f.position
                """, (rs,row) -> caseImage(id,rs.getObject("id",UUID.class)),id,companyId);
        return withImages(rows.getFirst(),images);
    }

    private static Image caseImage(UUID caseId, UUID imageId) {
        return new Image(imageId,"/api/v1/business/assets/public/cases/" + caseId + "/images/" + imageId);
    }

    private Subject material(Origin origin) {
        var rows = jdbc.query("""
                select m.* from material_quotes m join auth_companies c on c.id = m.company_id
                where m.id = ? and m.company_id = ? and m.admin_hidden = false
                  and m.review_status = 'APPROVED' and m.valid_until >= current_date and
                """ + COMPANY_VISIBLE, (rs, row) -> new Subject("MATERIAL", origin.materialId(), rs.getString("name"),
                true, null, origin.companyName(), rs.getString("specification"), rs.getString("brand"),
                rs.getString("unit"), rs.getBigDecimal("price"), rs.getString("region"), rs.getObject("valid_until", LocalDate.class),
                null, null, null, List.of(), null), origin.materialId(), origin.companyId());
        if (rows.isEmpty()) return unavailable(origin, "MATERIAL", origin.materialId(), "材料已下架、报价过期或暂不可查看");
        var subject = rows.getFirst();
        var images = jdbc.query("""
                select mi.image_id from material_quote_images mi join business_assets a
                on a.company_id = mi.company_id and a.id = mi.image_id
                where mi.company_id = ? and mi.quote_id = ?
                  and (a.media_type like 'image/%' or lower(a.file_name) like '%.bmp') order by mi.position
                """, (rs, row) -> {
            var id = rs.getObject(1, UUID.class);
            return new Image(id, "/api/v1/business/assets/public/materials/" + subject.id() + "/images/" + id);
        }, origin.companyId(), origin.materialId());
        return withImages(subject, images);
    }

    private Subject template(Origin origin) {
        var rows = jdbc.query("""
                select s.*, coalesce(d.style_name, s.style) as display_style from inspiration_submissions s join auth_companies c on c.id = s.company_id
                join auth_users u on u.id = s.owner_id
                left join design_style_prompts d on d.style_key = s.style
                where s.id = ? and s.company_id = ? and s.submitter_type = 'BUSINESS'
                  and s.status = 'APPROVED' and u.account_status = 'ACTIVE' and
                """ + COMPANY_VISIBLE, (rs, row) -> new Subject("STYLE_TEMPLATE", origin.templateId(), rs.getString("title"),
                true, null, origin.companyName(), null, null, null, null, null, null,
                rs.getString("display_style"), rs.getBigDecimal("area"), rs.getString("description"), List.of(), null),
                origin.templateId(), origin.companyId());
        if (rows.isEmpty()) return unavailable(origin, "STYLE_TEMPLATE", origin.templateId(), "风格模板已下架或暂不可查看");
        var subject = rows.getFirst();
        var images = jdbc.query("select id from inspiration_submission_images where submission_id = ? order by position",
                (rs, row) -> { var id = rs.getObject(1, UUID.class);
                    return new Image(id, "/api/v1/inspiration/submissions/" + subject.id() + "/images/" + id); }, subject.id());
        return withImages(subject, images);
    }

    private static Subject unavailable(Origin origin, String type, UUID id, String reason) {
        return new Subject(type, id, origin.title(), false, reason, origin.companyName(), null, null, null,
                null, null, null, null, null, null, List.of(), null);
    }

    private static Subject withImages(Subject item, List<Image> images) {
        return new Subject(item.type(), item.id(), item.title(), item.available(), null, item.companyName(),
                item.specification(), item.brand(), item.unit(), item.price(), item.region(), item.validUntil(),
                item.style(), item.area(), item.description(), images, item.budget());
    }
}
