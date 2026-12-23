package com.decoration.design;

import com.decoration.business.AdminAuditLogService;
import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import org.springframework.jdbc.core.JdbcTemplate;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;

import static com.decoration.design.AiStudioAdminController.*;

@Service
public class AiStudioAdminService {
    private static final Set<String> IMAGE_TYPES = Set.of("image/jpeg", "image/png", "image/webp");
    private final JdbcTemplate jdbc;
    private final ObjectMapper mapper;
    private final AdminAuditLogService audit;
    private final Path storageRoot;
    private final String encryptionSecret;

    public AiStudioAdminService(JdbcTemplate jdbc, ObjectMapper mapper, AdminAuditLogService audit,
            @Value("${app.storage.local-dir:./var/uploads}") String storageDir,
            @Value("${app.ai-studio.encryption-key:}") String encryptionSecret) {
        this.jdbc = jdbc; this.mapper = mapper; this.audit = audit;
        this.storageRoot = Path.of(storageDir).toAbsolutePath().normalize().resolve("ai-studio");
        this.encryptionSecret = encryptionSecret;
    }

    public AdminSettings settings() {
        return jdbc.queryForObject("select provider, base_url, model, allowed_models_json::text, chat_protocol, chat_model, encrypted_api_key is not null as key_set, encrypted_chat_api_key is not null as chat_key_set, templates_json::text, generation_credit_cost, updated_at from ai_studio_admin_settings where id = 1",
                (rs, row) -> new AdminSettings(rs.getString("provider"), rs.getString("base_url"), rs.getString("model"), readStrings(rs.getString("allowed_models_json")),
                        rs.getString("chat_protocol"), rs.getString("chat_model"),
                        rs.getBoolean("key_set"), rs.getBoolean("key_set") ? "••••••••" : "",
                        readJson(rs.getString("templates_json")), rs.getBoolean("chat_key_set"), rs.getInt("generation_credit_cost"), rs.getTimestamp("updated_at").toInstant()));
    }

    ChatSettings chatSettings() {
        return jdbc.queryForObject("select base_url, chat_protocol, chat_model, coalesce(encrypted_chat_api_key, encrypted_api_key) as encrypted_api_key from ai_studio_admin_settings where id = 1",
                (rs, row) -> new ChatSettings(rs.getString("base_url"), rs.getString("chat_protocol"), rs.getString("chat_model"), rs.getString("encrypted_api_key")));
    }

    record ChatSettings(String baseUrl, String protocol, String model, String encryptedApiKey) { }

    GenerationSettings generationSettings() {
        return jdbc.queryForObject("select provider, base_url, model, allowed_models_json::text, encrypted_api_key from ai_studio_admin_settings where id = 1",
                (rs, row) -> new GenerationSettings(rs.getString("provider"), rs.getString("base_url"), rs.getString("model"), readStrings(rs.getString("allowed_models_json")), rs.getString("encrypted_api_key")));
    }

    record GenerationSettings(String provider, String baseUrl, String model, List<String> allowedModels, String encryptedApiKey) { }

    public int generationCreditCost() {
        return jdbc.queryForObject("select generation_credit_cost from ai_studio_admin_settings where id = 1", Integer.class);
    }

    public GenerationLimits generationLimits() {
        return jdbc.queryForObject("select daily_generation_limit, concurrent_generation_limit from ai_studio_admin_settings where id = 1",
                (rs, row) -> new GenerationLimits(rs.getInt(1), rs.getInt(2)));
    }

    @Transactional
    public GenerationLimits updateGenerationLimits(UUID actorId, int dailyLimit, int concurrentLimit) {
        jdbc.update("update ai_studio_admin_settings set daily_generation_limit = ?, concurrent_generation_limit = ?, updated_at = now(), updated_by = ? where id = 1",
                dailyLimit, concurrentLimit, actorId);
        audit.record(actorId, "AI_STUDIO_GENERATION_LIMITS_UPDATE", "AI_STUDIO_SETTINGS", null,
                "设置 AI 创作每日生成上限 " + dailyLimit + " 次，并发上限 " + concurrentLimit + " 个");
        return new GenerationLimits(dailyLimit, concurrentLimit);
    }

    @Transactional
    public CreditCost updateCreditCost(UUID actorId, int cost) {
        jdbc.update("update ai_studio_admin_settings set generation_credit_cost = ?, updated_at = now(), updated_by = ? where id = 1",
                cost, actorId);
        audit.record(actorId, "AI_STUDIO_CREDIT_COST_UPDATE", "AI_STUDIO_SETTINGS", null,
                "设置 AI 创作每次生成消耗 " + java.math.BigDecimal.valueOf(cost, 2).stripTrailingZeros().toPlainString() + " 积分");
        return new CreditCost(cost);
    }

    public PublicModels publicModels() {
        var settings = jdbc.queryForObject("select model, allowed_models_json::text, generation_credit_cost from ai_studio_admin_settings where id=1",
                (rs, row) -> new PublicModelsRow(rs.getString("model"), readStrings(rs.getString("allowed_models_json")), rs.getInt("generation_credit_cost")));
        List<String> models = settings.allowedModels().isEmpty() && !settings.model().isBlank()
                ? List.of(settings.model()) : settings.allowedModels();
        String defaultModel = models.contains(settings.model()) ? settings.model() : models.stream().findFirst().orElse("");
        return new PublicModels(models, defaultModel, settings.generationCreditCost());
    }

    private record PublicModelsRow(String model, List<String> allowedModels, int generationCreditCost) { }

    public List<PublicTemplate> templates() {
        JsonNode list = jdbc.queryForObject("select templates_json from ai_studio_admin_settings where id = 1", (rs, row) -> readJson(rs.getString(1)));
        return mapper.convertValue(list, mapper.getTypeFactory().constructCollectionType(List.class, PublicTemplate.class));
    }

    @Transactional
    public List<PublicTemplate> updateTemplates(UUID actorId, JsonNode templates) {
        validateTemplates(templates);
        jdbc.update("update ai_studio_admin_settings set templates_json=?::jsonb, updated_at=now(), updated_by=? where id=1",
                templates.toString(), actorId);
        audit.record(actorId, "AI_STUDIO_TEMPLATES_UPDATE", "AI_STUDIO_SETTINGS", null, "更新 AI 对话创作台提示词模板");
        return templates();
    }

    public List<ModelOption> readModels(ReadModelsRequest request) {
        String baseUrl = required(request.baseUrl(), 1000, "请填写服务地址").replaceAll("/+$", "");
        if (!baseUrl.matches("https?://[^\\s]+")) throw invalid("服务地址必须是 http:// 或 https:// 地址");
        String key = request.apiKey() == null ? "" : request.apiKey().trim();
        if (key.regionMatches(true, 0, "Bearer ", 0, 7)) key = key.substring(7).trim();
        if (key.isBlank()) {
            String encrypted = jdbc.queryForObject("select encrypted_api_key from ai_studio_admin_settings where id = 1", String.class);
            if (encrypted == null || encrypted.isBlank()) throw invalid("请先输入或保存 API Key");
            key = decrypt(encrypted);
        }
        RestClient client = RestClient.builder().build();
        String root = baseUrl.replaceAll("/+$", "").replaceFirst("/models$", "").replaceFirst("/v[0-9]+$", "");
        List<String> endpoints = new java.util.ArrayList<>();
        String originalModels = baseUrl.endsWith("/models") ? baseUrl : "";
        if (!originalModels.isBlank()) endpoints.add(originalModels);
        endpoints.add(root + "/models");
        endpoints.add(root + "/v1/models");
        endpoints = endpoints.stream().distinct().toList();
        Exception last = null;
        String providerMessage = "";
        for (String endpoint : endpoints) {
            for (String authHeader : List.of("Authorization", "x-api-key")) {
                try {
                    var requestBuilder = client.get().uri(endpoint);
                    JsonNode response = ("Authorization".equals(authHeader)
                            ? requestBuilder.header("Authorization", "Bearer " + key)
                            : requestBuilder.header("x-api-key", key)).retrieve().body(JsonNode.class);
                    JsonNode data = response == null ? null : response.path("data");
                    if (data == null || !data.isArray()) data = response == null ? null : response.path("models");
                    if (data != null && data.isArray()) {
                        List<ModelOption> models = new java.util.ArrayList<>();
                        for (JsonNode item : data) {
                            String id = item.path("id").asText("");
                            if (id.isBlank()) id = item.path("name").asText("");
                            if (!id.isBlank()) models.add(new ModelOption(id));
                        }
                        return models;
                    }
                    last = new IllegalStateException("Unsupported models response");
                } catch (RestClientResponseException exception) {
                    last = exception;
                    try {
                        JsonNode body = mapper.readTree(exception.getResponseBodyAsString());
                        String message = body == null ? "" : body.path("message").asText("");
                        if (message.isBlank() && body != null) message = body.path("error").path("message").asText("");
                        if (message.isBlank() && body != null) message = body.path("detail").asText("");
                        providerMessage = "（HTTP " + exception.getStatusCode().value()
                                + (message.isBlank() ? "" : "：" + message) + "）";
                    } catch (Exception ignored) { }
                } catch (Exception exception) {
                    last = exception;
                    Throwable cause = exception.getCause() == null ? exception : exception.getCause();
                    String detail = cause.getMessage();
                    providerMessage = "（连接失败：" + (detail == null || detail.isBlank() ? cause.getClass().getSimpleName() : detail) + "）";
                }
            }
        }
        throw new BusinessApiException(HttpStatus.BAD_GATEWAY, "AI_MODEL_LIST_ERROR", "读取模型列表失败，请检查 API Key 和接口地址" + providerMessage);
    }

    @Transactional
    public AdminSettings update(UUID actorId, UpdateSettings request) {
        String provider = required(request.provider(), 80, "请选择模型服务商");
        String baseUrl = required(request.baseUrl(), 1000, "请填写服务地址");
        String model = required(request.model(), 200, "请填写模型名称");
        String chatProtocol = request.chatProtocol() == null || request.chatProtocol().isBlank() ? "UNCONFIGURED" : request.chatProtocol().trim();
        if (!Set.of("UNCONFIGURED", "OPENAI_CHAT_COMPLETIONS", "ANTHROPIC_MESSAGES", "OPENAI_RESPONSES").contains(chatProtocol)) {
            throw invalid("不支持的对话协议");
        }
        String chatModel = request.chatModel() == null ? "" : request.chatModel().trim();
        if (chatModel.length() > 200) throw invalid("对话模型名称不能超过 200 个字符");
        if (!baseUrl.matches("https?://[^\\s]+")) throw invalid("服务地址必须是 http:// 或 https:// 地址");
        List<String> allowedModels = request.allowedModels() == null ? List.of(model) : request.allowedModels().stream()
                .filter(value -> value != null && !value.isBlank()).map(String::trim).distinct().collect(Collectors.toList());
        if (allowedModels.isEmpty()) allowedModels = List.of(model);
        if (!allowedModels.contains(model)) throw invalid("默认模型必须在用户可用模型中");
        JsonNode templates = request.templates();
        validateTemplates(templates);
        String key = request.apiKey() == null ? "" : request.apiKey().trim();
        if (key.length() > 4096) throw invalid("API Key 长度超出限制");
        String encrypted = null;
        if (!request.clearApiKey()) {
            encrypted = key.isBlank() ? jdbc.queryForObject("select encrypted_api_key from ai_studio_admin_settings where id = 1", String.class) : encrypt(key);
        }
        String chatKey = request.chatApiKey() == null ? "" : request.chatApiKey().trim();
        String encryptedChat = request.clearChatApiKey() ? null : chatKey.isBlank()
                ? jdbc.queryForObject("select encrypted_chat_api_key from ai_studio_admin_settings where id = 1", String.class)
                : encrypt(chatKey);
        jdbc.update("update ai_studio_admin_settings set provider=?, base_url=?, model=?, allowed_models_json=?::jsonb, chat_protocol=?, chat_model=?, encrypted_api_key=?, encrypted_chat_api_key=?, templates_json=?::jsonb, updated_at=now(), updated_by=? where id=1",
                provider, baseUrl.replaceAll("/+$", ""), model, mapper.valueToTree(allowedModels).toString(), chatProtocol, chatModel, encrypted, encryptedChat, templates.toString(), actorId);
        audit.record(actorId, "AI_STUDIO_CONFIG_UPDATE", "AI_STUDIO_SETTINGS", null, "更新 AI 对话创作台模型与提示词配置");
        return settings();
    }

    @Transactional
    public UploadedImage upload(UUID actorId, MultipartFile file) {
        var image = storeReferenceImage(file);
        audit.record(actorId, "AI_STUDIO_REFERENCE_UPLOAD", "AI_STUDIO_ASSET", image.id(), "上传 AI 创作参考图片");
        return image;
    }

    @Transactional
    public UploadedImage uploadPersonal(MultipartFile file) {
        return storeReferenceImage(file);
    }

    private UploadedImage storeReferenceImage(MultipartFile file) {
        if (file == null || file.isEmpty() || file.getSize() > 10 * 1024 * 1024) throw invalid("图片不能为空且不能超过 10 MB");
        String name = Path.of(file.getOriginalFilename() == null ? "reference" : file.getOriginalFilename()).getFileName().toString();
        String ext = name.contains(".") ? name.substring(name.lastIndexOf('.') + 1).toLowerCase() : "";
        String media = file.getContentType() == null ? "" : file.getContentType().toLowerCase();
        if (!Set.of("jpg", "jpeg", "png", "webp").contains(ext) || !IMAGE_TYPES.contains(media)) throw invalid("参考图仅支持 JPG、PNG 或 WEBP");
        byte[] bytes;
        try { bytes = file.getBytes(); }
        catch (java.io.IOException exception) { throw invalid("参考图片读取失败"); }
        if (!media.equals(AiStudioGenerationService.imageMediaType(bytes, ""))) throw invalid("图片内容与文件类型不符");
        UUID id = UUID.randomUUID();
        Path target = storageRoot.resolve(id.toString()).normalize();
        if (!target.startsWith(storageRoot)) throw invalid("图片路径无效");
        try { Files.createDirectories(storageRoot); Files.write(target, bytes); }
        catch (Exception exception) { throw new BusinessApiException(HttpStatus.INTERNAL_SERVER_ERROR, "FILE_STORAGE_ERROR", "参考图保存失败"); }
        jdbc.update("insert into ai_studio_template_assets(id,file_name,object_key,media_type) values (?,?,?,?)", id, name, "ai-studio/" + id, media);
        return new UploadedImage(id, name, "/api/v1/ai-studio/templates/images/" + id);
    }

    public StoredImage image(UUID id) {
        StoredImage result = jdbc.query("select file_name,object_key,media_type from ai_studio_template_assets where id=?",
                rs -> rs.next() ? new StoredImage(rs.getString(1), rs.getString(2), rs.getString(3)) : null, id);
        if (result == null) throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "参考图片不存在");
        Path path = Path.of(storageRoot.getParent().toString()).resolve(result.objectKey()).normalize();
        if (!path.startsWith(storageRoot.getParent()) || !Files.isRegularFile(path)) throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "参考图片不存在");
        String mediaType = result.mediaType();
        if (path.startsWith(storageRoot.resolve("results"))) {
            try (var input = Files.newInputStream(path)) {
                mediaType = AiStudioGenerationService.imageMediaType(input.readNBytes(12), mediaType);
            } catch (java.io.IOException exception) {
                throw new BusinessApiException(HttpStatus.NOT_FOUND, "NOT_FOUND", "参考图片无法读取");
            }
        }
        return new StoredImage(result.fileName(), result.objectKey(), mediaType, new FileSystemResource(path));
    }

    String storeGeneratedImage(byte[] bytes, String mediaType) {
        if (bytes == null || bytes.length == 0 || bytes.length > 10 * 1024 * 1024) {
            throw invalid("模型返回的图片为空或超过 10 MB");
        }
        String normalizedMediaType = mediaType == null ? "" : mediaType.toLowerCase();
        if (!IMAGE_TYPES.contains(normalizedMediaType)) throw invalid("模型返回了不支持的图片格式");
        UUID id = UUID.randomUUID();
        String extension = switch (normalizedMediaType) {
            case "image/jpeg" -> ".jpg";
            case "image/webp" -> ".webp";
            default -> ".png";
        };
        Path directory = storageRoot.resolve("results");
        Path target = directory.resolve(id + extension).normalize();
        if (!target.startsWith(directory)) throw invalid("图片路径无效");
        try {
            Files.createDirectories(directory);
            Files.write(target, bytes);
        } catch (Exception exception) {
            throw new BusinessApiException(HttpStatus.INTERNAL_SERVER_ERROR, "FILE_STORAGE_ERROR", "生成图片保存失败");
        }
        try {
            String objectKey = "ai-studio/results/" + id + extension;
            jdbc.update("insert into ai_studio_template_assets(id,file_name,object_key,media_type) values (?,?,?,?)",
                    id, "ai-result" + extension, objectKey, normalizedMediaType);
            return "/api/v1/ai-studio/templates/images/" + id;
        } catch (RuntimeException exception) {
            try { Files.deleteIfExists(target); } catch (Exception ignored) { }
            throw exception;
        }
    }

    private void validateTemplates(JsonNode list) {
        if (list == null || !list.isArray() || list.size() > 100) throw invalid("提示词模板最多配置 100 个");
        for (JsonNode item : list) {
            if (!item.isObject() || item.path("id").asText().isBlank() || item.path("name").asText().isBlank() || item.path("category").asText().isBlank() || item.path("prompt").asText().isBlank()) throw invalid("每个模板都需要名称、分类和提示词");
            if (item.path("name").asText().length() > 80 || item.path("category").asText().length() > 60 || item.path("prompt").asText().length() > 12000 || item.path("preview").asText().length() > 500) throw invalid("模板字段长度超出限制");
        }
    }
    private JsonNode readJson(String value) { try { return mapper.readTree(value); } catch (Exception e) { throw new IllegalStateException("AI studio settings are invalid", e); } }
    private List<String> readStrings(String value) {
        try { return mapper.convertValue(mapper.readTree(value), mapper.getTypeFactory().constructCollectionType(List.class, String.class)); }
        catch (Exception exception) { throw new IllegalStateException("AI studio model settings are invalid", exception); }
    }
    private String encrypt(String plain) {
        try {
            if (encryptionSecret == null || encryptionSecret.length() < 32) throw new IllegalStateException("APP_AI_STUDIO_ENCRYPTION_KEY must be at least 32 characters");
            byte[] nonce = new byte[12]; new SecureRandom().nextBytes(nonce);
            byte[] key = MessageDigest.getInstance("SHA-256").digest(encryptionSecret.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding"); cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
            byte[] encrypted = cipher.doFinal(plain.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            byte[] result = new byte[nonce.length + encrypted.length]; System.arraycopy(nonce,0,result,0,nonce.length); System.arraycopy(encrypted,0,result,nonce.length,encrypted.length);
            return Base64.getEncoder().encodeToString(result);
        } catch (BusinessApiException e) { throw e; } catch (Exception e) { throw new IllegalStateException("AI Studio key encryption is not configured", e); }
    }
    private String decrypt(String value) {
        try {
            if (encryptionSecret == null || encryptionSecret.length() < 32) throw new IllegalStateException("Encryption key is not configured");
            byte[] packed = Base64.getDecoder().decode(value);
            byte[] nonce = java.util.Arrays.copyOfRange(packed, 0, 12);
            byte[] encrypted = java.util.Arrays.copyOfRange(packed, 12, packed.length);
            byte[] key = MessageDigest.getInstance("SHA-256").digest(encryptionSecret.getBytes(java.nio.charset.StandardCharsets.UTF_8));
            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            cipher.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
            return new String(cipher.doFinal(encrypted), java.nio.charset.StandardCharsets.UTF_8);
        } catch (Exception exception) { throw new IllegalStateException("AI Studio key decryption failed", exception); }
    }
    String decryptKey(String encrypted) { return decrypt(encrypted); }
    private static String required(String value, int max, String message) { if (value == null || value.isBlank() || value.trim().length() > max) throw invalid(message); return value.trim(); }
    private static BusinessApiException invalid(String message) { return new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST", message); }

    public record StoredImage(String fileName, String objectKey, String mediaType, Resource resource) { public StoredImage(String n,String k,String t){this(n,k,t,null);} }
}
