package com.decoration.design;

import com.decoration.shared.api.ApiResponse;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Size;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.UUID;

@RestController
public class AiStudioAdminController {
    private final AiStudioAdminService service;
    public AiStudioAdminController(AiStudioAdminService service) { this.service = service; }

    @GetMapping("/api/v1/admin/ai-studio")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<AdminSettings> settings() { return ApiResponse.success(service.settings()); }

    @PutMapping("/api/v1/admin/ai-studio")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<AdminSettings> update(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody UpdateSettings request) {
        return ApiResponse.success(service.update(UUID.fromString(jwt.getSubject()), request));
    }

    @PutMapping("/api/v1/admin/ai-studio/credit-cost")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<CreditCost> updateCreditCost(@AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody UpdateCreditCost request) {
        return ApiResponse.success(service.updateCreditCost(UUID.fromString(jwt.getSubject()), request.generationCreditCost()));
    }

    @GetMapping("/api/v1/admin/ai-studio/limits")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<GenerationLimits> generationLimits() { return ApiResponse.success(service.generationLimits()); }

    @PutMapping("/api/v1/admin/ai-studio/limits")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<GenerationLimits> updateGenerationLimits(@AuthenticationPrincipal Jwt jwt,
            @Valid @RequestBody UpdateGenerationLimits request) {
        return ApiResponse.success(service.updateGenerationLimits(UUID.fromString(jwt.getSubject()),
                request.dailyLimit(), request.concurrentLimit()));
    }

    @PutMapping("/api/v1/admin/ai-studio/templates")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<List<PublicTemplate>> updateTemplates(@AuthenticationPrincipal Jwt jwt, @Valid @RequestBody UpdateTemplates request) {
        return ApiResponse.success(service.updateTemplates(UUID.fromString(jwt.getSubject()), request.templates()));
    }

    @PostMapping("/api/v1/admin/ai-studio/models")
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<List<ModelOption>> models(@Valid @RequestBody ReadModelsRequest request) {
        return ApiResponse.success(service.readModels(request));
    }

    @GetMapping("/api/v1/ai-studio/models")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<PublicModels> publicModels() { return ApiResponse.success(service.publicModels()); }

    @PostMapping(value="/api/v1/admin/ai-studio/images", consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasRole('PLATFORM_ADMIN')")
    public ApiResponse<UploadedImage> upload(@AuthenticationPrincipal Jwt jwt, @RequestPart("file") MultipartFile file) {
        return ApiResponse.success(service.upload(UUID.fromString(jwt.getSubject()), file));
    }

    @PostMapping(value="/api/v1/ai-studio/images", consumes=MediaType.MULTIPART_FORM_DATA_VALUE)
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<UploadedImage> uploadPersonal(@RequestPart("file") MultipartFile file) {
        return ApiResponse.success(service.uploadPersonal(file));
    }

    @GetMapping("/api/v1/ai-studio/templates")
    @PreAuthorize("hasRole('PERSONAL_USER')")
    public ApiResponse<List<PublicTemplate>> templates() { return ApiResponse.success(service.templates()); }

    @GetMapping("/api/v1/ai-studio/templates/images/{id}")
    public ResponseEntity<Resource> image(@PathVariable UUID id) {
        var image = service.image(id);
        return ResponseEntity.ok().contentType(MediaType.parseMediaType(image.mediaType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, "inline; filename=\"reference-image\"")
                .header("X-Content-Type-Options", "nosniff").body(image.resource());
    }

    public record AdminSettings(String provider, String baseUrl, String model, List<String> allowedModels,
                                String chatProtocol, String chatModel,
                                boolean apiKeyConfigured, String apiKeyMask, JsonNode templates, boolean chatApiKeyConfigured,
                                int generationCreditCost, java.time.Instant updatedAt) { }
    public record CreditCost(int generationCreditCost) { }
    public record GenerationLimits(int dailyLimit, int concurrentLimit) { }
    public record UpdateGenerationLimits(@NotNull @Min(0) @Max(1000) Integer dailyLimit,
                                         @NotNull @Min(1) @Max(20) Integer concurrentLimit) { }
    public record UpdateCreditCost(@NotNull @Min(0) @Max(100000) Integer generationCreditCost) { }
    public record UpdateSettings(@NotBlank @Size(max=80) String provider,
            @NotBlank @Size(max=1000) String baseUrl, @NotBlank @Size(max=200) String model,
            @Size(max=4096) String apiKey, boolean clearApiKey, @NotNull JsonNode templates,
            @Size(max=100) List<@NotBlank @Size(max=200) String> allowedModels,
            @Size(max=40) String chatProtocol, @Size(max=200) String chatModel,
            @Size(max=4096) String chatApiKey, boolean clearChatApiKey) { }
    public record UpdateTemplates(@NotNull JsonNode templates) { }
    public record ReadModelsRequest(@NotBlank @Size(max=1000) String baseUrl, @Size(max=4096) String apiKey) { }
    public record ModelOption(String id) { }
    public record PublicModels(List<String> models, String defaultModel, int generationCreditCost) { }
    public record PublicTemplate(String id, String name, String category, String prompt, String preview) { }
    public record UploadedImage(UUID id, String fileName, String url) { }
    public record GenerateRequest(@NotBlank @Size(max = 12000) String prompt,
            @Size(max = 20) String ratio, @jakarta.validation.constraints.Min(1) @jakarta.validation.constraints.Max(3) int count,
            @Size(max = 8) String resolution, boolean transparent, @Size(max = 14_000_000) String referenceImageUrl,
            @Size(max = 200) String model) { }
}
