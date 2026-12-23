package com.decoration.saas;

import com.decoration.business.PublicCaseCatalogService;
import com.decoration.business.PublicCompanyService;
import com.decoration.business.BusinessAssetService;
import com.decoration.business.InquiryDtos;
import com.decoration.business.InquiryService;
import com.decoration.design.InspirationSubmissionService;
import com.decoration.material.MaterialCatalogService;
import com.decoration.saas.PersonalCreditService;
import com.decoration.shared.api.BusinessApiException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.oauth2.jwt.JwtException;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;

import java.sql.DriverManager;
import java.nio.file.Path;
import java.util.UUID;


import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest
@AutoConfigureMockMvc
class AdminSaasIntegrationTest {
    private static final String SCHEMA = "decoration_admin_saas_test_" + UUID.randomUUID().toString().replace("-", "");
    private static final String URL = env("DATABASE_TEST_URL", "jdbc:postgresql://localhost:5432/decoration");
    private static final String USER = env("DATABASE_TEST_USERNAME", env("DATABASE_USERNAME", "decoration"));
    private static final String PASSWORD = env("DATABASE_TEST_PASSWORD", env("DATABASE_PASSWORD", "decoration"));
    private static final String ACCOUNT_PASSWORD = "Test-account-2026!";

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> URL + (URL.contains("?") ? "&" : "?") + "currentSchema=" + SCHEMA);
        registry.add("spring.datasource.username", () -> USER);
        registry.add("spring.datasource.password", () -> PASSWORD);
        registry.add("spring.flyway.schemas", () -> SCHEMA);
        registry.add("spring.flyway.default-schema", () -> SCHEMA);
    }
    @AfterAll static void cleanup() throws Exception {
        try (var connection = DriverManager.getConnection(URL, USER, PASSWORD); var statement = connection.createStatement()) {
            statement.execute("drop schema if exists " + SCHEMA + " cascade");
        }
    }
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired SaasSubscriptionService service;
    private final UUID actor = UUID.randomUUID();
    private JwtRequestPostProcessor role(String role) {
        return jwt().jwt(token -> token.subject(actor.toString())).authorities(new SimpleGrantedAuthority("ROLE_" + role));
    }
    @Test void editsPlansWithValidationAuditAndRoleBoundary() throws Exception {
        var body = """
            {"name":"测试套餐","trialDays":0,"generationQuota":120,"storageLimitBytes":5368709120,
             "materialLimit":201,"caseLimit":51,"monthlyPriceCents":12345,"active":true}
            """;
        mvc.perform(put("/api/v1/admin/saas/plans/STANDARD").with(role("PERSONAL_USER")).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isForbidden());
        mvc.perform(put("/api/v1/admin/saas/plans/STANDARD").with(role("PLATFORM_ADMIN")).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.monthlyPriceCents").value(12345));
        assertEquals(1, jdbc.queryForObject("select count(*) from admin_audit_logs where actor_id = ? and action = 'SAAS_PLAN_UPDATE'", Integer.class, actor));
        mvc.perform(put("/api/v1/admin/saas/plans/STANDARD").with(role("PLATFORM_ADMIN")).contentType(MediaType.APPLICATION_JSON).content(body.replace("12345", "-1")))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/v1/admin/saas/plans/TRIAL").with(role("PLATFORM_ADMIN")).contentType(MediaType.APPLICATION_JSON).content(body.replace("true", "false")))
                .andExpect(status().isBadRequest());
    }
    @Test void ordersSnapshotPriceAndEnforceOwnershipAndTerminalState() throws Exception {
        UUID company = UUID.randomUUID(), other = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id,name,created_at) values (?, '套餐测试企业', now()), (?, '其他企业', now())", company, other);
        var order = service.createOrder(company, new SaasDtos.CreateOrderRequest("PRO"), UUID.randomUUID().toString());
        var originalPrice = order.amountCents();
        jdbc.update("update saas_plans set monthly_price_cents = monthly_price_cents + 100 where code = 'PRO'");
        assertEquals(originalPrice, service.adminOrderDetail(order.id()).order().amountCents());
        assertThrows(BusinessApiException.class, () -> service.cancelOrder(other, order.id()));
        assertEquals(SaasDtos.OrderStatus.CANCELLED, service.cancelOrder(company, order.id()).status());
        assertThrows(BusinessApiException.class, () -> service.cancelOrder(company, order.id()));
        assertThrows(BusinessApiException.class, () -> service.confirmSandbox(order.id()));
        mvc.perform(get("/api/v1/admin/subscription/orders/" + order.id()).with(role("PERSONAL_USER"))).andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/admin/subscription/orders").param("query", order.orderNo()).param("status", "CANCELLED").with(role("PLATFORM_ADMIN")))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(1));
    }
    private static String env(String name, String fallback) { var value = System.getenv(name); return value == null || value.isBlank() ? fallback : value; }
}
