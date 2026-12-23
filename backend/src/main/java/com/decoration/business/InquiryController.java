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
import org.springframework.web.bind.annotation.PatchMapping;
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
import static com.decoration.business.InquiryService.Reader;

@RestController
@Validated
@RequestMapping("/api/v1")
public class InquiryController {
    private final InquiryService service;
    private final InquirySubjectService subjects;

    public InquiryController(InquiryService service, InquirySubjectService subjects) { this.service = service; this.subjects = subjects; }

    @GetMapping("/business/inquiries/material-options")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    public ApiResponse<List<InquirySubjectService.Subject>> materialOptions(@AuthenticationPrincipal Jwt jwt,
            @RequestParam(required=false) @Size(max=100) String query) {
        return ApiResponse.success(subjects.shareableMaterials(companyId(jwt), query));
    }

    @PostMapping("/business/inquiries/{inquiryId}/materials")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    public ApiResponse<CompanyInquiry> sendMaterial(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min=8,max=128) String key,
            @Valid @RequestBody SendMaterialRequest request) {
        return ApiResponse.success(service.sendMaterial(companyId(jwt), inquiryId, key, request));
    }

    @GetMapping("/business/inquiries/showcase-options")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    public ApiResponse<List<InquirySubjectService.Subject>> showcaseOptions(@AuthenticationPrincipal Jwt jwt,
            @RequestParam ShowcaseType type, @RequestParam(required=false) @Size(max=100) String query) {
        return ApiResponse.success(subjects.shareableShowcases(companyId(jwt), type, query));
    }

    @PostMapping("/business/inquiries/{inquiryId}/showcases")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    public ApiResponse<CompanyInquiry> sendShowcase(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min=8,max=128) String key,
            @Valid @RequestBody SendShowcaseRequest request) {
        return ApiResponse.success(service.sendShowcase(companyId(jwt), inquiryId, key, request));
    }

    @GetMapping("/inquiries/{inquiryId}/events/{eventId}/subject")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<InquirySubjectService.Subject> consumerMaterialMessage(@AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID inquiryId, @PathVariable long eventId) {
        return ApiResponse.success(subjects.loadMessage(Reader.CONSUMER, UUID.fromString(jwt.getSubject()), inquiryId, eventId));
    }

    @GetMapping("/business/inquiries/{inquiryId}/events/{eventId}/subject")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR', 'COMPANY_VIEWER')")
    public ApiResponse<InquirySubjectService.Subject> companyMaterialMessage(@AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID inquiryId, @PathVariable long eventId) {
        return ApiResponse.success(subjects.loadMessage(Reader.COMPANY, companyId(jwt), inquiryId, eventId));
    }

    @GetMapping("/inquiries/{inquiryId}/subject")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<InquirySubjectService.Subject> consumerSubject(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId) {
        return ApiResponse.success(subjects.load(Reader.CONSUMER, UUID.fromString(jwt.getSubject()), inquiryId));
    }

    @GetMapping("/business/inquiries/{inquiryId}/subject")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR', 'COMPANY_VIEWER')")
    public ApiResponse<InquirySubjectService.Subject> companySubject(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId) {
        return ApiResponse.success(subjects.load(Reader.COMPANY, companyId(jwt), inquiryId));
    }

    @PostMapping("/inquiries")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ResponseEntity<ApiResponse<CompanyInquiry>> create(
            @AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min = 8, max = 128) String key,
            @Valid @RequestBody CreateInquiryRequest request) {
        var inquiry = service.create(UUID.fromString(jwt.getSubject()), key, request);
        return ResponseEntity.created(URI.create("/api/v1/business/inquiries/" + inquiry.id()))
                .body(ApiResponse.success(inquiry));
    }

    @PostMapping("/inquiries/style-submissions/{submissionId}")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ResponseEntity<ApiResponse<CompanyInquiry>> createStyleTemplateInquiry(
            @AuthenticationPrincipal Jwt jwt,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min = 8, max = 128) String key,
            @PathVariable UUID submissionId,
            @Valid @RequestBody CreateStyleTemplateInquiryRequest request) {
        var inquiry = service.createStyleTemplateInquiry(UUID.fromString(jwt.getSubject()), key, submissionId, request);
        return ResponseEntity.created(URI.create("/api/v1/inquiries/" + inquiry.id()))
                .body(ApiResponse.success(inquiry));
    }

    @GetMapping("/business/inquiries")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR', 'COMPANY_VIEWER')")
    public ApiResponse<List<CompanyInquiry>> list(@AuthenticationPrincipal Jwt jwt,
                                                   @RequestParam(required = false) InquiryStatus status) {
        return ApiResponse.success(service.list(companyId(jwt), status));
    }

    @GetMapping("/inquiries")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<List<CompanyInquiry>> listForConsumer(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.listForConsumer(UUID.fromString(jwt.getSubject())));
    }

    @GetMapping("/inquiries/{inquiryId}")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CompanyInquiry> getForConsumer(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId) {
        return ApiResponse.success(service.getForConsumer(UUID.fromString(jwt.getSubject()), inquiryId));
    }

    @GetMapping("/inquiries/unread-count")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<InquiryUnreadCount> consumerUnreadCount(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.unreadCount(Reader.CONSUMER, UUID.fromString(jwt.getSubject())));
    }

    @GetMapping("/business/inquiries/unread-count")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR', 'COMPANY_VIEWER')")
    public ApiResponse<InquiryUnreadCount> companyUnreadCount(@AuthenticationPrincipal Jwt jwt) {
        return ApiResponse.success(service.unreadCount(Reader.COMPANY, companyId(jwt)));
    }

    @PatchMapping("/inquiries/{inquiryId}/read")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CompanyInquiry> markReadAsConsumer(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId,
                                                          @Valid @RequestBody MarkInquiryReadRequest request) {
        return ApiResponse.success(service.markRead(Reader.CONSUMER, UUID.fromString(jwt.getSubject()), inquiryId, request.throughEventId()));
    }

    @PatchMapping("/business/inquiries/{inquiryId}/read")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR', 'COMPANY_VIEWER')")
    public ApiResponse<CompanyInquiry> markReadAsCompany(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId,
                                                         @Valid @RequestBody MarkInquiryReadRequest request) {
        return ApiResponse.success(service.markRead(Reader.COMPANY, companyId(jwt), inquiryId, request.throughEventId()));
    }

    @PostMapping("/inquiries/{inquiryId}/replies")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CompanyInquiry> replyAsConsumer(@AuthenticationPrincipal Jwt jwt,
                                                        @PathVariable UUID inquiryId,
                                                        @Valid @RequestBody CreateInquiryReplyRequest request) {
        return ApiResponse.success(service.replyAsConsumer(UUID.fromString(jwt.getSubject()), inquiryId, request));
    }

    @PatchMapping("/business/inquiries/{inquiryId}/status")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    public ApiResponse<CompanyInquiry> updateStatus(@AuthenticationPrincipal Jwt jwt,
                                                    @PathVariable UUID inquiryId,
                                                    @Valid @RequestBody UpdateInquiryStatusRequest request) {
        return ApiResponse.success(service.updateStatus(companyId(jwt), inquiryId, request));
    }

    @PostMapping("/business/inquiries/{inquiryId}/quotes")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    public ApiResponse<CompanyInquiry> sendProjectQuote(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min = 8, max = 128) String key,
            @Valid @RequestBody SendProjectQuoteRequest request) {
        return ApiResponse.success(service.sendProjectQuote(companyId(jwt), inquiryId, key, request));
    }

    @PostMapping("/inquiries/{inquiryId}/site-visit")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<CompanyInquiry> requestSiteVisit(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min=8,max=128) String key,
            @Valid @RequestBody SiteVisitRequest request) {
        return ApiResponse.success(service.updateSiteVisit(Reader.CONSUMER, UUID.fromString(jwt.getSubject()), inquiryId, key, request));
    }

    @PostMapping("/business/inquiries/{inquiryId}/site-visit")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    public ApiResponse<CompanyInquiry> respondToSiteVisit(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID inquiryId,
            @RequestHeader("Idempotency-Key") @NotBlank @Size(min=8,max=128) String key,
            @Valid @RequestBody SiteVisitRequest request) {
        return ApiResponse.success(service.updateSiteVisit(Reader.COMPANY, companyId(jwt), inquiryId, key, request));
    }

    @PostMapping("/business/inquiries/{inquiryId}/replies")
    @PreAuthorize("hasAnyRole('COMPANY_ADMIN', 'COMPANY_EDITOR')")
    public ApiResponse<CompanyInquiry> reply(@AuthenticationPrincipal Jwt jwt,
                                             @PathVariable UUID inquiryId,
                                             @Valid @RequestBody CreateInquiryReplyRequest request) {
        return ApiResponse.success(service.reply(companyId(jwt), inquiryId, request));
    }

    private static UUID companyId(Jwt jwt) {
        var value = jwt.getClaimAsString("companyId");
        if (value == null || value.isBlank()) value = jwt.getSubject();
        return UUID.fromString(value);
    }
}
