package com.decoration.design;

import com.decoration.design.AiStudioAdminController.GenerateRequest;
import com.decoration.design.AiStudioAdminService.GenerationSettings;
import com.decoration.design.AiStudioAdminService.StoredImage;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.Base64;
import java.util.List;
import java.util.UUID;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.not;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.http.HttpMethod.POST;

class AiStudioGenerationServiceTest {
    private static final String ENCRYPTION_SECRET = "test-ai-studio-encryption-key-32-bytes";
    private static final UUID IMAGE_ID = UUID.fromString("27a0f57b-f41c-4427-95c1-8a329a76e7b4");

    @Test
    void detectsTheActualReturnedImageFormat() {
        assertEquals("image/png", AiStudioGenerationService.imageMediaType(
                new byte[] { (byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10 }, "image/jpeg"));
        assertEquals("image/jpeg", AiStudioGenerationService.imageMediaType(
                new byte[] { (byte) 0xff, (byte) 0xd8, (byte) 0xff }, "image/png"));
        assertEquals("image/webp", AiStudioGenerationService.imageMediaType(
                new byte[] { 'R', 'I', 'F', 'F', 1, 0, 0, 0, 'W', 'E', 'B', 'P' }, "image/png"));
        assertEquals("image/png", AiStudioGenerationService.imageMediaType(new byte[] { 1, 2, 3 }, "image/png"));
    }

    @Test
    void grokReferenceImageUsesJsonEditContract() throws Exception {
        var admin = mock(AiStudioAdminService.class);
        when(admin.generationSettings()).thenReturn(new GenerationSettings(
                "openai-compatible",
                "https://relay.example/v1/models",
                "grok-imagine-image-2.0",
                List.of("grok-imagine-image-2.0"),
                encrypt("test-api-key")));
        when(admin.image(IMAGE_ID)).thenReturn(new StoredImage(
                "reference.png", "reference.png", "image/png", new ByteArrayResource(new byte[] { 1, 2, 3 })));
        when(admin.storeGeneratedImage(any(byte[].class), eq("image/png")))
                .thenReturn("/api/v1/ai-studio/templates/images/4e4d5d9a-9d56-4a0f-a45c-685a2d2945e7");

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://relay.example/v1/images/edits"))
                .andExpect(method(POST))
                .andExpect(header("Authorization", "Bearer test-api-key"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().json("""
                        {
                          "model": "grok-imagine-image-2.0",
                          "prompt": "以参考图为依据，只执行下方明确要求的修改或转换。若明确要求俯视图、轴测图、改变机位或输出多联图，按要求改变表现视角或构图，并保留未要求改动的空间结构与左右关系。其他情况下，保持原图机位、方向、透视和画幅。保持未要求改动的墙体、门窗、地面与物件的位置、朝向、尺寸比例、数量及相对距离，禁止无故镜像或翻转。以参考图的色温、白平衡、整体冷暖色调、曝光和环境光为基准，保留未修改区域的原始材质颜色与光影。新增物件须融入原图光线。仅在用户明确要求时，按指定范围调整色调、白平衡或照明，避免把局部修改扩展为全图调色。\\n\\n用户修改要求：\\n明亮的现代客厅",
                          "n": 2,
                          "resolution": "2k",
                          "response_format": "b64_json",
                          "aspect_ratio": "16:9",
                          "image": {
                            "type": "image_url",
                            "url": "data:image/png;base64,AQID"
                          }
                        }
                        """))
                .andRespond(withSuccess("{\"data\":[{\"b64_json\":\"aGVsbG8=\"}]}", MediaType.APPLICATION_JSON));

        var service = new AiStudioGenerationService(admin, new ObjectMapper(), ENCRYPTION_SECRET, builder);
        var response = service.generate(new GenerateRequest(
                "明亮的现代客厅", "16:9", 2, "2k", false,
                "/api/v1/ai-studio/templates/images/" + IMAGE_ID, "grok-imagine-image-2.0"));

        assertEquals(1, response.images().size());
        assertEquals("/api/v1/ai-studio/templates/images/4e4d5d9a-9d56-4a0f-a45c-685a2d2945e7", response.images().getFirst().imageUrl());
        server.verify();
    }

    @Test
    void studioPreviewBytesUseMultipartEditInsteadOfTextGeneration() throws Exception {
        var admin = mock(AiStudioAdminService.class);
        when(admin.generationSettings()).thenReturn(new GenerationSettings(
                "openai-compatible", "https://relay.example/v1", "gpt-image-2.5", List.of("gpt-image-2.5"), encrypt("test-api-key")));
        when(admin.storeGeneratedImage(any(byte[].class), eq("image/png"))).thenReturn("/stored-result");

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://relay.example/v1/images/edits"))
                .andExpect(method(POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.MULTIPART_FORM_DATA))
                .andExpect(content().string(allOf(
                        containsString("name=\"image\"; filename=\"reference.webp\""),
                        containsString("Content-Type: image/webp"),
                        containsString("RIFF"),
                        containsString("name=\"size\""),
                        containsString("\r\nauto\r\n"),
                        not(containsString("name=\"response_format\"")),
                        containsString("以参考图的色温、白平衡、整体冷暖色调"),
                        containsString("只移除杂物，保持拍摄机位"),
                        containsString("gpt-image-2.5"))))
                .andRespond(withSuccess("{\"data\":[{\"b64_json\":\"AQID\"}]}", MediaType.APPLICATION_JSON));
        var service = new AiStudioGenerationService(admin, new ObjectMapper(), ENCRYPTION_SECRET, builder);

        var response = service.generate(new GenerateRequest(
                "只移除杂物，保持拍摄机位", "自动", 1, "1k", false,
                "data:image/webp;base64,UklGRgQAAABXRUJQ", "gpt-image-2.5"));
        assertEquals("/stored-result", response.images().getFirst().imageUrl());
        server.verify();

        var error = assertThrows(com.decoration.shared.api.BusinessApiException.class, () -> service.generate(new GenerateRequest(
                "保持拍摄机位", "自动", 1, "1k", false,
                "/src/features/aiStudio/media/scene-renovation.webp", "gpt-image-2.5")));
        assertEquals("无法识别参考图片，请重新选择模板或图片", error.getMessage());
    }

    @Test
    void downloadsTemporaryProviderImageUrlsIntoPermanentStudioAssets() throws Exception {
        var admin = mock(AiStudioAdminService.class);
        when(admin.generationSettings()).thenReturn(new GenerationSettings(
                "openai-compatible", "https://relay.example/v1", "image-model", List.of("image-model"), encrypt("test-api-key")));
        when(admin.storeGeneratedImage(any(byte[].class), eq("image/png")))
                .thenReturn("/api/v1/ai-studio/templates/images/4e4d5d9a-9d56-4a0f-a45c-685a2d2945e7");

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://relay.example/v1/images/generations"))
                .andExpect(method(POST))
                .andRespond(withSuccess("{\"data\":[{\"url\":\"https://1.1.1.1/generated.png\"}]}", MediaType.APPLICATION_JSON));
        server.expect(requestTo("https://1.1.1.1/generated.png"))
                .andExpect(method(org.springframework.http.HttpMethod.GET))
                .andRespond(withSuccess(new byte[] { 1, 2, 3 }, MediaType.IMAGE_PNG));

        var service = new AiStudioGenerationService(admin, new ObjectMapper(), ENCRYPTION_SECRET, builder);
        var response = service.generate(new GenerateRequest("现代客厅", "1:1", 1, "1k", false, null, "image-model"));

        assertEquals("/api/v1/ai-studio/templates/images/4e4d5d9a-9d56-4a0f-a45c-685a2d2945e7", response.images().getFirst().imageUrl());
        server.verify();
    }

    @Test
    void codex2ApiEditRequestsBase64AndUsesItWhenTheResponseAlsoContainsAUrl() throws Exception {
        var admin = mock(AiStudioAdminService.class);
        when(admin.generationSettings()).thenReturn(new GenerationSettings(
                "openai-compatible", "https://www.codex2api.com/v1/models", "gpt-image-2.5", List.of("gpt-image-2.5"), encrypt("test-api-key")));
        when(admin.storeGeneratedImage(eq(new byte[] { 1, 2, 3 }), eq("image/png"))).thenReturn("/stored-result");

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://www.codex2api.com/v1/images/edits"))
                .andExpect(method(POST))
                .andExpect(content().string(allOf(
                        containsString("name=\"response_format\""),
                        containsString("\r\nb64_json\r\n"),
                        containsString("name=\"image\"; filename=\"reference.webp\""))))
                .andRespond(withSuccess("""
                        {"data":[{"url":"https://images.example/result.png","b64_json":"AQID"}]}
                        """, MediaType.APPLICATION_JSON));

        var service = new AiStudioGenerationService(admin, new ObjectMapper(), ENCRYPTION_SECRET, builder);
        var response = service.generate(new GenerateRequest("把蓝色方块换成红色", "自动", 1, "1k", false,
                "data:image/webp;base64,UklGRgQAAABXRUJQ", "gpt-image-2.5"));

        assertEquals("/stored-result", response.images().getFirst().imageUrl());
        server.verify();
    }

    @Test
    void reportsWhenProviderReturnsOnlyANonHttpsImageUrl() throws Exception {
        var admin = mock(AiStudioAdminService.class);
        when(admin.generationSettings()).thenReturn(new GenerationSettings(
                "openai-compatible", "https://relay.example/v1", "gpt-image-2.5", List.of("gpt-image-2.5"), encrypt("test-api-key")));

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://relay.example/v1/images/generations"))
                .andExpect(method(POST))
                .andRespond(withSuccess("{\"data\":[{\"url\":\"http://images.example/result.png\"}]}", MediaType.APPLICATION_JSON));

        var service = new AiStudioGenerationService(admin, new ObjectMapper(), ENCRYPTION_SECRET, builder);
        var error = assertThrows(com.decoration.shared.api.BusinessApiException.class, () -> service.generate(
                new GenerateRequest("现代客厅", "1:1", 1, "1k", false, null, "gpt-image-2.5")));

        assertEquals("模型返回的图片地址不是 HTTPS，且没有可用的 Base64 图片数据", error.getMessage());
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(ints = {504, 524})
    void reportsUpstreamEditTimeOutWithoutRepeatingTheRequest(int status) throws Exception {
        var admin = mock(AiStudioAdminService.class);
        when(admin.generationSettings()).thenReturn(new GenerationSettings(
                "openai-compatible", "https://www.codex2api.com/v1", "gpt-image-2.5",
                List.of("gpt-image-2.5"), encrypt("test-api-key")));

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://www.codex2api.com/v1/images/edits"))
                .andExpect(method(POST))
                .andRespond(withStatus(HttpStatusCode.valueOf(status))
                        .contentType(MediaType.TEXT_HTML).body("<html>Gateway timed out</html>"));
        var service = new AiStudioGenerationService(admin, new ObjectMapper(), ENCRYPTION_SECRET, builder);

        var error = assertThrows(com.decoration.shared.api.BusinessApiException.class, () -> service.generate(
                new GenerateRequest("改成红色", "自动", 1, "1k", false,
                        "data:image/webp;base64,UklGRgQAAABXRUJQ", "gpt-image-2.5")));

        assertEquals(HttpStatus.GATEWAY_TIMEOUT, error.status());
        assertEquals("AI_PROVIDER_TIMEOUT", error.code());
        assertEquals("图片模型服务响应超时（上游 HTTP " + status + "）。请稍后点击「重试生成」。", error.getMessage());
        server.verify();
    }

    private static String encrypt(String value) throws Exception {
        byte[] nonce = new byte[12];
        byte[] key = MessageDigest.getInstance("SHA-256").digest(ENCRYPTION_SECRET.getBytes(StandardCharsets.UTF_8));
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        byte[] encrypted = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
        byte[] packed = new byte[nonce.length + encrypted.length];
        System.arraycopy(nonce, 0, packed, 0, nonce.length);
        System.arraycopy(encrypted, 0, packed, nonce.length, encrypted.length);
        return Base64.getEncoder().encodeToString(packed);
    }
}
