package com.decoration.saas;

import com.decoration.shared.api.BusinessApiException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HexFormat;
import java.util.regex.Pattern;

@Component
class GatewayCreditAuthentication {
    static final String TIMESTAMP_HEADER = "X-AI-Credit-Timestamp";
    static final String SIGNATURE_HEADER = "X-AI-Credit-Signature";
    private static final long CLOCK_WINDOW_SECONDS = 60;
    private static final Pattern TIMESTAMP = Pattern.compile("[0-9]{1,12}");
    private static final Pattern SIGNATURE = Pattern.compile("[a-f0-9]{64}");
    private final byte[] secret;

    GatewayCreditAuthentication(@Value("${AI_CREDIT_GATEWAY_SECRET:}") String secret) {
        this.secret = secret.getBytes(StandardCharsets.UTF_8);
    }

    void verify(String timestamp, String signature, String operation, String payload, String accountToken) {
        if (secret.length < 32 || timestamp == null || !TIMESTAMP.matcher(timestamp).matches()
                || signature == null || !SIGNATURE.matcher(signature).matches()) throw denied();
        long requestTime = Long.parseLong(timestamp);
        long now = Instant.now().getEpochSecond();
        if (requestTime < now - CLOCK_WINDOW_SECONDS || requestTime > now + CLOCK_WINDOW_SECONDS) throw denied();

        // Use validated fields in a fixed order, independent of JSON serialization.
        String message = String.join("\n", "credit-gateway-v1", timestamp, operation, payload, accountToken);
        try {
            var mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(secret, "HmacSHA256"));
            var expected = mac.doFinal(message.getBytes(StandardCharsets.UTF_8));
            if (!MessageDigest.isEqual(expected, HexFormat.of().parseHex(signature))) throw denied();
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException("Unable to verify gateway signature", error);
        }
    }

    private static BusinessApiException denied() {
        return new BusinessApiException(HttpStatus.FORBIDDEN, "FORBIDDEN", "积分网关签名无效或已过期。");
    }
}
