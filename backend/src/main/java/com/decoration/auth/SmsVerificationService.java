package com.decoration.auth;

import com.decoration.shared.api.BusinessApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;

@Service
public class SmsVerificationService {
    public static final String PURPOSE_REGISTER = "REGISTER";
    private static final int MAX_ATTEMPTS = 5;
    private static final int MAX_PER_HOUR = 5;
    private static final int MAX_PER_DAY = 10;

    private final JdbcTemplate jdbc;
    private final CaptchaService captcha;
    private final SmsCodeSender sender;
    private final int expireMinutes;
    private final int resendCooldownSeconds;
    private final BCryptPasswordEncoder encoder = new BCryptPasswordEncoder();
    private final SecureRandom random = new SecureRandom();
    private final ConcurrentHashMap<String, Object> sendLocks = new ConcurrentHashMap<>();

    public record SmsCodeSent(int expiresInSeconds, int resendAfterSeconds) { }

    public SmsVerificationService(JdbcTemplate jdbc, CaptchaService captcha, SmsCodeSender sender,
                                  @Value("${app.sms.code-expire-minutes:5}") int expireMinutes,
                                  @Value("${app.sms.resend-cooldown-seconds:60}") int resendCooldownSeconds) {
        if (expireMinutes < 1 || expireMinutes > 60) throw new IllegalArgumentException("SMS code expiry must be 1-60 minutes");
        if (resendCooldownSeconds < 1 || resendCooldownSeconds > 3600) throw new IllegalArgumentException("SMS resend cooldown must be 1-3600 seconds");
        this.jdbc = jdbc;
        this.captcha = captcha;
        this.sender = sender;
        this.expireMinutes = expireMinutes;
        this.resendCooldownSeconds = resendCooldownSeconds;
    }

    public SmsCodeSent sendRegistrationCode(String rawPhone, String purpose, String captchaId, String captchaCode, String ipAddress) {
        if (!PURPOSE_REGISTER.equalsIgnoreCase(purpose == null ? "" : purpose.trim())) throw invalid("不支持的验证码用途");
        var phone = normalizePhone(rawPhone);
        captcha.verify(captchaId, captchaCode);
        if (existsPhone(phone)) throw new BusinessApiException(HttpStatus.CONFLICT, "ACCOUNT_EXISTS", "该手机号已注册");
        synchronized (sendLock(phone)) {
            checkRateLimits(phone);
            var code = String.format("%06d", random.nextInt(1_000_000));
            var id = UUID.randomUUID();
            var now = Instant.now();
            var expiresAt = now.plusSeconds(expireMinutes * 60L);
            jdbc.update("""
                    update auth_sms_codes set consumed_at = now()
                    where phone = ? and purpose = ? and consumed_at is null
                    """, phone, PURPOSE_REGISTER);
            jdbc.update("""
                    insert into auth_sms_codes(id, phone, purpose, code_hash, expires_at, created_at, send_ip)
                    values (?, ?, ?, ?, ?, ?, ?)
                    """, id, phone, PURPOSE_REGISTER, encoder.encode(code), Timestamp.from(expiresAt), Timestamp.from(now), truncate(ipAddress, 64));
            try {
                var providerRequestId = sender.send(phone, code, expireMinutes);
                if (providerRequestId != null && !providerRequestId.isBlank()) {
                    jdbc.update("update auth_sms_codes set provider_request_id = ? where id = ?", truncate(providerRequestId, 128), id);
                }
            } catch (RuntimeException error) {
                // A failed provider call should not consume the user's cooldown or leave an unusable code behind.
                jdbc.update("delete from auth_sms_codes where id = ?", id);
                throw error;
            }
            return new SmsCodeSent(expireMinutes * 60, resendCooldownSeconds);
        }
    }

    @Transactional(propagation = Propagation.REQUIRES_NEW, noRollbackFor = BusinessApiException.class)
    public void verifyRegistrationCode(String rawPhone, String code) {
        var phone = normalizePhone(rawPhone);
        if (code == null || !code.trim().matches("\\d{6}")) throw invalidSms("请输入 6 位短信验证码");
        var rows = jdbc.query("""
                select id, code_hash, attempts from auth_sms_codes
                where phone = ? and purpose = ? and consumed_at is null and expires_at > now()
                order by created_at desc limit 1 for update
                """, (rs, row) -> new CodeRow(rs.getObject("id", UUID.class), rs.getString("code_hash"), rs.getInt("attempts")),
                phone, PURPOSE_REGISTER);
        if (rows.isEmpty()) throw invalidSms("验证码已过期，请重新获取");
        var row = rows.getFirst();
        if (row.attempts() >= MAX_ATTEMPTS) throw invalidSms("验证码错误次数过多，请重新获取");
        if (!encoder.matches(code.trim(), row.codeHash())) {
            var attempts = jdbc.queryForObject("""
                    update auth_sms_codes set attempts = attempts + 1 where id = ? returning attempts
                    """, Integer.class, row.id());
            if (attempts != null && attempts >= MAX_ATTEMPTS) throw invalidSms("验证码错误次数过多，请重新获取");
            throw invalidSms("验证码不正确");
        }
        var updated = jdbc.update("""
                update auth_sms_codes set consumed_at = now() where id = ? and consumed_at is null
                """, row.id());
        if (updated == 0) throw invalidSms("验证码已失效，请重新获取");
    }

    public static String normalizePhone(String rawPhone) {
        var phone = rawPhone == null ? "" : rawPhone.trim().replaceAll("[\\s()-]", "");
        if (phone.startsWith("+86")) phone = phone.substring(3);
        else if (phone.startsWith("86") && phone.length() == 13) phone = phone.substring(2);
        if (!phone.matches("1[3-9]\\d{9}")) throw invalid("请输入正确的 11 位手机号");
        return phone;
    }

    private void checkRateLimits(String phone) {
        var now = Instant.now();
        var lastSentAt = jdbc.query("""
                select created_at from auth_sms_codes where phone = ? and purpose = ?
                order by created_at desc limit 1
                """, rs -> rs.next() ? rs.getTimestamp(1).toInstant() : null, phone, PURPOSE_REGISTER);
        if (lastSentAt != null && lastSentAt.plusSeconds(resendCooldownSeconds).isAfter(now)) {
            throw tooMany("验证码发送过于频繁，请稍后再试");
        }
        var hourly = jdbc.queryForObject("""
                select count(*) from auth_sms_codes where phone = ? and purpose = ? and created_at >= ?
                """, Integer.class, phone, PURPOSE_REGISTER, Timestamp.from(now.minusSeconds(3600)));
        if (hourly != null && hourly >= MAX_PER_HOUR) throw tooMany("该手机号发送次数过多，请稍后再试");
        var daily = jdbc.queryForObject("""
                select count(*) from auth_sms_codes where phone = ? and purpose = ? and created_at >= ?
                """, Integer.class, phone, PURPOSE_REGISTER, Timestamp.from(now.minusSeconds(86400)));
        if (daily != null && daily >= MAX_PER_DAY) throw tooMany("该手机号今日发送次数已达上限，请明天再试");
    }

    private boolean existsPhone(String phone) {
        return Boolean.TRUE.equals(jdbc.queryForObject("""
                select exists(select 1 from auth_users
                where regexp_replace(phone, '[^0-9+]', '', 'g') in (?, ?))
                """, Boolean.class, phone, "+86" + phone));
    }

    private Object sendLock(String phone) {
        return sendLocks.computeIfAbsent(phone, key -> new Object());
    }

    private static String truncate(String value, int length) {
        return value == null ? null : value.substring(0, Math.min(value.length(), length));
    }

    private static BusinessApiException invalid(String message) {
        return new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", message);
    }

    private static BusinessApiException invalidSms(String message) {
        return new BusinessApiException(HttpStatus.BAD_REQUEST, "SMS_CODE_INVALID", message);
    }

    private static BusinessApiException tooMany(String message) {
        return new BusinessApiException(HttpStatus.TOO_MANY_REQUESTS, "SMS_TOO_FREQUENT", message);
    }

    private record CodeRow(UUID id, String codeHash, int attempts) { }
}
