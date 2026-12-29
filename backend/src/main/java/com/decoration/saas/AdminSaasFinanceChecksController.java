package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

import static com.decoration.saas.SaasSettlementDtos.SettlementRun;

@RestController
@RequestMapping("/api/v1/admin/saas")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminSaasFinanceChecksController {
    private final SaasSettlementService bills;
    private final SaasFinanceChecks checks;

    public AdminSaasFinanceChecksController(SaasSettlementService bills, SaasFinanceChecks checks) {
        this.bills=bills;
        this.checks=checks;
    }

    public record Overview(boolean canExecute, List<SettlementRun> runs, List<SaasFinanceChecks.Report> reports, SaasFinanceChecks.Monitor monitor) {}

    @GetMapping("/finance-checks")
    public ApiResponse<Overview> overview(@AuthenticationPrincipal Jwt jwt, @RequestParam String month) {
        return ApiResponse.success(new Overview(bills.hasFinanceAccess(UUID.fromString(jwt.getSubject())),
                bills.settlementRuns(month), checks.reports(month), checks.monitor()));
    }

    @GetMapping("/settlement-runs/{id}")
    public ApiResponse<SettlementRun> detail(@PathVariable UUID id) {
        return ApiResponse.success(bills.settlementRun(id));
    }

    @GetMapping("/settlement-runs/preview")
    public ApiResponse<SaasSettlementService.Estimate> preview(@AuthenticationPrincipal Jwt jwt, @RequestParam String month) {
        return ApiResponse.success(bills.previewBatch(month, UUID.fromString(jwt.getSubject())));
    }

    @PostMapping("/settlement-runs")
    public ApiResponse<SettlementRun> retry(@AuthenticationPrincipal Jwt jwt, @RequestParam String month) {
        return ApiResponse.success(bills.retryMonthlyBills(month,UUID.fromString(jwt.getSubject())));
    }

    @PostMapping("/finance-checks")
    public ApiResponse<UUID> check(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(checks.manual(UUID.fromString(jwt.getSubject())));
    }

    @GetMapping("/finance-checks/{id}")
    public ApiResponse<List<SaasFinanceChecks.Issue>> issues(@PathVariable UUID id) {
        return ApiResponse.success(checks.issues(id));
    }
}
