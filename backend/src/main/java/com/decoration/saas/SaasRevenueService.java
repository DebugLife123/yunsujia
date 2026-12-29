package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.UUID;

import static com.decoration.saas.SaasRevenueDtos.*;

@Service
public class SaasRevenueService {
    static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Shanghai");
    private static final int PAGE_SIZE = 20;
    private static final String POLICY_COLUMNS = """
            id, version, status, province_only_rate, province_with_city_rate, city_rate,
            decision_status, decision_note, created_at, updated_at, activated_at
            """;
    private static final String RESELLER_EVENTS = """
            with shares as (
                select order_id, province, city, province_rate, 0 as city_rate, province_share_cents as share
                from saas_order_revenue_shares where province_reseller_id = ?
                union all
                select order_id, province, city, 0, city_rate, city_share_cents
                from saas_order_revenue_shares where city_reseller_id = ?
                union all
                select order_id, province, city, province_rate, 0, province_share_cents
                from credit_recharge_revenue_shares where province_reseller_id = ?
                union all
                select order_id, province, city, 0, city_rate, city_share_cents
                from credit_recharge_revenue_shares where city_reseller_id = ?
            ), partner_orders as (
                select order_id, province, city, sum(province_rate) as province_rate, sum(city_rate) as city_rate,
                       sum(share) as share
                from shares group by order_id, province, city
            ), partner_events as (
                select e.*, p.province, p.city, p.province_rate, p.city_rate,
                       case when e.kind = 'REFUND' then 0 else p.share end as share
                from partner_orders p join saas_order_revenue_events e on e.order_id = p.order_id
                where e.entry_on >= ? and e.entry_on < ?
            )
            """;

    private final JdbcTemplate jdbc;
    private final AdminAuditLogService audit;
    private final SaasRegionCatalog regions;

    public SaasRevenueService(JdbcTemplate jdbc, AdminAuditLogService audit, SaasRegionCatalog regions) {
        this.jdbc = jdbc;
        this.audit = audit;
        this.regions = regions;
    }

    public RevenuePolicyWorkspace policyWorkspace() {
        var policies = jdbc.query("select " + POLICY_COLUMNS + "from saas_revenue_policies order by version desc",
                SaasRevenueService::mapPolicy);
        var active = policies.stream().filter(item -> item.status() == PolicyStatus.ACTIVE).findFirst().orElse(null);
        var draft = policies.stream().filter(item -> item.status() == PolicyStatus.DRAFT).findFirst().orElse(null);
        var history = policies.stream().filter(item -> item.status() != PolicyStatus.DRAFT).toList();
        return new RevenuePolicyWorkspace(active, draft, history);
    }

    @Transactional
    public RevenuePolicy saveDraft(UUID actorId, SaveRevenuePolicyRequest request) {
        validatePolicy(request);
        var draftId = UUID.randomUUID();
        var note = cleanDecisionNote(request.decisionNote());
        var inserted = jdbc.update("""
                insert into saas_revenue_policies(id, version, status, province_only_rate, province_with_city_rate,
                    city_rate, decision_status, decision_note, created_by)
                select ?, coalesce(max(version), 0) + 1, 'DRAFT', ?, ?, ?, ?, ?, ?
                from saas_revenue_policies
                on conflict do nothing
                """, draftId, request.provinceOnlyRate(), request.provinceWithCityRate(), request.cityRate(),
                request.decisionStatus().name(), note, actorId);
        if (inserted == 0) {
            throw failure(HttpStatus.CONFLICT, "REVENUE_POLICY_DRAFT_EXISTS", "已有待编辑的分益方案草稿，请先刷新");
        }
        var created = requirePolicy(draftId);
        audit.record(actorId, "SAAS_REVENUE_POLICY_DRAFT", "SAAS_REVENUE_POLICY", draftId,
                "建立第 " + created.version() + " 版分益方案草稿");
        return created;
    }

    @Transactional
    public RevenuePolicy updateDraft(UUID draftId, UUID actorId, SaveRevenuePolicyRequest request) {
        validatePolicy(request);
        var draft = lockDraft(draftId, request.expectedUpdatedAt());
        var note = cleanDecisionNote(request.decisionNote());
        jdbc.update("""
                update saas_revenue_policies set province_only_rate = ?, province_with_city_rate = ?, city_rate = ?,
                    decision_status = ?, decision_note = ?, updated_at = statement_timestamp()
                where id = ?
                """, request.provinceOnlyRate(), request.provinceWithCityRate(), request.cityRate(),
                request.decisionStatus().name(), note, draftId);
        audit.record(actorId, "SAAS_REVENUE_POLICY_UPDATE", "SAAS_REVENUE_POLICY", draftId,
                "更新第 " + draft.version() + " 版分益方案草稿");
        return requirePolicy(draftId);
    }

    @Transactional
    public RevenuePolicy publishDraft(UUID draftId, UUID actorId, PublishRevenuePolicyRequest request) {
        var policy = lockDraft(draftId, request.expectedUpdatedAt());
        if (policy.decisionStatus() != DecisionStatus.CONFIRMED) {
            throw failure(HttpStatus.CONFLICT, "REVENUE_POLICY_NOT_CONFIRMED", "甲方确认比例和业务口径后，才能发布方案");
        }
        jdbc.update("update saas_revenue_policies set status = 'ARCHIVED', updated_at = statement_timestamp() where status = 'ACTIVE'");
        jdbc.update("""
                update saas_revenue_policies set status = 'ACTIVE', activated_at = statement_timestamp(),
                    updated_at = statement_timestamp() where id = ?
                """, draftId);
        audit.record(actorId, "SAAS_REVENUE_POLICY_PUBLISH", "SAAS_REVENUE_POLICY", draftId,
                "发布第 " + policy.version() + " 版 SaaS 分益方案");
        return requirePolicy(draftId);
    }

    private RevenuePolicy lockDraft(UUID draftId, Instant expectedUpdatedAt) {
        var draft = jdbc.query("select " + POLICY_COLUMNS + "from saas_revenue_policies where id = ? for update",
                SaasRevenueService::mapPolicy, draftId).stream().findFirst().orElse(null);
        if (draft == null || draft.status() != PolicyStatus.DRAFT || !draft.updatedAt().equals(expectedUpdatedAt)) {
            throw failure(HttpStatus.CONFLICT, "REVENUE_POLICY_DRAFT_CHANGED", "分益草稿已变更，请刷新后核对最新版本");
        }
        return draft;
    }

    private RevenuePolicy requirePolicy(UUID policyId) {
        return jdbc.query("select " + POLICY_COLUMNS + "from saas_revenue_policies where id = ?",
                SaasRevenueService::mapPolicy, policyId).stream().findFirst()
                .orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "REVENUE_POLICY_NOT_FOUND", "分益方案不存在"));
    }

    private static RevenuePolicy mapPolicy(ResultSet rs, int row) throws SQLException {
        return new RevenuePolicy(rs.getObject("id", UUID.class), rs.getInt("version"),
                PolicyStatus.valueOf(rs.getString("status")), rs.getInt("province_only_rate"),
                rs.getInt("province_with_city_rate"), rs.getInt("city_rate"),
                DecisionStatus.valueOf(rs.getString("decision_status")), rs.getString("decision_note"),
                rs.getTimestamp("created_at").toInstant(), rs.getTimestamp("updated_at").toInstant(),
                rs.getTimestamp("activated_at") == null ? null : rs.getTimestamp("activated_at").toInstant());
    }

    private static void validatePolicy(SaveRevenuePolicyRequest request) {
        if (request.provinceWithCityRate() + request.cityRate() > 100) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_REVENUE_POLICY", "省级与市级分益比例合计不能超过 100%");
        }
    }

    private static String cleanDecisionNote(String input) {
        if (input == null) return "";
        var note = input.replace("\r\n", "\n").strip();
        if (note.chars().anyMatch(ch -> Character.isISOControl(ch) && ch != '\n' && ch != '\t')) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_REVENUE_POLICY", "方案备注含无效字符");
        }
        return note;
    }

    public ResellerTerritory territory(UUID resellerId) {
        requireReseller(resellerId);
        var current = territoriesOn(resellerId, LocalDate.now(BUSINESS_ZONE));
        var provincial = current.stream().filter(ResellerTerritoryAssignment::receivesProvinceShare).findFirst().orElse(null);
        var municipal = current.stream()
                .filter(assignment -> assignment.city() != null && (provincial == null || assignment.province().equals(provincial.province())))
                .findFirst().orElse(null);
        return new ResellerTerritory(provincial != null ? provincial.province() : municipal == null ? null : municipal.province(),
                municipal == null ? null : municipal.city(), provincial != null);
    }

    public List<TerritoryArchiveRow> territories(UUID resellerId) {
        requireReseller(resellerId);
        return jdbc.query("""
                select t.id,t.province,t.city,t.receives_province_share,t.effective_from,t.effective_until,
                       t.province_code,t.city_code,c.id contract_id,
                       t.province_code is not null and (t.city is null or t.city_code is not null) region_confirmed
                from reseller_territories t left join saas_reseller_contracts c on c.territory_id=t.id
                where t.reseller_id=? order by t.province,t.city nulls first,t.effective_from desc
                """, org.springframework.jdbc.core.DataClassRowMapper.newInstance(TerritoryArchiveRow.class), resellerId);
    }

    public ProvinceAffiliationPreview previewCityAffiliation(String rawProvince, String rawCity, LocalDate effectiveFrom) {
        var region = regions.requireTerritory(rawProvince, rawCity);
        if (region.city() == null || !validTerritoryDate(effectiveFrom)) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_TERRITORY", "请选择城市及有效的合同生效日期");
        }
        return provinceAffiliation(region.province(), region.city(), effectiveFrom);
    }

    private ProvinceAffiliationPreview provinceAffiliation(String province, String city, LocalDate effectiveFrom) {
        var matches = jdbc.query("""
                select t.id as territory_id, p.id, p.code, p.name
                from reseller_territories t join reseller_partners p on p.id = t.reseller_id
                where t.province_code = saas_province_code(?) and t.city is null and t.effective_from <= ?
                    and (t.effective_until is null or t.effective_until >= ?)
                """, (rs, row) -> new ProvinceAffiliationPreview(province, city, effectiveFrom,
                rs.getObject("territory_id", UUID.class),
                new ProvincePartner(rs.getObject("id", UUID.class), rs.getString("code"), rs.getString("name"))),
                province, effectiveFrom, effectiveFrom);
        if (matches.size() > 1) throw conflictingTerritory();
        return matches.stream().findFirst()
                .orElseGet(() -> new ProvinceAffiliationPreview(province, city, effectiveFrom, null, null));
    }

    public List<CityAffiliation> cityAffiliations(UUID resellerId) {
        requireReseller(resellerId);
        // Split each city contract at province contract starts and ends, including dates without a province contract.
        return jdbc.query("""
                with cities as (
                    select * from reseller_territories where reseller_id = ? and city is not null
                ), boundaries as (
                    select id, effective_from as start_on from cities
                    union
                    select c.id, boundary.start_on
                    from cities c join reseller_territories p on p.province_code = c.province_code and p.city is null
                        and (p.effective_until is null or p.effective_until >= c.effective_from)
                        and (c.effective_until is null or p.effective_from <= c.effective_until)
                    cross join lateral (values (p.effective_from), (p.effective_until + 1)) as boundary(start_on)
                    where boundary.start_on > c.effective_from
                        and (c.effective_until is null or boundary.start_on <= c.effective_until)
                ), periods as (
                    select id, start_on, lead(start_on) over (partition by id order by start_on) - 1 as end_on
                    from boundaries
                )
                select c.id, c.province_affiliation_recorded_at, x.start_on,
                    coalesce(x.end_on, c.effective_until) as end_on,
                    original.id as original_id, original.code as original_code, original.name as original_name,
                    matched.id as matched_id, matched.code as matched_code, matched.name as matched_name
                from periods x join cities c on c.id = x.id
                left join reseller_partners original on original.id = c.province_reseller_at_registration
                left join reseller_territories p on p.province_code = c.province_code and p.city is null
                    and p.effective_from <= x.start_on and (p.effective_until is null or p.effective_until >= x.start_on)
                left join reseller_partners matched on matched.id = p.reseller_id
                order by c.id, x.start_on
                """, rs -> {
            var affiliations = new java.util.LinkedHashMap<UUID, CityAffiliation>();
            while (rs.next()) {
                var territoryId = rs.getObject("id", UUID.class);
                var affiliation = affiliations.get(territoryId);
                if (affiliation == null) {
                    var recordedAt = rs.getTimestamp("province_affiliation_recorded_at");
                    affiliation = new CityAffiliation(territoryId, recordedAt == null ? null : recordedAt.toInstant(),
                            provincePartner(rs, "original"), new java.util.ArrayList<>());
                    affiliations.put(territoryId, affiliation);
                }
                affiliation.periods().add(new CityAffiliationPeriod(rs.getObject("start_on", LocalDate.class),
                        rs.getObject("end_on", LocalDate.class), provincePartner(rs, "matched")));
            }
            return List.copyOf(affiliations.values());
        }, resellerId);
    }

    private static ProvincePartner provincePartner(ResultSet rs, String prefix) throws SQLException {
        var id = rs.getObject(prefix + "_id", UUID.class);
        return id == null ? null : new ProvincePartner(id, rs.getString(prefix + "_code"), rs.getString(prefix + "_name"));
    }

    static boolean validTerritoryDate(LocalDate date) {
        return date.getYear() >= 2000 && date.getYear() <= 9999;
    }

    @Transactional
    public ResellerTerritoryAssignment addTerritory(UUID resellerId, UUID actorId,
                                                    CreateTerritoryAssignmentRequest request) {
        requireReseller(resellerId);
        var region = regions.requireTerritory(request.province(), request.city());
        if ((region.city() == null) != request.receivesProvinceShare() || !validTerritoryDate(request.effectiveFrom())) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_TERRITORY", "请填写相应层级的省市和有效的合同生效日期");
        }
        lockTerritorySchedule();
        return addTerritory(resellerId, actorId, region.province(), region.city(), request.effectiveFrom(), request.provinceConfirmation());
    }

    private ResellerTerritoryAssignment addTerritory(UUID resellerId, UUID actorId, String province, String city,
                                                     LocalDate startsOn, ProvinceAffiliationConfirmation confirmation) {
        requireAssignablePartner(resellerId);
        var affiliation = city == null ? null : provinceAffiliation(province, city, startsOn);
        if (confirmation != null && (affiliation == null
                || !java.util.Objects.equals(confirmation.territoryId(), affiliation.provinceTerritoryId()))) {
            throw failure(HttpStatus.CONFLICT, "PROVINCE_AFFILIATION_CHANGED", "省代归属已变化，请刷新归属后再提交");
        }
        var occupied = jdbc.query("""
                select id, reseller_id, province, city, receives_province_share, effective_from, effective_until, province_code, city_code
                from reseller_territories where province_code = saas_province_code(?)
                    and (case when cast(? as text) is null then city is null
                        else city_code = saas_city_code(province_code, ?) end)
                    and effective_from <= ? and (effective_until is null or effective_until >= ?)
                """, (rs, row) -> new OccupiedTerritory(rs.getObject("reseller_id", UUID.class), mapTerritory(rs)),
                province, city, city, startsOn, startsOn);
        if (!occupied.isEmpty()) {
            var match = occupied.getFirst();
            if (occupied.size() == 1 && match.resellerId().equals(resellerId) && match.assignment().effectiveFrom().equals(startsOn)) {
                return match.assignment();
            }
            throw failure(HttpStatus.CONFLICT, "TERRITORY_ALREADY_ASSIGNED", "该辖区在生效日已有有效记录，请先核对原合同的结束日期");
        }
        var nextStart = jdbc.queryForObject("""
                select min(effective_from) from reseller_territories
                where province_code = saas_province_code(?) and effective_from > ?
                    and (case when cast(? as text) is null then city is null
                        else city_code = saas_city_code(province_code, ?) end)
                """, LocalDate.class, province, startsOn, city, city);
        var endsOn = nextStart == null ? null : nextStart.minusDays(1);
        var id = UUID.randomUUID();
        jdbc.update("""
                insert into reseller_territories(id, reseller_id, province, city, receives_province_share, effective_from, effective_until,
                    province_reseller_at_registration, province_affiliation_recorded_at)
                values (?, ?, ?, ?, ?, ?, ?, ?, case when ? then statement_timestamp() end)
                """, id, resellerId, province, city, city == null, startsOn, endsOn,
                affiliation == null || affiliation.provincePartner() == null ? null : affiliation.provincePartner().resellerId(), city != null);
        audit.record(actorId, "RESELLER_TERRITORY_ASSIGN", "RESELLER", resellerId,
                "分益辖区 " + territoryLabel(province, city) + "，生效日 " + startsOn
                        + (endsOn == null ? "" : "，有效至 " + endsOn));
        return new ResellerTerritoryAssignment(id, province, city, city == null, startsOn, endsOn, true);
    }

    @Transactional
    public void endTerritory(UUID resellerId, UUID territoryId, UUID actorId, EndTerritoryAssignmentRequest request) {
        lockTerritorySchedule();
        var territory = jdbc.query("""
                select id, province, city, receives_province_share, effective_from, effective_until, province_code, city_code
                from reseller_territories where id = ? and reseller_id = ?
                """, (rs, row) -> mapTerritory(rs), territoryId, resellerId).stream().findFirst()
                .orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "TERRITORY_NOT_FOUND", "代理辖区记录不存在"));
        var endsOn = request.effectiveUntil();
        if (endsOn.isBefore(territory.effectiveFrom()) || endsOn.getYear() > 9999
                || (territory.effectiveUntil() != null && endsOn.isAfter(territory.effectiveUntil()))) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_TERRITORY_END_DATE", "结束日期必须在辖区有效期内");
        }
        if (endsOn.equals(territory.effectiveUntil())) return;
        requireUncontracted(territoryId);
        jdbc.update("update reseller_territories set effective_until = ? where id = ?", endsOn, territoryId);
        audit.record(actorId, "RESELLER_TERRITORY_END", "RESELLER", resellerId,
                "分益辖区 " + territoryLabel(territory.province(), territory.city()) + "，有效至 " + endsOn);
    }

    @Transactional
    public ResellerTerritory setTerritory(UUID resellerId, UUID actorId, ResellerTerritory request) {
        requireReseller(resellerId);
        var region = request.province() == null ? new RegisteredRegion(null, request.city())
                : regions.requireTerritory(request.province(), request.city());
        var province = region.province();
        var city = region.city();
        if ((province == null && (city != null || request.receivesProvinceShare()))
                || (province != null && city == null && !request.receivesProvinceShare())) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_TERRITORY", "请填写所属省，并选择省级分益或填写所属市");
        }
        lockTerritorySchedule();
        var today = LocalDate.now(BUSINESS_ZONE);
        var current = territoriesOn(resellerId, today);
        if (current.stream().map(ResellerTerritoryAssignment::province).distinct().count() > 1
                || current.stream().filter(assignment -> assignment.city() != null).count() > 1) {
            throw failure(HttpStatus.CONFLICT, "TERRITORY_HISTORY_REQUIRED", "该代理有多个分益辖区，请在辖区记录中调整");
        }
        boolean keepsProvince = false;
        boolean keepsCity = false;
        for (var assignment : current) {
            var existing = regions.find(assignment.province(), assignment.city());
            if (existing != null && existing.province().equals(province)) {
                if (assignment.receivesProvinceShare() && request.receivesProvinceShare()) {
                    keepsProvince = true;
                    continue;
                }
                if (existing.city() != null && existing.city().equals(city)) {
                    keepsCity = true;
                    continue;
                }
            }
            requireUncontracted(assignment.id());
            if (assignment.effectiveFrom().equals(today)) {
                jdbc.update("delete from reseller_territories where id = ?", assignment.id());
            } else {
                jdbc.update("update reseller_territories set effective_until = ? where id = ?", today.minusDays(1), assignment.id());
            }
        }
        if (request.receivesProvinceShare() && !keepsProvince) addTerritory(resellerId, actorId, province, null, today, null);
        if (city != null && !keepsCity) addTerritory(resellerId, actorId, province, city, today, null);
        audit.record(actorId, "RESELLER_TERRITORY_UPDATE", "RESELLER", resellerId, province == null ? "清除分益辖区"
                : "分益辖区 " + territoryLabel(province, city) + (request.receivesProvinceShare() && city != null ? "，含省级权益" : ""));
        return new ResellerTerritory(province, city, request.receivesProvinceShare());
    }

    private List<ResellerTerritoryAssignment> territoriesOn(UUID resellerId, LocalDate date) {
        return jdbc.query("""
                select id, province, city, receives_province_share, effective_from, effective_until, province_code, city_code
                from reseller_territories where reseller_id = ? and effective_from <= ?
                    and (effective_until is null or effective_until >= ?)
                order by province, city nulls first
                """, (rs, row) -> mapTerritory(rs), resellerId, date, date);
    }

    private static String territoryLabel(String province, String city) {
        return city == null ? province + " 省级" : province + " / " + city + " 市级";
    }

    private static final String MISSING_REGION = "请先核实下单时的注册地区";

    public OrderRevenue orderRevenue(UUID orderId) {
        var order = order(orderId, false);
        var receipt = receipt(orderId);
        boolean allocated = receipt != null && receipt.provinceShareCents() != null;
        String blocker = null;
        if (receipt != null && !allocated) {
            if (order.region() == null) blocker = MISSING_REGION;
            else if (activePolicy() == null) blocker = "暂无生效的 SaaS 分益方案";
        }
        var canVerify = order.region() == null && (allocated ? order.companyRegionMissing() : order.recipients().empty());
        return new OrderRevenue(order.region(), receipt, blocker, order.orderedOn(), order.attributionLocked(), canVerify);
    }

    // Serialize two historical orders for the same customer before checking the original registration.
    private boolean verifyAccountRegion(UUID companyId, UUID userId, RegisteredRegion region) {
        var id = companyId == null ? userId : companyId;
        var table = companyId == null ? "auth_users" : "auth_companies";
        var existing = jdbc.queryForObject("select registered_province, registered_city from " + table +
                " where id=? for no key update", (rs, row) -> readRegion(rs, "registered_province", "registered_city"), id);
        if (existing != null) {
            requireSameRegion(existing, region);
            return false;
        }
        return jdbc.update("update " + table + " set registered_province=?, registered_city=? where id=? and registered_province is null",
                region.province(), region.city(), id) == 1;
    }

    private void requireSameRegion(RegisteredRegion existing, RegisteredRegion region) {
        if (!region.equals(regions.find(existing.province(), existing.city())))
            throw failure(HttpStatus.CONFLICT, "REGISTERED_REGION_EXISTS", "已有注册地区，请核对原登记，不能覆盖历史归属");
    }

    @Transactional
    public OrderRevenue setCompanyRegion(UUID orderId, UUID actorId, RegisteredRegion request) {
        var order = order(orderId, true);
        var region = regions.requireRegion(request);
        if (order.region() != null) {
            requireSameRegion(order.region(), region);
            return orderRevenue(orderId);
        }
        var receipt = receipt(orderId);
        boolean allocated = receipt != null && receipt.provinceShareCents() != null;
        boolean changed = verifyAccountRegion(order.companyId(), null, region);
        if (!allocated) {
            if (!order.recipients().empty()) throw failure(HttpStatus.CONFLICT, "ATTRIBUTION_EXISTS", "订单已有代理快照，请人工核对");
            // Fail on overlapping territory contracts before saving an irreversible verification.
            recipients(region, order.orderedOn(), false);
            jdbc.update("insert into saas_verified_order_regions(order_id,province,city,verified_by) values (?,?,?,?)",
                    orderId, region.province(), region.city(), actorId);
        }
        if (changed || !allocated) {
            audit.record(actorId, "SAAS_REGISTERED_REGION_SET", "SAAS_ORDER", orderId,
                    (allocated ? "仅补录企业注册区域，原分账保留 " : "核实订单注册区域，待预览确认 ")
                            + region.province() + " / " + region.city());
        }
        return orderRevenue(orderId);
    }

    private record RechargeSource(UUID company, UUID user, LocalDate orderedOn, RegisteredRegion region,
                                  boolean captured, boolean hasRecipient) {}

    @Transactional
    public RechargeRevenue verifyRechargeRegion(UUID id, UUID actor, RegisteredRegion request) {
        var region = regions.requireRegion(request);
        var source = jdbc.query("""
                select company_id, user_id, (created_at at time zone 'Asia/Shanghai')::date ordered_on,
                       registered_province_snapshot, registered_city_snapshot, attribution_captured,
                       province_reseller_snapshot is not null or city_reseller_snapshot is not null as has_recipient
                from credit_recharge_orders where id=? and status='PAID' and paid_at is not null
                    and payment_channel is distinct from 'SANDBOX' and nullif(trim(payment_reference),'') is not null
                for update
                """, (rs, n) -> new RechargeSource(rs.getObject("company_id", UUID.class), rs.getObject("user_id", UUID.class),
                rs.getObject("ordered_on", LocalDate.class), readRegion(rs, "registered_province_snapshot", "registered_city_snapshot"),
                rs.getBoolean("attribution_captured"), rs.getBoolean("has_recipient")), id).stream().findFirst()
                .orElseThrow(() -> failure(HttpStatus.CONFLICT, "RECHARGE_NOT_ELIGIBLE", "仅可核实有实收凭证的正式充值订单"));
        var detail = rechargeRevenue(id);
        if (source.region() != null) requireSameRegion(source.region(), region);
        if (detail.allocatedAt() != null || source.captured() || source.hasRecipient()) {
            if (source.region() != null && source.captured()) return detail;
            throw failure(HttpStatus.CONFLICT, "ATTRIBUTION_EXISTS", "已有分账或代理快照，不能更改归属");
        }
        verifyAccountRegion(source.company(), source.user(), region);
        var owners = recipients(region, source.orderedOn(), false);
        jdbc.update("""
                update credit_recharge_orders set registered_province_snapshot=?, registered_city_snapshot=?,
                    province_reseller_snapshot=?, city_reseller_snapshot=?, attribution_captured=true where id=?
                """, region.province(), region.city(), owners.province(), owners.city(), id);
        audit.record(actor, "SAAS_REGISTERED_REGION_SET", "CREDIT_ORDER", id,
                "核实充值注册区域 " + region.province() + " / " + region.city() + "，按下单日 " + source.orderedOn() + " 核对合同");
        return rechargeRevenue(id);
    }

    @Transactional
    public OrderRevenue recordReceipt(UUID orderId, UUID actorId, RecordReceiptRequest request) {
        var order = order(orderId, true);
        if (order.demo() || !"MANUAL".equals(order.channel()) || !"ACTIVATED".equals(order.status())) {
            throw failure(HttpStatus.CONFLICT, "ORDER_NOT_RECEIVABLE", "只有已开通的非演示人工订阅订单可以登记实收");
        }
        requireBusinessDate(request.receivedOn());
        var reference = cleanReference(request.reference());
        var previous = receipt(orderId);
        if (previous != null) {
            if (previous.amountCents() == request.amountCents() && previous.receivedOn().equals(request.receivedOn())
                    && previous.reference().equals(reference)) return orderRevenue(orderId);
            throw failure(HttpStatus.CONFLICT, "SAAS_RECEIPT_EXISTS", "该订单已登记实收，请核对原记录");
        }

        lockCompany(order.companyId());
        try {
            jdbc.update("""
                    insert into saas_order_receipts(order_id, amount_cents, received_on, reference) values (?, ?, ?, ?)
                    """, orderId, request.amountCents(), request.receivedOn(), reference);
        } catch (DuplicateKeyException exception) {
            throw failure(HttpStatus.CONFLICT, "SAAS_RECEIPT_REFERENCE_EXISTS", "该收款流水已登记在其他订单");
        }
        if (request.receivedOn().equals(LocalDate.now(BUSINESS_ZONE))) {
            allocate(orderId, order, request.amountCents());
        }
        audit.record(actorId, "SAAS_RECEIPT_RECORD", "SAAS_ORDER", orderId,
                "登记实收 " + request.amountCents() + " 分，收款日期 " + request.receivedOn());
        return orderRevenue(orderId);
    }

    @Transactional
    void recordOnlineReceipt(UUID orderId, long amountCents, String reference, Instant paidAt) {
        if (amountCents <= 0 || reference == null || reference.isBlank()) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_PAYMENT_RECEIPT", "在线支付回执无效");
        }
        var order = order(orderId, true);
        if (!"ACTIVATED".equals(order.status())) {
            throw failure(HttpStatus.CONFLICT, "ORDER_NOT_ACTIVATED", "在线支付订单尚未开通");
        }
        var previous = receipt(orderId);
        if (previous != null) {
            if (previous.amountCents() == amountCents && previous.reference().equals(reference)) return;
            throw failure(HttpStatus.CONFLICT, "SAAS_RECEIPT_EXISTS", "该订单已登记其他收款回执");
        }
        var receivedOn = paidAt.atZone(BUSINESS_ZONE).toLocalDate();
        try {
            jdbc.update("insert into saas_order_receipts(order_id, amount_cents, received_on, reference) values (?, ?, ?, ?)",
                    orderId, amountCents, receivedOn, reference);
        } catch (DuplicateKeyException exception) {
            throw failure(HttpStatus.CONFLICT, "SAAS_RECEIPT_REFERENCE_EXISTS", "该支付交易编号已登记在其他订单");
        }
        lockCompany(order.companyId());
        allocate(orderId, order, amountCents);
    }

    @Transactional
    void captureCreditRechargeAttribution(UUID orderId) {
        var source = jdbc.query("""
                select case when o.company_id is null then u.registered_province else c.registered_province end as province,
                       case when o.company_id is null then u.registered_city else c.registered_city end as city,
                       o.created_at
                from credit_recharge_orders o join auth_users u on u.id = o.user_id
                left join auth_companies c on c.id = o.company_id where o.id = ?
                """, (rs, row) -> new Object[] {
                    readRegion(rs, "province", "city"), rs.getTimestamp("created_at").toInstant()
                }, orderId).stream().findFirst().orElseThrow();
        var region = (RegisteredRegion) source[0];
        if (region == null) return;
        var recipients = recipients(region, ((Instant) source[1]).atZone(BUSINESS_ZONE).toLocalDate(), true);
        jdbc.update("""
                update credit_recharge_orders set registered_province_snapshot = ?, registered_city_snapshot = ?,
                    province_reseller_snapshot = ?, city_reseller_snapshot = ?, attribution_captured = true where id = ?
                    and registered_province_snapshot is null
                """, region.province(), region.city(), recipients.province(), recipients.city(), orderId);
    }

    @Transactional
    void allocateCreditRecharge(UUID orderId) {
        postRecharge(orderId, null);
    }

    private int postRecharge(UUID orderId, Integer version) {
        return jdbc.update("""
                insert into credit_recharge_revenue_shares(order_id, province, city, province_reseller_id, city_reseller_id,
                    province_rate, city_rate, province_share_cents, city_share_cents, headquarters_share_cents, policy_id)
                select order_id, province, city, province_id, city_id, province_rate, city_rate,
                    province_cents, city_cents, headquarters_cents, policy_id
                from saas_recharge_review where order_id=? and allocated_at is null and blocker is null
                    and policy_version=coalesce(?,policy_version)
                on conflict (order_id) do nothing
                """, orderId, version);
    }

    public record RechargeRevenue(UUID orderId, boolean company, long amountCents, Instant paidAt,
                                  String province, String city, UUID provinceId, UUID cityId, String provinceName, String cityName,
                                  Integer policyVersion, Integer provinceRate, Integer cityRate,
                                  Long provinceCents, Long cityCents, Long headquartersCents,
                                  Instant allocatedAt, String blocker, LocalDate orderedOn, boolean canVerifyRegisteredRegion) { }

    public record RechargeExceptions(List<RechargeRevenue> items, boolean hasNext) { }

    private static final String RECHARGE_REVIEW = """
            select r.*, (o.created_at at time zone 'Asia/Shanghai')::date as ordered_on,
                   r.allocated_at is null and o.paid_at is not null and nullif(trim(o.payment_reference),'') is not null
                   and not o.attribution_captured and o.province_reseller_snapshot is null
                   and o.city_reseller_snapshot is null as can_verify
            from saas_recharge_review r join credit_recharge_orders o on o.id=r.order_id
            """;

    private static RechargeRevenue rechargeRow(ResultSet rs, int row) throws SQLException {
        var allocated = rs.getTimestamp("allocated_at");
        var paid = rs.getTimestamp("paid_at");
        var blocker = rs.getString("blocker");
        boolean show = allocated != null || blocker == null;
        return new RechargeRevenue(rs.getObject("order_id", UUID.class), rs.getObject("company_id") != null,
                rs.getLong("amount_cents"), paid == null ? null : paid.toInstant(),
                rs.getString("province"), rs.getString("city"), rs.getObject("province_id", UUID.class), rs.getObject("city_id", UUID.class), rs.getString("province_name"), rs.getString("city_name"),
                rs.getObject("policy_version", Integer.class),
                show ? rs.getInt("province_rate") : null, show ? rs.getInt("city_rate") : null,
                show ? rs.getLong("province_cents") : null, show ? rs.getLong("city_cents") : null,
                show ? rs.getLong("headquarters_cents") : null, allocated == null ? null : allocated.toInstant(), blocker,
                rs.getObject("ordered_on", LocalDate.class), rs.getBoolean("can_verify"));
    }

    public RechargeRevenue rechargeRevenue(UUID id) {
        return jdbc.query(RECHARGE_REVIEW + " where r.order_id=?", SaasRevenueService::rechargeRow, id)
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "RECHARGE_NOT_PAID", "未找到实际到账的充值订单"));
    }

    public RechargeExceptions rechargeExceptions(int page) {
        if (page < 1) throw failure(HttpStatus.BAD_REQUEST, "INVALID_PAGE", "页码须大于零");
        var items = jdbc.query(RECHARGE_REVIEW + """
                where r.allocated_at is null or r.blocker is not null
                order by r.paid_at desc, r.order_id limit 21 offset ?
                """, SaasRevenueService::rechargeRow, (page-1L)*20);
        return new RechargeExceptions(items.subList(0, Math.min(items.size(), 20)), items.size()>20);
    }

    @Transactional
    public RechargeRevenue retryRecharge(UUID id, RechargeRevenue expected, UUID actor) {
        jdbc.queryForList("select id from credit_recharge_orders where id=? for update", UUID.class, id);
        var detail = rechargeRevenue(id);
        if (detail.blocker() != null) throw failure(HttpStatus.CONFLICT, "RECHARGE_BLOCKED", detail.blocker());
        if (detail.allocatedAt() != null) return detail;
        var version = detail.policyVersion();
        if (!detail.equals(expected) || postRecharge(id, version) != 1)
            throw failure(HttpStatus.CONFLICT, "RECHARGE_CHANGED", "分成方案、金额或代理归属已变化，请刷新预览后重新确认");
        audit.record(actor, "CREDIT_REVENUE_ALLOCATE", "CREDIT_ORDER", id,
                "按方案 V" + version + " 补分充值实收 " + detail.amountCents() + " 分");
        return rechargeRevenue(id);
    }

    @Transactional
    public OrderRevenue retryAllocation(UUID orderId, UUID actorId) {
        return retryAllocation(orderId, actorId, null);
    }

    public record AllocationPreview(UUID orderId, LocalDate orderedOn, RegisteredRegion region, boolean locked,
                                    long amountCents, int policyVersion, UUID provinceId, UUID cityId,
                                    String provinceName, String cityName, int provinceRate, int cityRate,
                                    long provinceCents, long cityCents, long headquartersCents) { }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public AllocationPreview previewAllocation(UUID orderId) {
        var order = order(orderId, false);
        var receipt = requireReceipt(orderId);
        if (receipt.provinceShareCents() != null)
            throw failure(HttpStatus.CONFLICT, "ALREADY_ALLOCATED", "该笔实收已分账，请刷新列表");
        if (order.region() == null) throw failure(HttpStatus.CONFLICT, "REGION_REQUIRED", MISSING_REGION);
        var policy = activePolicy();
        if (policy == null) throw failure(HttpStatus.CONFLICT, "NO_POLICY", "暂无生效的 SaaS 分益方案");
        return calculate(orderId, order, receipt.amountCents(), policy, true);
    }

    @Transactional
    public OrderRevenue retryAllocation(UUID orderId, UUID actorId, AllocationPreview expected) {
        var order = order(orderId, true);
        var receipt = requireReceipt(orderId);
        if (receipt.provinceShareCents() == null) {
            if (expected == null)
                throw failure(HttpStatus.CONFLICT, "PREVIEW_REQUIRED", "请先预览分账，核实分成方案和归属后确认");
            lockCompany(order.companyId());
            var blocker = allocate(orderId, order, receipt.amountCents(), expected);
            if (blocker != null) throw failure(HttpStatus.CONFLICT, "SAAS_SHARE_UNALLOCATED", blocker);
            audit.record(actorId, "SAAS_REVENUE_ALLOCATE", "SAAS_ORDER", orderId,
                    "补分套餐实收 " + receipt.amountCents() + " 分 · 方案 V" + expected.policyVersion());
        }
        return orderRevenue(orderId);
    }

    @Transactional
    public OrderRevenue recordRefund(UUID orderId, UUID actorId, RecordRefundRequest request) {
        order(orderId, true);
        var receipt = requireReceipt(orderId);
        var reference = cleanReference(request.reference());
        requireBusinessDate(request.refundOn());
        if (request.refundOn().isBefore(receipt.receivedOn())) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_REFUND_DATE", "退款日期不能早于收款日期");
        }
        if (receipt.refundOn() != null) {
            if (receipt.refundOn().equals(request.refundOn()) && receipt.refundReference().equals(reference)) {
                return orderRevenue(orderId);
            }
            throw failure(HttpStatus.CONFLICT, "SAAS_REFUND_EXISTS", "该订单已登记全额退款");
        }
        // Serialize a refund with any settlement of the affected partners' balances.
        jdbc.queryForList("""
                select p.id from reseller_partners p join saas_order_revenue_shares s
                    on p.id in (s.province_reseller_id, s.city_reseller_id)
                where s.order_id = ? order by p.id for no key update of p
                """, UUID.class, orderId);
        try {
            jdbc.update("update saas_order_receipts set refund_on = ?, refund_reference = ? where order_id = ?",
                    request.refundOn(), reference, orderId);
        } catch (DuplicateKeyException exception) {
            throw failure(HttpStatus.CONFLICT, "SAAS_REFUND_REFERENCE_EXISTS", "该退款流水已登记在其他订单");
        }
        audit.record(actorId, "SAAS_REFUND_RECORD", "SAAS_ORDER", orderId,
                "登记全额退款 " + receipt.amountCents() + " 分，退款日期 " + request.refundOn());
        return orderRevenue(orderId);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public SettlementPeriod settlementPeriod(UUID resellerId, String month) {
        requireReseller(resellerId);
        return readSettlementPeriod(resellerId, period(month));
    }

    private SettlementPeriod readSettlementPeriod(UUID resellerId, YearMonth period) {
        var balance = unsettledBalanceBefore(resellerId, period.plusMonths(1).atDay(1));
        var payments = jdbc.query("""
                select amount_cents, paid_on, reference from saas_reseller_settlement_payments
                where reseller_id = ? and period_start = ? order by paid_on desc, reference
                """, (rs, row) -> new SettlementPayment(rs.getLong(1), rs.getObject(2, LocalDate.class), rs.getString(3)),
                resellerId, period.atDay(1));
        var monthlyShare = jdbc.queryForObject(RESELLER_EVENTS + "select coalesce(sum(share), 0) from partner_events",
                Long.class, resellerId, resellerId, resellerId, resellerId, period.atDay(1), period.plusMonths(1).atDay(1));
        var monthlySettled = payments.stream().mapToLong(SettlementPayment::amountCents).sum();
        return new SettlementPeriod(monthlyShare, monthlySettled, balance, payments);
    }

    long sharesBetween(UUID resellerId, LocalDate start, LocalDate endExclusive) {
        return jdbc.queryForObject(RESELLER_EVENTS + "select coalesce(sum(share), 0) from partner_events",
                Long.class, resellerId, resellerId, resellerId, resellerId, start, endExclusive);
    }

    private long unsettledBalanceBefore(UUID resellerId, LocalDate firstUncountedDate) {
        var share = sharesBetween(resellerId, LocalDate.of(2000, 1, 1), firstUncountedDate);
        var settled = jdbc.queryForObject("""
                select coalesce(sum(amount_cents), 0) from saas_reseller_settlement_payments
                where reseller_id = ? and period_start < ?
                """, Long.class, resellerId, firstUncountedDate);
        return share - settled;
    }

    public UUID activeResellerId(UUID userId) {
        return activePartner(userId).id();
    }

    public RevenuePage entries(UUID userId, String month, int page, IncomeSource source) {
        var partner = activePartner(userId);
        var period = period(month);
        if (page < 1 || page > 10_000) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_PAGE", "请选择有效页码");
        }
        var entries = entryRows(partner.id(), period.atDay(1), period.plusMonths(1).atDay(1), source,
                PAGE_SIZE + 1, (page - 1) * PAGE_SIZE);
        return new RevenuePage(entries.stream().limit(PAGE_SIZE).toList(), entries.size() > PAGE_SIZE);
    }

    // Payments are applied to a bill, never to individual orders. The status refers to the period only.
    List<RevenueEntry> entryRows(UUID owner, LocalDate from, LocalDate until, IncomeSource source, int limit, int offset) {
        return jdbc.query(RESELLER_EVENTS + """
                , classified as (
                    select e.*, coalesce(o.order_no, (case when r.company_id is null then '个人充值-' else '企业充值-' end)
                            || e.order_id::text) as order_no,
                        case when o.id is not null then 'PLAN' when r.company_id is null then 'PERSONAL' else 'COMPANY' end as source,
                        (date_trunc('month', (e.entry_on - 25)::timestamp) + interval '1 month')::date as period_start
                    from partner_events e
                    left join credit_recharge_orders r on r.id = e.order_id
                    left join saas_orders o on o.id = e.order_id
                ), selected as (
                    select * from classified where ?='ALL' or source=?
                    order by entry_on desc, order_id desc, kind desc limit ? offset ?
                )
                select e.*, policy.version, b.voided, b.paid_cents, b.payable_cents, b.finance_actor, b.manager_actor,
                       exists(select 1 from saas_settlement_disputes d where d.bill_id=b.id and d.decision is null) disputed
                from selected e
                left join saas_order_revenue_shares s on s.order_id=e.order_id
                left join credit_recharge_revenue_shares cr on cr.order_id=e.order_id
                join saas_revenue_policies policy on policy.id=coalesce(s.policy_id,cr.policy_id)
                left join saas_reseller_settlement_bills b on b.reseller_id=? and b.period_start=e.period_start
                order by e.entry_on desc, e.order_id desc, e.kind desc
                """, (rs, row) -> new RevenueEntry(rs.getString("order_no"), rs.getObject("entry_on", LocalDate.class),
                rs.getString("kind"), rs.getString("province"), rs.getString("city"), rs.getLong("amount_cents"),
                rs.getInt("province_rate"), rs.getInt("city_rate"), rs.getLong("share"),
                IncomeSource.valueOf(rs.getString("source")), rs.getInt("version"),
                YearMonth.from(rs.getObject("period_start", LocalDate.class)).toString(),
                rs.getObject("voided") == null ? null : billStatus(rs.getBoolean("voided"),
                    rs.getLong("paid_cents"), rs.getLong("payable_cents"), rs.getObject("manager_actor") != null,
                    rs.getObject("finance_actor") != null), rs.getBoolean("disputed")),
                owner, owner, owner, owner, from, until, source.name(), source.name(), limit, offset, owner);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public RevenueOverview overview(UUID userId, String month) {
        var partner = activePartner(userId);
        var period = period(month);
        var openingBalance = unsettledBalanceBefore(partner.id(), period.minusMonths(11).atDay(1));
        var end = period.atDay(1);
        var start = period.minusMonths(11).atDay(1);
        var months = jdbc.query(RESELLER_EVENTS + """
            , monthly as (
                select to_char(m.month, 'YYYY-MM') as month, count(e.order_id) filter (where e.kind = 'RECEIPT') as receipt_count,
                       coalesce(-sum(e.amount_cents) filter (where e.kind = 'REFUND'), 0) as refunded_cents,
                       coalesce(sum(e.amount_cents), 0) as net_received_cents,
                       coalesce(sum(e.share), 0) as share_cents, coalesce(paid.amount, 0) as settled_cents
                from generate_series(cast(? as timestamp), cast(? as timestamp), interval '1 month') m(month)
                left join partner_events e on e.entry_on >= m.month and e.entry_on < m.month + interval '1 month'
                left join lateral (
                    select sum(amount_cents) as amount from saas_reseller_settlement_payments
                    where reseller_id = ? and period_start = m.month::date
                ) paid on true
                group by m.month, paid.amount
            ), running_balance as (
                select *, ? + sum(share_cents - settled_cents) over (order by month) as pending_balance
                from monthly
            )
            select *, pending_balance as pending_cents from running_balance order by month desc
                """, (rs, row) -> new RevenueMonth(rs.getString("month"), rs.getLong("receipt_count"),
                rs.getLong("refunded_cents"), rs.getLong("net_received_cents"), rs.getLong("share_cents"),
                rs.getLong("settled_cents"), rs.getLong("pending_cents")),
                partner.id(), partner.id(), partner.id(), partner.id(), start, end.plusMonths(1), start, end, partner.id(), openingBalance);
        List<ProvinceRank> top = partner.provincial() ? jdbc.query("""
                with provincial_receipts as (
                    select s.province, e.amount_cents
                    from saas_order_revenue_events e join saas_order_revenue_shares s on s.order_id = e.order_id
                    where e.entry_on >= ? and e.entry_on < ? and s.province is not null
                    union all
                    select s.province, e.amount_cents
                    from saas_order_revenue_events e join credit_recharge_revenue_shares s on s.order_id = e.order_id
                    where e.entry_on >= ? and e.entry_on < ? and s.province is not null
                )
                select s.province, sum(s.amount_cents) as net_received
                from provincial_receipts s
                where exists (
                        select 1 from reseller_territories territory
                        where territory.reseller_id = ? and territory.city is null
                            and territory.province_code = saas_province_code(s.province)
                            and territory.effective_from <= ?
                            and (territory.effective_until is null or territory.effective_until >= ?)
                    )
                group by s.province having sum(s.amount_cents) > 0
                order by net_received desc, s.province asc limit 5
                """, (rs, row) -> new ProvinceRank(rs.getString(1), rs.getLong(2)), end, end.plusMonths(1), end, end.plusMonths(1),
                partner.id(), end.plusMonths(1).minusDays(1), end) : List.of();
        return new RevenueOverview(months, top);
    }

    private static BusinessApiException conflictingTerritory() {
        return failure(HttpStatus.CONFLICT, "REGION_TERRITORY_CONFLICT", "地区对应的历史辖区存在重叠，请由总部核对合同有效期");
    }
    private static String cleanReference(String input) {
        var reference = input.strip();
        if (reference.isEmpty() || reference.chars().anyMatch(Character::isISOControl)) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_PAYMENT_REFERENCE", "请填写有效的收退款流水号");
        }
        return reference;
    }

    private static void requireBusinessDate(LocalDate date) {
        if (date.getYear() < 2000 || date.isAfter(LocalDate.now(BUSINESS_ZONE))) {
            throw failure(HttpStatus.BAD_REQUEST, "INVALID_PAYMENT_DATE", "请填写有效且不晚于今天的收退款日期");
        }
    }

    static YearMonth period(String value) {
        var now = YearMonth.now(BUSINESS_ZONE);
        try {
            var month = value == null ? now : YearMonth.parse(value);
            if (month.getYear() >= 2000 && !month.isAfter(now)) return month;
        } catch (DateTimeParseException ignored) {
            // Report the same input error for malformed and out-of-range periods.
        }
        throw failure(HttpStatus.BAD_REQUEST, "INVALID_MONTH", "请选择有效的统计月份");
    }

    private ResellerAccount activePartner(UUID userId) {
        var today = LocalDate.now(BUSINESS_ZONE);
        return jdbc.query("""
                select p.id, exists(select 1 from reseller_territories t
                    where t.reseller_id = p.id and t.city is null and t.effective_from <= ?
                        and (t.effective_until is null or t.effective_until >= ?)) as provincial
                from reseller_partners p where p.owner_user_id = ? and p.status = 'ACTIVE'
                """, (rs, row) -> new ResellerAccount(rs.getObject(1, UUID.class), rs.getBoolean(2)), today, today, userId)
                .stream().findFirst().orElseThrow(() -> failure(HttpStatus.FORBIDDEN, "RESELLER_NOT_ACTIVE", "代理账号未关联有效代理"));
    }

    void requireUncontracted(UUID territoryId) {
        if (Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from saas_reseller_contracts where territory_id=?)",Boolean.class,territoryId)))
            throw failure(HttpStatus.CONFLICT,"CONTRACT_MANAGED","该辖区已关联合同，请在合同管理中办理");
    }

    void requireAssignablePartner(UUID resellerId) {
        if (Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from saas_reseller_exits where reseller_id=?
                    and state in ('APPROVED','SETTLING','CLOSED'))
                """,Boolean.class,resellerId)))
            throw failure(HttpStatus.CONFLICT,"RESELLER_EXIT","代理已获准退出，不能新增授权");
    }

    void lockTerritorySchedule() {
        jdbc.execute("lock table reseller_territories in share row exclusive mode");
    }

    private void requireReseller(UUID resellerId) {
        if (!Boolean.TRUE.equals(jdbc.queryForObject(
                "select exists(select 1 from reseller_partners where id = ?)", Boolean.class, resellerId))) {
            throw failure(HttpStatus.NOT_FOUND, "RESELLER_NOT_FOUND", "代理不存在");
        }
    }

    private static ResellerTerritoryAssignment mapTerritory(ResultSet rs) throws SQLException {
        return new ResellerTerritoryAssignment(rs.getObject("id", UUID.class), rs.getString("province"),
                rs.getString("city"), rs.getBoolean("receives_province_share"),
                rs.getObject("effective_from", LocalDate.class), rs.getObject("effective_until", LocalDate.class),
                rs.getString("province_code") != null && (rs.getString("city") == null || rs.getString("city_code") != null));
    }

    private Receipt requireReceipt(UUID orderId) {
        var result = receipt(orderId);
        if (result == null) throw failure(HttpStatus.CONFLICT, "SAAS_RECEIPT_NOT_RECORDED", "请先登记订单实收");
        return result;
    }

    private Receipt receipt(UUID orderId) {
        return jdbc.query("""
                select r.*, s.province_share_cents, s.city_share_cents, s.headquarters_share_cents
                from saas_order_receipts r left join saas_order_revenue_shares s on s.order_id = r.order_id
                where r.order_id = ?
                """, (rs, row) -> new Receipt(rs.getLong("amount_cents"), rs.getObject("received_on", LocalDate.class),
                rs.getString("reference"), rs.getObject("refund_on", LocalDate.class), rs.getString("refund_reference"),
                rs.getObject("province_share_cents", Long.class), rs.getObject("city_share_cents", Long.class),
                rs.getObject("headquarters_share_cents", Long.class)), orderId).stream().findFirst().orElse(null);
    }

    OrderAttribution captureOrderAttribution(UUID companyId, UUID operatorId, Instant orderedAt) {
        var region = jdbc.queryForObject("""
                select coalesce(u.registered_province, c.registered_province) as province,
                       coalesce(u.registered_city, c.registered_city) as city
                from auth_companies c left join auth_users u on u.company_id = c.id and u.id = ?
                where c.id = ?
                """, (rs, row) -> readRegion(rs, "province", "city"), operatorId, companyId);
        var orderedOn = orderedAt.atZone(BUSINESS_ZONE).toLocalDate();
        return new OrderAttribution(region, recipients(region, orderedOn, true));
    }

    private OrderSource order(UUID orderId, boolean lock) {
        var original = jdbc.query("""
                select o.company_id, o.payment_channel, o.status, c.is_demo, o.created_at,
                       c.registered_province is null as company_region_missing,
                       o.registered_province_snapshot, o.registered_city_snapshot,
                       o.revenue_attribution_locked, o.province_reseller_snapshot, o.city_reseller_snapshot
                from saas_orders o join auth_companies c on c.id = o.company_id where o.id = ?
                """ + (lock ? " for no key update of o" : ""), (rs, row) -> {
                    var orderedOn = rs.getTimestamp("created_at").toInstant().atZone(BUSINESS_ZONE).toLocalDate();
                    var region = readRegion(rs, "registered_province_snapshot", "registered_city_snapshot");
                    var recipients = new Recipients(rs.getObject("province_reseller_snapshot", UUID.class),
                            rs.getObject("city_reseller_snapshot", UUID.class));
                    return new OrderSource(rs.getObject("company_id", UUID.class), rs.getString("payment_channel"),
                            rs.getString("status"), rs.getBoolean("is_demo"), region, orderedOn,
                            rs.getBoolean("revenue_attribution_locked"), rs.getBoolean("company_region_missing"), recipients, false);
                }, orderId).stream().findFirst().orElseThrow(() -> failure(HttpStatus.NOT_FOUND, "ORDER_NOT_FOUND", "订单不存在"));
        if (original.region() != null || !original.recipients().empty()) return original;
        // Read after the order lock, so a concurrent verifier sees the committed supplement.
        return jdbc.query("select province,city from saas_verified_order_regions where order_id=?",
                (rs, n) -> new OrderSource(original.companyId(), original.channel(), original.status(), original.demo(),
                        readRegion(rs, "province", "city"), original.orderedOn(), false, original.companyRegionMissing(),
                        original.recipients(), true), orderId).stream().findFirst().orElse(original);
    }

    private static RegisteredRegion readRegion(ResultSet rs, String provinceColumn, String cityColumn) throws SQLException {
        var province = rs.getString(provinceColumn);
        return province == null ? null : new RegisteredRegion(province, rs.getString(cityColumn));
    }

    private void lockCompany(UUID companyId) {
        jdbc.queryForObject("select id from auth_companies where id = ? for no key update", UUID.class, companyId);
    }

    private String allocate(UUID orderId, OrderSource order, long amount) {
        return allocate(orderId, order, amount, null);
    }

    private String partnerName(UUID id) {
        return id == null ? null : jdbc.queryForObject("select name from reseller_partners where id=?", String.class, id);
    }

    private AllocationPreview calculate(UUID orderId, OrderSource order, long amount, RevenuePolicy policy, boolean names) {
        var region = order.region();
        var recipients = order.attributionLocked() ? order.recipients() : recipients(region, order.orderedOn(), false);
        var provinceRate = recipients.province() == null ? 0
                : recipients.city() == null ? policy.provinceOnlyRate() : policy.provinceWithCityRate();
        var cityRate = recipients.city() == null ? 0 : policy.cityRate();
        var provinceShare = (amount * provinceRate + 50) / 100;
        // Independent rounding can exceed the receipt by one cent when both shares round up.
        var cityShare = Math.min(amount - provinceShare, (amount * cityRate + 50) / 100);
        return new AllocationPreview(orderId, order.orderedOn(), region, order.attributionLocked(), amount,
                policy.version(), recipients.province(), recipients.city(),
                names ? partnerName(recipients.province()) : null, names ? partnerName(recipients.city()) : null,
                provinceRate, cityRate, provinceShare, cityShare, amount - provinceShare - cityShare);
    }

    private String allocate(UUID orderId, OrderSource order, long amount, AllocationPreview expected) {
        if (order.region() == null) return MISSING_REGION;
        if (order.supplemented() && expected == null) return "请预览并确认补分";
        var policy = activePolicy();
        if (policy == null) return "暂无生效的 SaaS 分益方案";
        var split = calculate(orderId, order, amount, policy, expected != null);
        if (expected != null && !expected.equals(split)) return "分成方案或归属已变化，请重新预览";
        var region = split.region();
        jdbc.queryForList("""
                select id from reseller_partners
                where id = ? or id = ? order by id for no key update
                """, UUID.class, split.provinceId(), split.cityId());
        jdbc.update("""
                insert into saas_order_revenue_shares(order_id, province, city, province_reseller_id, city_reseller_id,
                    province_rate, city_rate, province_share_cents, city_share_cents, headquarters_share_cents, policy_id)
                values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, orderId, region.province(), region.city(),
                split.provinceId(), split.cityId(), split.provinceRate(), split.cityRate(), split.provinceCents(),
                split.cityCents(), split.headquartersCents(), policy.id());
        return null;
    }

    private RevenuePolicy activePolicy() {
        return jdbc.query("select " + POLICY_COLUMNS + "from saas_revenue_policies where status = 'ACTIVE'",
                SaasRevenueService::mapPolicy).stream().findFirst().orElse(null);
    }

    private Recipients recipients(RegisteredRegion region, LocalDate orderedOn, boolean requireActivePartner) {
        if (region == null) return new Recipients(null, null);
        var matches = jdbc.query("""
                with selected_region as (
                    select saas_province_code(?) as province_code, cast(? as text) as province, cast(? as text) as city
                )
                select t.reseller_id, t.city is null as provincial
                from selected_region r cross join reseller_territories t join reseller_partners p on p.id = t.reseller_id
                where (t.province_code = r.province_code or (r.province_code is null and t.province = r.province))
                    and (t.city is null or t.city_code = saas_city_code(r.province_code, r.city)
                        or (t.city_code is null and t.city = r.city))
                    and t.effective_from <= ? and (t.effective_until is null or t.effective_until >= ?)
                    and (not ? or p.status = 'ACTIVE')
                """, (rs, row) -> new TerritoryRecipient(rs.getObject(1, UUID.class), rs.getBoolean(2)),
                region.province(), region.province(), region.city(), orderedOn, orderedOn, requireActivePartner);
        UUID province = null;
        UUID city = null;
        for (var match : matches) {
            if (match.provincial()) {
                if (province != null) throw conflictingTerritory();
                province = match.resellerId();
            } else {
                if (city != null) throw conflictingTerritory();
                city = match.resellerId();
            }
        }
        return new Recipients(province, city);
    }

    private static BusinessApiException failure(HttpStatus status, String code, String message) {
        return new BusinessApiException(status, code, message);
    }

    private record OrderSource(UUID companyId, String channel, String status, boolean demo,
                               RegisteredRegion region, LocalDate orderedOn, boolean attributionLocked,
                               boolean companyRegionMissing, Recipients recipients, boolean supplemented) { }
    private record OccupiedTerritory(UUID resellerId, ResellerTerritoryAssignment assignment) { }
    private record TerritoryRecipient(UUID resellerId, boolean provincial) { }
    private record ResellerAccount(UUID id, boolean provincial) { }
    record Recipients(UUID province, UUID city) {
        boolean empty() { return province == null && city == null; }
    }
    record OrderAttribution(RegisteredRegion region, Recipients recipients) {
        String province() { return region == null ? null : region.province(); }
        String city() { return region == null ? null : region.city(); }
    }
    static SaasSettlementDtos.Status billStatus(boolean voided, long paid, long payable, boolean approved, boolean reviewed) {
        if (voided) return SaasSettlementDtos.Status.VOID;
        if (paid == payable) return SaasSettlementDtos.Status.PAID;
        if (paid > 0) return SaasSettlementDtos.Status.PARTIALLY_PAID;
        if (approved) return SaasSettlementDtos.Status.APPROVED;
        return reviewed ? SaasSettlementDtos.Status.MANAGER_REVIEW : SaasSettlementDtos.Status.FINANCE_REVIEW;
    }
}
