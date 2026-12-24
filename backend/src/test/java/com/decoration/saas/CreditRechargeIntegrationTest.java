package com.decoration.saas;

import com.alipay.api.internal.util.AlipaySignature;
import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.MediaType;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.test.web.servlet.MockMvc;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.sql.DriverManager;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest
@AutoConfigureMockMvc
class CreditRechargeIntegrationTest {
    private static final String TEST_SCHEMA = "decoration_recharge_test_" + UUID.randomUUID().toString().replace("-", "");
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
        registry.add("app.credit-payments.settings-key", () -> "isolated-payment-settings-test-secret");
    }

    @AfterAll
    static void dropTestSchema() throws Exception {
        try (var connection = DriverManager.getConnection(DATABASE_URL, DATABASE_USERNAME, DATABASE_PASSWORD);
             var statement = connection.createStatement()) {
            statement.execute("drop schema if exists " + TEST_SCHEMA + " cascade");
        }
    }

    @Autowired private JdbcTemplate jdbc;
    @Autowired private PersonalCreditService service;
    @Autowired private CreditRechargeService rechargeService;
    @Autowired private AdminAuditLogService audit;
    @Autowired private MockMvc appMvc;
    @TempDir private Path keysDirectory;
    private UUID userId;

    @BeforeEach
    void createUser() {
        jdbc.update("delete from auth_users where role = 'PERSONAL_USER'");
        jdbc.update("delete from credit_payment_settings where revision > 0");
        userId = UUID.randomUUID();
        jdbc.update("""
                insert into auth_users(id, email, password_hash, display_name, account_type, role, created_at)
                values (?, ?, 'test-hash', '积分测试用户', 'PERSONAL', 'PERSONAL_USER', ?)
                """, userId, "credit-" + userId + "@example.com", Timestamp.from(Instant.now()));
    }

    @Test
    void rechargeOrderSnapshotsRateAndCreditsOnlyOnce() {
        jdbc.update("update platform_contact_settings set credit_recharge_rate = 10 where id = 1");
        var order = rechargeService.create(userId, "recharge:test-order", 199);
        assertEquals(1990, order.amountCents());
        assertEquals(order.id(), rechargeService.create(userId, "recharge:test-order", 199).id());
        assertEquals(300, service.summary(userId).account().balance());

        jdbc.update("update platform_contact_settings set credit_recharge_rate = 20 where id = 1");
        assertEquals(1990, rechargeService.forUser(userId).getFirst().amountCents());
        rechargeService.confirmPaid(order.id(), "manual-payment-001");
        rechargeService.confirmPaid(order.id(), "manual-payment-001");
        assertEquals(20200, service.summary(userId).account().balance());
        assertEquals(2, service.summary(userId).entries().size());
        assertEquals("RECHARGE", service.summary(userId).entries().getFirst().eventType());
        jdbc.update("update platform_contact_settings set credit_recharge_rate = 10 where id = 1");
    }

    @Test
    void alipayCheckoutAndSignedNotificationsCreditOnlyOnce() throws Exception {
        var providerKeys = paymentKeys();
        var settings = paymentSettings(providerKeys);
        var gateway = new CreditPaymentGateway(settings, new ObjectMapper(), rechargeService);
        var order = rechargeService.create(userId, "recharge:alipay", 99);
        assertEquals(List.of(CreditRechargeService.PaymentChannel.WECHAT, CreditRechargeService.PaymentChannel.ALIPAY),
                gateway.availableChannels());
        for (boolean mobile : new boolean[]{false, true}) {
            var checkout = gateway.start(userId, order.id(), CreditRechargeService.PaymentChannel.ALIPAY, mobile);
            var url = URI.create(checkout.paymentUrl());
            var query = URLDecoder.decode(url.getRawQuery(), StandardCharsets.UTF_8);
            assertEquals("openapi.alipay.com", url.getHost());
            assertTrue(query.contains(mobile ? "method=alipay.trade.wap.pay" : "method=alipay.trade.page.pay"));
            assertTrue(query.contains("sign="));
            assertTrue(query.contains("notify_url=https://api.example.invalid/api/v1/credits/payment-notify/alipay"));
        }
        assertThrows(BusinessApiException.class,
                () -> rechargeService.beginPayment(userId, order.id(), CreditRechargeService.PaymentChannel.WECHAT, 0));
        var mockMvc = MockMvcBuilders.standaloneSetup(new CreditRechargeController(rechargeService, gateway, settings)).build();
        var form = new TreeMap<>(Map.of("app_id", "2026000000000000", "seller_id", "2088000000000000",
                "out_trade_no", order.id().toString().replace("-", ""), "trade_no", "20260000000000000001",
                "trade_status", "TRADE_SUCCESS", "total_amount", "0.01"));
        String path = CreditPaymentGateway.CALLBACK_PATH + "/alipay";
        mockMvc.perform(alipayForm(path, form, signAlipay(form, providerKeys))).andExpect(content().string("failure"));
        form.put("total_amount", java.math.BigDecimal.valueOf(order.amountCents(), 2).toPlainString());
        mockMvc.perform(alipayForm(path, form, "invalid")).andExpect(content().string("failure"));
        assertEquals(300, service.summary(userId).account().balance());
        var signature = signAlipay(form, providerKeys);
        mockMvc.perform(alipayForm(path, form, signature)).andExpect(content().string("success"));
        mockMvc.perform(alipayForm(path, form, signature)).andExpect(content().string("success"));
        assertEquals(10200, service.summary(userId).account().balance());
        assertEquals(2, service.summary(userId).entries().size());
        assertEquals("PAID", rechargeService.forUser(userId).getFirst().status());
    }

    @Test
    void wechatEncryptedNotificationsRejectTamperingAndCreditOnlyOnce() throws Exception {
        var providerKeys = paymentKeys();
        var settings = paymentSettings(providerKeys);
        var gateway = new CreditPaymentGateway(settings, new ObjectMapper(), rechargeService);
        var order = rechargeService.create(userId, "recharge:wechat", 199);
        rechargeService.beginPayment(userId, order.id(), CreditRechargeService.PaymentChannel.WECHAT, 0);
        var mockMvc = MockMvcBuilders.standaloneSetup(new CreditRechargeController(rechargeService, gateway, settings)).build();
        var payload = new ObjectMapper().writeValueAsBytes(Map.of(
                "appid", "wx0000000000000000", "mchid", "1900000001", "trade_state", "SUCCESS", "trade_type", "NATIVE",
                "out_trade_no", order.id().toString().replace("-", ""), "transaction_id", "4200000000000000000000000001",
                "amount", Map.of("total", order.amountCents(), "currency", "CNY")));
        String resourceNonce = "0123456789ab";
        String associatedData = "transaction";
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(WECHAT_TEST_KEY.getBytes(StandardCharsets.UTF_8), "AES"),
                new GCMParameterSpec(128, resourceNonce.getBytes(StandardCharsets.UTF_8)));
        cipher.updateAAD(associatedData.getBytes(StandardCharsets.UTF_8));
        var body = new ObjectMapper().writeValueAsString(Map.of("event_type", "TRANSACTION.SUCCESS",
                "resource", Map.of("algorithm", "AEAD_AES_256_GCM", "nonce", resourceNonce,
                        "associated_data", associatedData, "ciphertext", Base64.getEncoder().encodeToString(cipher.doFinal(payload)))));
        String timestamp = Long.toString(Instant.now().getEpochSecond());
        String nonce = UUID.randomUUID().toString();
        var signer = Signature.getInstance("SHA256withRSA");
        signer.initSign(providerKeys.getPrivate());
        signer.update((timestamp + "\n" + nonce + "\n" + body + "\n").getBytes(StandardCharsets.UTF_8));
        String signature = Base64.getEncoder().encodeToString(signer.sign());
        var request = post(CreditPaymentGateway.CALLBACK_PATH + "/wechat").contentType(MediaType.APPLICATION_JSON)
                .header("Wechatpay-Serial", WECHAT_TEST_PUBLIC_KEY_ID).header("Wechatpay-Timestamp", timestamp)
                .header("Wechatpay-Nonce", nonce).header("Wechatpay-Signature", signature);
        mockMvc.perform(request.content(body + " ")).andExpect(status().isBadRequest());
        assertEquals(300, service.summary(userId).account().balance());
        mockMvc.perform(request.content(body)).andExpect(status().isNoContent());
        mockMvc.perform(request.content(body)).andExpect(status().isNoContent());
        assertEquals(20200, service.summary(userId).account().balance());
        assertEquals(2, service.summary(userId).entries().size());
    }

    private static final String WECHAT_TEST_KEY = "0123456789abcdef0123456789abcdef";
    private static final String WECHAT_TEST_PUBLIC_KEY_ID = "PUB_KEY_ID_00000000000000000000000000000001";

    private CreditPaymentSettings paymentSettings(KeyPair providerKeys) throws Exception {
        var merchantKeys = paymentKeys();
        var merchantPrivate = writePem("merchant.pem", "PRIVATE KEY", merchantKeys.getPrivate().getEncoded());
        var providerPublic = writePem("provider.pem", "PUBLIC KEY", providerKeys.getPublic().getEncoded());
        var environment = new MockEnvironment();
        Map.ofEntries(
                Map.entry("callback-base-url", "https://api.example.invalid"),
                Map.entry("return-url", "https://www.example.invalid/credits"),
                Map.entry("alipay.app-id", "2026000000000000"),
                Map.entry("alipay.seller-id", "2088000000000000"),
                Map.entry("alipay.private-key-path", merchantPrivate),
                Map.entry("alipay.public-key-path", providerPublic),
                Map.entry("wechat.app-id", "wx0000000000000000"),
                Map.entry("wechat.merchant-id", "1900000001"),
                Map.entry("wechat.merchant-serial", "0000000000000000000000000000000000000001"),
                Map.entry("wechat.private-key-path", merchantPrivate),
                Map.entry("wechat.public-key-id", WECHAT_TEST_PUBLIC_KEY_ID),
                Map.entry("wechat.public-key-path", providerPublic),
                Map.entry("wechat.api-v3-key", WECHAT_TEST_KEY)
        ).forEach((key, value) -> environment.setProperty("app.credit-payments." + key, value));
        return new CreditPaymentSettings(jdbc, environment, new ObjectMapper(), audit);
    }

    @Test
    void adminPaymentSettingsMaskCredentialsAndPreserveCallbacksAfterDisable() throws Exception {
        UUID adminId = UUID.randomUUID();
        jdbc.update("""
                insert into auth_users(id, email, password_hash, display_name, account_type, role, created_at)
                values (?, ?, 'test-hash', '支付测试管理员', 'PERSONAL', 'PLATFORM_ADMIN', now())
                """, adminId, adminId + "@example.invalid");
        var admin = jwt().jwt(token -> token.subject(adminId.toString())).authorities(new SimpleGrantedAuthority("ROLE_PLATFORM_ADMIN"));
        var personal = jwt().jwt(token -> token.subject(userId.toString())).authorities(new SimpleGrantedAuthority("ROLE_PERSONAL_USER"));
        String path = "/api/v1/admin/credits/payment-settings";
        String channelsPath = "/api/v1/credits/payment-channels";
        appMvc.perform(get(path)).andExpect(status().isUnauthorized());
        appMvc.perform(get(path).with(personal)).andExpect(status().isForbidden());
        appMvc.perform(get(path).with(admin)).andExpect(status().isOk()).andExpect(jsonPath("$.data.revision").value(0));
        var provider = paymentKeys();
        var merchant = paymentKeys();
        String privateKey = Base64.getEncoder().encodeToString(merchant.getPrivate().getEncoded());
        var wechat = new CreditPaymentSettings.ChannelEdit(false, Map.of(), Map.of());
        var alipayIds = Map.of("app-id", "2026000000000000", "seller-id", "2088000000000000");
        var alipay = new CreditPaymentSettings.ChannelEdit(true, alipayIds, Map.of("private-key", privateKey,
                "public-key", Base64.getEncoder().encodeToString(provider.getPublic().getEncoded())));
        var body = new ObjectMapper().writeValueAsString(new CreditPaymentSettings.Edit(0, "https://api.example.invalid",
                "https://www.example.invalid/credits", wechat, alipay));
        appMvc.perform(put(path).with(personal).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isForbidden());
        var saved = appMvc.perform(put(path).with(admin).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.alipay.available").value(true))
                .andExpect(jsonPath("$.data.alipay.configuredCredentials.private-key").value(true))
                .andReturn().getResponse().getContentAsString();
        assertFalse(saved.contains(privateKey));
        assertFalse(jdbc.queryForObject("select credentials from credit_payment_settings where revision = 1", String.class).contains(privateKey));
        appMvc.perform(put(path).with(admin).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isConflict());
        appMvc.perform(get(channelsPath).with(personal)).andExpect(jsonPath("$.data[0]").value("ALIPAY"));

        var order = rechargeService.create(userId, "recharge:payment-settings", 99);
        var checkout = appMvc.perform(post("/api/v1/credits/recharge-orders/" + order.id() + "/pay").with(personal)
                .contentType(MediaType.APPLICATION_JSON).content("{\"channel\":\"ALIPAY\",\"mobile\":false}"))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
        var url = new ObjectMapper().readTree(checkout).path("data").path("paymentUrl").asText();
        assertTrue(URLDecoder.decode(URI.create(url).getRawQuery(), StandardCharsets.UTF_8)
                .contains("notify_url=https://api.example.invalid/api/v1/credits/payment-notify/alipay/1"));

        var disabled = new CreditPaymentSettings.ChannelEdit(false, alipayIds, Map.of());
        body = new ObjectMapper().writeValueAsString(new CreditPaymentSettings.Edit(1, "https://api.example.invalid",
                "https://www.example.invalid/credits", wechat, disabled));
        appMvc.perform(put(path).with(admin).contentType(MediaType.APPLICATION_JSON).content(body)).andExpect(status().isOk())
                .andExpect(jsonPath("$.data.alipay.configuredCredentials.private-key").value(true));
        appMvc.perform(get(channelsPath).with(personal)).andExpect(jsonPath("$.data").isEmpty());
        var form = new TreeMap<>(Map.of("app_id", "2026000000000000", "seller_id", "2088000000000000",
                "out_trade_no", order.id().toString().replace("-", ""), "trade_no", "20260000000000000003",
                "trade_status", "TRADE_SUCCESS", "total_amount", java.math.BigDecimal.valueOf(order.amountCents(), 2).toPlainString()));
        var signature = signAlipay(form, provider);
        appMvc.perform(alipayForm(CreditPaymentGateway.CALLBACK_PATH + "/alipay/2", form, signature)).andExpect(content().string("failure"));
        appMvc.perform(alipayForm(CreditPaymentGateway.CALLBACK_PATH + "/alipay/1", form, signature)).andExpect(content().string("success"));
        assertEquals(10200, service.summary(userId).account().balance());
    }

    @Test
    void alipaySubscriptionOrderCreditsAndActivatesPlan() throws Exception {
        var providerKeys = paymentKeys();
        var settings = paymentSettings(providerKeys);
        var gateway = new CreditPaymentGateway(settings, new ObjectMapper(), rechargeService);
        long before = service.summary(userId).account().balance();
        var order = rechargeService.createSubscriptionOrder(userId, "pro_month", "subscription:" + UUID.randomUUID());
        assertEquals(39800, order.amountCents());
        assertEquals(448, order.credits());
        assertEquals("SUBSCRIPTION", order.orderKind());
        assertEquals("pro_month", order.planId());
        assertEquals(1, order.planMonths());
        var checkout = gateway.start(userId, order.id(), CreditRechargeService.PaymentChannel.ALIPAY, false);
        var query = URLDecoder.decode(URI.create(checkout.paymentUrl()).getRawQuery(), StandardCharsets.UTF_8);
        assertTrue(query.contains("method=alipay.trade.page.pay"));
        assertTrue(query.contains("return_url=https://api.example.invalid/subscription"));
        var mockMvc = MockMvcBuilders.standaloneSetup(new CreditRechargeController(rechargeService, gateway, settings)).build();
        var form = new TreeMap<>(Map.of("app_id", "2026000000000000", "seller_id", "2088000000000000",
                "out_trade_no", order.id().toString().replace("-", ""), "trade_no", "20260000000000000002",
                "trade_status", "TRADE_SUCCESS", "total_amount", "398.00"));
        String path = CreditPaymentGateway.CALLBACK_PATH + "/alipay";
        mockMvc.perform(alipayForm(path, form, signAlipay(form, providerKeys))).andExpect(content().string("success"));
        mockMvc.perform(alipayForm(path, form, signAlipay(form, providerKeys))).andExpect(content().string("success"));
        assertEquals(before + 44800, service.summary(userId).account().balance());
        var plan = jdbc.queryForMap("select plan_id, status, expires_at > now() as active from personal_subscriptions where user_id = ?", userId);
        assertEquals("pro_month", plan.get("plan_id"));
        assertEquals("ACTIVE", plan.get("status"));
        assertEquals(Boolean.TRUE, plan.get("active"));
        assertEquals(1, jdbc.queryForObject("select count(*) from personal_credit_ledger where user_id = ? and event_type = 'RECHARGE'", Integer.class, userId));
    }

    @Test
    void manualConfirmationRejectsOtherReferencesAndOnlineOrdersAndAudits() {
        var order = rechargeService.create(userId, "manual-owner-" + UUID.randomUUID(), 99);
        assertThrows(BusinessApiException.class, () -> rechargeService.cancel(UUID.randomUUID(), order.id()));
        var actor = UUID.randomUUID();
        rechargeService.confirmPaidAudited(actor, order.id(), "manual-review-" + order.id());
        rechargeService.confirmPaidAudited(actor, order.id(), "manual-review-" + order.id());
        assertEquals(10200, service.summary(userId).account().balance());
        assertEquals(1, jdbc.queryForObject("select count(*) from personal_credit_ledger where user_id=? and event_type='RECHARGE'", Integer.class, userId));
        assertThrows(BusinessApiException.class, () -> rechargeService.confirmPaid(order.id(), "different-reference"));
        assertEquals(2, jdbc.queryForObject("select count(*) from admin_audit_logs where actor_id=? and action='CREDIT_RECHARGE_CONFIRM'", Integer.class, actor));
        var online = rechargeService.create(userId, "online-order-" + UUID.randomUUID(), 99);
        rechargeService.beginPayment(userId, online.id(), CreditRechargeService.PaymentChannel.ALIPAY, 0);
        assertThrows(BusinessApiException.class, () -> rechargeService.confirmPaid(online.id(), "manual-bypass-ref"));
        assertThrows(BusinessApiException.class, () -> rechargeService.confirmOnlinePayment(online.id(), CreditRechargeService.PaymentChannel.ALIPAY, 0, online.amountCents()+1, "wrong-amount-ref"));
    }

    private String writePem(String file, String label, byte[] key) throws Exception {
        return Files.writeString(keysDirectory.resolve(file), "-----BEGIN " + label + "-----\n"
                + Base64.getMimeEncoder().encodeToString(key) + "\n-----END " + label + "-----\n").toString();
    }

    private static KeyPair paymentKeys() throws Exception {
        var generator = KeyPairGenerator.getInstance("RSA");
        generator.initialize(2048);
        return generator.generateKeyPair();
    }

    private static String signAlipay(Map<String, String> form, KeyPair key) throws Exception {
        return AlipaySignature.rsaSign(AlipaySignature.getSignContent(form),
                Base64.getEncoder().encodeToString(key.getPrivate().getEncoded()), "UTF-8", "RSA2");
    }

    private static org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder alipayForm(
            String path, Map<String, String> form, String signature) {
        var request = post(path).contentType(MediaType.APPLICATION_FORM_URLENCODED)
                .param("sign_type", "RSA2").param("sign", signature);
        form.forEach((key, value) -> request.param(key, value));
        return request;
    }

    private static String env(String name, String fallback) {
        var value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
