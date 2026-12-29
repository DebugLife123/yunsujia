package com.decoration.saas;

import com.decoration.shared.api.ApiResponse;
import com.decoration.shared.api.BusinessApiException;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RestController;

import java.util.UUID;

@RestController
public class CompanyCreditAccountController {
    private final CompanyCreditService accounts;

    public CompanyCreditAccountController(CompanyCreditService accounts) {
        this.accounts = accounts;
    }

    @GetMapping("/api/v1/business/credits")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN','COMPANY_EDITOR','COMPANY_VIEWER')")
    public ApiResponse<CompanyCreditService.Account> account(@AuthenticationPrincipal Jwt jwt) {
        var companyId = company(jwt);
        var includeOrders = jwt.getClaimAsStringList("roles") != null
                && jwt.getClaimAsStringList("roles").contains("COMPANY_ADMIN");
        return ApiResponse.success(accounts.account(companyId, includeOrders));
    }

    @GetMapping("/api/v1/admin/credits/companies/{id}")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<CompanyCreditService.Account> inspect(@PathVariable UUID id) {
        return ApiResponse.success(accounts.account(id, true));
    }

    private static UUID company(Jwt jwt) {
        var id = jwt.getClaimAsString("companyId");
        if (id == null) {
            throw new BusinessApiException(HttpStatus.FORBIDDEN, "COMPANY_REQUIRED", "账号未关联企业");
        }
        return UUID.fromString(id);
    }
}
