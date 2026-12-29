package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

import static com.decoration.saas.SaasSettlementDtos.*;

@RestController
@RequestMapping("/api/v1/admin/saas/withdrawals")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class AdminWithdrawalController {
    private final SaasSettlementService settlements;

    public AdminWithdrawalController(SaasSettlementService settlements) {
        this.settlements = settlements;
    }

    @GetMapping
    public ApiResponse<List<WithdrawalTask>> pending(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(settlements.pendingTasks(UUID.fromString(jwt.getSubject())));
    }

    @PostMapping("/{id}/reject")
    public ApiResponse<Void> reject(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
                                    @Valid @RequestBody RejectWithdrawal request) {
        settlements.rejectWithdrawal(id, UUID.fromString(jwt.getSubject()), request.reason());
        return ApiResponse.success(null);
    }
}
