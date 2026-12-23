package com.decoration.saas;
import com.decoration.shared.api.ApiResponse;
import com.decoration.auth.PlatformContactService;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import java.util.UUID;
@RestController
@RequestMapping("/api/v1/credits")
@PreAuthorize("hasRole('PERSONAL_USER')")
public class PersonalCreditController {
    private final PersonalCreditService credits;
    private final PlatformContactService settings;
    public PersonalCreditController(PersonalCreditService credits, PlatformContactService settings) { this.credits=credits; this.settings=settings; }
    @GetMapping("/me") public ApiResponse<CreditDtos.CreditSummary> summary(@AuthenticationPrincipal Jwt jwt) { return ApiResponse.success(credits.summary(UUID.fromString(jwt.getSubject()))); }
    @GetMapping("/recharge-rate") public ApiResponse<RechargeRate> rate() { return ApiResponse.success(new RechargeRate(settings.creditRechargeRate())); }
    public record RechargeRate(int creditsPerYuan) {}
}
