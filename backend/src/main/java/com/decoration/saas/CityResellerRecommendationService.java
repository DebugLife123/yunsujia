package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import jakarta.validation.constraints.Email;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static com.decoration.saas.ResellerDtos.TerritoryLevel.CITY;

@Service
public class CityResellerRecommendationService {
    private static final int PAGE_SIZE = 20;
    private static final String RECOMMENDATIONS = """
            select r.*, p.name as recommender_name
            from saas_city_reseller_recommendations r
            join reseller_partners p on p.id = r.recommender_id
            """;

    private final JdbcTemplate jdbc;
    private final SaasRevenueService revenue;
    private final SaasRegionCatalog regions;
    private final ResellerService resellers;
    private final AdminAuditLogService audit;

    public CityResellerRecommendationService(JdbcTemplate jdbc, SaasRevenueService revenue,
                                            ResellerService resellers, AdminAuditLogService audit, SaasRegionCatalog regions) {
        this.jdbc = jdbc;
        this.revenue = revenue;
        this.regions = regions;
        this.resellers = resellers;
        this.audit = audit;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PortalPage own(UUID userId, int page) {
        var reseller = revenue.activeResellerId(userId);
        var provinces = provinces(reseller);
        return new PortalPage(provinces.stream().map(AllowedProvince::name).toList(),
                page(page, "where r.recommender_id = ?", reseller), provinces.stream().map(AllowedProvince::code).toList());
    }

    @Transactional
    public Recommendation submit(UUID userId, UUID requestKey, SubmitRequest request) {
        jdbc.execute("lock table reseller_territories in share mode");
        var reseller = jdbc.query("""
                select id from reseller_partners where owner_user_id = ? and status = 'ACTIVE' for share
                """, (rs, row) -> rs.getObject(1, UUID.class), userId).stream().findFirst()
                .orElseThrow(() -> failure(HttpStatus.FORBIDDEN, "RESELLER_NOT_ACTIVE", "当前代理账号不可提交推荐"));
        var region = regions.requireRegion(request.province(), request.city());
        var province = region.province();
        var city = region.city();
        var candidate = request.candidateName().strip();
        var contact = request.contactName().strip();
        var contactInfo = request.contactInfo().strip();
        var note = optionalNote(request.note());
        var existing = byRequestKey(reseller, requestKey);
        if (existing == null) {
            var provinceCode = jdbc.queryForObject("select saas_province_code(?)", String.class, province);
            if (provinces(reseller).stream().noneMatch(allowed -> allowed.code().equals(provinceCode))) {
                throw failure(HttpStatus.FORBIDDEN, "PROVINCIAL_SCOPE_REQUIRED", "仅可推荐当前省级辖区内的市级代理");
            }
            jdbc.update("""
                    insert into saas_city_reseller_recommendations
                        (recommender_id, request_key, province, city, candidate_name, contact_name, contact_info, note)
                    values (?, ?, ?, ?, ?, ?, ?, ?) on conflict (recommender_id, request_key) do nothing
                    """, reseller, requestKey, province, city, candidate, contact, contactInfo, note);
            existing = byRequestKey(reseller, requestKey);
        }
        if (!region.equals(regions.find(existing.province(), existing.city())) || !existing.candidateName().equals(candidate)
                || !existing.contactName().equals(contact) || !existing.contactInfo().equals(contactInfo)
                || !java.util.Objects.equals(existing.note(), note)) {
            throw failure(HttpStatus.CONFLICT, "RECOMMENDATION_REQUEST_REUSED", "这次推荐已提交，请刷新记录后重试");
        }
        return existing;
    }

    public Page adminList(Status status, int page) {
        return status == null ? page(page, "") : page(page, "where r.status = ?", status.name());
    }

    @Transactional
    public Recommendation review(UUID actor, UUID id, ReviewRequest request) {
        var recommendation = requireForUpdate(id);
        requireHeadquarters(actor);
        if (recommendation.status() != Status.PENDING) {
            throw failure(HttpStatus.CONFLICT, "RECOMMENDATION_ALREADY_REVIEWED", "这条推荐已审核，请刷新列表");
        }
        var note = optionalNote(request.note());
        if (request.decision() == Decision.REJECT && note == null) {
            throw failure(HttpStatus.BAD_REQUEST, "RECOMMENDATION_REJECTION_REASON_REQUIRED", "请填写驳回原因");
        }
        var status = request.decision() == Decision.APPROVE ? Status.APPROVED : Status.REJECTED;
        jdbc.update("""
                update saas_city_reseller_recommendations
                    set status = ?, reviewed_by = ?, reviewed_at = statement_timestamp(), review_note = ?
                where id = ?
                """, status.name(), actor, note, id);
        audit.record(actor, "CITY_RESELLER_RECOMMENDATION_REVIEW", "RESELLER_RECOMMENDATION", id,
                status == Status.APPROVED ? "通过市级代理推荐" : "驳回市级代理推荐");
        return requireForUpdate(id);
    }

    @Transactional
    public Recommendation activate(UUID actor, UUID id, ActivateRequest request) {
        var recommendation = requireForUpdate(id);
        requireHeadquarters(actor);
        if (recommendation.status() != Status.APPROVED) {
            throw failure(HttpStatus.CONFLICT, "RECOMMENDATION_NOT_APPROVED", "请先审核通过，已开通的推荐请到代理管理查看");
        }
        var territory = new ResellerDtos.InitialTerritory(CITY, recommendation.province(), recommendation.city(),
                request.effectiveFrom(), request.provinceConfirmation());
        var reseller = resellers.create(actor, new ResellerDtos.CreateResellerRequest(request.code(),
                recommendation.candidateName(), recommendation.contactName(), recommendation.contactInfo(),
                request.loginEmail(), request.initialPassword(), territory));
        jdbc.update("""
                update saas_city_reseller_recommendations set status = 'ACTIVATED', activated_reseller_id = ?,
                    activated_at = statement_timestamp() where id = ?
                """, reseller.id(), id);
        audit.record(actor, "CITY_RESELLER_RECOMMENDATION_ACTIVATE", "RESELLER_RECOMMENDATION", id,
                "开通市级代理 " + reseller.code());
        return requireForUpdate(id);
    }

    private void requireHeadquarters(UUID actor) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from auth_users where id=? and role='PLATFORM_ADMIN' and account_status='ACTIVE')
                """, Boolean.class, actor)))
            throw failure(HttpStatus.FORBIDDEN, "HEADQUARTERS_REQUIRED", "仅总部可审核和开通市级代理");
    }

    private List<AllowedProvince> provinces(UUID reseller) {
        var today = LocalDate.now(SaasRevenueService.BUSINESS_ZONE);
        return jdbc.query("""
                select distinct p.code, p.short_name from reseller_territories t join saas_regions p on p.code = t.province_code
                where t.reseller_id = ? and t.receives_province_share and t.effective_from <= ?
                    and (t.effective_until is null or t.effective_until >= ?)
                order by p.code
                """, (rs, row) -> new AllowedProvince(rs.getString("code"), rs.getString("short_name")),
                reseller, today, today);
    }

    private Page page(int page, String filter, Object... args) {
        if (page < 1 || page > 10000) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_PAGE", "请选择有效页码");
        }
        var params = new java.util.ArrayList<>(java.util.Arrays.asList(args));
        params.add(PAGE_SIZE + 1);
        params.add((long) (page - 1) * PAGE_SIZE);
        var items = jdbc.query(RECOMMENDATIONS + filter + " order by r.submitted_at desc, r.id desc limit ? offset ?",
                CityResellerRecommendationService::map, params.toArray());
        return new Page(items.stream().limit(PAGE_SIZE).toList(), page < 10000 && items.size() > PAGE_SIZE);
    }

    private Recommendation byRequestKey(UUID reseller, UUID requestKey) {
        return jdbc.query(RECOMMENDATIONS + "where r.recommender_id = ? and r.request_key = ?",
                CityResellerRecommendationService::map, reseller, requestKey).stream().findFirst().orElse(null);
    }

    private Recommendation requireForUpdate(UUID id) {
        return jdbc.query(RECOMMENDATIONS + "where r.id = ? for update of r",
                CityResellerRecommendationService::map, id).stream().findFirst()
                .orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "RECOMMENDATION_NOT_FOUND", "市级代理推荐不存在"));
    }

    private static Recommendation map(ResultSet rs, int row) throws SQLException {
        var reviewedAt = rs.getTimestamp("reviewed_at");
        var activatedAt = rs.getTimestamp("activated_at");
        return new Recommendation(rs.getObject("id", UUID.class), rs.getString("recommender_name"),
                rs.getString("province"), rs.getString("city"), rs.getString("candidate_name"), rs.getString("contact_name"),
                rs.getString("contact_info"), rs.getString("note"), Status.valueOf(rs.getString("status")),
                rs.getTimestamp("submitted_at").toInstant(), reviewedAt == null ? null : reviewedAt.toInstant(),
                rs.getString("review_note"), rs.getObject("activated_reseller_id", UUID.class),
                activatedAt == null ? null : activatedAt.toInstant());
    }

    private static String optionalNote(String note) {
        return note == null || note.isBlank() ? null : note.strip();
    }

    private static BusinessApiException failure(HttpStatus status, String code, String message) {
        return new BusinessApiException(status, code, message);
    }

    public enum Status { PENDING, APPROVED, REJECTED, ACTIVATED }
    public enum Decision { APPROVE, REJECT }

    public record SubmitRequest(@NotBlank @Size(max = 40) String province, @NotBlank @Size(max = 60) String city,
                                @NotBlank @Size(max = 160) String candidateName, @NotBlank @Size(max = 120) String contactName,
                                @NotBlank @Size(max = 200) String contactInfo, @Size(max = 1000) String note) { }

    public record ReviewRequest(@NotNull Decision decision, @Size(max = 500) String note) { }

    public record ActivateRequest(@NotBlank @Size(max = 64) String code, @NotBlank @Email @Size(max = 320) String loginEmail,
                                  @NotBlank @Size(min = 8, max = 72) String initialPassword, @NotNull LocalDate effectiveFrom,
                                  SaasRevenueDtos.ProvinceAffiliationConfirmation provinceConfirmation) { }

    public record Recommendation(UUID id, String recommenderName, String province, String city, String candidateName,
                                 String contactName, String contactInfo, String note, Status status, Instant submittedAt,
                                 Instant reviewedAt, String reviewNote, UUID activatedResellerId, Instant activatedAt) { }

    public record Page(List<Recommendation> items, boolean hasNext) { }
    private record AllowedProvince(String code, String name) { }

    public record PortalPage(List<String> provinces, Page recommendations, List<String> provinceCodes) { }
}
