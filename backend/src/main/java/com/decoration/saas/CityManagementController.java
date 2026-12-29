package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.UUID;

import static com.decoration.saas.CityManagementService.*;

@RestController
@RequestMapping("/api/v1")
public class CityManagementController {
    private final CityManagementService service;

    public CityManagementController(CityManagementService service) {
        this.service = service;
    }

    @GetMapping("/reseller/city-management")
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ApiResponse<Board> board(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.board(UUID.fromString(jwt.getSubject())));
    }

    @PostMapping("/reseller/city-management")
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ApiResponse<UUID> create(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody Create input) {
        return ApiResponse.success(service.create(UUID.fromString(jwt.getSubject()),input));
    }

    @PostMapping("/reseller/city-management/{id}/feedback")
    @PreAuthorize("hasRole('RESELLER_ADMIN')")
    public ApiResponse<UUID> feedback(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
                                      @Valid @RequestBody Reply reply) {
        return ApiResponse.success(service.feedback(UUID.fromString(jwt.getSubject()),id,reply));
    }

    @GetMapping("/admin/resellers/city-proposals")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<List<Entry>> proposals() {
        return ApiResponse.success(service.proposals());
    }

    @PostMapping("/admin/resellers/city-proposals/{id}/review")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<UUID> review(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID id,
                                    @Valid @RequestBody Reply reply) {
        return ApiResponse.success(service.review(UUID.fromString(jwt.getSubject()),id,reply));
    }
}
