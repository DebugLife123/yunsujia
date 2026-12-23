package com.decoration.auth;

import com.decoration.auth.AuthDtos.LoginRequest;
import com.decoration.auth.AuthDtos.RegisterRequest;
import com.decoration.shared.api.BusinessApiException;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.sql.DriverManager;
import java.util.Map;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.*;

@SpringBootTest
class PhoneAuthenticationIntegrationTest {
    private static final String SCHEMA = "decoration_phone_test_" + UUID.randomUUID().toString().replace("-", "");
    private static final String URL = env("DATABASE_TEST_URL", "jdbc:postgresql://localhost:5432/decoration");
    private static final String USER = env("DATABASE_TEST_USERNAME", env("DATABASE_USERNAME", "decoration"));
    private static final String PASSWORD = env("DATABASE_TEST_PASSWORD", env("DATABASE_PASSWORD", "decoration"));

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
        try (var connection = DriverManager.getConnection(URL, USER, PASSWORD);
             var statement = connection.createStatement()) {
            statement.execute("drop schema if exists " + SCHEMA + " cascade");
        }
    }

    @Autowired private AuthService auth;
    @Autowired private CaptchaService captcha;
    @Autowired private JdbcTemplate jdbc;

    @Test
    void registersAndLogsInWithPhoneAndGraphicalCaptcha() throws Exception {
        var phone = "+86138" + uniqueDigits();
        var challenge = captcha.create();
        var registration = auth.register(new RegisterRequest(null, "Phone-account-2026!", "手机号用户", "PERSONAL", null,
                "PHONE", phone, challenge.captchaId().toString(), code(challenge.captchaId())), "test", "127.0.0.1");

        assertEquals(phone, registration.user().phone());
        assertNull(registration.user().email());
        assertEquals(300L, jdbc.queryForObject("select balance from personal_credit_accounts where user_id = ?", Long.class, registration.user().id()));
        assertEquals(1, jdbc.queryForObject("select count(*) from personal_credit_ledger where user_id = ? and note = '注册赠送积分'", Integer.class, registration.user().id()));
        var loginChallenge = captchaIdAndCode();
        assertEquals(registration.user().id(), auth.login(new LoginRequest(null, "Phone-account-2026!", "PERSONAL",
                "PHONE", phone, loginChallenge.id().toString(), loginChallenge.code()), "test", "127.0.0.1").user().id());
        assertEquals(1, jdbc.queryForObject("select count(*) from auth_users where phone = ?", Integer.class, phone));
    }

    @Test
    void rejectsDuplicatePhoneBeforeCreatingAnotherAccount() throws Exception {
        var phone = "+86139" + uniqueDigits();
        register(phone);
        var challenge = captcha.create();
        var exception = assertThrows(BusinessApiException.class, () -> auth.register(new RegisterRequest(null,
                "Phone-account-2026!", "重复手机号", "PERSONAL", null, "PHONE", phone,
                challenge.captchaId().toString(), code(challenge.captchaId())), "test", "127.0.0.1"));
        assertEquals("ACCOUNT_EXISTS", exception.code());
    }

    @Test
    void graphicalCaptchaIsSingleUseAndRejectsRepeatedWrongCodes() throws Exception {
        var challenge = captcha.create();
        var code = code(challenge.captchaId());
        assertDoesNotThrow(() -> captcha.verify(challenge.captchaId().toString(), code));
        var reused = assertThrows(BusinessApiException.class,
                () -> captcha.verify(challenge.captchaId().toString(), code));
        assertEquals("CAPTCHA_INVALID", reused.code());

        var limited = captcha.create();
        var limitedCode = code(limited.captchaId());
        for (var attempt = 0; attempt < 5; attempt++) {
            assertThrows(BusinessApiException.class,
                    () -> captcha.verify(limited.captchaId().toString(), "wrong"));
        }
        var exhausted = assertThrows(BusinessApiException.class,
                () -> captcha.verify(limited.captchaId().toString(), limitedCode));
        assertEquals("CAPTCHA_INVALID", exhausted.code());
    }

    private void register(String phone) throws Exception {
        var challenge = captcha.create();
        auth.register(new RegisterRequest(null, "Phone-account-2026!", "手机号用户", "PERSONAL", null,
                "PHONE", phone, challenge.captchaId().toString(), code(challenge.captchaId())), "test", "127.0.0.1");
    }

    private CaptchaCode captchaIdAndCode() throws Exception {
        var challenge = captcha.create();
        return new CaptchaCode(challenge.captchaId(), code(challenge.captchaId()));
    }

    private String code(UUID id) throws Exception {
        Field field = CaptchaService.class.getDeclaredField("captchas");
        field.setAccessible(true);
        Map<?, ?> values = (Map<?, ?>) field.get(captcha);
        Object entry = values.get(id);
        assertNotNull(entry);
        Method method = entry.getClass().getDeclaredMethod("code");
        method.setAccessible(true);
        return (String) method.invoke(entry);
    }

    private static String uniqueDigits() {
        return String.format("%07d", Math.floorMod(UUID.randomUUID().hashCode(), 10_000_000));
    }

    private record CaptchaCode(UUID id, String code) { }

    private static String env(String name, String fallback) {
        var value = System.getenv(name);
        return value == null || value.isBlank() ? fallback : value;
    }
}
