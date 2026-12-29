package com.decoration.auth;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;

import java.time.Instant;
import java.util.UUID;

public final class AuthDtos {
    private AuthDtos() {
    }

    public record RegisterRequest(
            @Size(max = 320) String email,
            @NotBlank @Size(min = 8, max = 128) String password,
            @NotBlank @Size(max = 120) String displayName,
            @NotBlank String accountType,
            @Size(max = 160) String companyName,
            String identifierType,
            @Size(max = 32) String phone,
            String captchaId,
            @Size(max = 12) String captchaCode,
            @Size(max = 12) String smsCode) {
        public RegisterRequest(String email, String password, String displayName, String accountType, String companyName) {
            this(email, password, displayName, accountType, companyName, null, null, null, null, null);
        }
    }

    public record SmsCodeRequest(
            @Size(max = 32) String phone,
            @NotBlank @Size(max = 20) String purpose,
            String captchaId,
            @Size(max = 12) String captchaCode) {
    }

    public record SmsLoginRequest(
            @Size(max = 32) String phone,
            @Size(max = 12) String smsCode) {
    }

    public record LoginRequest(
            @Size(max = 320) String email,
            @NotBlank @Size(max = 128) String password,
            String accountType,
            String identifierType,
            @Size(max = 32) String phone,
            String captchaId,
            @Size(max = 12) String captchaCode) {
        public LoginRequest(String email, String password, String accountType) {
            this(email, password, accountType, null, null, null, null);
        }
    }

    public record UpdateProfileRequest(
            @NotBlank @Size(max = 120) String displayName) {
    }

    public record ChangePasswordRequest(
            @NotBlank @Size(max = 128) String currentPassword,
            @NotBlank @Size(min = 8, max = 128) String newPassword) {
    }

    public record InitialPasswordChangeRequest(
            @NotBlank @Size(min = 8, max = 72) String newPassword) {
    }

    public record UserSession(UUID id, String deviceName, String userAgent, String ipAddress,
                              Instant createdAt, Instant lastSeenAt, Instant expiresAt, boolean current) {
    }

    public record User(UUID id, String email, String phone, String displayName, String accountType, UUID companyId, String role,
                       Instant createdAt, Instant lastLoginAt, UUID avatarId, boolean passwordChangeRequired) {
    }

    public record AuthResponse(String accessToken, long expiresInSeconds, User user) {
    }
}
