package com.decoration.auth;

import com.decoration.shared.api.ApiResponse;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@ConditionalOnProperty(name = "app.demo.login-enabled", havingValue = "true")
public class DemoLoginController {
    private final AuthService auth;
    private final String password;

    public DemoLoginController(AuthService auth, @Value("${APP_DEMO_PASSWORD}") String password) {
        this.auth = auth;
        this.password = password;
    }

    @PostMapping("/api/v1/auth/demo/login")
    public ApiResponse<AuthDtos.AuthResponse> login(HttpServletRequest request) {
        return ApiResponse.success(auth.login(new AuthDtos.LoginRequest("yanshi@example.invalid", password, "PERSONAL"),
                request.getHeader("User-Agent"), request.getRemoteAddr()));
    }
}
