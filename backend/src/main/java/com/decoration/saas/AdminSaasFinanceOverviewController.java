package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.time.LocalDate;

import static com.decoration.saas.SaasSettlementDtos.FinanceOverview;

@RestController
@RequestMapping("/api/v1/admin/saas/finance-overview")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminSaasFinanceOverviewController {
    private final SaasSettlementService settlements;

    public AdminSaasFinanceOverviewController(SaasSettlementService settlements) {
        this.settlements = settlements;
    }

    @GetMapping
    public ApiResponse<FinanceOverview> overview(
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
            @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to) {
        return ApiResponse.success(settlements.financeOverview(from, to));
    }
}
