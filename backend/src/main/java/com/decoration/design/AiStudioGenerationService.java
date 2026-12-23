package com.decoration.design;

import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.web.client.ResourceAccessException;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.net.InetAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpTimeoutException;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.io.InputStream;

import static com.decoration.design.AiStudioAdminController.GenerateRequest;

@Service
public class AiStudioGenerationService {
    private static final Logger log = LoggerFactory.getLogger(AiStudioGenerationService.class);
    private static final int MAX_REFERENCE_BYTES = 10 * 1024 * 1024;
    private final AiStudioAdminService admin;
    private final ObjectMapper mapper;
    private final String encryptionSecret;
    private final RestClient client;

    @Autowired
    public AiStudioGenerationService(AiStudioAdminService admin, ObjectMapper mapper,
            @Value("${app.ai-studio.encryption-key:}") String encryptionSecret) {
        this(admin, mapper, encryptionSecret, RestClient.builder().requestFactory(providerRequestFactory()));
    }

    AiStudioGenerationService(AiStudioAdminService admin, ObjectMapper mapper, String encryptionSecret,
            RestClient.Builder builder) {
        this.admin = admin;
        this.mapper = mapper;
        this.encryptionSecret = encryptionSecret;
        this.client = builder.build();
    }

    private static JdkClientHttpRequestFactory providerRequestFactory() {
        var http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(15)).build();
        var factory = new JdkClientHttpRequestFactory(http);
        factory.setReadTimeout(Duration.ofMinutes(3));
        return factory;
    }

    public GenerationResponse generate(GenerateRequest request) {
        var settings = admin.generationSettings();
        if (!"openai-compatible".equalsIgnoreCase(settings.provider())) {
            throw unavailable("当前中转站协议尚未配置适配器，请提供服务商的请求示例");
        }
        List<String> allowedModels = settings.allowedModels().isEmpty() && !settings.model().isBlank()
                ? List.of(settings.model()) : settings.allowedModels();
        String model = request.model() == null || request.model().isBlank() ? settings.model() : request.model().trim();
        if (model.isBlank()) throw unavailable("管理员尚未配置模型名称");
        if (!allowedModels.contains(model)) throw new BusinessApiException(org.springframework.http.HttpStatus.FORBIDDEN, "AI_MODEL_NOT_ALLOWED", "所选模型当前不可用，请刷新模型列表");
        if (settings.encryptedApiKey() == null || settings.encryptedApiKey().isBlank()) {
            throw unavailable("管理员尚未配置模型 API Key");
        }
        String key = decrypt(settings.encryptedApiKey());
        String prompt = request.prompt().trim();
        if (prompt.isBlank()) throw new BusinessApiException(org.springframework.http.HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "请输入创作描述");
        if (request.transparent() && isGrokModel(model)) {
            throw new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", "当前模型不支持透明背景，请关闭透明背景或更换模型。");
        }
        int count = Math.max(1, Math.min(3, request.count()));
        boolean editing = request.referenceImageUrl() != null && !request.referenceImageUrl().isBlank();
        long startedAt = System.nanoTime();
        try {
            JsonNode payload = editing
                    ? callEdit(settings, key, model, request, prompt, count)
                    : callGeneration(settings, key, model, request, prompt, count);
            List<GeneratedImage> images = persistImages(readImages(payload));
            if (images.isEmpty()) throw providerError("模型未返回图片");
            return new GenerationResponse(images);
        } catch (BusinessApiException exception) {
            throw exception;
        } catch (RestClientResponseException exception) {
            int status = exception.getStatusCode().value();
            if (status == 504 || status == 524) {
                log.warn("AI Studio image request timed out upstream: operation={}, status={}, elapsedMs={}",
                        editing ? "edit" : "generation", status,
                        TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - startedAt));
                throw new BusinessApiException(HttpStatus.GATEWAY_TIMEOUT, "AI_PROVIDER_TIMEOUT",
                        "图片模型服务响应超时（上游 HTTP " + status + "）。请稍后点击「重试生成」。");
            }
            throw new BusinessApiException(org.springframework.http.HttpStatus.BAD_GATEWAY, "AI_PROVIDER_ERROR",
                    "图片模型请求失败（上游 HTTP " + status + "）"
                            + providerMessage(exception.getResponseBodyAsString()));
        } catch (ResourceAccessException exception) {
            if (exception.getMostSpecificCause() instanceof HttpTimeoutException) {
                throw new BusinessApiException(HttpStatus.GATEWAY_TIMEOUT, "AI_PROVIDER_TIMEOUT",
                        "等待图片模型响应超时。请稍后点击「重试生成」。");
            }
            throw providerError("无法连接图片模型服务，请检查服务地址和网络。");
        } catch (Exception exception) {
            throw new BusinessApiException(org.springframework.http.HttpStatus.BAD_GATEWAY, "AI_PROVIDER_ERROR", "模型服务调用失败，请检查地址、模型和 API Key");
        }
    }

    private JsonNode callGeneration(AiStudioAdminService.GenerationSettings settings, String key, String model,
            GenerateRequest request, String prompt, int count) {
        var body = mapper.createObjectNode().put("model", model).put("prompt", prompt).put("n", count);
        if (isGrokModel(model)) {
            body.put("resolution", resolution(request.resolution())).put("response_format", "b64_json");
            if (request.ratio() != null && !"自动".equals(request.ratio())) body.put("aspect_ratio", request.ratio());
        } else {
            body.put("size", requestSize(model, request.ratio())).put("quality", quality(request.resolution()));
            if (request.transparent()) body.put("background", "transparent");
        }
        return client.post().uri(endpoint(settings.baseUrl(), "images/generations"))
                .contentType(MediaType.APPLICATION_JSON)
                .header("Authorization", "Bearer " + key)
                .body(body.toString())
                .retrieve().body(JsonNode.class);
    }

    private JsonNode callEdit(AiStudioAdminService.GenerationSettings settings, String key, String model,
            GenerateRequest request, String prompt, int count) {
        var stored = referenceImage(request.referenceImageUrl());
        byte[] bytes = stored.bytes();
        if (isGrokModel(model)) {
            var body = mapper.createObjectNode()
                    .put("model", model)
                    .put("prompt", editingPrompt(prompt))
                    .put("n", count)
                    .put("resolution", resolution(request.resolution()))
                    .put("response_format", "b64_json");
            if (request.ratio() != null && !"自动".equals(request.ratio())) body.put("aspect_ratio", request.ratio());
            body.set("image", mapper.createObjectNode()
                    .put("type", "image_url")
                    .put("url", "data:" + stored.mediaType() + ";base64," + Base64.getEncoder().encodeToString(bytes)));
            return client.post().uri(endpoint(settings.baseUrl(), "images/edits"))
                    .contentType(MediaType.APPLICATION_JSON)
                    .header("Authorization", "Bearer " + key)
                    .body(body.toString())
                    .retrieve().body(JsonNode.class);
        }
        var image = new ByteArrayResource(bytes) { @Override public String getFilename() { return stored.fileName(); } };
        HttpHeaders imageHeaders = new HttpHeaders();
        imageHeaders.setContentType(MediaType.parseMediaType(stored.mediaType()));
        MultiValueMap<String, Object> form = new LinkedMultiValueMap<>();
        form.add("model", model);
        form.add("prompt", editingPrompt(prompt));
        form.add("n", String.valueOf(count));
        form.add("size", requestSize(model, request.ratio()));
        form.add("quality", quality(request.resolution()));
        if (request.transparent()) form.add("background", "transparent");
        String editEndpoint = endpoint(settings.baseUrl(), "images/edits");
        // Codex2API can return image bytes alongside a link that depends on its image CDN.
        if ("gpt-image-2.5".equalsIgnoreCase(model)) {
            String host = URI.create(editEndpoint).getHost();
            if ("www.codex2api.com".equalsIgnoreCase(host) || "codex2api.com".equalsIgnoreCase(host)) {
                form.add("response_format", "b64_json");
            }
        }
        form.add("image", new HttpEntity<>(image, imageHeaders));
        return client.post().uri(editEndpoint)
                .contentType(MediaType.MULTIPART_FORM_DATA)
                .header("Authorization", "Bearer " + key)
                .body(form)
                .retrieve().body(JsonNode.class);
    }

    private List<GeneratedImage> readImages(JsonNode payload) {
        List<GeneratedImage> images = new ArrayList<>();
        JsonNode data = payload == null ? null : payload.path("data");
        if (!data.isArray()) return images;
        for (JsonNode item : data) {
            String encoded = item.path("b64_json").asText("");
            String url = encoded.isBlank() ? item.path("url").asText("") : "data:image/png;base64," + encoded;
            if (!url.isBlank()) images.add(new GeneratedImage(url));
        }
        return images;
    }

    private List<GeneratedImage> persistImages(List<GeneratedImage> images) {
        return images.stream().map(item -> {
            String imageUrl = item.imageUrl();
            byte[] bytes;
            String mediaType;
            if (imageUrl.startsWith("data:")) {
                int separator = imageUrl.indexOf(';');
                int comma = imageUrl.indexOf(',', separator);
                if (separator < 0 || comma < 0 || !imageUrl.substring(separator, comma).equalsIgnoreCase(";base64")) {
                    throw providerError("模型返回的图片数据格式无效");
                }
                mediaType = imageUrl.substring(5, separator).toLowerCase(Locale.ROOT);
                try { bytes = Base64.getDecoder().decode(imageUrl.substring(comma + 1)); }
                catch (IllegalArgumentException exception) { throw providerError("模型返回的图片数据无法解析"); }
            } else {
                URI uri;
                try { uri = URI.create(imageUrl); }
                catch (IllegalArgumentException exception) { throw providerError("模型返回了无效的图片地址"); }
                if (!"https".equalsIgnoreCase(uri.getScheme())) throw providerError("模型返回的图片地址不是 HTTPS，且没有可用的 Base64 图片数据");
                if (uri.getHost() == null || uri.getUserInfo() != null) throw providerError("模型返回的图片地址格式不符合安全要求，且没有可用的 Base64 图片数据");
                if (!isPublicHost(uri.getHost())) throw providerError("模型返回的图片域名无法确认可从公网安全访问，且没有可用的 Base64 图片数据");
                try {
                    var response = client.get().uri(uri).exchange((request, upstream) -> {
                        String contentType = upstream.getHeaders().getContentType() == null
                                ? "" : upstream.getHeaders().getContentType().toString().split(";", 2)[0].toLowerCase(Locale.ROOT);
                        if (!List.of("image/png", "image/jpeg", "image/webp").contains(contentType)) {
                            throw providerError("模型图片链接未返回可识别的图片格式");
                        }
                        try (InputStream body = upstream.getBody()) {
                            byte[] content = body.readNBytes(10 * 1024 * 1024 + 1);
                            if (content.length > 10 * 1024 * 1024) throw providerError("模型返回的图片超过 10 MB");
                            return new DownloadedImage(content, contentType);
                        }
                    });
                    bytes = response.bytes();
                    mediaType = response.mediaType();
                } catch (BusinessApiException exception) {
                    throw exception;
                } catch (Exception exception) {
                    throw providerError("模型返回的图片链接已失效或无法访问，请重新生成");
                }
            }
            String storedUrl = admin.storeGeneratedImage(bytes, imageMediaType(bytes, mediaType));
            return new GeneratedImage(storedUrl);
        }).toList();
    }

    private static boolean isPublicHost(String host) {
        try {
            for (InetAddress address : InetAddress.getAllByName(host)) {
                if (address.isAnyLocalAddress() || address.isLoopbackAddress() || address.isLinkLocalAddress()
                        || address.isSiteLocalAddress() || address.isMulticastAddress()) return false;
            }
            return true;
        } catch (Exception exception) {
            return false;
        }
    }

    private record DownloadedImage(byte[] bytes, String mediaType) { }

    private String decrypt(String value) {
        try {
            if (encryptionSecret == null || encryptionSecret.length() < 32) throw new IllegalStateException();
            byte[] packed = Base64.getDecoder().decode(value);
            byte[] nonce = java.util.Arrays.copyOfRange(packed, 0, 12);
            byte[] encrypted = java.util.Arrays.copyOfRange(packed, 12, packed.length);
            byte[] key = MessageDigest.getInstance("SHA-256").digest(encryptionSecret.getBytes(StandardCharsets.UTF_8));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
            return new String(cipher.doFinal(encrypted), StandardCharsets.UTF_8);
        } catch (Exception exception) { throw new IllegalStateException("AI Studio key decryption failed", exception); }
    }

    private static String endpoint(String baseUrl, String path) {
        String base = baseUrl.replaceAll("/+$", "");
        if (base.endsWith("/models")) base = base.substring(0, base.length() - "/models".length());
        return base.endsWith("/" + path) ? base : base + "/" + path;
    }

    private static String requestSize(String model, String ratio) {
        return switch (ratio == null ? "自动" : ratio) {
            case "自动" -> model.toLowerCase(Locale.ROOT).startsWith("gpt-image-") ? "auto" : "1024x1024";
            case "3:2" -> "1536x1024";
            case "2:3" -> "1024x1536";
            case "16:9" -> "1536x864";
            case "9:16" -> "864x1536";
            case "4:3" -> "1280x960";
            case "3:4" -> "960x1280";
            case "21:9" -> "1792x768";
            default -> "1024x1024";
        };
    }

    static String imageMediaType(byte[] header, String declaredType) {
        if (header.length >= 8 && (header[0] & 0xff) == 0x89 && header[1] == 'P' && header[2] == 'N' && header[3] == 'G') {
            return "image/png";
        }
        if (header.length >= 3 && (header[0] & 0xff) == 0xff && (header[1] & 0xff) == 0xd8 && (header[2] & 0xff) == 0xff) {
            return "image/jpeg";
        }
        if (header.length >= 12 && header[0] == 'R' && header[1] == 'I' && header[2] == 'F' && header[3] == 'F'
                && header[8] == 'W' && header[9] == 'E' && header[10] == 'B' && header[11] == 'P') {
            return "image/webp";
        }
        return declaredType;
    }

    private static String resolution(String value) { return "2k".equalsIgnoreCase(value) ? "2k" : "1k"; }

    private static boolean isGrokModel(String model) { return model.toLowerCase(Locale.ROOT).startsWith("grok-"); }

    private static String editingPrompt(String prompt) {
        return "以参考图为依据，只执行下方明确要求的修改或转换。若明确要求俯视图、轴测图、改变机位或输出多联图，按要求改变表现视角或构图，并保留未要求改动的空间结构与左右关系。其他情况下，保持原图机位、方向、透视和画幅。保持未要求改动的墙体、门窗、地面与物件的位置、朝向、尺寸比例、数量及相对距离，禁止无故镜像或翻转。以参考图的色温、白平衡、整体冷暖色调、曝光和环境光为基准，保留未修改区域的原始材质颜色与光影。新增物件须融入原图光线。仅在用户明确要求时，按指定范围调整色调、白平衡或照明，避免把局部修改扩展为全图调色。\n\n用户修改要求：\n" + prompt;
    }

    private String providerMessage(String responseBody) {
        try {
            JsonNode body = mapper.readTree(responseBody);
            JsonNode message = body.path("error").path("message");
            if (message.isMissingNode() || message.isNull() || message.asText().isBlank()) message = body.path("message");
            String text = message.asText("").replaceAll("[\\r\\n\\t]+", " ").trim();
            if (!text.isBlank()) return "：" + text.substring(0, Math.min(text.length(), 240));
        } catch (Exception ignored) { }
        return "，请检查接口协议、模型和 API Key";
    }

    private static String quality(String resolution) { return "2k".equalsIgnoreCase(resolution) ? "high" : "medium"; }

    private ReferenceImage referenceImage(String value) {
        if (value.startsWith("data:")) {
            int separator = value.indexOf(';');
            int comma = value.indexOf(',');
            if (separator < 0 || comma <= separator || !value.substring(separator + 1, comma).equalsIgnoreCase("base64")) {
                throw providerError("参考图片数据格式无效");
            }
            String mediaType = value.substring(5, separator).toLowerCase(Locale.ROOT);
            if (!List.of("image/png", "image/jpeg", "image/webp").contains(mediaType)) {
                throw providerError("参考图片必须是 PNG、JPG 或 WebP");
            }
            try {
                byte[] bytes = Base64.getDecoder().decode(value.substring(comma + 1));
                if (bytes.length == 0 || bytes.length > MAX_REFERENCE_BYTES) {
                    throw providerError("参考图片为空或超过 10 MB");
                }
                String extension = switch (mediaType) {
                    case "image/jpeg" -> ".jpg";
                    case "image/webp" -> ".webp";
                    default -> ".png";
                };
                return new ReferenceImage("reference" + extension, mediaType, bytes);
            } catch (IllegalArgumentException exception) {
                throw providerError("参考图片数据无法解析");
            }
        }

        UUID id;
        try {
            String path = URI.create(value).getPath();
            String prefix = "/api/v1/ai-studio/templates/images/";
            if (path == null || !path.startsWith(prefix)) throw new IllegalArgumentException();
            id = UUID.fromString(path.substring(prefix.length()));
        } catch (IllegalArgumentException exception) {
            throw providerError("无法识别参考图片，请重新选择模板或图片");
        }
        var image = admin.image(id);
        try {
            return new ReferenceImage(image.fileName(), image.mediaType(), image.resource().getContentAsByteArray());
        } catch (Exception exception) {
            throw providerError("参考图片读取失败");
        }
    }

    private static BusinessApiException unavailable(String message) { return new BusinessApiException(org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "AI_NOT_CONFIGURED", message); }
    private static BusinessApiException providerError(String message) { return new BusinessApiException(org.springframework.http.HttpStatus.BAD_GATEWAY, "AI_PROVIDER_ERROR", message); }

    public record GenerationResponse(List<GeneratedImage> images) { }
    public record GeneratedImage(String imageUrl) { }
    private record ReferenceImage(String fileName, String mediaType, byte[] bytes) { }
}
