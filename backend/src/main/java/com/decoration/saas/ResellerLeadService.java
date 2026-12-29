package com.decoration.saas;

import com.decoration.shared.api.BusinessApiException;
import jakarta.validation.constraints.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.DataClassRowMapper;
import org.springframework.jdbc.core.namedparam.MapSqlParameterSource;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;

@Service
public class ResellerLeadService {
    private static final ZoneId BUSINESS_ZONE = ZoneId.of("Asia/Shanghai");
    public record Scope(UUID user, UUID partner) {
        boolean admin() { return partner == null; }
    }
    public record Create(@NotBlank @Size(max=120) String name, @NotBlank @Size(max=60) String contact,
                         @NotBlank @Pattern(regexp="[+0-9 ()-]{6,30}") String phone,
                         @Size(max=80) String wechat, @Size(max=40) String companySize,
                         @NotNull @Pattern(regexp="[0-9]{6}") String cityCode,
                         @NotNull @Pattern(regexp="DIRECT|REFERRAL|HQ|RECOMMENDATION|OTHER") String source,
                         @Size(max=60) String plan, LocalDate expectedOn, @Size(max=600) String note,
                         LocalDate nextOn, boolean assign) { }
    public enum Action { PHONE, WECHAT, VISIT, ONLINE, OTHER, ASSIGN, RELEASE, LINK }
    public enum Stage { NEW, CONTACTED, INTERESTED, DEMO, QUOTE, WAITING, LOST, CLOSED }
    public record Change(@Positive int revision, @NotNull Action action, Stage stage,
                         @NotBlank @Size(max=600) String note, LocalDate nextOn) { }
    public record City(String code, String province, String city, String owner, boolean provincial) { }
    public record Summary(String province, String city, int total, int overdue, int registered, int paid) { }
    public record Lead(UUID id, int revision, String name, String contact, String phone, String wechat,
                       String companySize, String source, String plan, LocalDate expectedOn, String note,
                       String province, String city, String cityCode, String ownerName, String progress,
                       LocalDate nextOn, Instant convertedAt, boolean activeOwner, boolean progressOnly) { }
    public record Event(String action, String stage, String note, LocalDate nextOn, Instant happenedAt, String owner) { }
    public record Board(List<City> cities, List<Summary> summaries, List<Lead> items,
                        int total, int today, int overdue, int registered, int paid) { }

    private final NamedParameterJdbcTemplate db;
    public ResellerLeadService(NamedParameterJdbcTemplate db) { this.db = db; }

    private static final String RESPONSIBLE = """
            (:admin or (l.reseller_id=:partner and exists (
                select 1 from saas_service_cities sc where sc.city_code=l.city_code and sc.reseller_id=l.reseller_id)
                and (l.company_id is null or exists(select 1 from saas_service_companies co
                    where co.company_id=l.company_id and co.reseller_id=l.reseller_id))))
            """;
    private static final String ORIGIN = """
            exists(select 1 from saas_sales_leads source
                join saas_regions city on city.code=source.city_code
                join saas_service_provinces province on province.province_code=city.parent_code
                  and province.reseller_id=source.origin_province_id
                where source.id=l.id and source.created_by=:actor and source.origin_province_id=:partner)
            """;
    private static final String VISIBLE = "(" + RESPONSIBLE + " or " + ORIGIN + ")";
    private static MapSqlParameterSource params(Scope scope) {
        return new MapSqlParameterSource().addValue("admin", scope.admin()).addValue("partner", scope.partner())
                .addValue("actor", scope.user()).addValue("today", LocalDate.now(BUSINESS_ZONE));
    }

    private static final String FILTER = " from saas_lead_progress l where " + VISIBLE + """
            and (:search='' or strpos(lower(concat_ws(' ',l.name,l.phone,l.contact,l.province,l.city,l.owner_name)),lower(:search))>0)
            and (:stage='' or l.progress=:stage)
            """;

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Board board(Scope scope, String search, String stage, String due, int page) {
        if (search.length()>120 || page<1 || page>100000) throw invalid("请检查搜索条件和页码");
        var p = params(scope).addValue("search", search.strip()).addValue("stage", stage).addValue("offset", (page-1)*20);
        var cities = db.query("""
                select c.code, p.name province, c.name city, r.name owner,
                       (sp.reseller_id=:partner and sc.reseller_id is distinct from :partner) is true provincial
                from saas_regions c join saas_regions p on p.code=c.parent_code
                left join saas_service_cities sc on sc.city_code=c.code
                left join reseller_partners r on r.id=sc.reseller_id
                left join saas_service_provinces sp on sp.province_code=p.code
                where :admin or sc.reseller_id=:partner or sp.reseller_id=:partner order by c.code
                """, p, DataClassRowMapper.newInstance(City.class));
        var summaries = db.query("""
                select province, city, count(*) total, count(*) filter(where next_on<:today) overdue,
                       count(company_id) registered, count(*) filter(where progress='PAID') paid
                from saas_lead_progress l where not :admin and exists (
                    select 1 from saas_current_territories t where t.reseller_id=:partner and t.city is null
                    and t.receives_province_share and t.province_code=l.province_code)
                group by province,city order by province,city
                """, p, DataClassRowMapper.newInstance(Summary.class));
        String dueFilter = switch (due) {
            case "" -> "";
            case "today" -> " and next_on=:today";
            case "overdue" -> " and next_on<:today";
            case "week" -> " and next_on between :today and cast(:today as date)+6";
            case "unassigned" -> " and reseller_id is null and company_id is null and stage not in ('CLOSED','LOST')";
            case "mine" -> " and reseller_id=:partner";
            case "due" -> " and reseller_id=:partner and next_on<=:today";
            default -> throw invalid("请选择有效的跟进范围");
        };
        var counts = db.queryForObject("""
                select count(*), count(*) filter(where next_on=:today), count(*) filter(where next_on<:today),
                       count(company_id), count(*) filter(where progress='PAID')
                """ + FILTER + dueFilter, p, (rs,n) -> new int[]{rs.getInt(1),rs.getInt(2),rs.getInt(3),rs.getInt(4),rs.getInt(5)});
        var rows = db.query("""
                select l.*, exists(select 1 from saas_service_cities sc where sc.city_code=l.city_code
                       and sc.reseller_id=l.reseller_id) active_owner,
                """ + " (" + RESPONSIBLE + ") is not true progress_only " + FILTER + dueFilter + " " + """
                order by next_on nulls last, created_at desc, id limit 20 offset :offset
                """, p, DataClassRowMapper.newInstance(Lead.class));
        return new Board(cities,summaries,rows,counts[0],counts[1],counts[2],counts[3],counts[4]);
    }

    private UUID localPartner(String city, Scope scope, boolean assign) {
        var p = params(scope).addValue("city",city);
        var owners = db.query("""
                select sc.reseller_id from saas_regions c left join saas_service_cities sc on sc.city_code=c.code
                where c.code=:city and c.parent_code is not null
                """,p,(rs,n)->rs.getObject(1,UUID.class));
        if (owners.isEmpty()) throw invalid("请选择有效城市");
        var owner = owners.getFirst();
        if (!scope.admin() && scope.partner().equals(owner)) return owner;
        if (!scope.admin() && !Boolean.TRUE.equals(db.queryForObject("""
                select exists(select 1 from saas_regions c join saas_service_provinces sp
                    on sp.province_code=c.parent_code where c.code=:city and sp.reseller_id=:partner)
                """,p,Boolean.class))) throw forbidden();
        if (assign) {
            if (owner == null) throw invalid("该市暂无唯一有效市代，请先核对辖区");
            return owner;
        }
        return null;
    }

    @Transactional
    public UUID create(Scope scope, Create input) {
        db.getJdbcTemplate().execute("lock table reseller_territories in share mode");
        var owner = localPartner(input.cityCode(), scope, input.assign());
        var phone = input.phone().replaceAll("[^0-9]","");
        if (phone.length()<6 || phone.length()>20) throw invalid("请核对联系电话");
        if (!scope.admin() && input.source().equals("HQ")) throw forbidden();
        var p = params(scope).addValue("owner",owner).addValue("city",input.cityCode())
                .addValue("name",input.name().strip()).addValue("contact",input.contact().strip()).addValue("phone",phone)
                .addValue("wechat",input.wechat()).addValue("size",input.companySize()).addValue("source",input.source())
                .addValue("plan",input.plan()).addValue("expected",input.expectedOn()).addValue("note",input.note())
                .addValue("next",input.nextOn())
                .addValue("origin",!scope.admin() && !scope.partner().equals(owner) ? scope.partner() : null);
        try {
            var id = db.queryForObject("""
                    insert into saas_sales_leads(city_code,reseller_id,created_by,name,contact,phone,wechat,company_size,
                        source,plan,expected_on,note,next_on,origin_province_id)
                    values(:city,:owner,:actor,:name,:contact,:phone,:wechat,:size,:source,:plan,:expected,:note,:next,:origin)
                    returning id
                    """,p,UUID.class);
            event(p.addValue("id",id), "CREATE","录入客户线索");
            return id;
        } catch (DuplicateKeyException duplicate) {
            throw conflict("该城市已有同名企业或相同电话的有效线索，请核对后再录入");
        }
    }

    public List<Event> history(Scope scope, UUID id) {
        var list = db.query("""
                select e.action,e.stage,case when
                """ + RESPONSIBLE + """
                then e.note else '进度更新' end note,e.next_on,e.happened_at,r.name owner from saas_lead_events e
                join saas_sales_leads l on l.id=e.lead_id left join reseller_partners r on r.id=e.reseller_id
                where l.id=:id and
                """ + VISIBLE + " order by e.revision desc", params(scope).addValue("id",id), DataClassRowMapper.newInstance(Event.class));
        if (list.isEmpty()) throw missing();
        return list;
    }

    private record Current(int revision, String city, UUID owner, String name, String stage, UUID company, boolean responsible) { }

    @Transactional
    public UUID change(Scope scope, UUID id, Change change) {
        var p = params(scope).addValue("id",id);
        if (change.action()==Action.ASSIGN) db.getJdbcTemplate().execute("lock table reseller_territories in share mode");
        var row = db.query("select revision,city_code,reseller_id,name,stage,company_id," + RESPONSIBLE
                + " from saas_sales_leads l where l.id=:id and "
                + VISIBLE + " for update",p,(rs,n)-> new Current(rs.getInt(1),rs.getString(2),rs.getObject(3,UUID.class),
                rs.getString(4),rs.getString(5),rs.getObject(6,UUID.class),rs.getBoolean(7))).stream().findFirst().orElseThrow(ResellerLeadService::missing);
        if (row.revision()!=change.revision()) throw conflict("线索已更新，请刷新后重试");
        if (row.company()!=null) throw conflict("已转化，请在企业管理中继续跟进");
        if (!row.responsible() && change.action()!=Action.ASSIGN) throw forbidden();
        switch(change.action()) {
            case ASSIGN, RELEASE -> {
                if (!scope.admin() && (change.action()!=Action.ASSIGN || row.owner()!=null
                        || row.responsible() || List.of("LOST","CLOSED").contains(row.stage()))) throw forbidden();
                var owner = localPartner(row.city(),scope,change.action()==Action.ASSIGN);
                if (java.util.Objects.equals(row.owner(),owner)) throw conflict("负责人没有变化");
                db.update("update saas_sales_leads set reseller_id=:owner, revision=revision+1 where id=:id",
                        p.addValue("owner",owner));
            }
            case LINK -> {
                if (List.of("LOST","CLOSED").contains(row.stage())) throw conflict("请先恢复跟进");
                var candidates = db.queryForList("""
                        select c.id from auth_companies c where not c.is_demo and c.registered_city_code=:city
                            and lower(trim(c.name))=lower(:name) and (:admin or exists(
                            select 1 from saas_service_companies sc where sc.company_id=c.id and sc.reseller_id=:partner))
                        limit 2
                        """,p.addValue("city",row.city()).addValue("name",row.name()), UUID.class);
                if (candidates.size()!=1) throw conflict("未找到唯一可关联的同城同名企业，请核对注册名称和服务归属");
                try {
                    db.update("""
                            update saas_sales_leads set company_id=:company,converted_at=now(),next_on=null,revision=revision+1
                            where id=:id
                            """,p.addValue("company",candidates.getFirst()));
                } catch (DuplicateKeyException duplicate) { throw conflict("该企业已关联其他线索"); }
            }
            default -> {
                if (change.stage()==null) throw invalid("请选择跟进阶段");
                boolean closed = change.stage()==Stage.LOST || change.stage()==Stage.CLOSED;
                try {
                    db.update("""
                            update saas_sales_leads set stage=:stage,next_on=:next,revision=revision+1 where id=:id
                            """,p.addValue("stage",change.stage().name()).addValue("next",closed ? null : change.nextOn()));
                } catch (DuplicateKeyException duplicate) { throw conflict("同城已有相同企业或电话的有效线索"); }
            }
        }
        event(p,change.action().name(),change.note().strip());
        return id;
    }

    private void event(MapSqlParameterSource p,String action,String note) {
        db.update("""
                insert into saas_lead_events(lead_id,revision,actor_id,reseller_id,action,stage,note,next_on)
                select id,revision,:actor,reseller_id,:action,case when company_id is null then stage else 'REGISTERED' end,
                       :message,next_on from saas_sales_leads where id=:id
                """,p.addValue("action",action).addValue("message",note));
    }
    private static BusinessApiException invalid(String message) { return new BusinessApiException(HttpStatus.BAD_REQUEST,"INVALID_LEAD",message); }
    private static BusinessApiException conflict(String message) { return new BusinessApiException(HttpStatus.CONFLICT,"LEAD_CONFLICT",message); }
    private static BusinessApiException forbidden() { return new BusinessApiException(HttpStatus.FORBIDDEN,"LEAD_SCOPE","当前账号无权执行该操作"); }
    private static BusinessApiException missing() { return new BusinessApiException(HttpStatus.NOT_FOUND,"LEAD_NOT_FOUND","线索不存在或已移交"); }
}
