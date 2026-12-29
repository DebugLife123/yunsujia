package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import static com.decoration.saas.SaasSettlementDtos.Reconciliation;

@RestController
@RequestMapping("/api/v1/admin/saas/settlement-reconciliation")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminSaasSettlementReconciliationController {
    private final SaasSettlementService settlements;

    public AdminSaasSettlementReconciliationController(SaasSettlementService settlements) {
        this.settlements = settlements;
    }

    @GetMapping
    public ApiResponse<Reconciliation> reconciliation(@RequestParam String month) {
        return ApiResponse.success(settlements.reconciliation(month));
    }
}
