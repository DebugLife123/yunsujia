package com.decoration.saas;

import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.text.Normalizer;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.UUID;

import static com.decoration.saas.SaasRevenueDtos.RegisteredRegion;

@Service
public class SaasRegionCatalog {
    private final JdbcTemplate jdbc;

    public SaasRegionCatalog(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record PromotionProvince(UUID resellerId, String code, String shortName) {}

    public List<PromotionProvince> promotionProvinces(String code) {
        var matches = jdbc.query("""
                select distinct t.reseller_id, t.province_code, r.short_name
                from reseller_partners p join saas_current_territories t on t.reseller_id=p.id
                join saas_regions r on r.code=t.province_code
                where p.promotion_code=?
                """, (rs, row) -> new PromotionProvince(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3)),
                code.strip().toUpperCase(Locale.ROOT));
        if (matches.isEmpty()) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_PROMOTION_CODE",
                    "推广码无效或已停用，请核对后重试，也可以清空推广码继续注册");
        }
        return matches;
    }

    public List<ProvinceOption> provinces(String promotionCode) {
        var allowed = promotionCode == null || promotionCode.isBlank() ? null
                : promotionProvinces(promotionCode).stream().map(PromotionProvince::code).toList();
        return jdbc.query("""
                select p.code, p.name, c.code as city_code, c.name as city_name
                from saas_regions p join saas_regions c on c.parent_code = p.code
                where p.parent_code is null order by p.code, c.code
                """, rs -> {
            var provinces = new LinkedHashMap<String, ProvinceOption>();
            while (rs.next()) {
                var code = rs.getString("code");
                if (allowed != null && !allowed.contains(code)) continue;
                var province = provinces.get(code);
                if (province == null) {
                    province = new ProvinceOption(code, rs.getString("name"), new ArrayList<>());
                    provinces.put(code, province);
                }
                province.cities().add(new CityOption(rs.getString("city_code"), rs.getString("city_name")));
            }
            return List.copyOf(provinces.values());
        });
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void assignInitialService(UUID companyId) {
        jdbc.execute("lock table reseller_territories, reseller_partners in share mode");
        jdbc.update("""
                with assigned as (
                    insert into company_reseller_links(company_id, reseller_id)
                    select c.id, sc.reseller_id
                    from auth_companies c join saas_service_cities sc
                        on sc.province_code=c.registered_province_code and sc.city_code=c.registered_city_code
                    where c.id=? and not c.is_demo and c.service_revision=0
                    on conflict (company_id) do nothing
                    returning company_id, reseller_id
                ), recorded as (
                    insert into saas_company_handovers(company_id, revision, next_reseller, actor_id, reason)
                    select company_id, 1, reseller_id, '00000000-0000-0000-0000-000000000000',
                           '企业注册时按注册地自动分配市代' from assigned
                    returning company_id
                )
                update auth_companies set service_revision=1 where id in (select company_id from recorded)
                """, companyId);
    }

    public RegisteredRegion requireRegion(RegisteredRegion input) {
        if (input == null) throw new BusinessApiException(HttpStatus.BAD_REQUEST,
                "INVALID_REGISTERED_REGION", "请填写注册省市");
        return requireRegion(input.province(), input.city());
    }

    public RegisteredRegion requireRegion(String province, String city) {
        var region = find(province, city);
        if (city == null || region == null) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REGISTERED_REGION", "请选择对应的省份和城市");
        }
        return region;
    }

    RegisteredRegion requireTerritory(String province, String city) {
        var region = find(province, city);
        if (region == null) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_TERRITORY", "请选择有效的省份及所属城市");
        }
        return region;
    }

    RegisteredRegion find(String province, String city) {
        return jdbc.query("""
                select p.short_name as province, c.short_name as city
                from saas_regions p
                left join saas_regions c on c.code = saas_city_code(p.code, ?)
                where p.code = saas_province_code(?) and (cast(? as text) is null or c.code is not null)
                """, (rs, row) -> new RegisteredRegion(rs.getString("province"), rs.getString("city")),
                clean(city), clean(province), city).stream().findFirst().orElse(null);
    }

    private static String clean(String raw) {
        if (raw != null && raw.chars().anyMatch(Character::isISOControl)) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REGISTERED_REGION", "区域含无效字符");
        }
        return raw == null ? null : Normalizer.normalize(raw, Normalizer.Form.NFKC).strip();
    }

    public record ProvinceOption(String code, String name, List<CityOption> cities) { }

    public record CityOption(String code, String name) { }
}
