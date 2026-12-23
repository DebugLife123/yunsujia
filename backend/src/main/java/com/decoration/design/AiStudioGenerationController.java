package com.decoration.design;

import com.decoration.shared.api.ApiResponse;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

@RestController
@RequestMapping("/api/v1/ai-studio")
@PreAuthorize("hasRole('PERSONAL_USER')")
@ConditionalOnProperty(prefix = "app.ai-studio", name = "enabled", havingValue = "true")
public class AiStudioGenerationController {
    private final AiStudioGenerationJobs jobs;

    public AiStudioGenerationController(AiStudioGenerationJobs jobs) {
        this.jobs = jobs;
    }

    @GetMapping("/sessions/{sessionId}/generation-jobs")
    public ApiResponse<List<AiStudioGenerationJobs.Job>> jobs(@AuthenticationPrincipal Jwt jwt,
            @PathVariable UUID sessionId) {
        return ApiResponse.success(jobs.list(UUID.fromString(jwt.getSubject()), sessionId));
    }

    @PostMapping("/sessions/{sessionId}/generation-jobs")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ApiResponse<AiStudioGenerationJobs.Job> enqueue(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID sessionId,
            @Valid @RequestBody AiStudioGenerationJobs.Submission submission) {
        return ApiResponse.success(jobs.enqueue(UUID.fromString(jwt.getSubject()), sessionId, submission));
    }

    @PostMapping("/sessions/{sessionId}/generation-jobs/{jobId}/retry")
    @ResponseStatus(HttpStatus.ACCEPTED)
    public ApiResponse<AiStudioGenerationJobs.Job> retry(@AuthenticationPrincipal Jwt jwt, @PathVariable UUID sessionId,
            @PathVariable UUID jobId, @Valid @RequestBody RetryRequest request) {
        return ApiResponse.success(jobs.retry(UUID.fromString(jwt.getSubject()), sessionId, jobId,
                request.version(), request.expectedCreditCost()));
    }

    public record RetryRequest(@Min(1) int version, @Min(0) Integer expectedCreditCost) { }
}
