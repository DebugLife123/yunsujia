package com.decoration.auth;

import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import javax.imageio.ImageIO;
import java.time.Instant;
import java.util.Base64;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ThreadLocalRandom;

@Service
public class CaptchaService {
    private static final long TTL_SECONDS = 5 * 60;
    private static final String ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
    private final Map<UUID, CaptchaEntry> captchas = new ConcurrentHashMap<>();

    public synchronized CaptchaResponse create() {
        cleanup();
        if (captchas.size() >= 10000) throw new BusinessApiException(HttpStatus.TOO_MANY_REQUESTS, "CAPTCHA_BUSY", "验证码请求较多，请稍后重试");
        var id = UUID.randomUUID();
        var code = randomCode(4);
        captchas.put(id, new CaptchaEntry(code, Instant.now().plusSeconds(TTL_SECONDS), 0));
        return new CaptchaResponse(id, pngDataUrl(code), TTL_SECONDS);
    }

    public synchronized void verify(String rawId, String rawCode) {
        UUID id;
        try {
            id = UUID.fromString(rawId == null ? "" : rawId.trim());
        } catch (IllegalArgumentException exception) {
            throw invalid("图形验证码已过期，请刷新后重试");
        }
        var entry = captchas.get(id);
        if (entry == null || entry.expiresAt().isBefore(Instant.now())) {
            captchas.remove(id);
            throw invalid("图形验证码已过期，请刷新后重试");
        }
        if (rawCode == null || !entry.code().equalsIgnoreCase(rawCode.trim())) {
            var attempts = entry.attempts() + 1;
            if (attempts >= 5) captchas.remove(id);
            else captchas.put(id, new CaptchaEntry(entry.code(), entry.expiresAt(), attempts));
            throw invalid("图形验证码不正确");
        }
        captchas.remove(id);
    }

    private void cleanup() {
        var now = Instant.now();
        captchas.entrySet().removeIf(entry -> entry.getValue().expiresAt().isBefore(now));
    }

    private static String randomCode(int length) {
        var random = new java.security.SecureRandom();
        var builder = new StringBuilder(length);
        for (var i = 0; i < length; i++) builder.append(ALPHABET.charAt(random.nextInt(ALPHABET.length())));
        return builder.toString();
    }

    private static String pngDataUrl(String code) {
        var random = ThreadLocalRandom.current();
        var image = new BufferedImage(188, 52, BufferedImage.TYPE_INT_RGB);
        var graphics = image.createGraphics();
        try {
            graphics.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
            graphics.setColor(new Color(243, 246, 251));
            graphics.fillRoundRect(0, 0, 188, 52, 9, 9);
            graphics.setColor(new Color(185, 200, 226));
            for (var i = 0; i < 6; i++) graphics.drawLine(random.nextInt(188), random.nextInt(52), random.nextInt(188), random.nextInt(52));
            graphics.setFont(new Font(Font.SANS_SERIF, Font.BOLD, 25));
            for (var i = 0; i < code.length(); i++) {
                graphics.setColor(new Color(37, 99, 235));
                graphics.drawString(String.valueOf(code.charAt(i)), 43 + i * 27, 35 + random.nextInt(7) - 3);
            }
        } finally {
            graphics.dispose();
        }
        try (var output = new ByteArrayOutputStream()) {
            ImageIO.write(image, "png", output);
            return "data:image/png;base64," + Base64.getEncoder().encodeToString(output.toByteArray());
        } catch (java.io.IOException exception) {
            throw new IllegalStateException("Unable to render captcha", exception);
        }
    }

    private static BusinessApiException invalid(String message) {
        return new BusinessApiException(HttpStatus.BAD_REQUEST, "CAPTCHA_INVALID", message);
    }

    public record CaptchaResponse(UUID captchaId, String image, long expiresInSeconds) { }
    private record CaptchaEntry(String code, Instant expiresAt, int attempts) { }
}
