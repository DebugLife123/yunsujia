package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

import static com.decoration.saas.ResellerLeadService.*;

@RestController
@RequestMapping("/api/v1/saas/leads")
@PreAuthorize("hasAnyRole('PLATFORM_ADMIN','RESELLER_ADMIN')")
public class ResellerLeadController {
    private final ResellerLeadService leads;
    private final SaasRevenueService revenue;

    public ResellerLeadController(ResellerLeadService leads, SaasRevenueService revenue) {
        this.leads = leads;
        this.revenue = revenue;
    }

    private Scope scope(Jwt jwt) {
        var user = UUID.fromString(jwt.getSubject());
        boolean admin = jwt.getClaimAsStringList("roles").contains("PLATFORM_ADMIN");
        return new Scope(user, admin ? null : revenue.activeResellerId(user));
    }

    @GetMapping
    public ApiResponse<Board> list(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(defaultValue = "") String search, @RequestParam(defaultValue = "") String stage,
            @RequestParam(defaultValue = "") String due, @RequestParam(defaultValue = "1") int page) {
        return ApiResponse.success(leads.board(scope(jwt), search, stage, due, page));
    }

    @PostMapping
    public ApiResponse<UUID> create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Create input) {
        return ApiResponse.success(leads.create(scope(jwt), input));
    }

    @GetMapping("/{id}/history")
    public ApiResponse<List<Event>> history(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id) {
        return ApiResponse.success(leads.history(scope(jwt), id));
    }

    @PostMapping("/{id}/events")
    public ApiResponse<UUID> update(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id, @Valid @RequestBody Change input) {
        return ApiResponse.success(leads.change(scope(jwt), id, input));
    }
}
