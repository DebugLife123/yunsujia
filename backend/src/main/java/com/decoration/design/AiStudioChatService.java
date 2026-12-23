package com.decoration.design;

import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.util.ArrayList;
import java.util.List;

import static com.decoration.design.AiStudioChatController.*;

@Service
public class AiStudioChatService {
    private static final String SYSTEM_PROMPT = "你是云速佳的中文家装设计助手。结合用户的设计要求和对话历史回答，表达自然、简洁、可执行。一次只追问一个会明显影响方案的问题；信息足够时总结设计方向，并告诉用户可以点击生成效果图。不要声称已经生成图片，不要重复固定话术。";
    private final AiStudioAdminService admin;
    private final ObjectMapper mapper;
    private final RestClient client;

    @Autowired
    public AiStudioChatService(AiStudioAdminService admin, ObjectMapper mapper) {
        this(admin, mapper, RestClient.builder());
    }

    AiStudioChatService(AiStudioAdminService admin, ObjectMapper mapper, RestClient.Builder builder) {
        this.admin = admin;
        this.mapper = mapper;
        this.client = builder.build();
    }

    public ChatResponse chat(ChatRequest request) {
        var settings = admin.chatSettings();
        String protocol = settings.protocol() == null ? "" : settings.protocol().trim().toUpperCase();
        String model = settings.model() == null ? "" : settings.model().trim();
        if ("UNCONFIGURED".equals(protocol) || !List.of("OPENAI_CHAT_COMPLETIONS", "ANTHROPIC_MESSAGES", "OPENAI_RESPONSES").contains(protocol)) {
            throw unavailable("请先在管理端配置对话协议和文本模型");
        }
        if (model.isBlank()) throw unavailable("请先在管理端填写对话模型；生图模型不能代替文本模型");
        if (settings.encryptedApiKey() == null || settings.encryptedApiKey().isBlank()) throw unavailable("管理员尚未配置模型 API Key");
        if (request.messages().isEmpty() || !"user".equals(request.messages().getLast().role())) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "对话消息格式无效");
        }
        for (var message : request.messages()) {
            if (!List.of("user", "assistant").contains(message.role())) throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "对话角色无效");
        }

        String key = admin.decryptKey(settings.encryptedApiKey());
        String system = systemPrompt(request.brief());
        try {
            JsonNode response = switch (protocol) {
                case "OPENAI_CHAT_COMPLETIONS" -> callOpenAi(settings.baseUrl(), key, model, request.messages(), system);
                case "ANTHROPIC_MESSAGES" -> callAnthropic(settings.baseUrl(), key, model, request.messages(), system);
                case "OPENAI_RESPONSES" -> callResponses(settings.baseUrl(), key, model, request.messages(), system);
                default -> throw unavailable("不支持的对话协议");
            };
            String reply = readReply(protocol, response).trim();
            if (reply.isBlank()) throw providerError("对话模型没有返回文本");
            return new ChatResponse(reply);
        } catch (BusinessApiException exception) {
            throw exception;
        } catch (RestClientResponseException exception) {
            throw new BusinessApiException(HttpStatus.BAD_GATEWAY, "AI_PROVIDER_ERROR",
                    "对话模型请求失败（上游 HTTP " + exception.getStatusCode().value() + "），请检查协议、模型名称和 API Key");
        } catch (Exception exception) {
            throw new BusinessApiException(HttpStatus.BAD_GATEWAY, "AI_PROVIDER_ERROR", "无法连接对话模型，请检查接口地址和服务状态");
        }
    }

    private JsonNode callOpenAi(String baseUrl, String key, String model, List<ChatMessage> history, String system) {
        var messages = mapper.createArrayNode().add(mapper.createObjectNode().put("role", "system").put("content", system));
        history.forEach(message -> messages.add(mapper.createObjectNode().put("role", message.role()).put("content", message.content())));
        var body = mapper.createObjectNode().put("model", model).put("stream", false).put("temperature", 0.4).put("max_tokens", 700).set("messages", messages);
        return post(baseUrl, "chat/completions", key, body);
    }

    private JsonNode callAnthropic(String baseUrl, String key, String model, List<ChatMessage> history, String system) {
        var messages = mapper.createArrayNode();
        history.forEach(message -> messages.add(mapper.createObjectNode().put("role", message.role()).put("content", message.content())));
        var body = mapper.createObjectNode().put("model", model).put("system", system).put("stream", false).put("max_tokens", 700).set("messages", messages);
        return client.post().uri(endpoint(baseUrl, "messages")).contentType(MediaType.APPLICATION_JSON)
                .header("x-api-key", key).header("anthropic-version", "2023-06-01").body(body.toString())
                .retrieve().body(JsonNode.class);
    }

    private JsonNode callResponses(String baseUrl, String key, String model, List<ChatMessage> history, String system) {
        var input = mapper.createArrayNode();
        history.forEach(message -> input.add(mapper.createObjectNode().put("role", message.role()).set("content",
                mapper.createArrayNode().add(mapper.createObjectNode().put("type", "input_text").put("text", message.content())))));
        var body = mapper.createObjectNode().put("model", model).put("instructions", system).put("stream", false).put("max_output_tokens", 700).set("input", input);
        return post(baseUrl, "responses", key, body);
    }

    private JsonNode post(String baseUrl, String path, String key, JsonNode body) {
        return client.post().uri(endpoint(baseUrl, path)).contentType(MediaType.APPLICATION_JSON)
                .header("Authorization", "Bearer " + key).body(body.toString()).retrieve().body(JsonNode.class);
    }

    private String systemPrompt(DesignBrief brief) {
        List<String> lines = new ArrayList<>();
        lines.add(SYSTEM_PROMPT);
        addBrief(lines, "空间", brief.space()); addBrief(lines, "风格", brief.style());
        addBrief(lines, "氛围", brief.mood()); addBrief(lines, "关键要求", brief.notes());
        lines.add("请将以上已确认设计要求作为当前上下文，不要要求用户重复提供。");
        return String.join("\n", lines);
    }

    private static void addBrief(List<String> lines, String label, String value) {
        if (value != null && !value.isBlank()) lines.add(label + "：" + value.trim());
    }

    private String readReply(String protocol, JsonNode response) {
        if (response == null) return "";
        if ("OPENAI_CHAT_COMPLETIONS".equals(protocol)) return readText(response.path("choices").path(0).path("message").path("content"));
        if ("ANTHROPIC_MESSAGES".equals(protocol)) return readText(response.path("content"));
        String outputText = response.path("output_text").asText("");
        if (!outputText.isBlank()) return outputText;
        return readText(response.path("output"));
    }

    private static String readText(JsonNode value) {
        if (value == null || value.isMissingNode() || value.isNull()) return "";
        if (value.isTextual()) return value.asText();
        StringBuilder text = new StringBuilder();
        if (value.isArray()) for (JsonNode item : value) {
            String part = item.path("text").asText("");
            if (!part.isBlank()) { if (!text.isEmpty()) text.append('\n'); text.append(part); }
            if (part.isBlank() && item.has("content")) {
                String nested = readText(item.path("content"));
                if (!nested.isBlank()) { if (!text.isEmpty()) text.append('\n'); text.append(nested); }
            }
        }
        return text.toString();
    }

    private static String endpoint(String baseUrl, String path) {
        String base = baseUrl == null ? "" : baseUrl.trim().replaceAll("/+$", "");
        if (base.endsWith("/models")) base = base.substring(0, base.length() - "/models".length());
        return base.endsWith("/" + path) ? base : base + "/" + path;
    }

    private static BusinessApiException unavailable(String message) { return new BusinessApiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", message); }
    private static BusinessApiException providerError(String message) { return new BusinessApiException(HttpStatus.BAD_GATEWAY, "AI_PROVIDER_ERROR", message); }
}
