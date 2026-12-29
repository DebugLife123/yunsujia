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

import java.net.URI;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;

import static com.decoration.design.AiStudioChatController.*;

@Service
public class AiStudioChatService {
    private static final String SYSTEM_PROMPT = "你是云速佳的中文家装设计助手。结合用户的设计要求和对话历史回答，表达自然、简洁、可执行。一次只追问一个会明显影响方案的问题；信息足够时总结设计方向，并告诉用户可以点击生成效果图。不要声称已经生成图片，不要重复固定话术。";
    private static final int MAX_IMAGE_BYTES = 10 * 1024 * 1024;
    private static final int MAX_IMAGES = 8;
    private static final Set<String> IMAGE_TYPES = Set.of("image/jpeg", "image/png", "image/webp");
    private static final Pattern STORED_IMAGE_PATH = Pattern.compile("^/api/v1/ai-studio/templates/images/([0-9a-fA-F-]{36})$");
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
        List<ResolvedMessage> history = resolveHistory(request.messages());

        String key = admin.decryptKey(settings.encryptedApiKey());
        String system = systemPrompt(request.brief());
        try {
            JsonNode response = switch (protocol) {
                case "OPENAI_CHAT_COMPLETIONS" -> callOpenAi(settings.baseUrl(), key, model, history, system);
                case "ANTHROPIC_MESSAGES" -> callAnthropic(settings.baseUrl(), key, model, history, system);
                case "OPENAI_RESPONSES" -> callResponses(settings.baseUrl(), key, model, history, system);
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

    private record ResolvedImage(String mediaType, byte[] bytes) { }
    private record ResolvedMessage(ChatMessage message, ResolvedImage image) { }

    private List<ResolvedMessage> resolveHistory(List<ChatMessage> messages) {
        List<ResolvedMessage> history = new ArrayList<>();
        int images = 0;
        for (var message : messages) {
            if (!List.of("user", "assistant").contains(message.role())) throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "对话角色无效");
            ResolvedImage image = null;
            if (message.image() != null && !message.image().isBlank()) {
                if (++images > MAX_IMAGES) throw invalidImage("单次对话最多发送 8 张图片");
                image = resolveImage(message.image());
            }
            history.add(new ResolvedMessage(message, image));
        }
        return history;
    }

    private ResolvedImage resolveImage(String value) {
        String image = value.trim();
        try {
            if (image.regionMatches(true, 0, "data:", 0, 5)) {
                int comma = image.indexOf(',');
                if (comma < 0) throw invalidImage("参考图片格式无效");
                String metadata = image.substring(5, comma);
                if (!metadata.toLowerCase(Locale.ROOT).endsWith(";base64")) throw invalidImage("参考图片格式无效");
                String declared = metadata.substring(0, metadata.length() - 7).toLowerCase(Locale.ROOT);
                if (!IMAGE_TYPES.contains(declared)) throw invalidImage("参考图片仅支持 JPG、PNG 或 WEBP");
                if (image.length() > (MAX_IMAGE_BYTES * 4L / 3L) + 1024L) throw invalidImage("参考图片不能超过 10 MB");
                byte[] bytes;
                try { bytes = Base64.getDecoder().decode(image.substring(comma + 1)); }
                catch (IllegalArgumentException exception) { throw invalidImage("参考图片格式无效"); }
                return checkedImage(bytes, declared);
            }
            URI uri = URI.create(image);
            var matcher = STORED_IMAGE_PATH.matcher(uri.getPath() == null ? "" : uri.getPath());
            if (!matcher.matches()) throw invalidImage("参考图片地址无效");
            var stored = admin.image(UUID.fromString(matcher.group(1)));
            byte[] bytes;
            try (var input = stored.resource().getInputStream()) { bytes = input.readAllBytes(); }
            return checkedImage(bytes, stored.mediaType());
        } catch (BusinessApiException exception) {
            throw exception;
        } catch (Exception exception) {
            throw invalidImage("参考图片读取失败");
        }
    }

    private static ResolvedImage checkedImage(byte[] bytes, String declared) {
        if (bytes == null || bytes.length == 0 || bytes.length > MAX_IMAGE_BYTES) throw invalidImage("参考图片不能为空且不能超过 10 MB");
        String mediaType = AiStudioGenerationService.imageMediaType(bytes, declared == null ? "" : declared.toLowerCase(Locale.ROOT));
        if (!IMAGE_TYPES.contains(mediaType)) throw invalidImage("参考图片仅支持 JPG、PNG 或 WEBP");
        return new ResolvedImage(mediaType, bytes);
    }

    private static String imageDataUrl(ResolvedImage image) {
        return "data:" + image.mediaType() + ";base64," + Base64.getEncoder().encodeToString(image.bytes());
    }

    private JsonNode callOpenAi(String baseUrl, String key, String model, List<ResolvedMessage> history, String system) {
        var messages = mapper.createArrayNode().add(mapper.createObjectNode().put("role", "system").put("content", system));
        for (var entry : history) {
            var message = entry.message();
            var node = mapper.createObjectNode().put("role", message.role());
            if (entry.image() == null) {
                node.put("content", message.content());
            } else {
                var content = node.putArray("content");
                content.addObject().put("type", "text").put("text", message.content());
                content.addObject().put("type", "image_url").set("image_url", mapper.createObjectNode().put("url", imageDataUrl(entry.image())));
            }
            messages.add(node);
        }
        var body = mapper.createObjectNode().put("model", model).put("stream", false).put("temperature", 0.4).put("max_tokens", 700).set("messages", messages);
        return post(baseUrl, "chat/completions", key, body);
    }

    private JsonNode callAnthropic(String baseUrl, String key, String model, List<ResolvedMessage> history, String system) {
        var messages = mapper.createArrayNode();
        for (var entry : history) {
            var message = entry.message();
            var node = mapper.createObjectNode().put("role", message.role());
            if (entry.image() == null) {
                node.put("content", message.content());
            } else {
                var content = node.putArray("content");
                content.addObject().put("type", "text").put("text", message.content());
                content.addObject().put("type", "image").set("source", mapper.createObjectNode()
                        .put("type", "base64").put("media_type", entry.image().mediaType())
                        .put("data", Base64.getEncoder().encodeToString(entry.image().bytes())));
            }
            messages.add(node);
        }
        var body = mapper.createObjectNode().put("model", model).put("system", system).put("stream", false).put("max_tokens", 700).set("messages", messages);
        return client.post().uri(endpoint(baseUrl, "messages")).contentType(MediaType.APPLICATION_JSON)
                .header("x-api-key", key).header("anthropic-version", "2023-06-01").body(body.toString())
                .retrieve().body(JsonNode.class);
    }

    private JsonNode callResponses(String baseUrl, String key, String model, List<ResolvedMessage> history, String system) {
        var input = mapper.createArrayNode();
        for (var entry : history) {
            var message = entry.message();
            var node = input.addObject().put("role", message.role());
            var content = node.putArray("content");
            content.addObject().put("type", "input_text").put("text", message.content());
            if (entry.image() != null) {
                content.addObject().put("type", "input_image").put("image_url", imageDataUrl(entry.image()));
            }
        }
        var body = mapper.createObjectNode().put("model", model).put("instructions", system).put("stream", false).put("max_output_tokens", 700).set("input", input);
        return post(baseUrl, "responses", key, body);
    }

    private static BusinessApiException invalidImage(String message) {
        return new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", message);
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
