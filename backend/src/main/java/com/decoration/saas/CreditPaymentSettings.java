package com.decoration.saas;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.core.env.Environment;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.net.URI;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.security.spec.PKCS8EncodedKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static com.decoration.saas.CreditRechargeService.PaymentChannel;

@Service
public class CreditPaymentSettings {
    private static final String PREFIX = "app.credit-payments.";
    private static final String CALLBACK = "callback-base-url";
    private static final String RETURN = "return-url";
    private static final Map<PaymentChannel, List<String>> IDENTIFIERS = Map.of(
            PaymentChannel.WECHAT, List.of("app-id", "merchant-id", "merchant-serial", "public-key-id"),
            PaymentChannel.ALIPAY, List.of("app-id", "seller-id"));
    private static final Map<PaymentChannel, List<String>> KEY_FIELDS = Map.of(
            PaymentChannel.WECHAT, List.of("private-key", "public-key", "api-v3-key"),
            PaymentChannel.ALIPAY, List.of("private-key", "public-key"));
    private static final TypeReference<Map<String, String>> FIELD_MAP = new TypeReference<>() {};
    private final SecureRandom random = new SecureRandom();
    private final JdbcTemplate jdbc;
    private final Environment environment;
    private final ObjectMapper json;
    private final AdminAuditLogService audit;

    public record Edit(@Min(0) long revision, @NotNull @Size(max = 1024) String callbackBaseUrl,
                       @NotNull @Size(max = 1024) String returnUrl, @Valid @NotNull ChannelEdit wechat,
                       @Valid @NotNull ChannelEdit alipay) {}

    public record ChannelEdit(@NotNull Boolean enabled,
                              @NotNull @Size(max = 4) Map<String, @NotNull @Size(max = 160) String> identifiers,
                              @NotNull @Size(max = 3) Map<String, @NotNull @Size(max = 8192) String> credentials) {}

    public record View(long revision, String callbackBaseUrl, String returnUrl, boolean credentialStorageReady,
                       ChannelView wechat, ChannelView alipay) {}

    public record ChannelView(boolean enabled, boolean available, Map<String, String> identifiers,
                              Map<String, Boolean> configuredCredentials) {}

    record Snapshot(long revision, Map<String, String> fields) {
        String value(String key) { return fields.getOrDefault(key, ""); }

        boolean configured(PaymentChannel channel) {
            return validHttps(value(CALLBACK), false)
                    && (channel != PaymentChannel.ALIPAY || validHttps(value(RETURN), true))
                    && IDENTIFIERS.get(channel).stream().allMatch(key -> !value(field(channel, key)).isEmpty())
                    && KEY_FIELDS.get(channel).stream().allMatch(key -> !value(field(channel, key)).isEmpty());
        }

        boolean enabled(PaymentChannel channel) {
            String enabled = value(field(channel, "enabled"));
            return enabled.isEmpty() ? configured(channel) : Boolean.parseBoolean(enabled);
        }

        boolean available(PaymentChannel channel) { return enabled(channel) && configured(channel); }
    }

    private record Stored(long revision, Map<String, String> preferences, String credentials) {}

    public CreditPaymentSettings(JdbcTemplate jdbc, Environment environment, ObjectMapper json, AdminAuditLogService audit) {
        this.jdbc = jdbc;
        this.environment = environment;
        this.json = json;
        this.audit = audit;
    }

    Snapshot current() { return effective(latest()); }

    Optional<Snapshot> at(long revision) {
        return jdbc.query("""
                select revision, preferences::text, credentials from credit_payment_settings where revision = ?
                """, this::read, revision).stream().findFirst().map(this::effective);
    }

    public View view() { return view(current()); }

    @Transactional
    public View save(UUID admin, Edit edit) {
        Stored previous = latest();
        if (previous.revision() != edit.revision()) throw stale();
        var preferences = new LinkedHashMap<>(previous.preferences());
        var credentials = new LinkedHashMap<>(decrypt(previous.credentials()));
        var before = Map.copyOf(credentials);
        preferences.put(CALLBACK, url(edit.callbackBaseUrl(), false, "支付回调域名"));
        preferences.put(RETURN, url(edit.returnUrl(), true, "支付宝支付返回地址"));
        apply(PaymentChannel.WECHAT, edit.wechat(), preferences, credentials);
        apply(PaymentChannel.ALIPAY, edit.alipay(), preferences, credentials);
        if (preferences.equals(previous.preferences()) && credentials.equals(before)) return view(effective(previous));
        String encrypted = credentials.equals(before) ? previous.credentials() : encrypt(credentials);
        var revision = new Stored(previous.revision() + 1, preferences, encrypted);
        var snapshot = effective(revision);
        for (PaymentChannel channel : PaymentChannel.values()) {
            if (snapshot.enabled(channel) && !snapshot.configured(channel)) {
                throw invalid("请完善" + (channel == PaymentChannel.WECHAT ? "微信支付" : "支付宝") + "的商户资料、密钥和地址后再启用");
            }
        }
        int inserted = jdbc.update("""
                insert into credit_payment_settings (revision, preferences, credentials, updated_by)
                values (?, ?::jsonb, ?, ?) on conflict (revision) do nothing
                """, revision.revision(), encode(preferences), encrypted, admin);
        if (inserted == 0) throw stale();
        audit.record(admin, "CREDIT_PAYMENT_SETTINGS_UPDATE", "PLATFORM_SETTINGS", null, "更新积分充值付款方式");
        return view(snapshot);
    }

    private void apply(PaymentChannel channel, ChannelEdit edit, Map<String, String> preferences, Map<String, String> credentials) {
        if (!IDENTIFIERS.get(channel).containsAll(edit.identifiers().keySet())
                || !KEY_FIELDS.get(channel).containsAll(edit.credentials().keySet())) throw invalid("付款方式包含未知配置项");
        preferences.put(field(channel, "enabled"), edit.enabled().toString());
        edit.identifiers().forEach((key, value) -> preferences.put(field(channel, key), value.strip()));
        edit.credentials().forEach((key, value) -> {
            if (!value.isBlank()) credentials.put(field(channel, key), checkedCredential(key, value.strip()));
        });
    }

    private Stored latest() {
        return jdbc.queryForObject("""
                select revision, preferences::text, credentials from credit_payment_settings order by revision desc limit 1
                """, this::read);
    }

    private Stored read(java.sql.ResultSet row, int index) throws java.sql.SQLException {
        return new Stored(row.getLong("revision"), decode(row.getString("preferences")), row.getString("credentials"));
    }

    private Snapshot effective(Stored stored) {
        var fields = new LinkedHashMap<>(stored.preferences());
        fields.putAll(decrypt(stored.credentials()));
        fields.computeIfAbsent(CALLBACK, this::environmentValue);
        fields.computeIfAbsent(RETURN, this::environmentValue);
        for (PaymentChannel channel : PaymentChannel.values()) {
            IDENTIFIERS.get(channel).forEach(key -> fields.computeIfAbsent(field(channel, key), this::environmentValue));
            KEY_FIELDS.get(channel).forEach(key -> fields.computeIfAbsent(field(channel, key), this::environmentCredential));
        }
        return new Snapshot(stored.revision(), Map.copyOf(fields));
    }

    private View view(Snapshot snapshot) {
        return new View(snapshot.revision(), snapshot.value(CALLBACK), snapshot.value(RETURN), storageReady(),
                channelView(snapshot, PaymentChannel.WECHAT), channelView(snapshot, PaymentChannel.ALIPAY));
    }

    private ChannelView channelView(Snapshot snapshot, PaymentChannel channel) {
        var identifiers = new LinkedHashMap<String, String>();
        var credentials = new LinkedHashMap<String, Boolean>();
        IDENTIFIERS.get(channel).forEach(key -> identifiers.put(key, snapshot.value(field(channel, key))));
        KEY_FIELDS.get(channel).forEach(key -> credentials.put(key, !snapshot.value(field(channel, key)).isEmpty()));
        return new ChannelView(snapshot.enabled(channel), snapshot.available(channel), identifiers, credentials);
    }

    private String environmentValue(String field) { return environment.getProperty(PREFIX + field, "").strip(); }

    private String environmentCredential(String field) {
        if (field.endsWith("api-v3-key")) return environmentValue(field);
        String file = environmentValue(field + "-path");
        if (file.isEmpty()) return "";
        try {
            return rsaContent(Files.readString(Path.of(file)));
        } catch (java.io.IOException | java.nio.file.InvalidPathException unreadable) {
            return "";
        }
    }

    private static String field(PaymentChannel channel, String key) {
        return (channel == PaymentChannel.WECHAT ? "wechat." : "alipay.") + key;
    }

    private static String url(String value, boolean allowQuery, String label) {
        String normalized = value.strip();
        if (!normalized.isEmpty() && !validHttps(normalized, allowQuery)) throw invalid(label + "需要填写有效的 HTTPS 地址");
        return allowQuery ? normalized : normalized.replaceAll("/+$", "");
    }

    private static boolean validHttps(String value, boolean allowQuery) {
        try {
            URI parsed = URI.create(value);
            return "https".equals(parsed.getScheme()) && parsed.getHost() != null
                    && parsed.getUserInfo() == null && parsed.getFragment() == null
                    && (allowQuery || parsed.getRawQuery() == null);
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    private static String checkedCredential(String key, String value) {
        if ("api-v3-key".equals(key)) {
            if (!value.matches("[!-~]{32}")) throw invalid("微信支付 API v3 密钥需要 32 个字符");
            return value;
        }
        try {
            String content = rsaContent(value);
            byte[] bytes = Base64.getDecoder().decode(content);
            var rsa = KeyFactory.getInstance("RSA");
            if ("private-key".equals(key)) rsa.generatePrivate(new PKCS8EncodedKeySpec(bytes));
            else rsa.generatePublic(new X509EncodedKeySpec(bytes));
            return content;
        } catch (IllegalArgumentException | java.security.GeneralSecurityException malformed) {
            throw invalid("private-key".equals(key) ? "请填写有效的 RSA PKCS#8 私钥" : "请填写有效的 RSA 公钥");
        }
    }

    private static String rsaContent(String value) { return value.replaceAll("-----[^-]+-----|\\s", ""); }

    private boolean storageReady() { return environmentValue("settings-key").length() >= 32; }

    private Cipher cipher(int mode, byte[] nonce) throws java.security.GeneralSecurityException {
        if (!storageReady()) throw new BusinessApiException(HttpStatus.SERVICE_UNAVAILABLE,
                "PAYMENT_SETTINGS_KEY_MISSING", "请先在后端配置支付配置加密密钥 CREDIT_PAYMENT_SETTINGS_KEY");
        byte[] key = MessageDigest.getInstance("SHA-256").digest(environmentValue("settings-key").getBytes(StandardCharsets.UTF_8));
        var cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        return cipher;
    }

    private String encrypt(Map<String, String> credentials) {
        try {
            byte[] nonce = new byte[12];
            random.nextBytes(nonce);
            byte[] encrypted = cipher(Cipher.ENCRYPT_MODE, nonce).doFinal(encode(credentials).getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(ByteBuffer.allocate(nonce.length + encrypted.length).put(nonce).put(encrypted).array());
        } catch (java.security.GeneralSecurityException failed) {
            throw new IllegalStateException("Could not encrypt payment credentials", failed);
        }
    }

    private Map<String, String> decrypt(String encrypted) {
        if (encrypted == null) return Map.of();
        try {
            var data = ByteBuffer.wrap(Base64.getDecoder().decode(encrypted));
            byte[] nonce = new byte[12];
            data.get(nonce);
            byte[] ciphertext = new byte[data.remaining()];
            data.get(ciphertext);
            return decode(new String(cipher(Cipher.DECRYPT_MODE, nonce).doFinal(ciphertext), StandardCharsets.UTF_8));
        } catch (java.security.GeneralSecurityException failed) {
            throw new IllegalStateException("Could not decrypt payment credentials", failed);
        }
    }

    private String encode(Map<String, String> fields) {
        try { return json.writeValueAsString(fields); }
        catch (com.fasterxml.jackson.core.JsonProcessingException failed) { throw new IllegalStateException("Could not encode payment settings", failed); }
    }

    private Map<String, String> decode(String fields) {
        try { return json.readValue(fields, FIELD_MAP); }
        catch (com.fasterxml.jackson.core.JsonProcessingException failed) { throw new IllegalStateException("Could not read payment settings", failed); }
    }

    private static BusinessApiException invalid(String message) {
        return new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_PAYMENT_SETTINGS", message);
    }

    private static BusinessApiException stale() {
        return new BusinessApiException(HttpStatus.CONFLICT, "PAYMENT_SETTINGS_CHANGED", "付款方式已被更新，请刷新后重新保存");
    }
}
