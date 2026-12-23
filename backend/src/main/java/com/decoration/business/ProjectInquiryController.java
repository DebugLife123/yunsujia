package com.decoration.business;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.validation.annotation.Validated;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.net.URI;
import java.util.List;
import java.util.UUID;

import static com.decoration.business.InquiryDtos.*;

@RestController
@Validated
@PreAuthorize("hasRole('PERSONAL_USER')")
@RequestMapping("/api/v1")
public class ProjectInquiryController {
    private final ProjectInquiryData projects;
    private final PublicCompanyService companies;
    private final InquiryService inquiries;

    public ProjectInquiryController(ProjectInquiryData projects, PublicCompanyService companies, InquiryService inquiries) {
        this.projects = projects;
        this.companies = companies;
        this.inquiries = inquiries;
    }

    @GetMapping("/inquiries/project-company-options")
    public ApiResponse<List<ProjectInquiryCompany>> companies(@RequestParam(defaultValue = "") @Size(max = 100) String query) {
        return ApiResponse.success(companies.inquiryCompanies(query.trim()));
    }

    @GetMapping("/projects/{projectId}/inquiries")
    public ApiResponse<List<ProjectInquiryLink>> list(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID projectId) {
        return ApiResponse.success(projects.links(UUID.fromString(jwt.getSubject()), projectId));
    }

    @GetMapping("/projects/{projectId}/inquiries/quotes")
    public ApiResponse<List<ProjectCompanyQuote>> quotes(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID projectId) {
        return ApiResponse.success(projects.latestQuotes(UUID.fromString(jwt.getSubject()), projectId));
    }

    @GetMapping("/projects/{projectId}/inquiries/preview")
    public ApiResponse<ProjectInquiryPreview> preview(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID projectId,
            @RequestParam UUID companyId, @RequestParam UUID versionId, @RequestParam UUID budgetId) {
        return ApiResponse.success(projects.preview(UUID.fromString(jwt.getSubject()), projectId, companyId, versionId, budgetId));
    }

    @PostMapping("/projects/{projectId}/inquiries")
    public ResponseEntity<ApiResponse<CompanyInquiry>> send(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID projectId,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min = 8, max = 128) String key,
            @Valid @RequestBody CreateProjectInquiryRequest request) {
        var inquiry = inquiries.createProjectInquiry(UUID.fromString(jwt.getSubject()), projectId, key, request);
        return ResponseEntity.created(URI.create("/api/v1/inquiries/" + inquiry.id())).body(ApiResponse.success(inquiry));
    }
}
