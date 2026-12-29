package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static com.decoration.saas.SaasRevenueDtos.ResellerTerritoryAssignment;

@Service
public class ResellerTerritoryReviewService {
    private static final int PAGE_SIZE = 20;
    private static final int MAX_PAGE = 10000;
    private static final String REVIEW_ROWS = """
            select t.*, r.code as reseller_code, r.name as reseller_name,
                conflict.id as conflict_id, conflict.name as conflict_name, conflict.code as conflict_code,
                conflict.effective_from as conflict_start, conflict.effective_until as conflict_end
            from reseller_territories t join reseller_partners r on r.id = t.reseller_id
            left join lateral (
                select other.id, p.name, p.code, other.effective_from, other.effective_until
                from reseller_territories other join reseller_partners p on p.id = other.reseller_id
                where other.id <> t.id and other.province_code = t.province_code
                    and ((t.city is null and other.city is null) or t.city_code = other.city_code)
                    and (t.effective_until is null or other.effective_from <= t.effective_until)
                    and (other.effective_until is null or t.effective_from <= other.effective_until)
                order by other.effective_from, other.id limit 1
            ) conflict on true
            """;

    private final JdbcTemplate jdbc;
    private final SaasRegionCatalog regions;
    private final SaasRevenueService revenue;
    private final AdminAuditLogService audit;

    public ResellerTerritoryReviewService(JdbcTemplate jdbc, SaasRegionCatalog regions, SaasRevenueService revenue,
                                          AdminAuditLogService audit) {
        this.jdbc = jdbc;
        this.regions = regions;
        this.revenue = revenue;
        this.audit = audit;
    }

    public ReviewPage pending(int page) {
        if (page < 1 || page > MAX_PAGE) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_PAGE", "请选择有效页码");
        }
        var items = jdbc.query(REVIEW_ROWS + """
                where t.province_code is null or (t.city is not null and t.city_code is null) or conflict.id is not null
                order by t.effective_from desc, t.id desc limit ? offset ?
                """, ResellerTerritoryReviewService::map, PAGE_SIZE + 1, (long) (page - 1) * PAGE_SIZE);
        return new ReviewPage(items.stream().limit(PAGE_SIZE).toList(), page < MAX_PAGE && items.size() > PAGE_SIZE);
    }

    @Transactional
    public ResellerTerritoryAssignment resolve(UUID territoryId, UUID actorId, ResolveRequest request) {
        var region = regions.requireTerritory(request.province(), request.city());
        var start = request.effectiveFrom();
        var end = request.effectiveUntil();
        var reason = request.reason().strip();
        if (!SaasRevenueService.validTerritoryDate(start) || (end != null && (!SaasRevenueService.validTerritoryDate(end) || end.isBefore(start)))
                || reason.isBlank() || reason.chars().anyMatch(Character::isISOControl)) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_TERRITORY_REVIEW", "请填写有效的合同日期和处理原因");
        }

        revenue.lockTerritorySchedule();
        revenue.requireUncontracted(territoryId);
        var item = jdbc.query(REVIEW_ROWS + "where t.id = ?", ResellerTerritoryReviewService::map, territoryId)
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "TERRITORY_NOT_FOUND", "代理辖区记录不存在"));
        if (end==null || !end.isBefore(LocalDate.now(SaasRevenueService.BUSINESS_ZONE))) {
            revenue.requireAssignablePartner(jdbc.queryForObject(
                    "select reseller_id from reseller_territories where id=?",UUID.class,territoryId));
        }
        if (!item.original().equals(request.original()) || (item.regionConfirmed() && item.conflict() == null)) {
            throw failure(HttpStatus.CONFLICT, "TERRITORY_REVIEW_STALE", "辖区记录已更新，请刷新清单后核对");
        }
        if ((region.city() == null) != item.receivesProvinceShare()) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_TERRITORY_REVIEW", "请选择与原合同代理级别相符的辖区");
        }

        var conflict = jdbc.query("""
                select t.id, p.name, p.code, t.effective_from, t.effective_until
                from reseller_territories t join reseller_partners p on p.id = t.reseller_id
                where t.id <> ? and t.province_code = saas_province_code(?)
                    and (case when cast(? as text) is null then t.city is null
                        else t.city_code = saas_city_code(t.province_code, ?) end)
                    and (cast(? as date) is null or t.effective_from <= ?)
                    and (t.effective_until is null or t.effective_until >= ?)
                order by t.effective_from, t.id limit 1
                """, (rs, row) -> new Conflict(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("code"),
                rs.getObject("effective_from", LocalDate.class), rs.getObject("effective_until", LocalDate.class)),
                territoryId, region.province(), region.city(), region.city(), end, end, start).stream().findFirst();
        if (conflict.isPresent()) {
            var match = conflict.get();
            throw new BusinessApiException(HttpStatus.CONFLICT, "REGION_TERRITORY_CONFLICT",
                    "合同有效期与 " + match.resellerName() + "（" + match.resellerCode() + "）"
                            + dateRange(match.effectiveFrom(), match.effectiveUntil()) + " 的辖区重叠",
                    match);
        }

        jdbc.update("""
                update reseller_territories set province = ?, city = ?, effective_from = ?, effective_until = ?
                where id = ?
                """, region.province(), region.city(), start, end, territoryId);
        var confirmed = new Contract(region.province(), region.city(), start, end);
        audit.record(actorId, "RESELLER_TERRITORY_REVIEW", "RESELLER_TERRITORY", territoryId,
                label(item.original()) + " → " + label(confirmed) + "。原因：" + reason);
        return new ResellerTerritoryAssignment(territoryId, region.province(), region.city(), item.receivesProvinceShare(),
                start, end, true);
    }

    private static ReviewItem map(ResultSet rs, int row) throws SQLException {
        var conflictId = rs.getObject("conflict_id", UUID.class);
        var city = rs.getString("city");
        var provinceCode = rs.getString("province_code");
        var cityCode = rs.getString("city_code");
        return new ReviewItem(rs.getObject("id", UUID.class), rs.getString("reseller_code"), rs.getString("reseller_name"),
                new Contract(rs.getString("province"), city, rs.getObject("effective_from", LocalDate.class),
                        rs.getObject("effective_until", LocalDate.class)),
                rs.getBoolean("receives_province_share"), provinceCode, cityCode,
                provinceCode != null && (city == null || cityCode != null),
                conflictId == null ? null : new Conflict(conflictId, rs.getString("conflict_name"), rs.getString("conflict_code"),
                        rs.getObject("conflict_start", LocalDate.class), rs.getObject("conflict_end", LocalDate.class)));
    }

    private static String label(Contract contract) {
        return contract.province() + (contract.city() == null ? "" : " / " + contract.city())
                + " " + dateRange(contract.effectiveFrom(), contract.effectiveUntil());
    }

    private static String dateRange(LocalDate from, LocalDate until) {
        return from + " 至 " + (until == null ? "长期" : until);
    }

    private static BusinessApiException failure(HttpStatus status, String code, String message) {
        return new BusinessApiException(status, code, message);
    }

    public record Contract(@NotBlank @Size(max = 40) String province, @Size(max = 60) String city,
                           @NotNull LocalDate effectiveFrom, LocalDate effectiveUntil) { }
    public record ResolveRequest(@Valid @NotNull Contract original, @NotBlank @Size(max = 40) String province,
                                 @Size(max = 60) String city, @NotNull LocalDate effectiveFrom,
                                 LocalDate effectiveUntil, @NotBlank @Size(max = 180) String reason) { }
    public record Conflict(UUID territoryId, String resellerName, String resellerCode,
                           LocalDate effectiveFrom, LocalDate effectiveUntil) { }
    public record ReviewItem(UUID id, String resellerCode, String resellerName, Contract original,
                             boolean receivesProvinceShare, String provinceCode, String cityCode,
                             boolean regionConfirmed, Conflict conflict) { }
    public record ReviewPage(List<ReviewItem> items, boolean hasNext) { }
}
