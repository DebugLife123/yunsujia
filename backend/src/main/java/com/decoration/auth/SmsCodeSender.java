package com.decoration.auth;

/** Provider boundary for sending verification codes; implementations must never log the code. */
public interface SmsCodeSender {
    /** Sends a verification code and returns the provider message id when available. */
    String send(String phone, String code, int expireMinutes);
}
