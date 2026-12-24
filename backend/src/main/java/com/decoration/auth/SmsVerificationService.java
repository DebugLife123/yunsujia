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
    public static final String PURPOSE_LOGIN = "LOGIN";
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

    private record PhoneAccount(String role, String status) { }
    private record CodeRow(UUID id, String codeHash, int attempts) { }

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

    public SmsCodeSent sendCode(String rawPhone, String purpose, String captchaId, String captchaCode, String ipAddress) {
        var normalizedPurpose = normalizePurpose(purpose);
        var phone = normalizePhone(rawPhone);
        captcha.verify(captchaId, captchaCode);
        var account = findPhoneAccount(phone);
        if (PURPOSE_REGISTER.equals(normalizedPurpose)) {
            if (account != null) throw new BusinessApiException(HttpStatus.CONFLICT, "ACCOUNT_EXISTS", "该手机号已注册，请直接登录");
        } else {
            if (account == null) throw invalid("该手机号尚未注册，请先注册");
            if (!"ACTIVE".equals(account.status())) {
                throw new BusinessApiException(HttpStatus.FORBIDDEN, "ACCOUNT_UNAVAILABLE", "该账号当前不可用，请联系平台管理员");
            }
            if (!"PERSONAL_USER".equals(account.role()) && !"COMPANY_ADMIN".equals(account.role())) {
                throw new BusinessApiException(HttpStatus.FORBIDDEN, "ACCOUNT_ROLE_NOT_ALLOWED", "该账号请使用对应的后台登录入口");
            }
        }
        synchronized (sendLock(phone + ":" + normalizedPurpose)) {
            checkRateLimits(phone, normalizedPurpose);
            var code = String.format("%06d", random.nextInt(1_000_000));
            var id = UUID.randomUUID();
            var now = Instant.now();
            var expiresAt = now.plusSeconds(expireMinutes * 60L);
            jdbc.update("""
                    update auth_sms_codes set consumed_at = now()
                    where phone = ? and purpose = ? and consumed_at is null
                    """, phone, normalizedPurpose);
            jdbc.update("""
                    insert into auth_sms_codes(id, phone, purpose, code_hash, expires_at, created_at, send_ip)
                    values (?, ?, ?, ?, ?, ?, ?)
                    """, id, phone, normalizedPurpose, encoder.encode(code), Timestamp.from(expiresAt), Timestamp.from(now), truncate(ipAddress, 64));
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
    public void verifyCode(String rawPhone, String purpose, String code) {
        var normalizedPurpose = normalizePurpose(purpose);
        var phone = normalizePhone(rawPhone);
        if (code == null || !code.trim().matches("\\d{6}")) throw invalidSms("请输入 6 位短信验证码");
        var rows = jdbc.query("""
                select id, code_hash, attempts from auth_sms_codes
                where phone = ? and purpose = ? and consumed_at is null and expires_at > now()
                order by created_at desc limit 1 for update
                """, (rs, row) -> new CodeRow(rs.getObject("id", UUID.class), rs.getString("code_hash"), rs.getInt("attempts")),
                phone, normalizedPurpose);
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

    private static String normalizePurpose(String purpose) {
        var value = purpose == null ? "" : purpose.trim().toUpperCase(java.util.Locale.ROOT);
        if (!PURPOSE_REGISTER.equals(value) && !PURPOSE_LOGIN.equals(value)) throw invalid("不支持的验证码用途");
        return value;
    }

    private PhoneAccount findPhoneAccount(String phone) {
        var rows = jdbc.query("""
                select role, account_status from auth_users
                where regexp_replace(phone, '[^0-9+]', '', 'g') in (?, ?)
                """, (rs, row) -> new PhoneAccount(rs.getString("role"), rs.getString("account_status")), phone, "+86" + phone);
        return rows.isEmpty() ? null : rows.getFirst();
    }

    private void checkRateLimits(String phone, String purpose) {
        var now = Instant.now();
        var lastSentAt = jdbc.query("""
                select created_at from auth_sms_codes where phone = ? and purpose = ?
                order by created_at desc limit 1
                """, rs -> rs.next() ? rs.getTimestamp(1).toInstant() : null, phone, purpose);
        if (lastSentAt != null && lastSentAt.plusSeconds(resendCooldownSeconds).isAfter(now)) {
            throw tooMany("验证码发送过于频繁，请稍后再试");
        }
        var hourly = jdbc.queryForObject("""
                select count(*) from auth_sms_codes where phone = ? and purpose = ? and created_at >= ?
                """, Integer.class, phone, purpose, Timestamp.from(now.minusSeconds(3600)));
        if (hourly != null && hourly >= MAX_PER_HOUR) throw tooMany("该手机号发送次数过多，请稍后再试");
        var daily = jdbc.queryForObject("""
                select count(*) from auth_sms_codes where phone = ? and purpose = ? and created_at >= ?
                """, Integer.class, phone, purpose, Timestamp.from(now.minusSeconds(86400)));
        if (daily != null && daily >= MAX_PER_DAY) throw tooMany("该手机号今日发送次数已达上限，请明天再试");
    }

    private Object sendLock(String key) {
        return sendLocks.computeIfAbsent(key, ignored -> new Object());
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
}
