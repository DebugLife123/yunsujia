package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;
import static com.decoration.saas.ResellerExitService.*;

@RestController
@RequestMapping("/api/v1")
@PreAuthorize("hasRole('PLATFORM_ADMIN')")
public class ResellerExitController {
    private final ResellerExitService exits;
    private final SaasRevenueService revenue;
    private static final String ADMIN="/admin/resellers/exits";
    private static final String OWN="/reseller/exit";

    public ResellerExitController(ResellerExitService exits,SaasRevenueService revenue) {
        this.exits=exits;
        this.revenue=revenue;
    }

    @GetMapping(ADMIN)
    public ApiResponse<List<Entry>> list() {
        return ApiResponse.success(exits.list());
    }

    @GetMapping(ADMIN+"/partner/{partner}")
    public ApiResponse<Checklist> details(@PathVariable UUID partner) {
        return ApiResponse.success(exits.checklist(partner,true));
    }

    @PostMapping(ADMIN+"/partner/{partner}")
    public ApiResponse<UUID> open(@PathVariable UUID partner,@AuthenticationPrincipal Jwt jwt,@Valid @RequestBody Start form) {
        return ApiResponse.success(exits.start(partner,actor(jwt),form,true));
    }

    @PostMapping(ADMIN+"/{id}/actions")
    public ApiResponse<UUID> change(@PathVariable UUID id,@AuthenticationPrincipal Jwt jwt,@Valid @RequestBody Change form) {
        return ApiResponse.success(exits.change(id,actor(jwt),form));
    }

    @GetMapping(OWN)
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ApiResponse<Checklist> own(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(exits.checklist(revenue.activeResellerId(actor(jwt)),false));
    }

    @PostMapping(OWN)
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ApiResponse<UUID> apply(@AuthenticationPrincipal Jwt jwt,@Valid @RequestBody Start form) {
        return ApiResponse.success(exits.start(revenue.activeResellerId(actor(jwt)),actor(jwt),form,false));
    }

    private static UUID actor(Jwt jwt) { return UUID.fromString(jwt.getSubject()); }
}
