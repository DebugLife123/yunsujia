package com.decoration.design;

import com.decoration.shared.api.ApiResponse;
import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;

@RestController
@RequestMapping("/api/v1/ai-studio")
@PreAuthorize("hasRole('PERSONAL_USER')")
@ConditionalOnProperty(prefix = "app.ai-studio", name = "enabled", havingValue = "true")
public class AiStudioChatController {
    private final AiStudioChatService service;

    public AiStudioChatController(AiStudioChatService service) { this.service = service; }

    @PostMapping("/chat")
    public ApiResponse<ChatResponse> chat(@Valid @RequestBody ChatRequest request) {
        return ApiResponse.success(service.chat(request));
    }

    public record ChatRequest(@NotEmpty @Size(max = 30) List<@NotNull @Valid ChatMessage> messages,
                              @NotNull @Valid DesignBrief brief) { }
    public record ChatMessage(@NotBlank @Pattern(regexp = "user|assistant", message = "对话角色无效") String role,
                              @NotBlank @Size(max = 4000) String content,
                              @Size(max = AiStudioChatService.MAX_IMAGE_URL_LENGTH, message = "参考图片不能超过 10 MB") String imageUrl) {
        @JsonIgnore
        @AssertTrue(message = "仅用户消息可携带非空参考图片")
        public boolean isUserImageValid() {
            return imageUrl == null || ("user".equals(role) && !imageUrl.isBlank());
        }
    }
    public record DesignBrief(@Size(max = 80) String space, @Size(max = 80) String style,
                              @Size(max = 80) String mood, @Size(max = 1200) String notes) { }
    public record ChatResponse(String reply) { }
}
