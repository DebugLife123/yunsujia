package com.decoration.business;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;

import java.sql.DriverManager;
import java.sql.Timestamp;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.UUID;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class BusinessDataPostgresIntegrationTest {
    private static final UUID COMPANY_A = UUID.fromString("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa");
    private static final UUID COMPANY_B = UUID.fromString("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb");
    private static final String TEST_SCHEMA = "decoration_test_" + UUID.randomUUID().toString().replace("-", "");
    private static final Path CLEANUP_STORAGE_ROOT = Path.of(System.getProperty("java.io.tmpdir"), TEST_SCHEMA + "-uploads");
    private static final String DATABASE_URL = env("DATABASE_TEST_URL", "jdbc:postgresql://localhost:5432/decoration");
    private static final String DATABASE_USERNAME = env("DATABASE_TEST_USERNAME", env("DATABASE_USERNAME", "decoration"));
    private static final String DATABASE_PASSWORD = env("DATABASE_TEST_PASSWORD", env("DATABASE_PASSWORD", "decoration"));

    @DynamicPropertySource
    static void configureDatabase(DynamicPropertyRegistry registry) {
        var separator = DATABASE_URL.contains("?") ? "&" : "?";
        registry.add("spring.datasource.url", () -> DATABASE_URL + separator + "currentSchema=" + TEST_SCHEMA);
        registry.add("spring.datasource.username", () -> DATABASE_USERNAME);
        registry.add("spring.datasource.password", () -> DATABASE_PASSWORD);
        registry.add("spring.flyway.schemas", () -> TEST_SCHEMA);
        registry.add("spring.flyway.default-schema", () -> TEST_SCHEMA);
        registry.add("app.storage.local-dir", () -> CLEANUP_STORAGE_ROOT.toString());
        registry.add("app.saas.sandbox-payments-enabled", () -> "true");
    }

    @AfterAll
    static void dropTestSchema() throws Exception {
        try (var connection = DriverManager.getConnection(DATABASE_URL, DATABASE_USERNAME, DATABASE_PASSWORD);
             var statement = connection.createStatement()) {
            statement.execute("drop schema if exists " + TEST_SCHEMA + " cascade");
        }
    }

    @Autowired private MockMvc mockMvc;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private JwtDecoder jwtDecoder;
    @Autowired private BusinessAssetCleanupService assetCleanup;
    @Autowired private AdminAuditLogService auditLogService;

    @BeforeEach
    void clearRows() {
        jdbc.update("delete from admin_audit_logs");
        jdbc.update("delete from certification_payment_orders");
        jdbc.update("delete from saas_usage_ledger");
        jdbc.update("delete from saas_orders");
        jdbc.update("delete from company_subscriptions");
        jdbc.update("update certification_fee_config set amount_cents = 29900, updated_by = null, updated_at = now() where config_key = 'DEFAULT'");
        jdbc.update("delete from business_idempotency_keys");
        jdbc.update("delete from company_inquiries");
        jdbc.update("delete from business_case_files");
        jdbc.update("delete from business_cases");
        jdbc.update("delete from material_quotes");
        jdbc.update("delete from labor_quotes");
        jdbc.update("delete from company_profiles");
        jdbc.update("delete from company_certifications");
        jdbc.update("delete from company_style_profiles");
    }

    @Test
    void adminUpdatesCertificationFeeAndDemoCompaniesRemainExempt() throws Exception {
        var adminId = UUID.randomUUID();
        var admin = jwt().jwt(token -> token.subject(adminId.toString()).claim("roles", java.util.List.of("PLATFORM_ADMIN")))
                .authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN"));
        mockMvc.perform(put("/api/v1/admin/certification-payments/config").with(admin)
                        .contentType("application/json").content("{\"amountCents\":49900}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.amountCents").value(49900))
                .andExpect(jsonPath("$.data.updatedBy").value(adminId.toString()));

        var demoCompanyId = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, is_demo, created_at) values (?, 'Demo Billing Studio', true, now())", demoCompanyId);
        mockMvc.perform(get("/api/v1/business/certification/payment").with(token(demoCompanyId, "COMPANY_VIEWER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.amountCents").value(49900))
                .andExpect(jsonPath("$.data.eligible").value(true))
                .andExpect(jsonPath("$.data.exempt").value(true));
        org.assertj.core.api.Assertions.assertThat(auditLogService.list(1, 20, "CERTIFICATION_FEE_UPDATE").total()).isEqualTo(1);
    }

    @Test
    void persistsProfilesAndSeparatesCompanies() throws Exception {
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Company A', now())", COMPANY_A);
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/v1/business/profile")
                        .with(token(COMPANY_A, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"name":"Company A Updated","city":"Shanghai","services":"design","intro":"A","publicContactName":"Sales","publicContactInfo":"sales@example.test"}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("Company A Updated"))
                .andExpect(jsonPath("$.data.publicContactName").value("Sales"))
                .andExpect(jsonPath("$.data.publicContactInfo").value("sales@example.test"))
                .andExpect(jsonPath("$.data.version").value(0));

        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select name from auth_companies where id = ?", String.class, COMPANY_A))
                .isEqualTo("Company A Updated");

        mockMvc.perform(get("/api/v1/business/profile").with(token(COMPANY_B, "COMPANY_VIEWER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(org.hamcrest.Matchers.nullValue()));
    }

    @Test
    void createsAndReusesCompanyTrialSubscription() throws Exception {
        var companyId = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Trial Studio', ?)", companyId, now);

        var first = mockMvc.perform(get("/api/v1/business/subscription").with(token(companyId, "COMPANY_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.planCode").value("TRIAL"))
                .andExpect(jsonPath("$.data.planName").value("试用版"))
                .andExpect(jsonPath("$.data.status").value("TRIALING"))
                .andExpect(jsonPath("$.data.generationQuota").value(10))
                .andReturn().getResponse().getContentAsString();
        var firstId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build().readTree(first).path("data").path("id").asText();
        var generationReference = UUID.randomUUID();
        jdbc.update("""
                insert into saas_usage_ledger(subscription_id, company_id, usage_type, units, reference_id, idempotency_key)
                values (?, ?, 'AI_GENERATION', 2, ?, ?)
                """, UUID.fromString(firstId), companyId, generationReference, "generation:" + generationReference);

        mockMvc.perform(get("/api/v1/business/subscription").with(token(companyId, "COMPANY_VIEWER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(firstId))
                .andExpect(jsonPath("$.data.companyId").value(companyId.toString()))
                .andExpect(jsonPath("$.data.generationUsed").value(2));

        mockMvc.perform(get("/api/v1/business/subscription/usage").with(token(companyId, "COMPANY_VIEWER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.generationUsed").value(2))
                .andExpect(jsonPath("$.data.generationRemaining").value(8))
                .andExpect(jsonPath("$.data.entries.length()").value(1));
    }

    @Test
    void companyCanCreateIdempotentPlanOrderAndSandboxSettlementActivatesSubscription() throws Exception {
        var companyId = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Order Studio', now())", companyId);
        var company = token(companyId, "COMPANY_ADMIN");
        mockMvc.perform(get("/api/v1/business/subscription/plans").with(company))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()", org.hamcrest.Matchers.greaterThan(0)));

        var key = "order-test-" + UUID.randomUUID();
        var requestBody = "{\"planCode\":\"STANDARD\"}";
        var first = mockMvc.perform(post("/api/v1/business/subscription/orders").with(company)
                        .header("Idempotency-Key", key).contentType("application/json").content(requestBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andExpect(jsonPath("$.data.amountCents").value(9900))
                .andReturn().getResponse().getContentAsString();
        var orderId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build().readTree(first).path("data").path("id").asText();
        mockMvc.perform(post("/api/v1/business/subscription/orders").with(company)
                        .header("Idempotency-Key", key).contentType("application/json").content(requestBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(orderId));
        mockMvc.perform(get("/api/v1/business/subscription/orders").with(company))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(1));

        var admin = tokenFor(UUID.randomUUID(), null, "PLATFORM_ADMIN");
        mockMvc.perform(get("/api/v1/notifications").with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'ADMIN_SUBSCRIPTION')].title")
                        .value(org.hamcrest.Matchers.hasItem("有新的 SaaS 订阅订单")))
                .andExpect(jsonPath("$.data[?(@.type == 'ADMIN_SUBSCRIPTION')].link")
                        .value(org.hamcrest.Matchers.hasItem("/admin/subscription-orders")));

        var firstSubscription = mockMvc.perform(post("/api/v1/admin/subscription/orders/{orderId}/sandbox-confirm", orderId)
                        .with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.planCode").value("STANDARD"))
                .andExpect(jsonPath("$.data.status").value("ACTIVE"));
        var firstExpiresAt = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(firstSubscription.andReturn().getResponse().getContentAsString()).path("data").path("expiresAt").asText();
        mockMvc.perform(get("/api/v1/notifications").with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'ADMIN_SUBSCRIPTION')]").isEmpty());
        mockMvc.perform(get("/api/v1/business/subscription/orders").with(company))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].status").value("PAID"));

        var second = mockMvc.perform(post("/api/v1/business/subscription/orders").with(company)
                        .header("Idempotency-Key", "order-test-second-" + UUID.randomUUID())
                        .contentType("application/json").content(requestBody))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andReturn().getResponse().getContentAsString();
        var secondOrderId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build().readTree(second).path("data").path("id").asText();
        var secondSubscription = mockMvc.perform(post("/api/v1/admin/subscription/orders/{orderId}/sandbox-confirm", secondOrderId)
                        .with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("ACTIVE"))
                .andReturn().getResponse().getContentAsString();
        var secondExpiresAt = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(secondSubscription).path("data").path("expiresAt").asText();
        org.assertj.core.api.Assertions.assertThat(java.time.Instant.parse(secondExpiresAt))
                .isAfter(java.time.Instant.parse(firstExpiresAt));
    }

    @Test
    void adminCanSearchFilterAndInspectSubscriptionOrderHistory() throws Exception {
        var companyId = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Searchable Studio', now())", companyId);
        var company = token(companyId, "COMPANY_ADMIN");
        var admin = tokenFor(UUID.randomUUID(), null, "PLATFORM_ADMIN");

        var first = mockMvc.perform(post("/api/v1/business/subscription/orders").with(company)
                        .header("Idempotency-Key", "admin-order-search-first-" + UUID.randomUUID())
                        .contentType("application/json").content("{\"planCode\":\"STANDARD\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andReturn().getResponse().getContentAsString();
        var firstTree = com.fasterxml.jackson.databind.json.JsonMapper.builder().build().readTree(first).path("data");
        var firstOrderId = firstTree.path("id").asText();
        var firstOrderNo = firstTree.path("orderNo").asText();

        mockMvc.perform(post("/api/v1/admin/subscription/orders/{orderId}/sandbox-confirm", firstOrderId)
                        .with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.planCode").value("STANDARD"));

        var second = mockMvc.perform(post("/api/v1/business/subscription/orders").with(company)
                        .header("Idempotency-Key", "admin-order-search-second-" + UUID.randomUUID())
                        .contentType("application/json").content("{\"planCode\":\"PRO\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andReturn().getResponse().getContentAsString();
        var secondOrderId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(second).path("data").path("id").asText();

        mockMvc.perform(get("/api/v1/admin/subscription/orders")
                        .param("query", "Searchable Studio")
                        .param("status", "PENDING")
                        .with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].id").value(secondOrderId))
                .andExpect(jsonPath("$.data[0].companyName").value("Searchable Studio"))
                .andExpect(jsonPath("$.data[0].status").value("PENDING"));

        mockMvc.perform(get("/api/v1/admin/subscription/orders")
                        .param("query", firstOrderNo)
                        .with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].orderNo").value(firstOrderNo))
                .andExpect(jsonPath("$.data[0].status").value("PAID"));

        mockMvc.perform(get("/api/v1/admin/subscription/orders/{orderId}", firstOrderId).with(admin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.order.id").value(firstOrderId))
                .andExpect(jsonPath("$.data.order.orderNo").value(firstOrderNo))
                .andExpect(jsonPath("$.data.order.companyName").value("Searchable Studio"))
                .andExpect(jsonPath("$.data.subscription.companyId").value(companyId.toString()))
                .andExpect(jsonPath("$.data.subscription.planCode").value("STANDARD"))
                .andExpect(jsonPath("$.data.companyOrders.length()").value(2));

        mockMvc.perform(get("/api/v1/admin/subscription/orders/{orderId}", UUID.randomUUID()).with(admin))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ORDER_NOT_FOUND"));
    }

    @Test
    void blocksNewBusinessRecordsWhenSubscriptionQuotaIsReached() throws Exception {
        var companyId = UUID.randomUUID();
        var planId = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Limited Studio', ?)", companyId, now);
        jdbc.update("""
                insert into saas_plans(id, code, name, trial_days, generation_quota, storage_limit_bytes,
                    material_limit, case_limit, monthly_price_cents, active)
                values (?, ?, 'Limited test plan', 0, 10, 1048576, 1, 1, 0, true)
                """, planId, "LIMITED_" + companyId.toString().replace("-", "").substring(0, 12));
        jdbc.update("""
                insert into company_subscriptions(company_id, plan_id, status, started_at, expires_at, trial_ends_at)
                values (?, ?, 'ACTIVE', ?, ?, null)
                """, companyId, planId, now, Timestamp.from(Instant.now().plusSeconds(86_400L * 30)));

        var material = """
                {"name":"Limited oak","spec":"solid","unit":"sqm","price":12.50,"category":"floor","region":"Shanghai","validUntil":"%s"}
                """.formatted(futureDate());
        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(companyId, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "limited-material-0001")
                        .contentType("application/json").content(material))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(companyId, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "limited-material-0002")
                        .contentType("application/json").content(material.replace("Limited oak", "Limited pine")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SUBSCRIPTION_LIMIT_REACHED"));

        var caseBody = "{\"title\":\"Limited case 1\"}";
        mockMvc.perform(post("/api/v1/business/cases")
                        .with(token(companyId, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "limited-case-0001")
                        .contentType("application/json").content(caseBody))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/v1/business/cases")
                        .with(token(companyId, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "limited-case-0002")
                        .contentType("application/json").content(caseBody.replace("case 1", "case 2")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SUBSCRIPTION_LIMIT_REACHED"));
    }

    @Test
    void generationQuotaIsReservedAtTaskCreationAndReleasedAfterFinalFailure() throws Exception {
        var companyId = UUID.randomUUID();
        var projectId = UUID.randomUUID();
        var planId = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Generation Limited Studio', ?)", companyId, now);
        jdbc.update("""
                insert into saas_plans(id, code, name, trial_days, generation_quota, storage_limit_bytes,
                    material_limit, case_limit, monthly_price_cents, active)
                values (?, ?, 'Single generation plan', 0, 1, 1048576, 10, 10, 0, true)
                """, planId, "GEN_LIMIT_" + companyId.toString().replace("-", "").substring(0, 12));
        jdbc.update("""
                insert into company_subscriptions(company_id, plan_id, status, started_at, expires_at, trial_ends_at)
                values (?, ?, 'ACTIVE', ?, ?, null)
                """, companyId, planId, now, Timestamp.from(Instant.now().plusSeconds(86_400L * 30)));
        jdbc.update("""
                insert into workspace_project_aggregates(company_id, project_id, project_json, created_at, updated_at)
                values (?, ?, ?::jsonb, ?, ?)
                """, companyId, projectId, "{\"id\":\"" + projectId + "\",\"name\":\"Quota test\"}", now, now);

        var first = mockMvc.perform(post("/api/v1/projects/{projectId}/renders", projectId)
                        .with(token(companyId, "COMPANY_ADMIN"))
                        .contentType("application/json").content("{}"))
                .andExpect(status().isAccepted())
                .andReturn().getResponse().getContentAsString();
        var taskId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(first).path("data").path("id").asText();

        mockMvc.perform(post("/api/v1/projects/{projectId}/renders", projectId)
                        .with(token(companyId, "COMPANY_ADMIN"))
                        .contentType("application/json").content("{}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SUBSCRIPTION_LIMIT_REACHED"));

        var workerId = UUID.randomUUID();
        var worker = tokenFor(workerId, null, "AI_WORKER");
        mockMvc.perform(post("/api/v1/tasks/{taskId}/claim", taskId)
                        .with(worker).contentType("application/json").content("{\"leaseSeconds\":300}"))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/tasks/{taskId}/fail", taskId)
                        .with(worker).contentType("application/json")
                        .content("{\"error\":\"provider failed\",\"retryable\":false}"))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/projects/{projectId}/renders", projectId)
                        .with(token(companyId, "COMPANY_ADMIN"))
                        .contentType("application/json").content("{}"))
                .andExpect(status().isAccepted());
    }

    @Test
    void platformCanAssignResellerAndCompanyCanReadItsRelationship() throws Exception {
        var companyId = UUID.randomUUID();
        var adminId = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Reseller Client', now())", companyId);

        var created = mockMvc.perform(post("/api/v1/admin/resellers")
                        .with(token(adminId, "PLATFORM_ADMIN"))
                        .contentType("application/json")
                        .content("{\"code\":\"agent-" + companyId.toString().substring(0, 8) + "\",\"name\":\"华东代理\",\"contactName\":\"李经理\",\"loginEmail\":\"agent-" + companyId.toString().substring(0, 8) + "@example.test\",\"initialPassword\":\"ResellerPass123\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.name").value("华东代理"))
                .andExpect(jsonPath("$.data.companyCount").value(0))
                .andReturn().getResponse().getContentAsString();
        var resellerId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(created).path("data").path("id").asText();

        mockMvc.perform(put("/api/v1/admin/resellers/{resellerId}/companies/{companyId}", resellerId, companyId)
                        .with(token(adminId, "PLATFORM_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.companyId").value(companyId.toString()))
                .andExpect(jsonPath("$.data.resellerName").value("华东代理"));

        mockMvc.perform(get("/api/v1/business/reseller").with(token(companyId, "COMPANY_VIEWER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.resellerCode").value("agent-" + companyId.toString().substring(0, 8)))
                .andExpect(jsonPath("$.data.status").value("ACTIVE"));

        var resellerUserId = jdbc.queryForObject("select owner_user_id from reseller_partners where id = ?", UUID.class, UUID.fromString(resellerId));
        mockMvc.perform(post("/api/v1/auth/login").contentType("application/json")
                        .content("{\"email\":\"agent-" + companyId.toString().substring(0, 8) + "@example.test\",\"password\":\"ResellerPass123\",\"accountType\":\"PERSONAL\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.user.role").value("RESELLER_ADMIN"));
        mockMvc.perform(get("/api/v1/reseller/dashboard").with(tokenFor(resellerUserId, null, "RESELLER_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reseller.loginEmail").value("agent-" + companyId.toString().substring(0, 8) + "@example.test"))
                .andExpect(jsonPath("$.data.companyCount").value(1))
                .andExpect(jsonPath("$.data.companies[0].companyId").value(companyId.toString()));

        mockMvc.perform(get("/api/v1/reseller/dashboard").with(tokenFor(UUID.randomUUID(), null, "RESELLER_ADMIN")))
                .andExpect(status().isForbidden());
        jdbc.update("update reseller_partners set status = 'SUSPENDED' where id = ?", UUID.fromString(resellerId));
        mockMvc.perform(get("/api/v1/reseller/dashboard").with(tokenFor(resellerUserId, null, "RESELLER_ADMIN")))
                .andExpect(status().isForbidden());
        jdbc.update("update reseller_partners set status = 'ACTIVE' where id = ?", UUID.fromString(resellerId));

        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                        "/api/v1/admin/resellers/{resellerId}/companies/{companyId}", resellerId, companyId)
                        .with(token(adminId, "PLATFORM_ADMIN")))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/business/reseller").with(token(companyId, "COMPANY_VIEWER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data").value(org.hamcrest.Matchers.nullValue()));
    }

    @Test
    void persistsProjectAssetsTasksAndVersionsSeparately() throws Exception {
        var owner = UUID.randomUUID();
        var projectId = UUID.randomUUID();
        var taskId = UUID.randomUUID();
        var versionId = UUID.randomUUID();
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(
                        "/api/v1/projects/{projectId}", projectId)
                        .with(token(owner, "PERSONAL_USER"))
                        .contentType("application/json")
                        .content("""
                                {"id":"%s","name":"Studio","tasks":[{"id":"%s","mode":"photo","status":"completed","startedAt":"2026-11-02T00:00:00Z"}],"versions":[{"id":"%s","mode":"photo","createdAt":"2026-11-02T00:01:00Z"}]}
                                """.formatted(projectId, taskId, versionId)))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/projects/{projectId}/tasks", projectId).with(token(owner, "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(taskId.toString()))
                .andExpect(jsonPath("$.data[0].status").value("SUCCEEDED"));
        mockMvc.perform(get("/api/v1/projects/{projectId}/versions", projectId).with(token(owner, "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(versionId.toString()));
        mockMvc.perform(get("/api/v1/tasks/{taskId}", taskId).with(token(owner, "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.projectId").value(projectId.toString()));

        mockMvc.perform(post("/api/v1/projects/{projectId}/assets", projectId)
                        .with(token(owner, "PERSONAL_USER"))
                        .contentType("application/json")
                        .content("""
                                {"originalName":"room.png","mediaType":"image/png","byteSize":1200,"objectKey":"%s/%s/source/room.png"}
                                """.formatted(owner, projectId)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.projectId").value(projectId.toString()));
        mockMvc.perform(get("/api/v1/projects/{projectId}/assets", projectId).with(token(owner, "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].originalName").value("room.png"));
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select count(*) from project_versions where owner_id = ? and project_id = ?", Integer.class, owner, projectId)).isEqualTo(1);
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select count(*) from generation_tasks where owner_id = ? and project_id = ?", Integer.class, owner, projectId)).isEqualTo(1);
        jdbc.update("delete from workspace_project_aggregates where company_id = ? and project_id = ?", owner, projectId);
    }

    @Test
    void scopesQuotesAndReplaysIdempotentCreate() throws Exception {
        var body = """
                {"name":"oak","brand":"Oak & Co","spec":"solid","unit":"sqm","price":12.50,"category":"floor","region":"Shanghai","validUntil":"%s"}
                """.formatted(futureDate());
        var first = mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "material-key-0001")
                        .contentType("application/json").content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.brand").value("Oak & Co"))
                .andReturn().getResponse().getContentAsString();
        var id = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(first).path("data").path("id").asText();

        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "material-key-0001")
                        .contentType("application/json").content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.id").value(id));

        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "material-key-0001")
                        .contentType("application/json")
                        .content(body.replace("oak", "pine")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_CONFLICT"));

        mockMvc.perform(get("/api/v1/business/material-quotes").with(token(COMPANY_B, "COMPANY_VIEWER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty())
                .andExpect(jsonPath("$.data.page.total").value(0));

        mockMvc.perform(get("/api/v1/business/material-quotes/{id}", id).with(token(COMPANY_B, "COMPANY_ADMIN")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void materialQuotesCanReferenceAndRemoveCompanyImages() throws Exception {
        var imageId = UUID.randomUUID();
        var secondImageId = UUID.randomUUID();
        jdbc.update("""
                insert into business_assets(company_id, id, file_name, object_key, media_type, created_at)
                values (?, ?, ?, ?, ?, now()), (?, ?, ?, ?, ?, now())
                """, COMPANY_A, imageId, "oak-floor.png", COMPANY_A + "/" + imageId, "image/png",
                COMPANY_A, secondImageId, "oak-floor-detail.png", COMPANY_A + "/" + secondImageId, "image/png");
        var body = """
                {"name":"Oak floor","spec":"solid","unit":"sqm","price":12.50,"category":"floor","region":"Shanghai","validUntil":"%s","imageIds":["%s","%s"],"styleKeys":["modern","song"]}
                """.formatted(futureDate(), imageId, secondImageId);

        var response = mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "material-image-0001")
                        .contentType("application/json").content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.imageId").value(imageId.toString()))
                .andExpect(jsonPath("$.data.imageIds[0]").value(imageId.toString()))
                .andExpect(jsonPath("$.data.imageIds[1]").value(secondImageId.toString()))
                .andExpect(jsonPath("$.data.styleKeys[0]").value("modern"))
                .andExpect(jsonPath("$.data.styleKeys[1]").value("song"))
                .andReturn().getResponse().getContentAsString();
        var quoteId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(response).path("data").path("id").asText();

        mockMvc.perform(patch("/api/v1/business/material-quotes/{id}", quoteId)
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .contentType("application/json")
                        .content("""
                                {"imageIds":["%s","%s"],"styleKeys":["song"],"version":0}
                                """.formatted(secondImageId, imageId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.imageId").value(secondImageId.toString()))
                .andExpect(jsonPath("$.data.imageIds[0]").value(secondImageId.toString()))
                .andExpect(jsonPath("$.data.imageIds[1]").value(imageId.toString()))
                .andExpect(jsonPath("$.data.styleKeys[0]").value("song"))
                .andExpect(jsonPath("$.data.styleKeys.length()").value(1));

        mockMvc.perform(patch("/api/v1/business/material-quotes/{id}", quoteId)
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .contentType("application/json")
                        .content("""
                                {"imageIds":["%s"],"version":1}
                                """.formatted(imageId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.imageId").value(imageId.toString()))
                .andExpect(jsonPath("$.data.imageIds.length()").value(1));

        var foreignImage = UUID.randomUUID();
        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_B, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "foreign-image-0001")
                        .contentType("application/json")
                        .content(body.replace(imageId.toString(), foreignImage.toString()).replace("Oak floor", "Pine floor")))
                .andExpect(status().isBadRequest());
    }

    @Test
    void rejectsDuplicateMaterialQuoteNaturalKey() throws Exception {
        // 自然键 = 企业 + 名称 + 规格 + 品牌 + 单位；大小写和首尾空格不影响判定。
        var body = """
                {"name":"Quartz counter","brand":"StoneCo","spec":"20mm","unit":"sqm","price":88.00,"category":"counter","region":"Shanghai","validUntil":"%s"}
                """.formatted(futureDate());
        var created = mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "natural-key-0001")
                        .contentType("application/json").content(body))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        var duplicate = body.replace("Quartz counter", "  quartz COUNTER  ").replace("\"StoneCo\"", "\"stoneco\"");

        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "natural-key-0002")
                        .contentType("application/json").content(duplicate))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_QUOTE"));

        // 换个单位就是另一条报价，允许创建。
        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "natural-key-0003")
                        .contentType("application/json").content(body.replace("\"sqm\"", "\"m\"")))
                .andExpect(status().isCreated());

        // 品牌是身份的一部分（契约决策 9：name+spec+brand+unit），换品牌是另一条报价，允许创建。
        var otherBrand = body.replace("\"StoneCo\"", "\"OtherBrand\"");
        org.junit.jupiter.api.Assertions.assertNotEquals(body, otherBrand, "品牌替换没有生效，这条断言就失去意义");
        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "natural-key-0005")
                        .contentType("application/json").content(otherBrand))
                .andExpect(status().isCreated());

        // 反过来，地区或有效期不同不构成新报价：它们不是材料的身份。
        // 这条专门盯住 V2 旧索引把 region/valid_until 算进键的问题——旧索引下这里会误放行。
        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .header("Idempotency-Key", "natural-key-0006")
                        .contentType("application/json")
                        .content(body.replace("\"Shanghai\"", "\"Beijing\"")
                                .replace(futureDate(), java.time.LocalDate.now().plusYears(2).toString())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_QUOTE"));

        // 把已有一条改名撞到另一条上，同样 409。
        var otherId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(mockMvc.perform(post("/api/v1/business/material-quotes")
                                .with(token(COMPANY_A, "COMPANY_EDITOR"))
                                .header("Idempotency-Key", "natural-key-0004")
                                .contentType("application/json")
                                .content(body.replace("Quartz counter", "Granite counter")))
                        .andExpect(status().isCreated())
                        .andReturn().getResponse().getContentAsString())
                .path("data").path("id").asText();
        mockMvc.perform(patch("/api/v1/business/material-quotes/{id}", otherId)
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .contentType("application/json")
                        .content("{\"name\":\"Quartz counter\",\"unit\":\"sqm\",\"version\":0}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("DUPLICATE_QUOTE"));
        org.assertj.core.api.Assertions.assertThat(
                com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                        .readTree(created).path("data").path("name").asText()).isEqualTo("Quartz counter");
    }

    @Test
    void cleanupRemovesOnlyOldUnreferencedImages() throws Exception {
        var companyId = UUID.randomUUID();
        var now = Instant.now();
        var old = now.minusSeconds(10L * 24 * 60 * 60);
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, ?, ?)", companyId, "Cleanup Studio", Timestamp.from(now));

        var orphanId = UUID.randomUUID();
        var recentId = UUID.randomUUID();
        var caseImageId = UUID.randomUUID();
        var materialImageId = UUID.randomUUID();
        var certificationId = UUID.randomUUID();
        var previouslySubmittedCertificationId = UUID.randomUUID();
        var pdfId = UUID.randomUUID();
        insertCleanupAsset(companyId, orphanId, "orphan.png", "image/png", old);
        insertCleanupAsset(companyId, recentId, "recent.png", "image/png", now);
        insertCleanupAsset(companyId, caseImageId, "case.png", "image/png", old);
        insertCleanupAsset(companyId, materialImageId, "material.png", "image/png", old);
        insertCleanupAsset(companyId, certificationId, "certificate.png", "image/png", old);
        insertCleanupAsset(companyId, previouslySubmittedCertificationId, "previous-certificate.png", "image/png", old);
        insertCleanupAsset(companyId, pdfId, "certificate.pdf", "application/pdf", old);

        var caseId = UUID.randomUUID();
        jdbc.update("""
                insert into business_cases(id, company_id, title, status, version, created_at, updated_at)
                values (?, ?, 'Case', 'draft', 0, ?, ?)
                """, caseId, companyId, Timestamp.from(now), Timestamp.from(now));
        jdbc.update("insert into business_case_files(company_id, case_id, file_id, position) values (?, ?, ?, 0)",
                companyId, caseId, caseImageId);

        var quoteId = UUID.randomUUID();
        jdbc.update("""
                insert into material_quotes(id, company_id, name, specification, unit, price, category, region,
                    valid_until, version, created_at, updated_at)
                values (?, ?, 'Oak', 'Solid', 'sqm', 100, 'floor', 'Shanghai', current_date + 30, 0, ?, ?)
                """, quoteId, companyId, Timestamp.from(now), Timestamp.from(now));
        jdbc.update("insert into material_quote_images(company_id, quote_id, image_id, position) values (?, ?, ?, 0)",
                companyId, quoteId, materialImageId);
        jdbc.update("""
                insert into company_certifications(company_id, id, company_name, contact_name, contact_info,
                    service_areas, document_refs, status, version, submitted_at, updated_at)
                values (?, ?, 'Cleanup Studio', 'Contact', 'contact@example.test', '[]'::jsonb, ?::jsonb, 'PENDING', 0, ?, ?)
                """, companyId, UUID.randomUUID(), "[\"" + certificationId + "\"]", Timestamp.from(now), Timestamp.from(now));
        jdbc.update("""
                insert into company_certification_documents(company_id, asset_id, submitted_at)
                values (?, ?, ?)
                """, companyId, previouslySubmittedCertificationId, Timestamp.from(old));

        for (var id : java.util.List.of(orphanId, recentId, caseImageId, materialImageId, certificationId,
                previouslySubmittedCertificationId, pdfId)) {
            var file = CLEANUP_STORAGE_ROOT.resolve(companyId.toString()).resolve(id.toString());
            Files.createDirectories(file.getParent());
            Files.write(file, new byte[]{1, 2, 3});
        }

        var preview = assetCleanup.preview();
        org.assertj.core.api.Assertions.assertThat(preview.eligibleImageCount()).isEqualTo(1);
        org.assertj.core.api.Assertions.assertThat(preview.estimatedBytes()).isEqualTo(3);
        org.assertj.core.api.Assertions.assertThat(preview.candidates()).singleElement()
                .satisfies(candidate -> {
                    org.assertj.core.api.Assertions.assertThat(candidate.assetId()).isEqualTo(orphanId);
                    org.assertj.core.api.Assertions.assertThat(candidate.companyName()).isEqualTo("Cleanup Studio");
                    org.assertj.core.api.Assertions.assertThat(candidate.fileName()).isEqualTo("orphan.png");
                    org.assertj.core.api.Assertions.assertThat(candidate.byteSize()).isEqualTo(3);
                });
        var previewImage = assetCleanup.getPreviewImage(orphanId);
        org.assertj.core.api.Assertions.assertThat(previewImage.fileName()).isEqualTo("orphan.png");
        org.assertj.core.api.Assertions.assertThat(previewImage.resource().getInputStream().readAllBytes()).containsExactly(1, 2, 3);
        org.assertj.core.api.Assertions.assertThatThrownBy(() -> assetCleanup.getPreviewImage(caseImageId))
                .isInstanceOf(com.decoration.shared.api.BusinessApiException.class);

        // This attachment was submitted previously and then replaced in the current certification request.
        org.assertj.core.api.Assertions.assertThat(assetCleanup.cleanSelected(java.util.List.of(previouslySubmittedCertificationId)))
                .isZero();
        org.assertj.core.api.Assertions.assertThat(Files.exists(CLEANUP_STORAGE_ROOT.resolve(companyId.toString())
                .resolve(previouslySubmittedCertificationId.toString()))).isTrue();

        var removed = assetCleanup.cleanSelected(java.util.List.of(orphanId));

        org.assertj.core.api.Assertions.assertThat(removed).isEqualTo(1);
        org.assertj.core.api.Assertions.assertThat(Files.exists(CLEANUP_STORAGE_ROOT.resolve(companyId.toString()).resolve(orphanId.toString()))).isFalse();
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject("select count(*) from business_assets where company_id = ?", Integer.class, companyId)).isEqualTo(6);
        for (var retained : java.util.List.of(recentId, caseImageId, materialImageId, certificationId,
                previouslySubmittedCertificationId, pdfId)) {
            org.assertj.core.api.Assertions.assertThat(Files.exists(CLEANUP_STORAGE_ROOT.resolve(companyId.toString()).resolve(retained.toString()))).isTrue();
        }
    }

    @Test
    void companyCanRemoveMistakenUnsubmittedCertificationFilesButNotSubmittedFiles() throws Exception {
        var companyId = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, ?, now())", companyId, "Certification Studio");
        grantCertificationPayment(companyId);
        var uploaded = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .multipart("/api/v1/business/assets")
                        .file(new org.springframework.mock.web.MockMultipartFile("file", "wrong-license.png", "image/png", new byte[]{1, 2, 3}))
                        .with(token(companyId, "COMPANY_ADMIN")))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        var mapper = com.fasterxml.jackson.databind.json.JsonMapper.builder().build();
        var assetId = UUID.fromString(mapper.readTree(uploaded).path("data").path("id").asText());
        var filePath = CLEANUP_STORAGE_ROOT.resolve(companyId.toString()).resolve(assetId.toString());
        org.assertj.core.api.Assertions.assertThat(Files.exists(filePath)).isTrue();

        mockMvc.perform(delete("/api/v1/business/assets/{assetId}", assetId)
                        .with(token(companyId, "COMPANY_ADMIN")))
                .andExpect(status().isNoContent());
        org.assertj.core.api.Assertions.assertThat(Files.exists(filePath)).isFalse();
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select count(*) from business_assets where company_id = ? and id = ?", Integer.class, companyId, assetId)).isZero();

        var submitted = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .multipart("/api/v1/business/assets")
                        .file(new org.springframework.mock.web.MockMultipartFile("file", "license.png", "image/png", new byte[]{4, 5, 6}))
                        .with(token(companyId, "COMPANY_ADMIN")))
                .andExpect(status().isCreated())
                .andReturn().getResponse().getContentAsString();
        var submittedAssetId = UUID.fromString(mapper.readTree(submitted).path("data").path("id").asText());
        var submittedPath = CLEANUP_STORAGE_ROOT.resolve(companyId.toString()).resolve(submittedAssetId.toString());
        mockMvc.perform(get("/api/v1/business/assets/{assetId}", submittedAssetId)
                        .with(token(companyId, "COMPANY_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().contentType("image/png"));
        mockMvc.perform(pu("/api/v1/business/certification")
                        .with(token(companyId, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"companyName":"Certification Studio","contactName":"Contact","contactInfo":"contact@example.test","serviceAreas":[],"documentRefs":["%s"]}
                                """.formatted(submittedAssetId)))
                .andExpect(status().isOk());

        mockMvc.perform(delete("/api/v1/business/assets/{assetId}", submittedAssetId)
                        .with(token(companyId, "COMPANY_ADMIN")))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ASSET_ALREADY_IN_USE"));
        org.assertj.core.api.Assertions.assertThat(Files.exists(submittedPath)).isTrue();
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select count(*) from business_assets where company_id = ? and id = ?", Integer.class, companyId, submittedAssetId)).isEqualTo(1);
    }

    private void insertCleanupAsset(UUID companyId, UUID assetId, String name, String mediaType, Instant createdAt) {
        jdbc.update("""
                insert into business_assets(company_id, id, file_name, object_key, media_type, created_at)
                values (?, ?, ?, ?, ?, ?)
                """, companyId, assetId, name, companyId + "/" + assetId, mediaType, Timestamp.from(createdAt));
    }

    private void grantCertificationPayment(UUID companyId) {
        var orderId = UUID.randomUUID();
        jdbc.update("""
                insert into certification_payment_orders(
                    id, order_no, company_id, idempotency_key, amount_cents, status,
                    payment_channel, note, created_at, paid_at, updated_at
                ) values (?, ?, ?, ?, 0, 'PAID', 'LEGACY', '测试夹具免缴', now(), now(), now())
                """, orderId, "TEST-" + orderId.toString().replace("-", "").toUpperCase(), companyId,
                "test-payment-" + orderId);
    }

    @Test
    void appliesOptimisticVersionChecks() throws Exception {
        var body = """
                {"type":"electrician","unit":"day","price":450,"region":"Shanghai","validUntil":"%s"}
                """.formatted(futureDate());
        var response = mockMvc.perform(post("/api/v1/business/labor-quotes")
                        .with(token(COMPANY_A, "COMPANY_ADMIN"))
                        .header("Idempotency-Key", "labor-key-00001")
                        .contentType("application/json").content(body))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var json = com.fasterxml.jackson.databind.json.JsonMapper.builder().build().readTree(response);
        var id = json.path("data").path("id").asText();

        mockMvc.perform(patch("/api/v1/business/labor-quotes/{id}", id)
                        .with(token(COMPANY_A, "COMPANY_EDITOR"))
                        .contentType("application/json")
                        .content("""
                                {"price":460,"version":8}
                                """))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("VERSION_CONFLICT"));
    }

    @Test
    void registersPersonalAndBusinessAccountsAndIssuesScopedTokens() throws Exception {
        mockMvc.perform(get("/api/v1/auth/me"))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("UNAUTHORIZED"));

        var personalEmail = "person-" + UUID.randomUUID() + "@example.test";
        var personalResponse = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("""
                                {"email":"%s","password":"password-123","displayName":"Test Person","accountType":"PERSONAL"}
                                """.formatted(personalEmail)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.user.accountType").value("personal"))
                .andReturn().getResponse().getContentAsString();
        var personalToken = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(personalResponse).path("data").path("accessToken").asText();
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + personalToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.email").value(personalEmail))
                .andExpect(jsonPath("$.data.displayName").value("Test Person"))
                .andExpect(jsonPath("$.data.createdAt").isNotEmpty())
                .andExpect(jsonPath("$.data.avatarId").isEmpty());

        mockMvc.perform(patch("/api/v1/auth/me")
                        .header("Authorization", "Bearer " + personalToken)
                        .contentType("application/json")
                        .content("{\"displayName\":\"Updated Person\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.displayName").value("Updated Person"));
        mockMvc.perform(patch("/api/v1/auth/me/password")
                        .header("Authorization", "Bearer " + personalToken)
                        .contentType("application/json")
                        .content("{\"currentPassword\":\"incorrect-password\",\"newPassword\":\"new-password-456\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("CURRENT_PASSWORD_INVALID"));
        mockMvc.perform(patch("/api/v1/auth/me/password")
                        .header("Authorization", "Bearer " + personalToken)
                        .contentType("application/json")
                        .content("{\"currentPassword\":\"password-123\",\"newPassword\":\"password-123\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("PASSWORD_UNCHANGED"));
        var otherSessionResponse = mockMvc.perform(post("/api/v1/auth/login")
                        .contentType("application/json")
                        .content("{\"email\":\"%s\",\"password\":\"password-123\",\"accountType\":\"PERSONAL\"}".formatted(personalEmail)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var otherSessionToken = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(otherSessionResponse).path("data").path("accessToken").asText();
        mockMvc.perform(patch("/api/v1/auth/me/password")
                        .header("Authorization", "Bearer " + personalToken)
                        .contentType("application/json")
                        .content("{\"currentPassword\":\"password-123\",\"newPassword\":\"new-password-456\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + personalToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + otherSessionToken))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType("application/json")
                        .content("{\"email\":\"%s\",\"password\":\"new-password-456\",\"accountType\":\"PERSONAL\"}".formatted(personalEmail)))
                .andExpect(status().isOk());
        var avatarResponse = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .multipart("/api/v1/auth/me/avatar")
                        .file(new org.springframework.mock.web.MockMultipartFile(
                                "file", "avatar.png", "image/png", new byte[]{1, 2, 3, 4}))
                        .header("Authorization", "Bearer " + personalToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.avatarId").isNotEmpty())
                .andReturn().getResponse().getContentAsString();
        var avatarId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(avatarResponse).path("data").path("avatarId").asText();
        mockMvc.perform(get("/api/v1/auth/me/avatar").header("Authorization", "Bearer " + personalToken))
                .andExpect(status().isOk())
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().contentType("image/png"))
                .andExpect(org.springframework.test.web.servlet.result.MockMvcResultMatchers.content().bytes(new byte[]{1, 2, 3, 4}));
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select avatar_id from auth_users where email = ?", UUID.class, personalEmail))
                .isEqualTo(UUID.fromString(avatarId));
        mockMvc.perform(delete("/api/v1/auth/me/avatar").header("Authorization", "Bearer " + personalToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.avatarId").isEmpty());
        mockMvc.perform(get("/api/v1/auth/me/avatar").header("Authorization", "Bearer " + personalToken))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("AVATAR_NOT_FOUND"));
        var personalJwt = jwtDecoder.decode(personalToken);
        org.assertj.core.api.Assertions.assertThat(personalJwt.getClaimAsString("accountType")).isEqualTo("personal");
        org.assertj.core.api.Assertions.assertThat(personalJwt.getClaimAsString("companyId")).isEqualTo(personalJwt.getSubject());
        org.assertj.core.api.Assertions.assertThat(personalJwt.getClaimAsStringList("roles")).containsExactly("PERSONAL_USER");
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select password_hash from auth_users where email = ?", String.class, personalEmail))
                .startsWith("$2a$").isNotEqualTo("password-123");

        var projectId = UUID.randomUUID();
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(
                        "/api/v1/projects/{projectId}", projectId)
                        .header("Authorization", "Bearer " + personalToken)
                        .contentType("application/json")
                        .content("""
                                {"id":"%s","name":"Personal project"}
                                """.formatted(projectId)))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/projects").header("Authorization", "Bearer " + personalToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].id").value(projectId.toString()));
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
                        "/api/v1/projects/{projectId}", projectId)
                        .header("Authorization", "Bearer " + personalToken))
                .andExpect(status().isNoContent());

        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType("application/json")
                        .content("""
                                {"email":"%s","password":"password-123","accountType":"BUSINESS"}
                                """.formatted(personalEmail)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));

        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType("application/json")
                        .content("""
                                {"email":"%s","password":"password-123","accountType":"PERSONAL"}
                                """.formatted(personalEmail)))
                .andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("INVALID_CREDENTIALS"));

        mockMvc.perform(post("/api/v1/auth/login")
                        .contentType("application/json")
                        .content("""
                                {"email":"%s","password":"new-password-456","accountType":"PERSONAL"}
                                """.formatted(personalEmail)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.user.accountType").value("personal"));

        var businessEmail = "team-" + UUID.randomUUID() + "@example.test";
        var businessResponse = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("""
                                {"email":"%s","password":"password-456","displayName":"Team Admin","accountType":"BUSINESS","companyName":"Test Studio"}
                                """.formatted(businessEmail)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.user.accountType").value("business"))
                .andReturn().getResponse().getContentAsString();
        var businessToken = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(businessResponse).path("data").path("accessToken").asText();
        var businessJwt = jwtDecoder.decode(businessToken);
        org.assertj.core.api.Assertions.assertThat(businessJwt.getClaimAsString("accountType")).isEqualTo("business");
        org.assertj.core.api.Assertions.assertThat(businessJwt.getClaimAsString("companyId")).isNotBlank();
        org.assertj.core.api.Assertions.assertThat(businessJwt.getClaimAsStringList("roles")).containsExactly("COMPANY_ADMIN");
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select count(*) from company_profiles where company_id = ?", Integer.class,
                UUID.fromString(businessJwt.getClaimAsString("companyId")))).isEqualTo(1);
    }

    @Test
    void tracksAndRevokesLoginSessionsImmediately() throws Exception {
        var mapper = com.fasterxml.jackson.databind.json.JsonMapper.builder().build();
        var email = "sessions-" + UUID.randomUUID() + "@example.test";
        var registered = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("{\"email\":\"%s\",\"password\":\"password-123\",\"displayName\":\"Session User\",\"accountType\":\"PERSONAL\"}".formatted(email)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var firstToken = mapper.readTree(registered).path("data").path("accessToken").asText();
        var firstId = UUID.fromString(jwtDecoder.decode(firstToken).getId());

        var secondLogin = mockMvc.perform(post("/api/v1/auth/login")
                        .header("User-Agent", "Mozilla/5.0 (Windows NT 10.0) Chrome/126.0")
                        .contentType("application/json")
                        .content("{\"email\":\"%s\",\"password\":\"password-123\",\"accountType\":\"PERSONAL\"}".formatted(email)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var secondToken = mapper.readTree(secondLogin).path("data").path("accessToken").asText();
        var secondId = UUID.fromString(jwtDecoder.decode(secondToken).getId());

        var thirdLogin = mockMvc.perform(post("/api/v1/auth/login")
                        .header("User-Agent", "Mozilla/5.0 (Macintosh) Safari/17.0")
                        .contentType("application/json")
                        .content("{\"email\":\"%s\",\"password\":\"password-123\",\"accountType\":\"PERSONAL\"}".formatted(email)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var currentToken = mapper.readTree(thirdLogin).path("data").path("accessToken").asText();
        var currentId = UUID.fromString(jwtDecoder.decode(currentToken).getId());

        mockMvc.perform(get("/api/v1/auth/me/sessions").header("Authorization", "Bearer " + currentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(3))
                .andExpect(jsonPath("$.data[0].current").value(true))
                .andExpect(jsonPath("$.data[0].deviceName").value("macOS · Safari"));
        mockMvc.perform(delete("/api/v1/auth/me/sessions/{id}", firstId)
                        .header("Authorization", "Bearer " + currentToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + firstToken))
                .andExpect(status().isUnauthorized());

        mockMvc.perform(delete("/api/v1/auth/me/sessions/others").header("Authorization", "Bearer " + currentToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + secondToken))
                .andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/v1/auth/me/sessions").header("Authorization", "Bearer " + currentToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].id").value(currentId.toString()));

        mockMvc.perform(delete("/api/v1/auth/me/sessions/current").header("Authorization", "Bearer " + currentToken))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/auth/me").header("Authorization", "Bearer " + currentToken))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void personalUserCanSubmitInquiryAndOnlyOwningCompanyCanFollowItUp() throws Exception {
        var mapper = com.fasterxml.jackson.databind.json.JsonMapper.builder().build();
        var consumerEmail = "inquiry-user-" + UUID.randomUUID() + "@example.test";
        var consumerRegistration = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("""
                                {"email":"%s","password":"password-123","displayName":"Inquiry User","accountType":"PERSONAL"}
                                """.formatted(consumerEmail)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var consumerToken = mapper.readTree(consumerRegistration).path("data").path("accessToken").asText();

        var ownerRegistration = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("""
                                {"email":"owner-%s@example.test","password":"password-123","displayName":"Owner","accountType":"BUSINESS","companyName":"Inquiry Studio"}
                                """.formatted(UUID.randomUUID())))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var ownerData = mapper.readTree(ownerRegistration).path("data");
        var ownerId = UUID.fromString(ownerData.path("user").path("companyId").asText());
        var ownerToken = ownerData.path("accessToken").asText();

        var otherRegistration = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("""
                                {"email":"other-%s@example.test","password":"password-123","displayName":"Other","accountType":"BUSINESS","companyName":"Other Studio"}
                                """.formatted(UUID.randomUUID())))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var otherToken = mapper.readTree(otherRegistration).path("data").path("accessToken").asText();

        var now = Timestamp.from(Instant.now());
        var materialId = UUID.randomUUID();
        jdbc.update("""
                insert into material_quotes(id, company_id, name, specification, unit, price, category, region,
                    valid_until, version, created_at, updated_at)
                values (?, ?, 'Oak Flooring', 'Solid oak', 'sqm', 100, 'floor', 'Shanghai', current_date + 30, 0, ?, ?)
                """, materialId, ownerId, now, now);
        jdbc.update("""
                insert into company_certifications(company_id, id, company_name, contact_name, contact_info,
                    service_areas, document_refs, status, reviewed_by, reviewed_at, version, submitted_at, updated_at)
                values (?, ?, 'Inquiry Studio', 'Owner', 'owner@example.test', '[]'::jsonb, '[]'::jsonb,
                    'APPROVED', ?, ?, 1, ?, ?)
                """, ownerId, UUID.randomUUID(), UUID.randomUUID(), now, now, now);

        var response = mockMvc.perform(post("/api/v1/inquiries")
                        .header("Authorization", "Bearer " + consumerToken)
                        .header("Idempotency-Key", "inquiry-e2e-" + UUID.randomUUID())
                        .contentType("application/json")
                        .content("""
                                {"materialId":"%s","contactName":"Lin","contactInfo":"13800000000","message":"Please send a quote."}
                                """.formatted(materialId)))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.materialName").value("Oak Flooring"))
                .andExpect(jsonPath("$.data.status").value("NEW"))
                .andReturn().getResponse().getContentAsString();
        var inquiryId = mapper.readTree(response).path("data").path("id").asText();

        mockMvc.perform(get("/api/v1/business/inquiries").header("Authorization", "Bearer " + ownerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].contactInfo").value("13800000000"))
                .andExpect(jsonPath("$.data[0].events[0].eventType").value("CREATED"));
        mockMvc.perform(get("/api/v1/business/inquiries").header("Authorization", "Bearer " + otherToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        mockMvc.perform(get("/api/v1/inquiries").header("Authorization", "Bearer " + consumerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(1));
        mockMvc.perform(post("/api/v1/business/inquiries/{id}/replies", inquiryId)
                        .header("Authorization", "Bearer " + otherToken).contentType("application/json")
                        .content("{\"content\":\"cross-company reply\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(patch("/api/v1/business/inquiries/{id}/status", inquiryId)
                        .header("Authorization", "Bearer " + ownerToken).contentType("application/json")
                        .content("{\"status\":\"CONTACTED\",\"version\":0}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("CONTACTED"))
                .andExpect(jsonPath("$.data.version").value(1));
        mockMvc.perform(post("/api/v1/business/inquiries/{id}/replies", inquiryId)
                        .header("Authorization", "Bearer " + ownerToken).contentType("application/json")
                        .content("{\"content\":\"现货充足，单价100元/平方米。\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.events[?(@.eventType == 'REPLY')].content")
                        .value(org.hamcrest.Matchers.contains("现货充足，单价100元/平方米。")));
        mockMvc.perform(post("/api/v1/inquiries/{id}/replies", inquiryId)
                        .header("Authorization", "Bearer " + consumerToken).contentType("application/json")
                        .content("{\"content\":\"请再确认一下交付时间。\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.events[?(@.eventType == 'REPLY')].actorType")
                        .value(org.hamcrest.Matchers.contains("COMPANY", "CONSUMER")));
        mockMvc.perform(get("/api/v1/business/inquiries").header("Authorization", "Bearer " + ownerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].events[?(@.eventType == 'REPLY')].content")
                        .value(org.hamcrest.Matchers.contains("现货充足，单价100元/平方米。", "请再确认一下交付时间。")));
        mockMvc.perform(get("/api/v1/inquiries").header("Authorization", "Bearer " + consumerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[0].events[?(@.eventType == 'STATUS_CHANGED')].status")
                        .value(org.hamcrest.Matchers.contains("CONTACTED")))
                .andExpect(jsonPath("$.data[0].events[?(@.eventType == 'REPLY')].content")
                        .value(org.hamcrest.Matchers.contains("现货充足，单价100元/平方米。", "请再确认一下交付时间。")));
        mockMvc.perform(get("/api/v1/notifications").header("Authorization", "Bearer " + ownerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'INQUIRY')].title")
                        .value(org.hamcrest.Matchers.contains("用户补充了咨询")));
        mockMvc.perform(get("/api/v1/notifications").header("Authorization", "Bearer " + otherToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[?(@.type == 'INQUIRY')]").isEmpty());
        mockMvc.perform(get("/api/v1/notifications").header("Authorization", "Bearer " + consumerToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'INQUIRY')]")
                        .value(org.hamcrest.Matchers.hasSize(2)))
                .andExpect(jsonPath("$.data[?(@.title == '企业回复了你的咨询')].link")
                        .value(org.hamcrest.Matchers.contains("/inquiries?focus=" + inquiryId)));
        mockMvc.perform(patch("/api/v1/business/inquiries/{id}/status", inquiryId)
                        .header("Authorization", "Bearer " + otherToken).contentType("application/json")
                        .content("{\"status\":\"CLOSED\",\"version\":1}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(post("/api/v1/inquiries/{id}/replies", inquiryId)
                        .header("Authorization", "Bearer " + ownerToken).contentType("application/json")
                        .content("{\"content\":\"wrong role\"}"))
                .andExpect(status().isForbidden());
        var strangerRegistration = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("""
                                {"email":"stranger-%s@example.test","password":"password-123","displayName":"Stranger","accountType":"PERSONAL"}
                                """.formatted(UUID.randomUUID())))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var strangerToken = mapper.readTree(strangerRegistration).path("data").path("accessToken").asText();
        mockMvc.perform(post("/api/v1/inquiries/{id}/replies", inquiryId)
                        .header("Authorization", "Bearer " + strangerToken).contentType("application/json")
                        .content("{\"content\":\"not my inquiry\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(patch("/api/v1/business/inquiries/{id}/status", inquiryId)
                        .header("Authorization", "Bearer " + ownerToken).contentType("application/json")
                        .content("{\"status\":\"QUOTED\",\"version\":3}"))
                .andExpect(status().isOk());
        mockMvc.perform(patch("/api/v1/business/inquiries/{id}/status", inquiryId)
                        .header("Authorization", "Bearer " + ownerToken).contentType("application/json")
                        .content("{\"status\":\"CLOSED\",\"version\":4}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("CLOSED"));
        mockMvc.perform(post("/api/v1/inquiries/{id}/replies", inquiryId)
                        .header("Authorization", "Bearer " + consumerToken).contentType("application/json")
                        .content("{\"content\":\"closed inquiry\"}"))
                .andExpect(status().isNotFound());
        mockMvc.perform(post("/api/v1/business/inquiries/{id}/replies", inquiryId)
                        .header("Authorization", "Bearer " + ownerToken).contentType("application/json")
                        .content("{\"content\":\"closed inquiry\"}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void reportsCertificationContactAndActualCaseImageCompleteness() throws Exception {
        var companyId = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Completeness Studio', ?)", companyId, now);
        jdbc.update("""
                insert into company_profiles(company_id, id, name, city, services, intro, version, created_at, updated_at)
                values (?, ?, 'Completeness Studio', '', '', '', 0, ?, ?)
                """, companyId, UUID.randomUUID(), now, now);
        var certificateId = UUID.randomUUID();
        jdbc.update("insert into business_assets(company_id, id, file_name, object_key, media_type, created_at) values (?, ?, 'license.pdf', ?, 'application/pdf', ?)",
                companyId, certificateId, companyId + "/" + certificateId, now);
        var pdfId = UUID.randomUUID();
        jdbc.update("insert into business_assets(company_id, id, file_name, object_key, media_type, created_at) values (?, ?, 'plans.pdf', ?, 'application/pdf', ?)",
                companyId, pdfId, companyId + "/" + pdfId, now);
        var imageId = UUID.randomUUID();
        jdbc.update("insert into business_assets(company_id, id, file_name, object_key, media_type, created_at) values (?, ?, 'project.jpg', ?, 'image/jpeg', ?)",
                companyId, imageId, companyId + "/" + imageId, now);
        jdbc.update("""
                insert into company_certifications(company_id, id, company_name, contact_name, contact_info,
                    service_areas, document_refs, status, version, submitted_at, updated_at)
                values (?, ?, 'Completeness Studio', 'Owner', 'owner@example.test', '[]'::jsonb, ?::jsonb,
                    'PENDING', 0, ?, ?)
                """, companyId, UUID.randomUUID(), "[\"" + certificateId + "\"]", now, now);
        var caseId = UUID.randomUUID();
        jdbc.update("""
                insert into business_cases(id, company_id, title, status, version, created_at, updated_at)
                values (?, ?, 'Living Room', 'draft', 0, ?, ?)
                """, caseId, companyId, now, now);
        jdbc.update("insert into business_case_files(company_id, case_id, file_id, position) values (?, ?, ?, 0)", companyId, caseId, pdfId);

        mockMvc.perform(get("/api/v1/business/completeness").with(token(companyId, "COMPANY_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.certificationMaterialCount").value(1))
                .andExpect(jsonPath("$.data.caseCount").value(1))
                .andExpect(jsonPath("$.data.casesWithImages").value(0))
                .andExpect(jsonPath("$.data.hasPublicContact").value(false));

        jdbc.update("insert into business_case_files(company_id, case_id, file_id, position) values (?, ?, ?, 1)", companyId, caseId, imageId);
        jdbc.update("update company_profiles set public_contact_name = 'Sales', public_contact_info = '13800000000' where company_id = ?", companyId);
        mockMvc.perform(get("/api/v1/business/completeness").with(token(companyId, "COMPANY_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.casesWithImages").value(1))
                .andExpect(jsonPath("$.data.hasPublicContact").value(true));
    }

    @Test
    void listsOnlyPublishedCasesFromApprovedCompaniesForPersonalUsers() throws Exception {
        var approvedCompany = UUID.randomUUID();
        var pendingCompany = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Approved Studio', ?)", approvedCompany, now);
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Pending Studio', ?)", pendingCompany, now);
        jdbc.update("""
                insert into company_certifications(company_id, id, company_name, contact_name, contact_info,
                    service_areas, document_refs, status, reviewed_by, reviewed_at, version, submitted_at, updated_at)
                values (?, ?, 'Approved Studio', 'Owner', 'owner@approved.test', '[]'::jsonb, '[]'::jsonb,
                    'APPROVED', ?, ?, 0, ?, ?)
                """, approvedCompany, UUID.randomUUID(), UUID.randomUUID(), now, now, now);
        jdbc.update("""
                insert into company_certifications(company_id, id, company_name, contact_name, contact_info,
                    service_areas, document_refs, status, version, submitted_at, updated_at)
                values (?, ?, 'Pending Studio', 'Owner', 'owner@pending.test', '[]'::jsonb, '[]'::jsonb,
                    'PENDING', 0, ?, ?)
                """, pendingCompany, UUID.randomUUID(), now, now);
        jdbc.update("""
                insert into business_cases(id, company_id, title, style, status, version, created_at, updated_at)
                values (?, ?, 'Approved Living Room', '现代', 'published', 0, ?, ?)
                """, UUID.randomUUID(), approvedCompany, now, now);
        jdbc.update("""
                insert into business_cases(id, company_id, title, style, status, version, created_at, updated_at)
                values (?, ?, 'Pending Living Room', '现代', 'published', 0, ?, ?)
                """, UUID.randomUUID(), pendingCompany, now, now);
        jdbc.update("""
                insert into business_cases(id, company_id, title, style, status, version, created_at, updated_at)
                values (?, ?, 'Draft Living Room', '现代', 'draft', 0, ?, ?)
                """, UUID.randomUUID(), approvedCompany, now, now);

        mockMvc.perform(get("/api/v1/cases").with(token(UUID.randomUUID(), "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.items[0].title").value("Approved Living Room"));
        mockMvc.perform(get("/api/v1/cases").with(token(approvedCompany, "COMPANY_ADMIN")))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/cases"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.items[0].title").value("Approved Living Room"));
    }

    @Test
    void companyAdminCanPublishOwnCaseAfterCertificationApproval() throws Exception {
        var companyId = UUID.randomUUID();
        var now = Timestamp.from(Instant.now());
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Publish Studio', ?)", companyId, now);
        jdbc.update("""
                insert into company_certifications(company_id, id, company_name, contact_name, contact_info,
                    service_areas, document_refs, status, reviewed_by, reviewed_at, version, submitted_at, updated_at)
                values (?, ?, 'Publish Studio', 'Owner', 'owner@publish.test', '[]'::jsonb, '[]'::jsonb,
                    'APPROVED', ?, ?, 0, ?, ?)
                """, companyId, UUID.randomUUID(), UUID.randomUUID(), now, now, now);
        var caseId = UUID.randomUUID();
        jdbc.update("""
                insert into business_cases(id, company_id, title, status, version, created_at, updated_at)
                values (?, ?, 'Draft Case', 'draft', 0, ?, ?)
                """, caseId, companyId, now, now);

        mockMvc.perform(post("/api/v1/business/cases/{caseId}/publish", caseId)
                        .with(token(companyId, "COMPANY_ADMIN"))
                        .contentType("application/json").content("{\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("published"))
                .andExpect(jsonPath("$.data.version").value(1));

        mockMvc.perform(get("/api/v1/cases").with(token(UUID.randomUUID(), "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items[0].title").value("Draft Case"));
    }

    @Test
    void retriesFailedTaskAndCreatesVersionOnCompletion() throws Exception {
        var email = "task-" + UUID.randomUUID() + "@example.test";
        var registration = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("""
                                {"email":"%s","password":"password-123","displayName":"Task User","accountType":"PERSONAL"}
                                """.formatted(email)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var mapper = com.fasterxml.jackson.databind.json.JsonMapper.builder().build();
        var userToken = mapper.readTree(registration).path("data").path("accessToken").asText();
        var projectId = UUID.randomUUID();
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(
                        "/api/v1/projects/{projectId}", projectId)
                        .header("Authorization", "Bearer " + userToken).contentType("application/json")
                        .content("{\"id\":\"%s\",\"name\":\"Lifecycle project\"}".formatted(projectId)))
                .andExpect(status().isOk());
        var taskResponse = mockMvc.perform(post("/api/v1/projects/{projectId}/renders", projectId)
                        .header("Authorization", "Bearer " + userToken).contentType("application/json")
                        .content("{\"prompt\":\"living room\"}"))
                .andExpect(status().isAccepted()).andReturn().getResponse().getContentAsString();
        var taskId = UUID.fromString(mapper.readTree(taskResponse).path("data").path("id").asText());
        var workerId = UUID.randomUUID();
        var worker = jwt().jwt(token -> token.subject(workerId.toString()).claim("roles", java.util.List.of("AI_WORKER")))
                .authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_AI_WORKER"));

        mockMvc.perform(post("/api/v1/tasks/{taskId}/claim", taskId).with(worker)
                        .contentType("application/json").content("{\"leaseSeconds\":300}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("RUNNING"));
        mockMvc.perform(post("/api/v1/tasks/{taskId}/fail", taskId).with(worker)
                        .contentType("application/json").content("{\"error\":\"temporary\",\"retryable\":true}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("QUEUED"));
        jdbc.update("update generation_tasks set available_at = now() - interval '1 second' where id = ?", taskId);

        mockMvc.perform(post("/api/v1/tasks/{taskId}/claim", taskId).with(worker)
                        .contentType("application/json").content("{\"leaseSeconds\":300}"))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/v1/tasks/{taskId}/complete", taskId).with(worker)
                        .contentType("application/json")
                        .content("{\"result\":{\"image\":\"render.png\"},\"snapshot\":{\"name\":\"v1\"}}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("SUCCEEDED"))
                .andExpect(jsonPath("$.data.result.versionId").exists());
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select count(*) from project_versions where project_id = ? and task_id = ?", Integer.class, projectId, taskId))
                .isEqualTo(1);
    }

    @Test
    void submitsAndReviewsCompanyCertification() throws Exception {
        var email = "cert-" + UUID.randomUUID() + "@example.test";
        var registration = mockMvc.perform(post("/api/v1/auth/register")
                        .contentType("application/json")
                        .content("""
                                {"email":"%s","password":"password-123","displayName":"Cert Admin","accountType":"BUSINESS","companyName":"Cert Studio"}
                                """.formatted(email)))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var mapper = com.fasterxml.jackson.databind.json.JsonMapper.builder().build();
        var authData = mapper.readTree(registration).path("data");
        var companyId = UUID.fromString(authData.path("user").path("companyId").asText());
        var companyToken = authData.path("accessToken").asText();
        jdbc.update("update company_profiles set name = 'Old Cert Name' where company_id = ?", companyId);
        var documentId = UUID.randomUUID();
        jdbc.update("insert into business_assets(company_id, id, file_name, object_key, media_type, created_at) values (?, ?, ?, ?, ?, now())",
                companyId, documentId, "license.pdf", companyId + "/" + documentId, "application/pdf");

        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(
                        "/api/v1/business/certification")
                        .header("Authorization", "Bearer " + companyToken).contentType("application/json")
                        .content("""
                                {"companyName":"Cert Studio","contactName":"Test Admin","contactInfo":"admin@example.test","serviceAreas":["Shanghai"],"documentRefs":["%s"]}
                                """.formatted(documentId)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CERTIFICATION_PAYMENT_REQUIRED"));

        var paymentOrder = mockMvc.perform(post("/api/v1/business/certification/payment/orders")
                        .header("Authorization", "Bearer " + companyToken)
                        .header("Idempotency-Key", "certification-payment-test")
                        .contentType("application/json"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.amountCents").value(29900))
                .andExpect(jsonPath("$.data.status").value("PENDING"))
                .andReturn().getResponse().getContentAsString();
        var paymentOrderId = UUID.fromString(mapper.readTree(paymentOrder).path("data").path("id").asText());
        var paymentAdminId = UUID.randomUUID();
        var paymentAdmin = jwt().jwt(token -> token.subject(paymentAdminId.toString()).claim("roles", java.util.List.of("PLATFORM_ADMIN")))
                .authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN"));

        mockMvc.perform(get("/api/v1/notifications").with(paymentAdmin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'ADMIN_PAYMENT')]").isEmpty());

        mockMvc.perform(post("/api/v1/admin/certification-payments/orders/{orderId}/confirm", paymentOrderId)
                        .with(paymentAdmin).contentType("application/json")
                        .content("{\"paymentReference\":\"BANK-20261112-001\",\"note\":\"线下转账已核对\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("CERTIFICATION_PAYMENT_PROOF_REQUIRED"));

        var proofUpload = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .multipart("/api/v1/business/assets")
                        .file(new org.springframework.mock.web.MockMultipartFile("file", "payment-proof.png", "image/png", new byte[]{1, 2, 3, 4}))
                        .header("Authorization", "Bearer " + companyToken))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        var proofId = UUID.fromString(mapper.readTree(proofUpload).path("data").path("id").asText());
        mockMvc.perform(put("/api/v1/business/certification/payment/orders/{orderId}/proof", paymentOrderId)
                        .header("Authorization", "Bearer " + companyToken).contentType("application/json")
                        .content("{\"proofAssetId\":\"%s\",\"payerNote\":\"企业账户尾号 0726 转账\"}".formatted(proofId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.proofAssetId").value(proofId.toString()))
                .andExpect(jsonPath("$.data.proofFileName").value("payment-proof.png"))
                .andExpect(jsonPath("$.data.proofStatus").value("SUBMITTED"))
                .andExpect(jsonPath("$.data.payerNote").value("企业账户尾号 0726 转账"));
        mockMvc.perform(get("/api/v1/notifications").with(paymentAdmin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'ADMIN_PAYMENT')].link").value("/admin/certification-payments"));
        mockMvc.perform(get("/api/v1/admin/certification-payments/orders/{orderId}/proof", paymentOrderId).with(paymentAdmin))
                .andExpect(status().isOk());

        mockMvc.perform(post("/api/v1/admin/certification-payments/orders/{orderId}/proof/reject", paymentOrderId)
                        .with(paymentAdmin).contentType("application/json")
                        .content("{\"reason\":\"截图金额区域不清晰，请重新上传\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.proofStatus").value("REJECTED"))
                .andExpect(jsonPath("$.data.proofRejectionReason").value("截图金额区域不清晰，请重新上传"))
                .andExpect(jsonPath("$.data.proofReviewedBy").value(paymentAdminId.toString()));
        mockMvc.perform(get("/api/v1/notifications").with(paymentAdmin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'ADMIN_PAYMENT')]").isEmpty());
        mockMvc.perform(get("/api/v1/notifications").header("Authorization", "Bearer " + companyToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'CERTIFICATION_PAYMENT')].message")
                        .value(org.hamcrest.Matchers.hasItem(org.hamcrest.Matchers.containsString("截图金额区域不清晰"))));

        mockMvc.perform(put("/api/v1/business/certification/payment/orders/{orderId}/proof", paymentOrderId)
                        .header("Authorization", "Bearer " + companyToken).contentType("application/json")
                        .content("{\"proofAssetId\":\"%s\",\"payerNote\":\"已重新核对并上传清晰凭证\"}".formatted(proofId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.proofStatus").value("SUBMITTED"))
                .andExpect(jsonPath("$.data.proofRejectionReason").doesNotExist());
        mockMvc.perform(get("/api/v1/notifications").with(paymentAdmin))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'ADMIN_PAYMENT')].link").value("/admin/certification-payments"));

        mockMvc.perform(post("/api/v1/admin/certification-payments/orders/{orderId}/confirm", paymentOrderId)
                        .with(paymentAdmin).contentType("application/json")
                        .content("{\"paymentReference\":\"BANK-20261112-001\",\"note\":\"线下转账已核对\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("PAID"))
                .andExpect(jsonPath("$.data.paymentReference").value("BANK-20261112-001"))
                .andExpect(jsonPath("$.data.confirmedBy").value(paymentAdminId.toString()));
        mockMvc.perform(get("/api/v1/business/certification/payment")
                        .header("Authorization", "Bearer " + companyToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.eligible").value(true))
                .andExpect(jsonPath("$.data.latestOrder.status").value("PAID"));
        mockMvc.perform(get("/api/v1/notifications").header("Authorization", "Bearer " + companyToken))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'CERTIFICATION_PAYMENT')].link").value("/business?tab=certification"));

        var certification = mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(
                        "/api/v1/business/certification")
                        .header("Authorization", "Bearer " + companyToken).contentType("application/json")
                        .content("""
                                {"companyName":"Cert Studio","contactName":"Test Admin","contactInfo":"admin@example.test","serviceAreas":["Shanghai"],"documentRefs":["%s"]}
                                """.formatted(documentId)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("PENDING"))
                .andReturn().getResponse().getContentAsString();
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select name from auth_companies where id = ?", String.class, companyId)).isEqualTo("Cert Studio");
        org.assertj.core.api.Assertions.assertThat(jdbc.queryForObject(
                "select name from company_profiles where company_id = ?", String.class, companyId)).isEqualTo("Cert Studio");
        var version = mapper.readTree(certification).path("data").path("version").asInt();
        var adminId = UUID.randomUUID();
        mockMvc.perform(post("/api/v1/admin/certifications/{companyId}/review", companyId)
                        .with(jwt().jwt(token -> token.subject(adminId.toString()).claim("roles", java.util.List.of("PLATFORM_ADMIN")))
                                .authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN")))
                        .contentType("application/json")
                        .content("{\"status\":\"APPROVED\",\"reviewNote\":\"Verified\",\"version\":%d}".formatted(version)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("APPROVED"))
                .andExpect(jsonPath("$.data.reviewedBy").value(adminId.toString()));
        org.assertj.core.api.Assertions.assertThat(auditLogService.list(1, 20, "CERTIFICATION_REVIEW").total()).isEqualTo(1);
    }

    @Test
    void publishesOnlyCertifiedQuotesToConsumerCatalog() throws Exception {
        var certifiedCompany = UUID.randomUUID();
        var pendingCompany = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, ?, now())", certifiedCompany, "Certified Studio");
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, ?, now())", pendingCompany, "Pending Studio");
        grantCertificationPayment(certifiedCompany);
        jdbc.update("""
                insert into company_profiles(company_id, id, name, public_contact_name, public_contact_info, version, created_at, updated_at)
                values (?, ?, ?, ?, ?, 0, now(), now())
                """, certifiedCompany, UUID.randomUUID(), "Certified Studio", "Sales Team", "sales@example.test");

        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(certifiedCompany, "COMPANY_ADMIN"))
                        .header("Idempotency-Key", "catalog-key-certified")
                        .contentType("application/json")
                        .content("""
                                {"name":"oak floor","spec":"solid","unit":"sqm","price":299,"category":"floor","region":"Shanghai","validUntil":"%s"}
                                """.formatted(futureDate())))
                .andExpect(status().isCreated());
        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(pendingCompany, "COMPANY_ADMIN"))
                        .header("Idempotency-Key", "catalog-key-pending")
                        .contentType("application/json")
                        .content("""
                                {"name":"pine floor","spec":"engineered","unit":"sqm","price":199,"category":"floor","region":"Shanghai","validUntil":"%s"}
                                """.formatted(futureDate())))
                .andExpect(status().isCreated());
        var certifiedQuoteId = jdbc.queryForObject("select id from material_quotes where company_id = ? and name = 'oak floor'",
                UUID.class, certifiedCompany);

        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/v1/business/certification")
                        .with(token(certifiedCompany, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"companyName":"Certified Studio","contactName":"C Admin","contactInfo":"c@example.test","serviceAreas":["Shanghai"],"documentRefs":[]}
                                """))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("PENDING"));

        // 未认证前，C 端目录应为空（个人账号也能读到，但看不到未认证企业的报价）。
        mockMvc.perform(get("/api/v1/materials").with(token(UUID.randomUUID(), "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty());

        var certification = mockMvc.perform(get("/api/v1/business/certification").with(token(certifiedCompany, "COMPANY_VIEWER")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var version = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(certification).path("data").path("version").asInt();
        mockMvc.perform(post("/api/v1/admin/certifications/{companyId}/review", certifiedCompany)
                        .with(jwt().jwt(token -> token.subject(UUID.randomUUID().toString())
                                        .claim("roles", java.util.List.of("PLATFORM_ADMIN")))
                                .authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN")))
                        .contentType("application/json")
                        .content("{\"status\":\"APPROVED\",\"reviewNote\":\"ok\",\"version\":%d}".formatted(version)))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/materials").with(token(UUID.randomUUID(), "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty());

        // 企业认证通过仍不足以公开材料，报价也必须由管理员单独审核。
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .patch("/api/v1/admin/marketplace/material-quotes/{quoteId}/review", certifiedQuoteId)
                        .with(jwt().jwt(token -> token.subject(UUID.randomUUID().toString())
                                        .claim("roles", java.util.List.of("PLATFORM_ADMIN")))
                                .authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN")))
                        .contentType("application/json")
                        .content("{\"status\":\"APPROVED\",\"reviewNote\":\"价格与规格已核验\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reviewStatus").value("APPROVED"));

        // 认证通过后，个人账号能在目录里看到该企业的报价，且看不到未认证企业的那条。
        mockMvc.perform(get("/api/v1/materials").with(token(UUID.randomUUID(), "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items.length()").value(1))
                .andExpect(jsonPath("$.data.items[0].name").value("oak floor"))
                .andExpect(jsonPath("$.data.items[0].companyName").value("Certified Studio"))
                .andExpect(jsonPath("$.data.items[0].companyContactName").value("Sales Team"))
                .andExpect(jsonPath("$.data.items[0].companyContactInfo").value("sales@example.test"))
                .andExpect(jsonPath("$.data.page.total").value(1));

        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .patch("/api/v1/business/material-quotes/{quoteId}", certifiedQuoteId)
                        .with(token(certifiedCompany, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("{\"price\":300,\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.reviewStatus").value("PENDING"));
        mockMvc.perform(get("/api/v1/materials").with(token(UUID.randomUUID(), "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty());

        mockMvc.perform(get("/api/v1/materials").param("region", "Beijing").with(token(UUID.randomUUID(), "PERSONAL_USER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.items").isEmpty());

        jdbc.update("delete from material_quotes where company_id in (?, ?)", certifiedCompany, pendingCompany);
        jdbc.update("delete from company_certifications where company_id = ?", certifiedCompany);
        jdbc.update("delete from auth_companies where id in (?, ?)", certifiedCompany, pendingCompany);
    }

    @Test
    void publishesOnlyCertifiedStyleProfilesToRecommendationFeed() throws Exception {
        var certifiedCompany = UUID.randomUUID();
        var pendingCompany = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, ?, now())", certifiedCompany, "Certified Studio");
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, ?, now())", pendingCompany, "Pending Studio");
        grantCertificationPayment(certifiedCompany);

        mockMvc.perform(pu("/api/v1/business/style-profiles").with(token(certifiedCompany, "COMPANY_EDITOR"))
                        .contentType("application/json")
                        .content("""
                                {"profiles":[{"style":"chinese","name":"Certified New Chinese","note":"wood","reason":"fits","minBudgetWan":18,"maxBudgetWan":40,"regions":["Shanghai"," Shanghai "],"priority":2}]}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.version").value(0))
                .andExpect(jsonPath("$.data.profiles[0].regions.length()").value(1));

        mockMvc.perform(pu("/api/v1/business/style-profiles").with(token(pendingCompany, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"profiles":[{"style":"modern","name":"Pending Modern","minBudgetWan":0,"maxBudgetWan":12}]}
                                """))
                .andExpect(status().isOk());

        // 未认证企业不对外发布：推荐源里查不到待认证企业的资料。
        mockMvc.perform(get("/api/v1/styles/recommendations"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.style == 'modern')]").isEmpty());

        // 提交认证申请（PUT 要求 COMPANY_ADMIN，EDITOR 会被拒），再走管理员审核流程。
        mockMvc.perform(pu("/api/v1/business/certification").with(token(certifiedCompany, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"companyName":"Certified Studio","contactName":"C Admin","contactInfo":"c@example.test","serviceAreas":["Shanghai"],"documentRefs":[]}
                                """))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.status").value("PENDING"));

        var certification = mockMvc.perform(get("/api/v1/business/certification").with(token(certifiedCompany, "COMPANY_VIEWER")))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var version = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(certification).path("data").path("version").asInt();
        mockMvc.perform(post("/api/v1/admin/certifications/{companyId}/review", certifiedCompany)
                        .with(jwt().jwt(token -> token.subject(UUID.randomUUID().toString())
                                        .claim("roles", java.util.List.of("PLATFORM_ADMIN")))
                                .authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN")))
                        .contentType("application/json")
                        .content("{\"status\":\"APPROVED\",\"reviewNote\":\"ok\",\"version\":%d}".formatted(version)))
                .andExpect(status().isOk());

        mockMvc.perform(get("/api/v1/styles/recommendations"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.style == 'chinese')].companyName").value("Certified Studio"))
                .andExpect(jsonPath("$.data[?(@.style == 'modern')]").isEmpty())
                .andExpect(jsonPath("$.data[?(@.style == 'chinese')].minBudgetWan").value(18));

        jdbc.update("delete from company_style_profiles where company_id in (?, ?)", certifiedCompany, pendingCompany);
        jdbc.update("delete from company_certifications where company_id = ?", certifiedCompany);
        jdbc.update("delete from auth_companies where id in (?, ?)", certifiedCompany, pendingCompany);
    }

    @Test
    void replacesStyleProfilesForTheSignedInCompanyOnly() throws Exception {
        var company = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, ?, now())", company, "Isolated Studio");

        mockMvc.perform(pu("/api/v1/business/style-profiles").with(token(company, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"profiles":[{"style":"modern","name":"Modern A","minBudgetWan":0,"maxBudgetWan":12}]}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.companyName").value("Isolated Studio"));

        mockMvc.perform(pu("/api/v1/business/style-profiles").with(token(company, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"profiles":[{"style":"cream","name":"Cream B","minBudgetWan":10,"maxBudgetWan":30},{"style":"wabi","name":"Wabi C","minBudgetWan":8}]}
                                """))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.version").value(1))
                .andExpect(jsonPath("$.data.profiles.length()").value(2))
                .andExpect(jsonPath("$.data.profiles[0].style").value("cream"));

        // 只读角色不能写入。
        mockMvc.perform(pu("/api/v1/business/style-profiles").with(token(company, "COMPANY_VIEWER"))
                        .contentType("application/json")
                        .content("{\"profiles\":[]}"))
                .andExpect(status().isForbidden());

        // 同一风格重复、预算区间颠倒都要被拒绝。
        mockMvc.perform(pu("/api/v1/business/style-profiles").with(token(company, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"profiles":[{"style":"modern","name":"A","minBudgetWan":0},{"style":"modern","name":"B","minBudgetWan":0}]}
                                """))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
        mockMvc.perform(pu("/api/v1/business/style-profiles").with(token(company, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("""
                                {"profiles":[{"style":"modern","name":"A","minBudgetWan":30,"maxBudgetWan":10}]}
                                """))
                .andExpect(status().isBadRequest());

        jdbc.update("delete from company_style_profiles where company_id = ?", company);
        jdbc.update("delete from auth_companies where id = ?", company);
    }

    @Test
    void preservesMainPublicMaterialCatalog() throws Exception {
        mockMvc.perform(get("/api/v1/materials"))
                .andExpect(status().isOk());
    }

    /**
     * 单位治理：可识别的单位落到对应枚举，误填的规格单位（如 mm）必须被标成
     * unitUnknown 而不是当成平方米，否则价格会放大 1000 倍。
     */
    @Test
    void classifiesQuoteUnitsAndExcludesUnrecognizedOnes() throws Exception {
        var squareMeters = """
                {"name":"oak floor","spec":"910x127x15mm","unit":"㎡","price":299,"category":"floor","region":"Shanghai","validUntil":"%s"}
                """.formatted(futureDate());
        var created = mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_ADMIN"))
                        .header("Idempotency-Key", "unit-key-sqm")
                        .contentType("application/json").content(squareMeters))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.unitKind").value("SQM"))
                .andExpect(jsonPath("$.data.unitUnknown").value(false))
                .andExpect(jsonPath("$.data.itemNature").value("INCLUDED"))
                .andReturn().getResponse().getContentAsString();
        var id = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(created).path("data").path("id").asText();

        // 复合单位与「樘」这类计数单位都要能识别。
        for (var sample : java.util.List.of(
                java.util.Map.entry("延米", "LM"),
                java.util.Map.entry("樘", "PIECE"),
                java.util.Map.entry("桶", "PACKAGE"),
                java.util.Map.entry("m/级", "LM_PER_LEVEL"),
                java.util.Map.entry("cm/m2", "CM_PER_SQM"),
                java.util.Map.entry("套米", "SET_LM"),
                java.util.Map.entry("工日", "DAY"))) {
            mockMvc.perform(post("/api/v1/business/material-quotes")
                            .with(token(COMPANY_A, "COMPANY_ADMIN"))
                            .header("Idempotency-Key", "unit-key-" + sample.getValue())
                            .contentType("application/json")
                            .content("""
                                    {"name":"sample","spec":"s","unit":"%s","price":10,"category":"c","region":"Shanghai","validUntil":"%s"}
                                    """.formatted(sample.getKey(), futureDate())))
                    .andExpect(status().isCreated())
                    .andExpect(jsonPath("$.data.unitKind").value(sample.getValue()))
                    .andExpect(jsonPath("$.data.unitUnknown").value(false));
        }

        // 把规格单位误填进「单位」→ UNKNOWN，且不再当成平方米。
        var mistaken = mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_ADMIN"))
                        .header("Idempotency-Key", "unit-key-mm")
                        .contentType("application/json")
                        .content("""
                                {"name":"wood floor","spec":"910x10x10","unit":"mm","price":299,"category":"floor","region":"Hengyang","validUntil":"%s"}
                                """.formatted(futureDate())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.unitKind").value("UNKNOWN"))
                .andExpect(jsonPath("$.data.unitUnknown").value(true))
                .andReturn().getResponse().getContentAsString();
        var mistakenId = com.fasterxml.jackson.databind.json.JsonMapper.builder().build()
                .readTree(mistaken).path("data").path("id").asText();

        // 企业把单位改对之后，标记要自动取消（PATCH 会重算 unit_kind）。
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .patch("/api/v1/business/material-quotes/{id}", mistakenId)
                        .with(token(COMPANY_A, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("{\"unit\":\"㎡\",\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.unitKind").value("SQM"))
                .andExpect(jsonPath("$.data.unitUnknown").value(false));

        // 赠送项与业主自购要能落库，非法枚举值要被拒。
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders
                        .patch("/api/v1/business/material-quotes/{id}", id)
                        .with(token(COMPANY_A, "COMPANY_ADMIN"))
                        .contentType("application/json")
                        .content("{\"itemNature\":\"GIFT\",\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.itemNature").value("GIFT"));
        mockMvc.perform(post("/api/v1/business/material-quotes")
                        .with(token(COMPANY_A, "COMPANY_ADMIN"))
                        .header("Idempotency-Key", "unit-key-bad-nature")
                        .contentType("application/json")
                        .content("""
                                {"name":"x","spec":"s","unit":"㎡","price":10,"category":"c","region":"Shanghai","validUntil":"%s","itemNature":"BOGUS"}
                                """.formatted(futureDate())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));

        // 人工报价也要有单位枚举，并且补上了 admin_hidden。
        mockMvc.perform(post("/api/v1/business/labor-quotes")
                        .with(token(COMPANY_A, "COMPANY_ADMIN"))
                        .header("Idempotency-Key", "unit-key-labor")
                        .contentType("application/json")
                        .content("""
                                {"type":"mason","unit":"工日","price":200,"region":"Shanghai","validUntil":"%s"}
                                """.formatted(futureDate())))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.unitKind").value("DAY"))
                .andExpect(jsonPath("$.data.unitUnknown").value(false))
                .andExpect(jsonPath("$.data.adminHidden").value(false));
    }

    /**
     * 回归：NotificationService 曾用单参数 lambda 调 jdbc.query，在 Spring 6 下会被推导成
     * ResultSetExtractor 之外的重载，结果集不被逐行循环，导致通知列表只出零星几条甚至为空，且没有任何报错。
     * 这里刻意造多行数据（2 条报价、2 条咨询、2 条待审认证），因为单行场景下 while 循环只跑一次，测不出问题。
     */
    @Test
    void notificationListReadsAllDerivedRows() throws Exception {
        var userA = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Company A', now()) "
                + "on conflict (id) do nothing", COMPANY_A);
        jdbc.update("insert into auth_users(id, email, password_hash, display_name, account_type, company_id, role, created_at) "
                        + "values (?, ?, ?, ?, ?, ?, ?, now())",
                userA, "notify-a@example.test", "x", "Notify A", "BUSINESS", COMPANY_A, "COMPANY_ADMIN");
        // 表上有 CHECK ((status = 'PENDING') = (reviewed_at IS NULL)) 及 reviewed_by 的同款约束，
        // 因此非 PENDING 的认证必须同时写入 reviewed_at 与 reviewed_by。
        jdbc.update("insert into company_certifications(id, company_id, company_name, contact_name, contact_info, "
                        + "service_areas, document_refs, status, reviewed_by, reviewed_at, version, submitted_at, updated_at) "
                        + "values (?, ?, 'Company A', 'Zhang', '13800000000', '[]'::jsonb, '[]'::jsonb, 'APPROVED', ?, now(), 1, now(), now())",
                UUID.randomUUID(), COMPANY_A, UUID.randomUUID());

        // 两条将到期的材料报价：验证报价分支确实逐行循环，而不是只读第一行。
        var quoteIds = new ArrayList<UUID>();
        for (var i = 0; i < 2; i++) {
            var quoteId = UUID.randomUUID();
            quoteIds.add(quoteId);
            jdbc.update("insert into material_quotes(id, company_id, name, specification, unit, price, category, region, "
                            + "valid_until, version, created_at, updated_at) "
                            + "values (?, ?, ?, 's', 'SQM', 10, 'c', 'Shanghai', ?, 0, now(), now())",
                    quoteId, COMPANY_A, "notify-quote-" + i, java.time.LocalDate.now().plusDays(5));
        }
        // 两条待处理咨询：INQUIRY 只对 status = 'NEW' 生成。consumer_id 有外键，先建一个个人用户。
        var consumerId = UUID.randomUUID();
        jdbc.update("insert into auth_users(id, email, password_hash, display_name, account_type, role, created_at) "
                        + "values (?, ?, ?, ?, ?, ?, now())",
                consumerId, "notify-consumer@example.test", "x", "Consumer", "PERSONAL", "PERSONAL_USER");
        for (var i = 0; i < 2; i++) {
            jdbc.update("insert into company_inquiries(id, company_id, consumer_id, material_quote_id, material_name, "
                            + "contact_name, contact_info, message, status, version, created_at, updated_at) "
                            + "values (?, ?, ?, ?, 'notify-mat', 'Li', '13900000000', 'q', 'NEW', 0, now(), now())",
                    UUID.randomUUID(), COMPANY_A, consumerId, quoteIds.get(i));
        }

        mockMvc.perform(get("/api/v1/notifications").with(tokenFor(userA, COMPANY_A, "COMPANY_ADMIN")))
                .andExpect(status().isOk())
                // 1 条认证 + 2 条报价 + 2 条咨询
                .andExpect(jsonPath("$.data.length()").value(5))
                .andExpect(jsonPath("$.data[?(@.type == 'CERTIFICATION')].title")
                        .value(org.hamcrest.Matchers.contains("企业认证已通过")))
                .andExpect(jsonPath("$.data[?(@.type == 'QUOTE_EXPIRING')].key").value(org.hamcrest.Matchers.hasSize(2)))
                .andExpect(jsonPath("$.data[?(@.type == 'INQUIRY')].key").value(org.hamcrest.Matchers.hasSize(2)));
        jdbc.update("update platform_contact_settings set notify_reviews = false, notify_inquiries = true where id = 1");
        mockMvc.perform(get("/api/v1/notifications").with(tokenFor(userA, COMPANY_A, "COMPANY_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(2))
                .andExpect(jsonPath("$.data[?(@.type == 'INQUIRY')].key").value(org.hamcrest.Matchers.hasSize(2)));
        jdbc.update("update platform_contact_settings set notify_reviews = true, notify_inquiries = true where id = 1");
    }

    /** 管理员视角：多条 PENDING 认证必须全部进通知，同样验证逐行循环。 */
    @Test
    void adminNotificationListReadsAllPendingCertifications() throws Exception {
        var adminId = UUID.randomUUID();
        jdbc.update("insert into auth_users(id, email, password_hash, display_name, account_type, role, created_at) "
                        + "values (?, ?, ?, ?, ?, ?, now())",
                adminId, "notify-admin@example.test", "x", "Admin", "PERSONAL", "PLATFORM_ADMIN");

        for (var i = 0; i < 3; i++) {
            var companyId = UUID.randomUUID();
            jdbc.update("insert into auth_companies(id, name, created_at) values (?, ?, now())",
                    companyId, "Pending Co " + i);
            jdbc.update("insert into company_certifications(id, company_id, company_name, contact_name, contact_info, "
                            + "service_areas, document_refs, status, version, submitted_at, updated_at) "
                            + "values (?, ?, ?, 'Zhang', '13800000000', '[]'::jsonb, '[]'::jsonb, 'PENDING', 0, now(), now())",
                    UUID.randomUUID(), companyId, "Pending Co " + i);
        }

        mockMvc.perform(get("/api/v1/notifications").with(tokenFor(adminId, null, "PLATFORM_ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.type == 'ADMIN_REVIEW')].key")
                        .value(org.hamcrest.Matchers.hasSize(3)));
    }

    @Test
    void projectInquiryAndQuoteRevisionsStayWithTheTwoParticipants() throws Exception {
        var consumerId = UUID.randomUUID();
        var otherConsumerId = UUID.randomUUID();
        var projectId = UUID.randomUUID();
        var otherProjectId = UUID.randomUUID();
        var versionId = UUID.randomUUID();
        var budgetId = UUID.randomUUID();
        var otherBudgetId = UUID.randomUUID();
        var companyId = UUID.randomUUID();
        var consumer = tokenFor(consumerId, null, "PERSONAL_USER");
        var outsider = tokenFor(otherConsumerId, null, "PERSONAL_USER");
        var company = tokenFor(UUID.randomUUID(), companyId, "COMPANY_ADMIN");
        var otherCompany = tokenFor(UUID.randomUUID(), UUID.randomUUID(), "COMPANY_ADMIN");

        jdbc.update("insert into auth_companies(id, name, created_at) values (?, '整装询价测试企业', now())", companyId);
        jdbc.update("""
                insert into company_certifications(company_id, id, company_name, contact_name, contact_info,
                    status, reviewed_by, reviewed_at, submitted_at, updated_at)
                values (?, ?, '整装询价测试企业', 'Sales', 'sales@example.test', 'APPROVED', ?, now(), now(), now())
                """, companyId, UUID.randomUUID(), UUID.randomUUID());
        jdbc.update("""
                insert into auth_users(id, email, password_hash, display_name, account_type, role, created_at)
                values (?, ?, 'test', 'Consumer', 'PERSONAL', 'PERSONAL_USER', now())
                """, consumerId, consumerId + "@example.test");

        var projectJson = """
                {"id":"%s","name":"询价项目","spaceType":"客厅","area":80,"photoUrls":["private-photo"],
                 "versions":[{"id":"%s","name":"客厅方案","mode":"photo","style":"modern",
                 "coverImageUrl":"/ai-studio/examples/lounge.webp","prompt":"private-prompt"}]}
                """.formatted(projectId, versionId);
        jdbc.update("""
                insert into workspace_project_aggregates(company_id, project_id, project_json, created_at, updated_at)
                values (?, ?, ?::jsonb, now(), now())
                """, consumerId, projectId, projectJson);
        for (var entry : java.util.Map.of(budgetId, projectId, otherBudgetId, otherProjectId).entrySet()) {
            jdbc.update("""
                    insert into project_budget_estimates(id, owner_id, project_id, input_json, result_json, total_low, total_high, data_quality)
                    values (?, ?, ?, '{}'::jsonb, '{"styleName":"现代简约"}'::jsonb, 80000, 100000, 'REFERENCE')
                    """, entry.getKey(), consumerId, entry.getValue());
        }

        var url = "/api/v1/projects/" + projectId + "/inquiries";
        mockMvc.perform(get("/api/v1/inquiries/project-company-options").param("query", "整装询价测试").with(consumer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].id").value(companyId.toString()));
        mockMvc.perform(get(url + "/preview").with(outsider).param("companyId", companyId.toString())
                        .param("versionId", versionId.toString()).param("budgetId", budgetId.toString()))
                .andExpect(status().isNotFound());
        mockMvc.perform(get(url + "/preview").with(consumer).param("companyId", companyId.toString())
                        .param("versionId", versionId.toString()).param("budgetId", otherBudgetId.toString()))
                .andExpect(status().isNotFound());
        var response = mockMvc.perform(get(url + "/preview").with(consumer).param("companyId", companyId.toString())
                        .param("versionId", versionId.toString()).param("budgetId", budgetId.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.snapshot.budget.totalLow").value(80000))
                .andExpect(jsonPath("$.data.snapshot.coverImageUrl").value("/ai-studio/examples/lounge.webp"))
                .andExpect(jsonPath("$.data.snapshot.photoUrls").doesNotExist())
                .andExpect(jsonPath("$.data.snapshot.prompt").doesNotExist())
                .andReturn().getResponse().getContentAsString();

        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var fingerprint = mapper.readTree(response).path("data").path("fingerprint").asText();
        var body = """
                {"companyId":"%s","versionId":"%s","budgetId":"%s","previewFingerprint":"%s",
                 "contactName":"联系人","contactInfo":"client@example.test","message":"想了解整装价格"}
                """.formatted(companyId, versionId, budgetId, fingerprint);
        var key = "project-inquiry-" + UUID.randomUUID();
        jdbc.update("update workspace_project_aggregates set project_json=jsonb_set(project_json, '{name}', to_jsonb(?::text)) where project_id=?",
                "项目名称已更新", projectId);
        mockMvc.perform(post(url).with(consumer).header("Idempotency-Key", key).contentType("application/json").content(body))
                .andExpect(status().isConflict());
        jdbc.update("update workspace_project_aggregates set project_json=?::jsonb where project_id=?", projectJson, projectId);

        var sent = mockMvc.perform(post(url).with(consumer).header("Idempotency-Key", key).contentType("application/json").content(body))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.data.events.length()").value(1))
                .andReturn().getResponse().getContentAsString();
        var inquiryId = mapper.readTree(sent).path("data").path("id").asText();
        var subjectPath = "/api/v1/inquiries/{id}/subject";
        mockMvc.perform(get(subjectPath, inquiryId).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.projectBudgetLink.projectId").value(projectId.toString()))
                .andExpect(jsonPath("$.data.projectBudgetLink.budgetId").value(budgetId.toString()));
        mockMvc.perform(get(subjectPath, inquiryId).with(outsider)).andExpect(status().isNotFound());

        // Simulate an inquiry saved before its selected budget ID was recorded.
        jdbc.update("update company_inquiries set project_snapshot=project_snapshot - 'budgetId' where id=?",
                UUID.fromString(inquiryId));
        mockMvc.perform(get(subjectPath, inquiryId).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.projectBudgetLink.budgetId").value(budgetId.toString()));
        var ambiguousBudget = UUID.randomUUID();
        jdbc.update("""
                insert into project_budget_estimates(id, owner_id, project_id, input_json, result_json,
                    total_low, total_high, data_quality, created_at)
                select ?, owner_id, project_id, input_json, result_json, total_low, total_high, data_quality, created_at
                from project_budget_estimates where id=?
                """, ambiguousBudget, budgetId);
        mockMvc.perform(get(subjectPath, inquiryId).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.projectBudgetLink").doesNotExist());
        jdbc.update("delete from project_budget_estimates where id=?", ambiguousBudget);
        jdbc.update("""
                update company_inquiries set project_snapshot=project_snapshot || jsonb_build_object('budgetId', ?::uuid)
                where id=?
                """, budgetId, UUID.fromString(inquiryId));
        jdbc.update("delete from project_budget_estimates where id=? or id=?", budgetId, otherBudgetId);
        mockMvc.perform(post(url).with(consumer).header("Idempotency-Key", key).contentType("application/json").content(body))
                .andExpect(status().isCreated()).andExpect(jsonPath("$.data.id").value(inquiryId))
                .andExpect(jsonPath("$.data.events.length()").value(1));
        mockMvc.perform(get(url).with(consumer)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1)).andExpect(jsonPath("$.data[0].id").value(inquiryId));
        mockMvc.perform(get("/api/v1/inquiries/{id}", inquiryId).with(outsider)).andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/business/inquiries/{id}/subject", inquiryId).with(otherCompany))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/v1/business/inquiries/{id}/subject", inquiryId).with(company))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.type").value("PROJECT_INQUIRY"))
                .andExpect(jsonPath("$.data.projectSnapshot.budget.totalHigh").value(100000))
                .andExpect(jsonPath("$.data.projectSnapshot.versionName").value("客厅方案"))
                .andExpect(jsonPath("$.data.projectBudgetLink").doesNotExist());
        mockMvc.perform(post("/api/v1/business/inquiries/{id}/replies", inquiryId).with(company)
                        .contentType("application/json").content("{\"content\":\"可以安排量房\"}"))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/inquiries/{id}", inquiryId).with(consumer))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.unread").value(true));

        var quotePath = "/api/v1/business/inquiries/" + inquiryId + "/quotes";
        var quoteKey = "project-quote-" + UUID.randomUUID();
        var nextQuoteKey = "project-quote-" + UUID.randomUUID();
        var validUntil = java.time.LocalDate.now(java.time.ZoneId.of("Asia/Shanghai")).plusDays(14);
        var quoteInput = """
                {"previousRevision":0,"lines":[{"name":"水电改造","scope":"包含布管和安装","amount":12000.85},
                    {"name":"墙面工程","scope":"包含基层和涂料","amount":22000.25}],
                 "extras":"额外点位另计","workDays":30,"validUntil":"%s"}
                """.formatted(validUntil);
        mockMvc.perform(post(quotePath).with(otherCompany).header("Idempotency-Key", quoteKey)
                        .contentType("application/json").content(quoteInput))
                .andExpect(status().isNotFound());
        var viewer = tokenFor(UUID.randomUUID(), companyId, "COMPANY_VIEWER");
        mockMvc.perform(post(quotePath).with(viewer).header("Idempotency-Key", quoteKey)
                        .contentType("application/json").content(quoteInput))
                .andExpect(status().isForbidden());
        mockMvc.perform(post(quotePath).with(company).header("Idempotency-Key", quoteKey)
                        .contentType("application/json").content(quoteInput.replace("12000.85", "12000.851")))
                .andExpect(status().isBadRequest());

        mockMvc.perform(post(quotePath).with(company).header("Idempotency-Key", quoteKey)
                        .contentType("application/json").content(quoteInput))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("QUOTED"))
                .andExpect(jsonPath("$.data.projectInquiry").value(true))
                .andExpect(jsonPath("$.data.events[?(@.eventType == 'PROJECT_QUOTE')].quoteRevision", org.hamcrest.Matchers.contains(1)))
                .andExpect(jsonPath("$.data.events[?(@.eventType == 'PROJECT_QUOTE')].quote.total", org.hamcrest.Matchers.contains(34001.10)));
        mockMvc.perform(post(quotePath).with(company).header("Idempotency-Key", quoteKey)
                        .contentType("application/json").content(quoteInput))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.events[?(@.eventType == 'PROJECT_QUOTE')]", org.hamcrest.Matchers.hasSize(1)));
        mockMvc.perform(post(quotePath).with(company).header("Idempotency-Key", nextQuoteKey)
                        .contentType("application/json").content(quoteInput))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("QUOTE_VERSION_CONFLICT"));

        var revisedInput = quoteInput.replace("\"previousRevision\":0", "\"previousRevision\":1").replace("12000.85", "15000.85");
        mockMvc.perform(post(quotePath).with(company).header("Idempotency-Key", nextQuoteKey)
                        .contentType("application/json").content(revisedInput))
                .andExpect(status().isOk());
        mockMvc.perform(get("/api/v1/inquiries/{id}", inquiryId).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.unread").value(true))
                .andExpect(jsonPath("$.data.events[?(@.eventType == 'PROJECT_QUOTE')].quoteRevision",
                        org.hamcrest.Matchers.contains(1, 2)))
                .andExpect(jsonPath("$.data.events[?(@.quoteRevision == 2)].quote.total", org.hamcrest.Matchers.contains(37001.10)))
                .andExpect(jsonPath("$.data.events[?(@.quoteRevision == 2)].quote.context.budget.totalHigh", org.hamcrest.Matchers.contains(100000.0)))
                .andExpect(jsonPath("$.data.events[?(@.quoteRevision == 2)].quote.context.versionName", org.hamcrest.Matchers.contains("客厅方案")));
        mockMvc.perform(get("/api/v1/notifications").with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.title == '收到整装报价单')]", org.hamcrest.Matchers.hasSize(2)));

        var comparisonPath = url + "/quotes";
        mockMvc.perform(get(comparisonPath).with(outsider)).andExpect(status().isNotFound());
        mockMvc.perform(get(comparisonPath).with(company)).andExpect(status().isForbidden());
        mockMvc.perform(get(comparisonPath).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].inquiryId").value(inquiryId))
                .andExpect(jsonPath("$.data[0].revision").value(2))
                .andExpect(jsonPath("$.data[0].quote.total").value(37001.10));

        // One company may have more than one inquiry for the project.
        var newerInquiryId = UUID.randomUUID();
        var thirdInquiryId = UUID.randomUUID();
        var thirdCompanyId = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, '另一家装修企业', now())", thirdCompanyId);
        for (var row : java.util.Map.of(newerInquiryId, companyId, thirdInquiryId, thirdCompanyId).entrySet()) {
            jdbc.update("""
                    insert into company_inquiries(id, company_id, consumer_id, project_id, project_snapshot, material_name,
                        contact_name, contact_info, message, created_at, updated_at)
                    select ?, ?, consumer_id, project_id, project_snapshot, material_name, contact_name, contact_info,
                        message, now(), now() from company_inquiries where id = ?
                    """, row.getKey(), row.getValue(), UUID.fromString(inquiryId));
        }
        mockMvc.perform(post("/api/v1/business/inquiries/{id}/quotes", newerInquiryId).with(company)
                        .header("Idempotency-Key", "project-quote-" + UUID.randomUUID())
                        .contentType("application/json").content(quoteInput))
                .andExpect(status().isOk());
        var thirdCompany = tokenFor(UUID.randomUUID(), thirdCompanyId, "COMPANY_ADMIN");
        mockMvc.perform(post("/api/v1/business/inquiries/{id}/quotes", thirdInquiryId).with(thirdCompany)
                        .header("Idempotency-Key", "project-quote-" + UUID.randomUUID())
                        .contentType("application/json").content(quoteInput))
                .andExpect(status().isOk());
        mockMvc.perform(get(comparisonPath).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(2))
                .andExpect(jsonPath("$.data[0].inquiryId").value(thirdInquiryId.toString()))
                .andExpect(jsonPath("$.data[1].inquiryId").value(newerInquiryId.toString()))
                .andExpect(jsonPath("$.data[1].revision").value(1))
                .andExpect(jsonPath("$.data[1].quote.context.versionName").value("客厅方案"));

        var visitPath = "/api/v1/inquiries/" + inquiryId + "/site-visit";
        var companyVisitPath = "/api/v1/business/inquiries/" + inquiryId + "/site-visit";
        var visitKey = "site-visit-" + UUID.randomUUID();
        var time = validUntil.atTime(14, 30);
        var visitInput = """
                {"action":"REQUEST","quoteRevision":2,"previousEventId":0,"scheduledAt":"%s","note":"周末方便上门"}
                """.formatted(time);
        mockMvc.perform(post(visitPath).with(outsider).header("Idempotency-Key", visitKey)
                        .contentType("application/json").content(visitInput))
                .andExpect(status().isNotFound());
        mockMvc.perform(post(visitPath).with(consumer).header("Idempotency-Key", visitKey)
                        .contentType("application/json").content(visitInput.replace("\"quoteRevision\":2", "\"quoteRevision\":1")))
                .andExpect(status().isConflict());
        var requested = mockMvc.perform(post(visitPath).with(consumer).header("Idempotency-Key", visitKey)
                        .contentType("application/json").content(visitInput))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.events[?(@.eventType == 'SITE_VISIT')].siteVisit.status",
                        org.hamcrest.Matchers.contains("REQUESTED")))
                .andReturn().getResponse().getContentAsString();
        var visitSummaryPath = "$.data[?(@.id == '" + inquiryId + "')]";
        mockMvc.perform(get(url).with(outsider)).andExpect(status().isNotFound());
        mockMvc.perform(get(url).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath(visitSummaryPath + ".siteVisitStatus", org.hamcrest.Matchers.contains("REQUESTED")));
        var requestEvents = mapper.readTree(requested).path("data").path("events");
        var requestEventId = requestEvents.get(requestEvents.size() - 1).path("id").asLong();
        mockMvc.perform(post(visitPath).with(consumer).header("Idempotency-Key", visitKey)
                        .contentType("application/json").content(visitInput))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.events[?(@.eventType == 'SITE_VISIT')]", org.hamcrest.Matchers.hasSize(1)));

        var proposedTime = time.plusHours(1);
        var proposeInput = """
                {"action":"PROPOSE","quoteRevision":2,"previousEventId":%s,"scheduledAt":"%s"}
                """.formatted(requestEventId, proposedTime);
        mockMvc.perform(post(companyVisitPath).with(otherCompany).header("Idempotency-Key", "site-visit-" + UUID.randomUUID())
                        .contentType("application/json").content(proposeInput))
                .andExpect(status().isNotFound());
        mockMvc.perform(post(companyVisitPath).with(viewer).header("Idempotency-Key", "site-visit-" + UUID.randomUUID())
                        .contentType("application/json").content(proposeInput))
                .andExpect(status().isForbidden());
        var proposed = mockMvc.perform(post(companyVisitPath).with(company).header("Idempotency-Key", "site-visit-" + UUID.randomUUID())
                        .contentType("application/json").content(proposeInput))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.events[?(@.eventType == 'SITE_VISIT')].siteVisit.status",
                        org.hamcrest.Matchers.contains("REQUESTED", "PROPOSED")))
                .andReturn().getResponse().getContentAsString();
        mockMvc.perform(get(url).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath(visitSummaryPath + ".siteVisitStatus", org.hamcrest.Matchers.contains("PROPOSED")))
                .andExpect(jsonPath(visitSummaryPath + ".siteVisitAt", org.hamcrest.Matchers.contains(proposedTime.toString() + ":00")));
        var proposalEvents = mapper.readTree(proposed).path("data").path("events");
        var proposalEventId = proposalEvents.get(proposalEvents.size() - 1).path("id").asLong();
        var confirmInput = """
                {"action":"CONFIRM","quoteRevision":2,"previousEventId":%s}
                """.formatted(proposalEventId);
        mockMvc.perform(post(visitPath).with(consumer).header("Idempotency-Key", "site-visit-" + UUID.randomUUID())
                        .contentType("application/json").content(confirmInput.replace(Long.toString(proposalEventId), Long.toString(requestEventId))))
                .andExpect(status().isConflict());
        mockMvc.perform(post(visitPath).with(consumer).header("Idempotency-Key", "site-visit-" + UUID.randomUUID())
                        .contentType("application/json").content(confirmInput))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.events[?(@.siteVisit.status == 'CONFIRMED')].siteVisit.scheduledAt",
                        org.hamcrest.Matchers.contains(proposedTime.toString() + ":00")));
        mockMvc.perform(get(url).with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath(visitSummaryPath + ".siteVisitStatus", org.hamcrest.Matchers.contains("CONFIRMED")))
                .andExpect(jsonPath(visitSummaryPath + ".siteVisitAt", org.hamcrest.Matchers.contains(proposedTime.toString() + ":00")));
        mockMvc.perform(get("/api/v1/notifications").with(consumer))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data[?(@.title == '量房预约有更新')]", org.hamcrest.Matchers.hasSize(1)));
    }

    @Test
    void inquiryReadCursorsAndReplyAutoProgressionWorkForBothSides() throws Exception {
        var companyId = UUID.randomUUID();
        var companyUserId = UUID.randomUUID();
        var consumerId = UUID.randomUUID();
        var inquiryId = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Read Cursor Studio', now())", companyId);
        jdbc.update("insert into auth_users(id, email, password_hash, display_name, account_type, company_id, role, created_at) "
                        + "values (?, ?, 'x', 'Company', 'BUSINESS', ?, 'COMPANY_ADMIN', now())",
                companyUserId, companyUserId + "@example.test", companyId);
        jdbc.update("insert into auth_users(id, email, password_hash, display_name, account_type, role, created_at) "
                        + "values (?, ?, 'x', 'Consumer', 'PERSONAL', 'PERSONAL_USER', now())",
                consumerId, consumerId + "@example.test");
        jdbc.update("insert into company_inquiries(id, company_id, consumer_id, material_quote_id, material_name, "
                        + "contact_name, contact_info, message, status, version, created_at, updated_at) "
                        + "values (?, ?, ?, null, '风格模板：暖木空间', 'Lin', '13800000000', '请介绍一下方案', 'NEW', 0, now(), now())",
                inquiryId, companyId, consumerId);
        jdbc.update("insert into company_inquiry_events(inquiry_id, actor_type, event_type, status, created_at) "
                        + "values (?, 'CONSUMER', 'CREATED', 'NEW', now())", inquiryId);
        var createdEventId = jdbc.queryForObject("select max(id) from company_inquiry_events where inquiry_id = ?", Long.class, inquiryId);
        var companyToken = tokenFor(companyUserId, companyId, "COMPANY_ADMIN");
        var consumerToken = tokenFor(consumerId, null, "PERSONAL_USER");

        mockMvc.perform(get("/api/v1/business/inquiries").with(companyToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].unread").value(true));
        mockMvc.perform(get("/api/v1/business/inquiries/unread-count").with(companyToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.unreadCount").value(1));
        mockMvc.perform(patch("/api/v1/business/inquiries/{id}/read", inquiryId).with(companyToken)
                        .contentType("application/json").content("{\"throughEventId\":" + createdEventId + "}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.unread").value(false));
        mockMvc.perform(get("/api/v1/business/inquiries/unread-count").with(companyToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.unreadCount").value(0));

        mockMvc.perform(post("/api/v1/business/inquiries/{id}/replies", inquiryId).with(companyToken)
                        .contentType("application/json").content("{\"content\":\"已收到，我来跟进。\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.status").value("CONTACTED"))
                .andExpect(jsonPath("$.data.unread").value(false));
        mockMvc.perform(get("/api/v1/inquiries").with(consumerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].unread").value(true))
                .andExpect(jsonPath("$.data[0].status").value("CONTACTED"));
        mockMvc.perform(get("/api/v1/inquiries/unread-count").with(consumerToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.unreadCount").value(1));
        var companyReplyEventId = jdbc.queryForObject("select max(id) from company_inquiry_events where inquiry_id = ? and actor_type = 'COMPANY'", Long.class, inquiryId);
        mockMvc.perform(patch("/api/v1/inquiries/{id}/read", inquiryId).with(consumerToken)
                        .contentType("application/json").content("{\"throughEventId\":" + companyReplyEventId + "}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.unread").value(false));

        mockMvc.perform(post("/api/v1/inquiries/{id}/replies", inquiryId).with(consumerToken)
                        .contentType("application/json").content("{\"content\":\"请补充材料清单。\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.unread").value(false));
        mockMvc.perform(get("/api/v1/business/inquiries").with(companyToken))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data[0].unread").value(true));
        mockMvc.perform(post("/api/v1/business/inquiries/{id}/replies", inquiryId).with(companyToken)
                        .contentType("application/json").content("{\"content\":\"材料清单已补充。\"}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.unread").value(false));
    }

    @Test
    void quickRepliesArePersistedIsolatedAndValidated() throws Exception {
        var companyA = UUID.randomUUID();
        var companyB = UUID.randomUUID();
        jdbc.update("insert into auth_companies(id, name, created_at) values (?, 'Quick A', now()), (?, 'Quick B', now())", companyA, companyB);
        var owner = token(companyA, "COMPANY_ADMIN");
        var other = token(companyB, "COMPANY_ADMIN");
        var endpoint = "/api/v1/business/quick-replies";
        mockMvc.perform(get(endpoint).with(owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.replies.length()").value(4)).andExpect(jsonPath("$.data.version").value(0));
        mockMvc.perform(put(endpoint).with(owner).contentType("application/json")
                        .content("{\"replies\":[\"  自定义回复  \"],\"version\":0}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.replies[0]").value("自定义回复"));
        mockMvc.perform(get(endpoint).with(owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.replies[0]").value("自定义回复")).andExpect(jsonPath("$.data.version").value(1));
        mockMvc.perform(get(endpoint).with(other)).andExpect(status().isOk()).andExpect(jsonPath("$.data.replies.length()").value(4));
        mockMvc.perform(put(endpoint).with(owner).contentType("application/json").content("{\"replies\":[],\"version\":0}"))
                .andExpect(status().isConflict());
        mockMvc.perform(put(endpoint).with(owner).contentType("application/json").content("{\"replies\":[\"  \"],\"version\":1}"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(put(endpoint).with(token(companyA, "COMPANY_VIEWER")).contentType("application/json")
                        .content("{\"replies\":[],\"version\":1}")).andExpect(status().isForbidden());
        mockMvc.perform(get(endpoint).with(tokenFor(UUID.randomUUID(), null, "PERSONAL_USER"))).andExpect(status().isForbidden());
        mockMvc.perform(put(endpoint).with(owner).contentType("application/json").content("{\"replies\":[],\"version\":1}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.replies.length()").value(0));
        mockMvc.perform(get(endpoint).with(owner)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.replies.length()").value(0)).andExpect(jsonPath("$.data.version").value(2));
    }

    private static org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder pu(String path) {
        return org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put(path);
    }

    private static JwtRequestPostProcessor token(UUID companyId, String role) {
        return jwt().jwt(jwt -> jwt.claim("companyId", companyId.toString()).claim("roles", java.util.List.of(role)))
                .authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_" + role));
    }

    /** 同上，但显式带上 subject：通知接口按 jwt.getSubject() 取 recipientId。 */
    private static JwtRequestPostProcessor tokenFor(UUID userId, UUID companyId, String role) {
        return jwt().jwt(jwt -> {
            jwt.subject(userId.toString()).claim("roles", java.util.List.of(role));
            if (companyId != null) jwt.claim("companyId", companyId.toString());
        }).authorities(new org.springframework.security.core.authority.SimpleGrantedAuthority("ROLE_" + role));
    }

    /** 报价有效期只允许“今天起 10 年内”，写死年份会随时间推移失效，因此动态生成。 */
    private static String futureDate() {
        return java.time.LocalDate.now().plusYears(1).toString();
    }

    private static String env(String name, String fallback) {
        var value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
