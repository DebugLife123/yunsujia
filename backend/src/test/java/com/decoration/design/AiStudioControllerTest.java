package com.decoration.design;

import com.decoration.shared.api.ApiExceptionHandler;
import com.decoration.shared.api.BusinessApiException;
import com.decoration.shared.security.SecurityConfiguration;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.HttpStatus;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import java.sql.DriverManager;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.times;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"app.ai-studio.enabled=true", "app.ai-studio.encryption-key=test-only-ai-studio-encryption-secret-32-characters", "app.ai-studio.generation-worker-delay-ms=3600000"})
@AutoConfigureMockMvc
class AiStudioControllerTest {
    private static final String SCHEMA = "ai_studio_test_" + UUID.randomUUID().toString().replace("-", "");
    private static final String URL = System.getenv().getOrDefault("DATABASE_TEST_URL", "jdbc:postgresql://localhost:5432/decoration");
    private static final String USER = System.getenv().getOrDefault("DATABASE_TEST_USERNAME", "decoration");
    private static final String PASSWORD = System.getenv().getOrDefault("DATABASE_TEST_PASSWORD", "decoration");

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", () -> URL + (URL.contains("?") ? "&" : "?") + "currentSchema=" + SCHEMA);
        registry.add("spring.datasource.username", () -> USER);
        registry.add("spring.datasource.password", () -> PASSWORD);
        registry.add("spring.flyway.schemas", () -> SCHEMA);
        registry.add("spring.flyway.default-schema", () -> SCHEMA);
    }

    @AfterAll
    static void cleanup() throws Exception {
        try (var connection = DriverManager.getConnection(URL, USER, PASSWORD); var statement = connection.createStatement()) {
            statement.execute("drop schema if exists " + SCHEMA + " cascade");
        }
    }

    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper mapper;
    @Autowired AiStudioGenerationWorker worker;
    @Autowired AiStudioGenerationJobs jobsService;
    @Autowired AiStudioAdminService adminService;
    @MockitoSpyBean AiStudioGenerationService generation;

    @Test
    void separateChatCredentialsAreEncryptedAndNeverReturned() throws Exception {
        UUID actor = UUID.randomUUID();
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','Admin','PERSONAL','PLATFORM_ADMIN',now())", actor, actor + "@example.test");
        var admin = jwt().jwt(token -> token.subject(actor.toString())).authorities(new SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN"));
        String payload = """
            {"provider":"openai-compatible","baseUrl":"https://provider.example/v1","model":"image-test",
             "apiKey":"image-secret","chatApiKey":"chat-secret","templates":[],"allowedModels":["image-test"],
             "chatProtocol":"OPENAI_CHAT_COMPLETIONS","chatModel":"chat-test"}
            """;
        mvc.perform(put("/api/v1/admin/ai-studio").with(admin).contentType("application/json").content(payload))
            .andExpect(status().isOk()).andExpect(jsonPath("$.data.chatApiKeyConfigured").value(true))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("chat-secret"))))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("image-secret"))));
        org.junit.jupiter.api.Assertions.assertEquals("chat-secret", adminService.decryptKey(adminService.chatSettings().encryptedApiKey()));
        org.junit.jupiter.api.Assertions.assertEquals("image-secret", adminService.decryptKey(adminService.generationSettings().encryptedApiKey()));
    }

    @Test
    void rejectsSpoofedReferenceImageContent() throws Exception {
        UUID owner = UUID.randomUUID();
        var file = new org.springframework.mock.web.MockMultipartFile("file", "fake.png", "image/png", "not an image".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        mvc.perform(multipart("/api/v1/ai-studio/images").file(file).with(personal(owner))).andExpect(status().isBadRequest());
    }

    @Test
    void savesAndListsOnlyTheAuthenticatedPersonalUsersSessions() throws Exception {
        UUID owner = UUID.randomUUID();
        UUID otherOwner = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','创作用户','PERSONAL','PERSONAL_USER',now()),(?,?,'test','其他用户','PERSONAL','PERSONAL_USER',now())",
                owner, owner + "@example.test", otherOwner, otherOwner + "@example.test");
        mvc.perform(put("/api/v1/ai-studio/sessions/{id}", sessionId).with(personal(owner))
                        .contentType("application/json")
                        .content("{\"id\":\"" + sessionId + "\",\"title\":\"客厅创作\",\"messages\":[],\"results\":[]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.id").value(sessionId.toString()));
        mvc.perform(get("/api/v1/ai-studio/sessions").with(personal(owner)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.length()").value(1));
        mvc.perform(get("/api/v1/ai-studio/sessions").with(personal(otherOwner)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(delete("/api/v1/ai-studio/sessions/{id}", sessionId).with(personal(otherOwner)))
                .andExpect(status().isNotFound());
        mvc.perform(put("/api/v1/ai-studio/sessions/{id}", sessionId).with(personal(owner))
                        .contentType("application/json").content("{\"id\":\"" + UUID.randomUUID() + "\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(delete("/api/v1/ai-studio/sessions/{id}", sessionId).with(personal(owner)))
                .andExpect(status().isOk());
        mvc.perform(get("/api/v1/ai-studio/sessions").with(personal(owner)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data").isEmpty());
        mvc.perform(get("/api/v1/ai-studio/sessions").with(jwt().jwt(token -> token.claim("roles", List.of("COMPANY_VIEWER")))))
                .andExpect(status().isForbidden());
    }

    @Test
    void legacyUnchargedGenerationEndpointIsClosed() throws Exception {
        UUID owner = UUID.randomUUID();
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','创作用户','PERSONAL','PERSONAL_USER',now())",
                owner, owner + "@example.test");
        mvc.perform(post("/api/v1/ai-studio/generate").with(personal(owner))
                        .contentType("application/json")
                        .content("{\"prompt\":\"设计自然原木客厅\",\"ratio\":\"自动\",\"count\":1,\"transparent\":false}"))
                .andExpect(status().isNotFound());
    }

    @Test
    void backgroundEditRetriesTheOriginalTurnAndKeepsTheSavedVersionAfterAStaleSave() throws Exception {
        UUID owner = UUID.randomUUID();
        UUID otherOwner = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        UUID jobId = UUID.randomUUID();
        String path = "/api/v1/ai-studio/sessions/" + sessionId;
        String jobs = path + "/generation-jobs";
        String initial = """
                {"id":"%s","title":"客厅","messages":[{"who":"user","text":"沙发换成红色"}],
                "results":[{"id":"previous-result"}]}
                """.formatted(sessionId);
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','创作用户','PERSONAL','PERSONAL_USER',now()),(?,?,'test','其他用户','PERSONAL','PERSONAL_USER',now())",
                owner, owner + "@example.test", otherOwner, otherOwner + "@example.test");
        jdbc.update("insert into personal_credit_accounts(user_id, balance) values (?, 300) on conflict (user_id) do update set balance = excluded.balance", owner);
        mvc.perform(put(path).with(personal(owner)).contentType("application/json").content(initial))
                .andExpect(status().isOk());

        String request = """
                {"id":"%s","messageIndex":1,"parentId":"previous-result","scenes":["daylight"],
                "brief":{"space":"客厅","style":"","mood":"","notes":"沙发换成红色"},
                "referenceImage":{"url":"data:image/png;base64,AQID","label":"原图"},
                "request":{"prompt":"沙发换成红色","model":"test-model","count":1,"ratio":"自动","resolution":"1k",
                    "transparent":false,"referenceImageUrl":"data:image/png;base64,AQID"}}
                """.formatted(jobId);
        CountDownLatch started = new CountDownLatch(1);
        CountDownLatch release = new CountDownLatch(1);
        var completed = new AiStudioGenerationService.GenerationResponse(List.of(
                new AiStudioGenerationService.GeneratedImage("/api/v1/ai-studio/templates/images/asset")));
        doAnswer(call -> {
            started.countDown();
            if (!release.await(5, TimeUnit.SECONDS)) throw new IllegalStateException("Test did not release generation");
            throw new BusinessApiException(HttpStatus.GATEWAY_TIMEOUT, "AI_PROVIDER_TIMEOUT", "图片模型服务响应超时");
        }).doReturn(completed).when(generation).generate(argThat(value -> value != null
                && "沙发换成红色".equals(value.prompt()) && "test-model".equals(value.model())
                && "data:image/png;base64,AQID".equals(value.referenceImageUrl())));

        mvc.perform(post(jobs).with(personal(otherOwner)).contentType("application/json").content(request))
                .andExpect(status().isNotFound());
        mvc.perform(post(jobs).with(personal(owner)).contentType("application/json").content(request))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.data.status").value("queued"));
        mvc.perform(post(jobs).with(personal(owner)).contentType("application/json").content(request))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.data.id").value(jobId.toString()));
        assertCredits(owner, 200, 1, 0);
        mvc.perform(post(jobs).with(personal(owner)).contentType("application/json")
                        .content(request.replace(jobId.toString(), UUID.randomUUID().toString())))
                .andExpect(status().isConflict());
        mvc.perform(get(jobs).with(personal(otherOwner))).andExpect(status().isNotFound());

        try {
            worker.dispatch();
            assertTrue(started.await(5, TimeUnit.SECONDS));
            mvc.perform(get(jobs).with(personal(owner))).andExpect(status().isOk())
                    .andExpect(jsonPath("$.data[0].status").value("running"));
        } finally { release.countDown(); }
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> mvc.perform(get(jobs).with(personal(owner)))
                .andExpect(jsonPath("$.data[0].status").value("failed"))
                .andExpect(jsonPath("$.data[0].error").value("图片模型服务响应超时")));
        assertCredits(owner, 300, 1, 1);

        String retry = jobs + "/" + jobId + "/retry";
        mvc.perform(post(retry).with(personal(owner)).contentType("application/json").content("{\"version\":3}"))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.data.status").value("queued"));
        mvc.perform(post(retry).with(personal(owner)).contentType("application/json").content("{\"version\":3}"))
                .andExpect(status().isAccepted()).andExpect(jsonPath("$.data.version").value(4));
        assertCredits(owner, 200, 2, 1);
        await().atMost(Duration.ofSeconds(5)).untilAsserted(() -> {
            worker.dispatch();
            mvc.perform(get(jobs).with(personal(owner))).andExpect(jsonPath("$.data[0].status").value("succeeded"));
        });
        mvc.perform(put(path).with(personal(owner)).contentType("application/json").content(initial))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.results.length()").value(2));
        mvc.perform(get(path).with(personal(owner))).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.messages.length()").value(1))
                .andExpect(jsonPath("$.data.results[1].parent").value("previous-result"))
                .andExpect(jsonPath("$.data.results[1].messageIndex").value(1))
                .andExpect(jsonPath("$.data.results[1].generationJobId").value(jobId.toString()));
        verify(generation, times(2)).generate(argThat(value -> value != null && "沙发换成红色".equals(value.prompt())));
        assertCredits(owner, 200, 2, 1);
        assertTrue(jdbc.queryForObject("select count(*) from personal_credit_operations where user_id = ? and status = 'COMMITTED'", Integer.class, owner) == 1);
    }

    private void assertCredits(UUID owner, long balance, int reserves, int refunds) {
        assertTrue(jdbc.queryForObject("select balance from personal_credit_accounts where user_id = ?", Long.class, owner) == balance);
        assertTrue(jdbc.queryForObject("select count(*) from personal_credit_ledger where user_id = ? and event_type = 'GENERATION_RESERVE'", Integer.class, owner) == reserves);
        assertTrue(jdbc.queryForObject("select count(*) from personal_credit_ledger where user_id = ? and event_type = 'GENERATION_REFUND'", Integer.class, owner) == refunds);
    }

    @Test
    void insufficientBalanceRejectsJobAndDeletingQueuedSessionRefundsOnce() throws Exception {
        UUID owner = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        UUID jobId = UUID.randomUUID();
        String path = "/api/v1/ai-studio/sessions/" + sessionId;
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','创作用户','PERSONAL','PERSONAL_USER',now())",
                owner, owner + "@example.test");
        jdbc.update("insert into personal_credit_accounts(user_id, balance) values (?, 50) on conflict (user_id) do update set balance = excluded.balance", owner);
        mvc.perform(put(path).with(personal(owner)).contentType("application/json")
                .content("{\"id\":\"" + sessionId + "\",\"messages\":[{\"who\":\"user\",\"text\":\"客厅\"}],\"results\":[]}"))
                .andExpect(status().isOk());
        String request = """
                {"id":"%s","messageIndex":1,"scenes":["daylight"],
                "brief":{"space":"客厅","style":"现代简约","mood":"","notes":"客厅"},
                "request":{"prompt":"客厅","model":"test-model","count":1,"ratio":"自动",
                    "resolution":"1k","transparent":false}}
                """.formatted(jobId);
        mvc.perform(post(path + "/generation-jobs").with(personal(owner)).contentType("application/json").content(request))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("INSUFFICIENT_CREDITS"));
        assertCredits(owner, 50, 0, 0);
        assertTrue(jdbc.queryForObject("select count(*) from ai_studio_generation_jobs where id = ?", Integer.class, jobId) == 0);

        jdbc.update("update personal_credit_accounts set balance = 150 where user_id = ?", owner);
        mvc.perform(post(path + "/generation-jobs").with(personal(owner)).contentType("application/json").content(request))
                .andExpect(status().isAccepted());
        assertCredits(owner, 50, 1, 0);
        mvc.perform(delete(path).with(personal(owner))).andExpect(status().isOk());
        assertCredits(owner, 150, 1, 1);
        assertTrue(jdbc.queryForObject("select count(*) from personal_credit_operations where user_id = ? and status = 'REFUNDED'", Integer.class, owner) == 1);
    }

    @Test
    void interruptedRunningJobRefundsOnlyOnce() throws Exception {
        UUID owner = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        UUID jobId = UUID.randomUUID();
        String path = "/api/v1/ai-studio/sessions/" + sessionId;
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','创作用户','PERSONAL','PERSONAL_USER',now())",
                owner, owner + "@example.test");
        jdbc.update("insert into personal_credit_accounts(user_id, balance) values (?, 100) on conflict (user_id) do update set balance = excluded.balance", owner);
        mvc.perform(put(path).with(personal(owner)).contentType("application/json")
                .content("{\"id\":\"" + sessionId + "\",\"messages\":[{\"who\":\"user\",\"text\":\"客厅\"}],\"results\":[]}"))
                .andExpect(status().isOk());
        String request = """
                {"id":"%s","messageIndex":1,"scenes":["daylight"],
                "brief":{"space":"客厅","style":"现代简约","mood":"","notes":"客厅"},
                "request":{"prompt":"客厅","model":"test-model","count":1,"ratio":"自动",
                    "resolution":"1k","transparent":false}}
                """.formatted(jobId);
        mvc.perform(post(path + "/generation-jobs").with(personal(owner)).contentType("application/json").content(request))
                .andExpect(status().isAccepted());
        var work = jobsService.claim();
        assertTrue(work != null && work.id().equals(jobId));
        jdbc.update("update ai_studio_generation_jobs set lease_until = now() - interval '1 second' where id = ?", jobId);
        jobsService.expireInterruptedJobs();
        jobsService.expireInterruptedJobs();
        mvc.perform(get(path + "/generation-jobs").with(personal(owner)))
                .andExpect(jsonPath("$.data[0].status").value("failed"));
        assertCredits(owner, 100, 1, 1);
    }

    @Test
    void personalUsersReceiveOnlyTheConfiguredModelsAndDefault() throws Exception {
        UUID owner = UUID.randomUUID();
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','模型用户','PERSONAL','PERSONAL_USER',now())",
                owner, owner + "@example.test");
        jdbc.update("update ai_studio_admin_settings set model=?, allowed_models_json=?::jsonb where id=1",
                "gpt-image-2", "[\"gpt-image-1\",\"gpt-image-2\"]");

        mvc.perform(get("/api/v1/ai-studio/models").with(personal(owner)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.defaultModel").value("gpt-image-2"))
                .andExpect(jsonPath("$.data.models.length()").value(2))
                .andExpect(jsonPath("$.data.models[0]").value("gpt-image-1"));

        mvc.perform(get("/api/v1/ai-studio/models").with(jwt().jwt(token -> token.claim("roles", List.of("COMPANY_VIEWER")))))
                .andExpect(status().isForbidden());

        jdbc.update("update ai_studio_admin_settings set model='', allowed_models_json='[]'::jsonb where id=1");
    }

    @Test
    void adminControlsGenerationCostAndFreeRetriesDoNotReserveCredits() throws Exception {
        UUID adminId = UUID.randomUUID();
        UUID owner = UUID.randomUUID();
        UUID sessionId = UUID.randomUUID();
        UUID jobId = UUID.randomUUID();
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','价格管理员','PERSONAL','PLATFORM_ADMIN',now()),(?,?,'test','创作用户','PERSONAL','PERSONAL_USER',now())",
                adminId, adminId + "@example.test", owner, owner + "@example.test");
        jdbc.update("insert into personal_credit_accounts(user_id, balance) values (?, 50) on conflict (user_id) do update set balance = excluded.balance", owner);
        var admin = jwt().jwt(token -> token.subject(adminId.toString()).claim("roles", List.of("PLATFORM_ADMIN")))
                .authorities(new SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN"));
        String costPath = "/api/v1/admin/ai-studio/credit-cost";
        try {
            mvc.perform(put(costPath).with(personal(owner)).contentType("application/json")
                    .content("{\"generationCreditCost\":25}")).andExpect(status().isForbidden());
            mvc.perform(put(costPath).with(admin).contentType("application/json")
                    .content("{\"generationCreditCost\":100001}")).andExpect(status().isBadRequest());
            mvc.perform(put(costPath).with(admin).contentType("application/json")
                    .content("{\"generationCreditCost\":25}"))
                    .andExpect(status().isOk()).andExpect(jsonPath("$.data.generationCreditCost").value(25));
            mvc.perform(get("/api/v1/ai-studio/models").with(personal(owner)))
                    .andExpect(jsonPath("$.data.generationCreditCost").value(25));

            String path = "/api/v1/ai-studio/sessions/" + sessionId;
            mvc.perform(put(path).with(personal(owner)).contentType("application/json")
                    .content("{\"id\":\"" + sessionId + "\",\"messages\":[{\"who\":\"user\",\"text\":\"客厅\"}],\"results\":[]}"))
                    .andExpect(status().isOk());
            String request = """
                    {"id":"%s","messageIndex":1,"expectedCreditCost":25,"scenes":["daylight"],
                    "brief":{"space":"客厅","style":"现代简约","mood":"","notes":"客厅"},
                    "request":{"prompt":"客厅","model":"test-model","count":1,"ratio":"自动",
                        "resolution":"1k","transparent":false}}
                    """.formatted(jobId);
            mvc.perform(post(path + "/generation-jobs").with(personal(owner)).contentType("application/json")
                    .content(request.replace("\"expectedCreditCost\":25", "\"expectedCreditCost\":100")))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("AI_STUDIO_CREDIT_COST_CHANGED"));
            assertCredits(owner, 50, 0, 0);
            mvc.perform(post(path + "/generation-jobs").with(personal(owner)).contentType("application/json").content(request))
                    .andExpect(status().isAccepted());
            assertCredits(owner, 25, 1, 0);
            var work = jobsService.claim();
            assertTrue(work != null && work.id().equals(jobId));
            jobsService.fail(work, "测试失败");
            assertCredits(owner, 50, 1, 1);

            mvc.perform(put(costPath).with(admin).contentType("application/json")
                    .content("{\"generationCreditCost\":0}"))
                    .andExpect(status().isOk());
            mvc.perform(post(path + "/generation-jobs/" + jobId + "/retry").with(personal(owner))
                    .contentType("application/json").content("{\"version\":3,\"expectedCreditCost\":25}"))
                    .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("AI_STUDIO_CREDIT_COST_CHANGED"));
            mvc.perform(post(path + "/generation-jobs/" + jobId + "/retry").with(personal(owner))
                    .contentType("application/json").content("{\"version\":3,\"expectedCreditCost\":0}"))
                    .andExpect(status().isAccepted());
            assertCredits(owner, 50, 1, 1);
            assertTrue(jdbc.queryForObject("select credit_operation_id from ai_studio_generation_jobs where id = ?", UUID.class, jobId) == null);
        } finally {
            jdbc.update("update ai_studio_admin_settings set generation_credit_cost = 100 where id = 1");
        }
    }

    @Test
    void limitsGenerationAcrossSessionsAndCountsRetries() throws Exception {
        UUID owner = UUID.randomUUID();
        UUID firstSession = UUID.randomUUID();
        UUID secondSession = UUID.randomUUID();
        UUID firstJob = UUID.randomUUID();
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','限制测试','PERSONAL','PERSONAL_USER',now())",
                owner, owner + "@example.test");
        jdbc.update("update ai_studio_admin_settings set generation_credit_cost = 0, daily_generation_limit = 2, concurrent_generation_limit = 1 where id = 1");
        for (UUID session : List.of(firstSession, secondSession)) {
            mvc.perform(put("/api/v1/ai-studio/sessions/{id}", session).with(personal(owner))
                    .contentType("application/json").content("{\"id\":\"" + session + "\",\"messages\":[{\"who\":\"user\",\"text\":\"设计客厅\"}],\"results\":[]}"))
                    .andExpect(status().isOk());
        }
        String request = """
                {"id":"%s","messageIndex":1,"scenes":["daylight"],
                "brief":{"space":"客厅","style":"现代","mood":"明亮","notes":"设计客厅"},
                "request":{"prompt":"设计客厅","model":"test-model","count":1,"ratio":"自动","resolution":"1k","transparent":false}}
                """;
        mvc.perform(post("/api/v1/ai-studio/sessions/{id}/generation-jobs", firstSession).with(personal(owner))
                .contentType("application/json").content(request.formatted(firstJob)))
                .andExpect(status().isAccepted());
        mvc.perform(post("/api/v1/ai-studio/sessions/{id}/generation-jobs", secondSession).with(personal(owner))
                .contentType("application/json").content(request.formatted(UUID.randomUUID())))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("AI_STUDIO_CONCURRENT_LIMIT"));
        jdbc.update("update ai_studio_generation_jobs set status = 'failed' where id = ?", firstJob);
        mvc.perform(post("/api/v1/ai-studio/sessions/{id}/generation-jobs/{jobId}/retry", firstSession, firstJob).with(personal(owner))
                .contentType("application/json").content("{\"version\":1}"))
                .andExpect(status().isAccepted());
        jdbc.update("update ai_studio_generation_jobs set status = 'failed' where id = ?", firstJob);
        mvc.perform(post("/api/v1/ai-studio/sessions/{id}/generation-jobs", secondSession).with(personal(owner))
                .contentType("application/json").content(request.formatted(UUID.randomUUID())))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("AI_STUDIO_DAILY_LIMIT"));
        jdbc.update("update ai_studio_admin_settings set generation_credit_cost = 100, daily_generation_limit = 20, concurrent_generation_limit = 2 where id = 1");
    }

    @Test
    void savingATemplateMakesItAvailableToPersonalUsersImmediately() throws Exception {
        UUID adminId = UUID.randomUUID();
        UUID ownerId = UUID.randomUUID();
        jdbc.update("insert into auth_users(id,email,password_hash,display_name,account_type,role,created_at) values (?,?,'test','模板管理员','PERSONAL','PLATFORM_ADMIN',now()),(?,?,'test','创作用户','PERSONAL','PERSONAL_USER',now())",
                adminId, adminId + "@example.test", ownerId, ownerId + "@example.test");
        var admin = jwt().jwt(token -> token.subject(adminId.toString()).claim("roles", List.of("PLATFORM_ADMIN")))
                .authorities(new SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN"));
        String template = "{\"templates\":[{\"id\":\"custom-template\",\"name\":\"测试模板\",\"category\":\"空间设计\",\"prompt\":\"设计一个测试空间\",\"preview\":\"\"}]}";

        mvc.perform(put("/api/v1/admin/ai-studio/templates").with(admin)
                        .contentType("application/json").content(template))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].name").value("测试模板"));
        mvc.perform(get("/api/v1/ai-studio/templates").with(personal(ownerId)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.data.length()").value(1))
                .andExpect(jsonPath("$.data[0].id").value("custom-template"));
        mvc.perform(put("/api/v1/admin/ai-studio/templates")
                        .with(jwt().jwt(token -> token.subject(ownerId.toString()).claim("roles", List.of("PERSONAL_USER")))
                                .authorities(new SimpleGrantedAuthority("ROLE_PERSONAL_USER")))
                        .contentType("application/json").content(template))
                .andExpect(status().isForbidden());
    }

    private static org.springframework.test.web.servlet.request.RequestPostProcessor personal(UUID id) {
        return jwt().jwt(token -> token.subject(id.toString()).claim("roles", List.of("PERSONAL_USER")))
                .authorities(new SimpleGrantedAuthority("ROLE_PERSONAL_USER"));
    }
}
