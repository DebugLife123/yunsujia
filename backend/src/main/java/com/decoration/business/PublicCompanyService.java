package com.decoration.business;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

import static com.decoration.business.PublicCompanyDtos.PublicCompany;
import static com.decoration.business.InquiryDtos.ProjectInquiryCompany;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;

@Service
public class PublicCompanyService {
    private static final String VISIBLE_COMPANIES = """
            from auth_companies c
            join company_certifications cert on cert.company_id = c.id and cert.status = 'APPROVED'
            left join company_profiles p on p.company_id = c.id
            where c.is_demo = false
              and not exists (select 1 from auth_users u where u.company_id = c.id and u.role = 'COMPANY_ADMIN' and u.account_status <> 'ACTIVE')
            """;

    private final JdbcTemplate jdbc;

    public PublicCompanyService(JdbcTemplate jdbc) { this.jdbc = jdbc; }

    private static final String PUBLIC_COMPANIES = """
            select c.id, coalesce(p.name, c.name) as name, p.city, p.services, p.intro,
                   p.service_areas, p.business_hours, p.public_contact_name, p.public_contact_info,
                   p.logo_asset_id, p.storefront_asset_id, p.updated_at, c.directory_sample,
                   (select count(*) from business_cases b where b.company_id = c.id and b.status = 'published') as case_count,
                   (select count(*) from material_quotes m where m.company_id = c.id and m.valid_until >= current_date
                       and m.admin_hidden = false and m.review_status = 'APPROVED') as material_count
            from auth_companies c
            join company_certifications cert on cert.company_id = c.id and cert.status = 'APPROVED'
            left join company_profiles p on p.company_id = c.id
            where (c.is_demo = false or c.directory_sample) and not exists (
                select 1 from auth_users u where u.company_id = c.id and u.role = 'COMPANY_ADMIN' and u.account_status <> 'ACTIVE')
            """;

    @Transactional(readOnly = true)
    public PublicCompany get(UUID companyId) {
        return jdbc.query(PUBLIC_COMPANIES + " and c.id = ?", this::mapCompany, companyId).stream().findFirst()
                .orElseThrow(() -> new com.decoration.shared.api.BusinessApiException(org.springframework.http.HttpStatus.NOT_FOUND,
                        "NOT_FOUND", "企业主页不存在"));
    }

    @Transactional(readOnly = true)
    public PublicCompanyDtos.DirectoryPage list(String query, int page, int size) {
        var rows = jdbc.query(PUBLIC_COMPANIES + """
                and strpos(lower(concat_ws(' ', coalesce(p.name, c.name), p.city, p.services, p.service_areas)), lower(?)) > 0
                order by p.updated_at desc nulls last, c.id limit ? offset ?
                """, this::mapCompany, query.trim(), size + 1, (long) (page - 1) * size);
        return new PublicCompanyDtos.DirectoryPage(rows.stream().limit(size).toList(), rows.size() > size);
    }

    private PublicCompany mapCompany(ResultSet rs, int row) throws SQLException {
        var updated = rs.getTimestamp("updated_at");
        return new PublicCompany(rs.getObject("id", UUID.class), rs.getString("name"), rs.getString("city"),
                rs.getString("services"), rs.getString("intro"), splitAreas(rs.getString("service_areas")),
                rs.getString("business_hours"), rs.getString("public_contact_name"), rs.getString("public_contact_info"),
                rs.getObject("logo_asset_id", UUID.class), rs.getObject("storefront_asset_id", UUID.class),
                rs.getLong("case_count"), rs.getLong("material_count"), "APPROVED", rs.getBoolean("directory_sample"), updated == null ? null : updated.toInstant());
    }

    public List<ProjectInquiryCompany> inquiryCompanies(String query) {
        return jdbc.query("select c.id, coalesce(p.name, c.name) as name, p.city " + VISIBLE_COMPANIES + """
                  and (? = '' or strpos(lower(coalesce(p.name, c.name)), lower(?)) > 0
                    or strpos(lower(coalesce(p.city, '')), lower(?)) > 0)
                order by name, c.id limit 100
                """, (rs, row) -> new ProjectInquiryCompany(rs.getObject("id", UUID.class),
                rs.getString("name"), rs.getString("city")), query, query, query);
    }

    ProjectInquiryCompany requireInquiryCompany(UUID companyId) {
        var matches = jdbc.query("select c.id, coalesce(p.name, c.name) as name, p.city " + VISIBLE_COMPANIES + " and c.id = ?",
                (rs, row) -> new ProjectInquiryCompany(rs.getObject("id", UUID.class), rs.getString("name"),
                        rs.getString("city")), companyId);
        if (matches.isEmpty()) throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "该企业当前无法接收询价");
        return matches.getFirst();
    }

    private static List<String> splitAreas(String value) {
        if (value == null || value.isBlank()) return List.of();
        return Arrays.stream(value.split("[,，、\\n]"))
                .map(String::trim).filter(item -> !item.isBlank()).distinct().limit(20).toList();
    }
}
