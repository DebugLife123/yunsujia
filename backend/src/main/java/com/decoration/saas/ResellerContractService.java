package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import jakarta.validation.constraints.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.DataClassRowMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

@Service
public class ResellerContractService {
    private final JdbcTemplate db;
    private final SaasRevenueService revenue;
    private final AdminAuditLogService audit;

    public ResellerContractService(JdbcTemplate db, SaasRevenueService revenue, AdminAuditLogService audit) {
        this.db = db;
        this.revenue = revenue;
        this.audit = audit;
    }

    public record Draft(@NotNull UUID resellerId, @NotBlank @Size(max=80) String number,
                        @NotBlank @Size(max=160) String subject, @NotBlank @Size(max=60) String legalName,
                        @NotBlank @Size(max=60) String contact, @NotBlank @Size(max=60) String phone,
                        @NotNull @Pattern(regexp="[a-zA-Z0-9]{18}") String creditCode,
                        @NotNull @Pattern(regexp="[0-9]{6}") String provinceCode,
                        @Pattern(regexp="[0-9]{6}") String cityCode,
                        @NotNull LocalDate startsOn, @NotNull LocalDate endsOn, UUID previousId, int revision) {}
    public enum Action { SUBMIT, RETURN, SIGN, VOID, TERMINATE }
    public record Change(@NotNull Action action, @Positive int revision, LocalDate date, @Size(max=400) String reason) {}
    public record Contract(UUID id, UUID resellerId, String resellerCode, String resellerName, String number,
                           String subject, String legalName, String contact, String phone, String creditCode,
                           String provinceCode, String cityCode, String province, String city, LocalDate startsOn,
                           LocalDate endsOn, LocalDate signedOn, LocalDate terminatedOn, String reason,
                           UUID previousId, String previousNumber, String renewalNumber, String status, String reminder,
                           String payoutHolder, String payoutBank, String payoutTail, String payoutReference,
                           int revision, UUID territoryId) {}
    public record Attachment(UUID id, UUID contractId, String kind, int version, String name, Instant uploadedAt) {}
    public record Archive(List<Contract> contracts, List<Attachment> files) {}

    @Transactional(readOnly=true, isolation=Isolation.REPEATABLE_READ)
    public Archive archive(UUID owner) {
        String where = owner==null ? "" : " where c.reseller_id=? and c.state='SIGNED'";
        Object[] args = owner==null ? new Object[0] : new Object[]{owner};
        var rows = db.query("select c.* from " + (owner==null ? "saas_contract_status" : "saas_owner_contract_status")
                + " c" + where + " order by c.updated_at desc,c.id",
                DataClassRowMapper.newInstance(Contract.class), args);
        var files = db.query("""
                select f.id,f.contract_id,f.kind,f.version,f.name,f.uploaded_at from saas_contract_files f
                join saas_reseller_contracts c on c.id=f.contract_id
                """ + where + " order by f.uploaded_at desc,f.version desc",
                DataClassRowMapper.newInstance(Attachment.class), args);
        return new Archive(rows,files);
    }

    private Contract locked(UUID id) {
        db.queryForList("select id from saas_reseller_contracts where id=? for update",UUID.class,id);
        return db.query("select * from saas_contract_status where id=?",
                DataClassRowMapper.newInstance(Contract.class),id).stream().findFirst().orElseThrow(ResellerContractService::missing);
    }

    @Transactional
    public UUID save(UUID actor, UUID id, Draft d) {
        revenue.lockTerritorySchedule();
        revenue.requireAssignablePartner(d.resellerId());
        if (!SaasRevenueService.validTerritoryDate(d.startsOn()) || !SaasRevenueService.validTerritoryDate(d.endsOn())
                || d.endsOn().isBefore(d.startsOn())) throw invalid("请核对合同起止日期");
        if (!Boolean.TRUE.equals(db.queryForObject("""
                select exists(select 1 from saas_regions p join reseller_partners r on r.id=?
                    where p.code=? and p.parent_code is null and (cast(? as text) is null or
                       exists(select 1 from saas_regions c where c.code=? and c.parent_code=p.code)))
                """,Boolean.class,d.resellerId(),d.provinceCode(),d.cityCode(),d.cityCode()))) throw invalid("请选择有效代理和所属省市");
        if (d.previousId()!=null) {
            var old = locked(d.previousId());
            if (old.territoryId()==null || old.terminatedOn()!=null || !old.resellerId().equals(d.resellerId())
                    || !old.provinceCode().equals(d.provinceCode()) || !java.util.Objects.equals(old.cityCode(),d.cityCode())
                    || !old.endsOn().plusDays(1).equals(d.startsOn()))
                throw conflict("续签必须沿用原代理与辖区，从原合同到期次日开始");
        }
        var number = d.number().strip().toUpperCase(Locale.ROOT);
        if (number.length()>80) throw invalid("合同编号过长");
        try {
            if (id==null) {
                id=UUID.randomUUID();
                db.update("""
                        insert into saas_reseller_contracts(id,reseller_id,number,subject,legal_name,contact,phone,credit_code,
                            province_code,city_code,starts_on,ends_on,previous_id,created_by) values(?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                        """,id,d.resellerId(),number,d.subject().strip(),d.legalName().strip(),d.contact().strip(),d.phone().strip(),
                        d.creditCode().toUpperCase(Locale.ROOT),d.provinceCode(),d.cityCode(),d.startsOn(),d.endsOn(),d.previousId(),actor);
            } else {
                var current=locked(id);
                if (!current.resellerId().equals(d.resellerId()) || !java.util.Objects.equals(current.previousId(),d.previousId())
                        || !current.status().equals("DRAFT") || current.revision()!=d.revision()) throw stale();
                db.update("""
                        update saas_reseller_contracts set number=?,subject=?,legal_name=?,contact=?,phone=?,credit_code=?,
                            province_code=?,city_code=?,starts_on=?,ends_on=?,revision=revision+1,updated_at=statement_timestamp()
                        where id=?
                        """,number,d.subject().strip(),d.legalName().strip(),d.contact().strip(),d.phone().strip(),
                        d.creditCode().toUpperCase(Locale.ROOT),d.provinceCode(),d.cityCode(),d.startsOn(),d.endsOn(),id);
            }
        } catch (DuplicateKeyException duplicate) { throw conflict("合同编号已存在，或原合同已有续签记录"); }
        audit.record(actor,"RESELLER_CONTRACT_SAVE","CONTRACT",id,"保存合同草稿 " + number);
        return id;
    }

    @Transactional
    public UUID change(UUID actor, UUID id, Change change) {
        revenue.lockTerritorySchedule();
        var c = locked(id);
        if (c.revision()!=change.revision()) throw stale();
        var today = LocalDate.now(SaasRevenueService.BUSINESS_ZONE);
        var date = change.date();
        var reason = change.reason()==null ? "" : change.reason().strip();
        switch (change.action()) {
            case SUBMIT, RETURN, VOID -> {
                boolean draft=c.status().equals("DRAFT"), pending=c.status().equals("PENDING");
                var state = switch (change.action()) {
                    case SUBMIT -> { if (!draft) throw stale(); yield "PENDING"; }
                    case RETURN -> { if (!pending) throw stale(); yield "DRAFT"; }
                    default -> {
                        if (!draft && !pending) throw stale();
                        if (reason.isBlank()) throw invalid("请填写作废原因");
                        yield "VOID";
                    }
                };
                db.update("update saas_reseller_contracts set state=?,reason=? where id=?",state,state.equals("VOID")?reason:null,id);
            }
            case SIGN -> {
                revenue.requireAssignablePartner(c.resellerId());
                if (!c.status().equals("PENDING")) throw stale();
                if (date==null || date.isAfter(today) || date.isAfter(c.endsOn()) || !SaasRevenueService.validTerritoryDate(date))
                    throw invalid("签订日期不能晚于今天或合同截止日");
                sign(c,actor,date,today);
            }
            case TERMINATE -> {
                if (c.territoryId()==null || c.terminatedOn()!=null || today.isBefore(c.startsOn()) || today.isAfter(c.endsOn()))
                    throw stale();
                if (c.renewalNumber()!=null) throw conflict("已有续签安排，请先核对续签记录");
                if (reason.isBlank() || date==null || date.isBefore(today) || !date.isBefore(c.endsOn()))
                    throw invalid("请填写原因和最后有效日，不能追溯终止或晚于原到期日前一天");
                db.update("update reseller_territories set effective_until=? where id=?",date,c.territoryId());
                db.update("update saas_reseller_contracts set terminated_on=?,reason=? where id=?",date,reason,id);
            }
        }
        db.update("update saas_reseller_contracts set revision=revision+1,updated_at=statement_timestamp() where id=?",id);
        audit.record(actor,"RESELLER_CONTRACT_"+change.action(),"CONTRACT",id,c.number() + (date==null ? "" : " · " + date));
        return id;
    }

    private void sign(Contract c,UUID actor, LocalDate signed, LocalDate today) {
        // Allow backfilling an existing assignment, but never create ownership for an elapsed period.
        var overlaps = db.query("""
                select id,reseller_id,effective_from,effective_until from reseller_territories
                where province_code=? and city_code is not distinct from cast(? as varchar)
                    and (city is null)=? and effective_from<=? and (effective_until is null or effective_until>=?)
                """,(rs,n)->new Period(rs.getObject(1,UUID.class),rs.getObject(2,UUID.class),
                rs.getObject(3,LocalDate.class),rs.getObject(4,LocalDate.class)),c.provinceCode(),c.cityCode(),
                c.cityCode()==null,c.endsOn(),c.startsOn());
        UUID territory;
        if (overlaps.isEmpty()) {
            if (c.startsOn().isBefore(today)) throw conflict("不能补建历史授权，请核对原辖区的生效日");
            territory=revenue.addTerritory(c.resellerId(),actor,new SaasRevenueDtos.CreateTerritoryAssignmentRequest(
                    c.provinceCode(),c.cityCode(),c.cityCode()==null,c.startsOn(),null)).id();
        } else {
            var existing=overlaps.getFirst();
            if (overlaps.size()>1 || !existing.owner().equals(c.resellerId()) || !existing.start().equals(c.startsOn())
                    || (existing.end()!=null && !existing.end().equals(c.endsOn()))
                    || (existing.end()==null && c.endsOn().isBefore(today))
                    || Boolean.TRUE.equals(db.queryForObject("select exists(select 1 from saas_reseller_contracts where territory_id=?)",
                        Boolean.class,existing.id()))) throw conflict("与已有辖区或合同重叠。补录须与原代理、辖区及已有起止日期一致");
            territory=existing.id();
        }
        db.update("update reseller_territories set effective_until=? where id=?",c.endsOn(),territory);
        db.update("""
                update saas_reseller_contracts set state='SIGNED',signed_on=?,territory_id=?,
                    (payout_holder,payout_bank,payout_tail,payout_reference)=
                    (select account_holder,bank_name,account_last_four,contract_reference
                     from saas_reseller_payout_accounts where reseller_id=?)
                where id=?
                """,signed,territory,c.resellerId(),c.id());
    }

    private record Period(UUID id,UUID owner,LocalDate start,LocalDate end) {}
    static BusinessApiException invalid(String msg) { return new BusinessApiException(HttpStatus.BAD_REQUEST,"INVALID_CONTRACT",msg); }
    static BusinessApiException conflict(String msg) { return new BusinessApiException(HttpStatus.CONFLICT,"CONTRACT_CONFLICT",msg); }
    static BusinessApiException stale() { return conflict("合同状态或版本已变化，请刷新后重试"); }
    static BusinessApiException missing() { return new BusinessApiException(HttpStatus.NOT_FOUND,"CONTRACT_NOT_FOUND","找不到该合同或附件"); }
}
