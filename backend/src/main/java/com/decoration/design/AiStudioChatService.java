package com.decoration.design;

import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Pattern;

import static com.decoration.design.AiStudioChatController.*;

@Service
public class AiStudioChatService {
    static final int MAX_IMAGE_BYTES = 10 * 1024 * 1024;
    // 10 MiB after decoding, plus the longest supported data URL prefix (image/jpeg).
    static final int MAX_IMAGE_URL_LENGTH = 23 + 4 * ((MAX_IMAGE_BYTES + 2) / 3);
    private static final long DEFAULT_MAX_TOTAL_IMAGE_BYTES = 20L * 1024 * 1024;
    private static final Pattern IMAGE_PATH = Pattern.compile("\\A/api/v1/ai-studio/templates/images/([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})\\z");
    private static final Pattern IMAGE_DATA_PREFIX = Pattern.compile("\\Adata:(image/(?:png|jpeg|webp));base64,", Pattern.CASE_INSENSITIVE);
    private static final String SYSTEM_PROMPT = "你是云速佳的中文家装设计助手。结合用户的设计要求和对话历史回答，表达自然、简洁、可执行。一次只追问一个会明显影响方案的问题；信息足够时总结设计方向，并告诉用户可以点击生成效果图。不要声称已经生成图片，不要重复固定话术。仅凭实际收到的图片判断可见内容，区分图片事实与用户文字要求；看不清或无法确认的细节应明确说明，不要根据文件名、图片地址或模板名称臆测画面，也不要声称看到了未提供的图片。";
    private final AiStudioAdminService admin;
    private final ObjectMapper mapper;
    private final RestClient client;
    private final long maxTotalImageBytes;

    @Autowired
    public AiStudioChatService(AiStudioAdminService admin, ObjectMapper mapper,
                               @Value("${app.ai-studio.chat-max-image-bytes:20971520}") long maxTotalImageBytes) {
        this(admin, mapper, RestClient.builder(), maxTotalImageBytes);
    }

    AiStudioChatService(AiStudioAdminService admin, ObjectMapper mapper, RestClient.Builder builder) {
        this(admin, mapper, builder, DEFAULT_MAX_TOTAL_IMAGE_BYTES);
    }

    AiStudioChatService(AiStudioAdminService admin, ObjectMapper mapper, RestClient.Builder builder, long maxTotalImageBytes) {
        if (maxTotalImageBytes <= 0) throw new IllegalArgumentException("app.ai-studio.chat-max-image-bytes must be positive");
        this.admin = admin;
        this.mapper = mapper;
        this.client = builder.build();
        this.maxTotalImageBytes = maxTotalImageBytes;
    }

    public ChatResponse chat(ChatRequest request) {
        var settings = admin.chatSettings();
        String protocol = settings.protocol() == null ? "" : settings.protocol().trim().toUpperCase(Locale.ROOT);
        String model = settings.model() == null ? "" : settings.model().trim();
        if ("UNCONFIGURED".equals(protocol) || !List.of("OPENAI_CHAT_COMPLETIONS", "ANTHROPIC_MESSAGES", "OPENAI_RESPONSES").contains(protocol)) {
            throw unavailable("请先在管理端配置对话协议和文本模型");
        }
        if (model.isBlank()) throw unavailable("请先在管理端填写对话模型；生图模型不能代替文本模型");
        if (settings.encryptedApiKey() == null || settings.encryptedApiKey().isBlank()) throw unavailable("管理员尚未配置模型 API Key");
        validateRequest(request);
        // Resolve every image before decrypting credentials or making any provider request.
        // Keep each occurrence in its original turn; never truncate or silently omit history images.
        List<ResolvedMessage> history = resolveMessages(request.messages());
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

    private JsonNode callOpenAi(String baseUrl, String key, String model, List<ResolvedMessage> history, String system) {
        var messages = mapper.createArrayNode().add(mapper.createObjectNode().put("role", "system").put("content", system));
        history.forEach(message -> appendOpenAiMessage(messages, message));
        var body = mapper.createObjectNode().put("model", model).put("stream", false).put("temperature", 0.4).put("max_tokens", 700).set("messages", messages);
        return post(baseUrl, "chat/completions", key, body);
    }

    private JsonNode callAnthropic(String baseUrl, String key, String model, List<ResolvedMessage> history, String system) {
        var messages = mapper.createArrayNode();
        history.forEach(message -> appendAnthropicMessage(messages, message));
        var body = mapper.createObjectNode().put("model", model).put("system", system).put("stream", false).put("max_tokens", 700).set("messages", messages);
        return client.post().uri(endpoint(baseUrl, "messages")).contentType(MediaType.APPLICATION_JSON)
                .header("x-api-key", key).header("anthropic-version", "2023-06-01").body(body.toString())
                .retrieve().body(JsonNode.class);
    }

    private JsonNode callResponses(String baseUrl, String key, String model, List<ResolvedMessage> history, String system) {
        var input = mapper.createArrayNode();
        history.forEach(message -> appendResponseMessage(input, message));
        var body = mapper.createObjectNode().put("model", model).put("instructions", system).put("stream", false).put("max_output_tokens", 700).set("input", input);
        return post(baseUrl, "responses", key, body);
    }

    private void appendOpenAiMessage(com.fasterxml.jackson.databind.node.ArrayNode messages, ResolvedMessage message) {
        var item = mapper.createObjectNode().put("role", message.role());
        if (message.image() == null) item.put("content", message.content());
        else item.set("content", mapper.createArrayNode()
                .add(mapper.createObjectNode().put("type", "text").put("text", message.content()))
                .add(mapper.createObjectNode().put("type", "image_url").set("image_url",
                        mapper.createObjectNode().put("url", message.image().dataUrl()).put("detail", "high"))));
        messages.add(item);
    }

    private void appendAnthropicMessage(com.fasterxml.jackson.databind.node.ArrayNode messages, ResolvedMessage message) {
        var item = mapper.createObjectNode().put("role", message.role());
        if (message.image() == null) item.put("content", message.content());
        else item.set("content", mapper.createArrayNode()
                .add(mapper.createObjectNode().put("type", "text").put("text", message.content()))
                .add(mapper.createObjectNode().put("type", "image").set("source", mapper.createObjectNode()
                        .put("type", "base64").put("media_type", message.image().mediaType()).put("data", message.image().base64()))));
        messages.add(item);
    }

    private void appendResponseMessage(com.fasterxml.jackson.databind.node.ArrayNode input, ResolvedMessage message) {
        var item = mapper.createObjectNode().put("role", message.role());
        if ("assistant".equals(message.role())) {
            // Responses EasyInputMessage accepts assistant history as a plain string. Do not
            // mislabel it as input_text, or fabricate an output message's provider-generated ID.
            input.add(item.put("content", message.content()));
            return;
        }
        var content = mapper.createArrayNode().add(mapper.createObjectNode().put("type", "input_text").put("text", message.content()));
        if (message.image() != null) content.add(mapper.createObjectNode().put("type", "input_image").put("image_url", message.image().dataUrl()));
        input.add(item.set("content", content));
    }

    private static void validateRequest(ChatRequest request) {
        if (request == null || request.brief() == null || request.messages() == null
                || request.messages().isEmpty() || request.messages().size() > 30) {
            throw invalid("对话需包含 1 至 30 条消息和设计要求");
        }
        for (var message : request.messages()) {
            if (message == null || !("user".equals(message.role()) || "assistant".equals(message.role()))) {
                throw invalid("对话角色无效");
            }
            if (message.content() == null || message.content().isBlank() || message.content().length() > 4000) {
                throw invalid("对话内容不能为空且不能超过 4000 字符");
            }
            if (message.imageUrl() != null && !"user".equals(message.role())) {
                throw invalid("仅用户消息可携带参考图片");
            }
        }
        if (!"user".equals(request.messages().getLast().role())) throw invalid("最后一条对话消息必须来自用户");
    }

    private List<ResolvedMessage> resolveMessages(List<ChatMessage> messages) {
        List<ResolvedMessage> history = new ArrayList<>(messages.size());
        long remaining = maxTotalImageBytes;
        for (var message : messages) {
            ChatImage image = message.imageUrl() == null ? null : resolveImage(message.imageUrl(), remaining);
            if (image != null) remaining -= image.byteLength();
            history.add(new ResolvedMessage(message.role(), message.content(), image));
        }
        return history;
    }

    private ChatImage resolveImage(String value, long remaining) {
        if (value.isBlank()) throw invalid("参考图片不能为空，请重新上传图片");
        if (value.length() > MAX_IMAGE_URL_LENGTH) throw invalid("参考图片不能超过 10 MB");
        var dataPrefix = IMAGE_DATA_PREFIX.matcher(value);
        if (dataPrefix.find()) {
            String encoded = value.substring(dataPrefix.end());
            long decodedLength = encoded.length() * 3L / 4;
            if (encoded.endsWith("==")) decodedLength -= 2;
            else if (encoded.endsWith("=")) decodedLength--;
            checkImageSize(decodedLength, remaining);
            byte[] bytes;
            try { bytes = Base64.getDecoder().decode(encoded); }
            catch (IllegalArgumentException exception) { throw invalid("参考图片数据格式无效，请重新上传图片"); }
            return checkedImage(dataPrefix.group(1), bytes, remaining);
        }
        // Only canonical API resource paths are accepted, never absolute/network/file URLs.
        var path = IMAGE_PATH.matcher(value);
        if (!path.matches()) throw invalid("参考图片地址或格式无效，请重新上传 PNG、JPG 或 WebP 图片");
        AiStudioAdminService.StoredImage image;
        byte[] bytes;
        try {
            image = admin.image(UUID.fromString(path.group(1)));
            try (var stream = image.resource().getInputStream()) {
                bytes = stream.readNBytes((int) Math.min(MAX_IMAGE_BYTES, remaining) + 1);
            }
        } catch (Exception exception) {
            // Storage paths, database errors and other internal details must not reach the client.
            throw invalid("参考图片不存在或无法读取，请重新上传图片");
        }
        return checkedImage(image.mediaType(), bytes, remaining);
    }

    private static ChatImage checkedImage(String declaredType, byte[] bytes, long remaining) {
        checkImageSize(bytes.length, remaining);
        String mediaType = declaredType == null ? "" : declaredType.toLowerCase(Locale.ROOT);
        // Reuse the same content sniffing as the upload endpoint; never trust a MIME label alone.
        if (!List.of("image/png", "image/jpeg", "image/webp").contains(mediaType)
                || !mediaType.equals(AiStudioGenerationService.imageMediaType(bytes, ""))) {
            throw invalid("参考图片内容与类型不符或格式无效，请重新上传 PNG、JPG 或 WebP 图片");
        }
        return new ChatImage(mediaType, Base64.getEncoder().encodeToString(bytes), bytes.length);
    }

    private static void checkImageSize(long byteLength, long remaining) {
        if (byteLength <= 0 || byteLength > MAX_IMAGE_BYTES) throw invalid("参考图片不能为空且不能超过 10 MB");
        if (byteLength > remaining) throw invalid("本次对话参考图片总大小超过限制，请缩小图片或新建对话后重试");
    }

    private record ChatImage(String mediaType, String base64, int byteLength) {
        String dataUrl() { return "data:" + mediaType + ";base64," + base64; }
    }
    private record ResolvedMessage(String role, String content, ChatImage image) { }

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

    private static BusinessApiException invalid(String message) { return new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", message); }
    private static BusinessApiException unavailable(String message) { return new BusinessApiException(HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", message); }
    private static BusinessApiException providerError(String message) { return new BusinessApiException(HttpStatus.BAD_GATEWAY, "AI_PROVIDER_ERROR", message); }
}
