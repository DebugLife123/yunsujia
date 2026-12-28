package com.decoration.design;

import com.decoration.design.AiStudioAdminService.ChatSettings;
import com.decoration.design.AiStudioAdminService.StoredImage;
import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.Resource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import javax.imageio.ImageIO;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.stream.Stream;

import static com.decoration.design.AiStudioChatController.*;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.http.HttpMethod.POST;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class AiStudioChatServiceTest {
    private static final UUID UPLOADED_ID = UUID.fromString("27a0f57b-f41c-4427-95c1-8a329a76e7b4");
    private static final UUID GENERATED_ID = UUID.fromString("4e4d5d9a-9d56-4a0f-a45c-685a2d2945e7");
    private static final String PREFIX = "/api/v1/ai-studio/templates/images/";
    private static final byte[] PNG = imageBytes("png");
    private static final byte[] JPEG = imageBytes("jpg");
    private static final byte[] WEBP = Base64.getDecoder().decode("UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJaQAA3AA/v89WAAAAA==");
    private static final DesignBrief BRIEF = new DesignBrief("客厅", "原木", "明亮", "保留窗户");
    private final ObjectMapper mapper = new ObjectMapper();
    private AiStudioAdminService admin;
    private RestClient.Builder builder;
    private MockRestServiceServer server;

    enum Protocol {
        OPENAI_CHAT_COMPLETIONS("chat/completions", "{\"choices\":[{\"message\":{\"content\":\"  设计建议  \"}}]}"),
        ANTHROPIC_MESSAGES("messages", "{\"content\":[{\"type\":\"text\",\"text\":\"  设计建议  \"}]}"),
        OPENAI_RESPONSES("responses", "{\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":\"  设计建议  \"}]}]}");
        final String path;
        final String response;
        Protocol(String path, String response) { this.path = path; this.response = response; }
    }

    @BeforeEach
    void setup() {
        admin = mock(AiStudioAdminService.class);
        when(admin.decryptKey("encrypted-test-key")).thenReturn("test-api-key");
        builder = RestClient.builder();
        server = MockRestServiceServer.bindTo(builder).build();
    }

    @ParameterizedTest
    @EnumSource(Protocol.class)
    void sendsCompleteOrderedMultiturnHistoryWithUploadedDataAndGeneratedImages(Protocol protocol) {
        stored(UPLOADED_ID, "image/png", PNG, false);
        stored(GENERATED_ID, "image/webp", WEBP, true);
        var history = List.of(
                new ChatMessage("user", "先聊客厅", null),
                new ChatMessage("assistant", "需要保留哪些元素？", null),
                new ChatMessage("user", "这是原始空间", PREFIX + UPLOADED_ID),
                new ChatMessage("assistant", "我会保留窗户", null),
                new ChatMessage("user", "这是风格参考", data("image/jpeg", JPEG)),
                new ChatMessage("assistant", "可用原木和暖白色", null),
                new ChatMessage("user", "请对比当前效果图", PREFIX + GENERATED_ID));
        var resolved = new ArrayList<>(history);
        resolved.set(2, new ChatMessage("user", history.get(2).content(), data("image/png", PNG)));
        resolved.set(6, new ChatMessage("user", history.get(6).content(), data("image/webp", WEBP)));
        var service = service(protocol);
        expectReply(protocol, body -> assertHistory(protocol, body, resolved));

        assertEquals("设计建议", service.chat(new ChatRequest(history, BRIEF)).reply());
        verify(admin).image(UPLOADED_ID);
        verify(admin).image(GENERATED_ID);
        server.verify();
    }

    @ParameterizedTest
    @EnumSource(Protocol.class)
    void remainsCompatibleWithTextOnlyConversations(Protocol protocol) {
        var history = List.of(new ChatMessage("user", "设计客厅", null),
                new ChatMessage("assistant", "更喜欢什么风格？", null),
                new ChatMessage("user", "现代原木风", null));
        var service = service(protocol);
        expectReply(protocol, body -> assertHistory(protocol, body, history));
        assertEquals("设计建议", service.chat(new ChatRequest(history, BRIEF)).reply());
        verify(admin, never()).image(any());
        server.verify();
    }

    @ParameterizedTest
    @EnumSource(Protocol.class)
    void preservesAllThirtyMessagesWithoutChangingRolesOrOrder(Protocol protocol) {
        List<ChatMessage> history = new ArrayList<>();
        for (int index = 0; index < 30; index++) {
            history.add(new ChatMessage(index % 2 == 0 ? "assistant" : "user", "第 " + index + " 条", null));
        }
        var service = service(protocol);
        expectReply(protocol, body -> assertHistory(protocol, body, history));
        service.chat(new ChatRequest(history, BRIEF));
        server.verify();
    }

    @ParameterizedTest
    @EnumSource(Protocol.class)
    void missingHistoryImageAbortsBeforeCredentialsOrAnyModelCall(Protocol protocol) {
        when(admin.image(UPLOADED_ID)).thenThrow(new BusinessApiException(HttpStatus.NOT_FOUND, "INTERNAL_ASSET",
                "secret C:\\private\\assets SELECT * FROM assets", "private-metadata"));
        var history = List.of(new ChatMessage("user", "旧图", PREFIX + UPLOADED_ID),
                new ChatMessage("assistant", "旧图建议", null),
                new ChatMessage("user", "当前有效图也不能触发降级", data("image/png", PNG)));
        var error = assertThrows(BusinessApiException.class, () -> service(protocol).chat(new ChatRequest(history, BRIEF)));
        assertImageFailure(error);
        assertEquals("参考图片不存在或无法读取，请重新上传图片", error.getMessage());
        assertNoProviderCall();
    }

    @ParameterizedTest
    @MethodSource("invalidImages")
    void rejectsInvalidOrUntrustedImageInputsWithoutDownloadingOrCallingModel(String image) {
        var error = assertThrows(BusinessApiException.class,
                () -> service(Protocol.OPENAI_CHAT_COMPLETIONS).chat(request(image)));
        assertImageFailure(error);
        verify(admin, never()).image(any());
        assertNoProviderCall();
    }

    static Stream<String> invalidImages() {
        String path = PREFIX + UPLOADED_ID;
        return Stream.of("", " \t", "data:image/png;base64,", "data:image/png;base64,A",
                "data:image/png;base64,AAAA", "data:image/png;base64,!!!!", "data:image/png;base64,AA=A",
                "data:image/png;base64,A===", "data:image/png;base64,AA-_", "data:image/png;base64,====",
                "data:image/png;base64," + Base64.getEncoder().encodeToString(PNG) + "\n",
                "data:image/png;charset=utf-8;base64,AAAA", "data:image/gif;base64,R0lGODlh",
                "data:image/svg+xml;base64,PHN2Zz4=", "data:image/jpg;base64,/9j/",
                data("image/jpeg", PNG), data("image/png", JPEG),
                "https://untrusted.example/image.png", "https://relay.example" + path, "//relay.example" + path,
                "http://127.0.0.1/private", "file:///C:/private/image.png", "blob:https://app.example/image",
                path + "?token=private", path + "#fragment", path + "/", path + "\n",
                " " + path, path + "/../secret", PREFIX + "1-1-1-1-1", PREFIX + "%2e%2e", PREFIX + "not-a-uuid",
                "/api/v1/ai-studio/templates/images/../" + UPLOADED_ID,
                "/src/features/aiStudio/media/builtin.webp");
    }

    @Test
    void sanitizesUnreadableResourceErrorsAndClosesTheStream() throws Exception {
        Resource resource = mock(Resource.class);
        var input = mock(java.io.InputStream.class);
        when(resource.getInputStream()).thenReturn(input);
        when(input.readNBytes(anyInt())).thenThrow(new IOException("C:\\private\\assets password=secret"));
        when(admin.image(UPLOADED_ID)).thenReturn(new StoredImage("private.png", "private/object", "image/png", resource));
        var error = assertThrows(BusinessApiException.class,
                () -> service(Protocol.OPENAI_CHAT_COMPLETIONS).chat(request(PREFIX + UPLOADED_ID)));
        assertImageFailure(error);
        assertEquals("参考图片不存在或无法读取，请重新上传图片", error.getMessage());
        verify(input).close();
        assertNoProviderCall();
    }

    @Test
    void sanitizesUnexpectedStorageFailures() {
        when(admin.image(UPLOADED_ID)).thenThrow(new IllegalStateException("SQL credentials=secret path=/private"));
        var error = assertThrows(BusinessApiException.class,
                () -> service(Protocol.OPENAI_CHAT_COMPLETIONS).chat(request(PREFIX + UPLOADED_ID)));
        assertImageFailure(error);
        assertEquals("参考图片不存在或无法读取，请重新上传图片", error.getMessage());
        assertNoProviderCall();
    }

    @ParameterizedTest
    @ValueSource(strings = {"empty", "mismatch", "unsupported", "missing-media", "invalid-content", "missing-resource"})
    void validatesStoredImageBytesAsWellAsTheirDeclaredType(String kind) {
        byte[] bytes = "empty".equals(kind) ? new byte[0] : "invalid-content".equals(kind) ? new byte[] {1, 2, 3} : PNG;
        String media = switch (kind) { case "mismatch" -> "image/jpeg"; case "unsupported" -> "image/gif";
            case "missing-media" -> null; default -> "image/png"; };
        when(admin.image(UPLOADED_ID)).thenReturn(new StoredImage("asset", "private/object", media,
                "missing-resource".equals(kind) ? null : new ByteArrayResource(bytes)));
        var error = assertThrows(BusinessApiException.class,
                () -> service(Protocol.OPENAI_CHAT_COMPLETIONS).chat(request(PREFIX + UPLOADED_ID)));
        assertImageFailure(error);
        assertNoProviderCall();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void acceptsExactlyTenMebibytesForBothDataAndStoredImages(boolean storedImage) {
        byte[] bytes = paddedPng(AiStudioChatService.MAX_IMAGE_BYTES);
        String dataUrl = data("image/png", bytes);
        assertTrue(dataUrl.length() > 12_000_000, "A 10 MiB image must not be rejected by the old DTO string limit");
        if (storedImage) stored(UPLOADED_ID, "image/png", bytes, false);
        var service = service(Protocol.OPENAI_CHAT_COMPLETIONS);
        expectReply(Protocol.OPENAI_CHAT_COMPLETIONS, body -> assertHistory(Protocol.OPENAI_CHAT_COMPLETIONS,
                body, List.of(new ChatMessage("user", "分析参考图", dataUrl))));
        service.chat(request(storedImage ? PREFIX + UPLOADED_ID : dataUrl));
        server.verify();
    }

    @Test
    void rejectsDataImageOneByteOverTheDecodedLimitEvenWithAllowedEncodedLength() {
        String value = data("image/png", paddedPng(AiStudioChatService.MAX_IMAGE_BYTES + 1));
        assertTrue(value.length() <= AiStudioChatService.MAX_IMAGE_URL_LENGTH);
        var error = assertThrows(BusinessApiException.class, () -> service(Protocol.OPENAI_CHAT_COMPLETIONS).chat(request(value)));
        assertImageFailure(error);
        assertTrue(error.getMessage().contains("10 MB"));
        assertNoProviderCall();
    }

    @Test
    void boundsStoredImageReadsAtTenMebibytesPlusOneAndRejectsOversize() throws Exception {
        var input = spy(new ByteArrayInputStream(paddedPng(AiStudioChatService.MAX_IMAGE_BYTES + 100)));
        Resource resource = mock(Resource.class);
        when(resource.getInputStream()).thenReturn(input);
        when(admin.image(UPLOADED_ID)).thenReturn(new StoredImage("asset", "private/object", "image/png", resource));
        var error = assertThrows(BusinessApiException.class,
                () -> service(Protocol.OPENAI_CHAT_COMPLETIONS).chat(request(PREFIX + UPLOADED_ID)));
        assertImageFailure(error);
        assertTrue(error.getMessage().contains("10 MB"));
        verify(input).readNBytes(AiStudioChatService.MAX_IMAGE_BYTES + 1);
        verify(input).close();
        assertEquals(99, input.available());
        assertNoProviderCall();
    }

    @ParameterizedTest
    @EnumSource(Protocol.class)
    void allowsTheExactConfiguredAggregateBudgetAndCountsEveryRepeatedImage(Protocol protocol) {
        stored(UPLOADED_ID, "image/png", PNG, false);
        List<ChatMessage> history = budgetHistory();
        var service = service(protocol, PNG.length * 2L);
        expectReply(protocol, body -> assertHistory(protocol, body, List.of(
                new ChatMessage("user", "旧图", data("image/png", PNG)),
                new ChatMessage("assistant", "继续分析", null),
                new ChatMessage("user", "再次参考同一图", data("image/png", PNG)))));
        service.chat(new ChatRequest(history, BRIEF));
        verify(admin, times(2)).image(UPLOADED_ID);
        server.verify();
    }

    @ParameterizedTest
    @EnumSource(Protocol.class)
    void rejectsAggregateBudgetOverflowRatherThanDroppingAnyHistoryImage(Protocol protocol) {
        stored(UPLOADED_ID, "image/png", PNG, false);
        var error = assertThrows(BusinessApiException.class,
                () -> service(protocol, PNG.length * 2L - 1).chat(new ChatRequest(budgetHistory(), BRIEF)));
        assertImageFailure(error);
        assertTrue(error.getMessage().contains("总大小超过限制"));
        assertNoProviderCall();
    }

    @Test
    void aggregateBudgetAlsoCountsDataUrlsAndBoundsReadsToRemainingBudget() throws Exception {
        var input = spy(new ByteArrayInputStream(PNG));
        Resource resource = mock(Resource.class);
        when(resource.getInputStream()).thenReturn(input);
        when(admin.image(UPLOADED_ID)).thenReturn(new StoredImage("asset", "private/object", "image/png", resource));
        var history = List.of(new ChatMessage("user", "旧图", data("image/png", PNG)),
                new ChatMessage("assistant", "已分析", null), new ChatMessage("user", "新图", PREFIX + UPLOADED_ID));
        var error = assertThrows(BusinessApiException.class,
                () -> service(Protocol.OPENAI_CHAT_COMPLETIONS, PNG.length + 3).chat(new ChatRequest(history, BRIEF)));
        assertImageFailure(error);
        assertTrue(error.getMessage().contains("总大小超过限制"));
        verify(input).readNBytes(4);
        verify(input).close();
        assertNoProviderCall();
    }

    @Test
    void rejectsDataImagesWhenTheRemainingBudgetIsExhausted() {
        var history = List.of(new ChatMessage("user", "旧图", data("image/png", PNG)),
                new ChatMessage("assistant", "已分析", null), new ChatMessage("user", "新图", data("image/png", PNG)));
        var error = assertThrows(BusinessApiException.class,
                () -> service(Protocol.OPENAI_CHAT_COMPLETIONS, PNG.length).chat(new ChatRequest(history, BRIEF)));
        assertImageFailure(error);
        assertTrue(error.getMessage().contains("总大小超过限制"));
        assertNoProviderCall();
    }

    @ParameterizedTest
    @ValueSource(longs = {0, -1})
    void refusesNonpositiveBudgetConfiguration(long budget) {
        assertThrows(IllegalArgumentException.class, () -> new AiStudioChatService(admin, mapper, builder, budget));
    }

    @ParameterizedTest
    @MethodSource("invalidRequests")
    void validatesDirectServiceCallsBeforeSendingAnyHistory(ChatRequest request) {
        var error = assertThrows(BusinessApiException.class, () -> service(Protocol.OPENAI_CHAT_COMPLETIONS).chat(request));
        assertEquals(HttpStatus.BAD_REQUEST, error.status());
        assertEquals("INVALID_REQUEST", error.code());
        verify(admin, never()).image(any());
        assertNoProviderCall();
    }

    static Stream<ChatRequest> invalidRequests() {
        return Stream.of(null, new ChatRequest(null, BRIEF), new ChatRequest(List.of(), BRIEF),
                new ChatRequest(Arrays.asList((ChatMessage) null), BRIEF), new ChatRequest(List.of(new ChatMessage("user", "内容", null)), null),
                new ChatRequest(java.util.Collections.nCopies(31, new ChatMessage("user", "内容", null)), BRIEF),
                new ChatRequest(List.of(new ChatMessage("system", "指令", null)), BRIEF),
                new ChatRequest(List.of(new ChatMessage(null, "内容", null)), BRIEF),
                new ChatRequest(List.of(new ChatMessage("user", " ", null)), BRIEF),
                new ChatRequest(List.of(new ChatMessage("user", null, null)), BRIEF),
                new ChatRequest(List.of(new ChatMessage("user", "a".repeat(4001), null)), BRIEF),
                new ChatRequest(List.of(new ChatMessage("assistant", "不能以助手结束", null)), BRIEF),
                new ChatRequest(List.of(new ChatMessage("assistant", "不能携带图片", data("image/png", PNG)),
                        new ChatMessage("user", "继续", null)), BRIEF));
    }

    @Test
    void reportsProviderErrorsWithoutExposingProviderResponseOrCredentials() {
        var service = service(Protocol.OPENAI_CHAT_COMPLETIONS);
        server.expect(requestTo("https://relay.example/v1/chat/completions"))
                .andRespond(withStatus(HttpStatus.UNAUTHORIZED).body("secret upstream key and image details"));
        var error = assertThrows(BusinessApiException.class, () -> service.chat(request(null)));
        assertEquals("AI_PROVIDER_ERROR", error.code());
        assertTrue(error.getMessage().contains("401"));
        assertFalse(error.getMessage().contains("secret"));
        server.verify();
    }

    private AiStudioChatService service(Protocol protocol) {
        configure(protocol);
        return new AiStudioChatService(admin, mapper, builder);
    }

    private AiStudioChatService service(Protocol protocol, long budget) {
        configure(protocol);
        return new AiStudioChatService(admin, mapper, builder, budget);
    }

    private void configure(Protocol protocol) {
        when(admin.chatSettings()).thenReturn(new ChatSettings("https://relay.example/v1/models", protocol.name(), "vision-chat", "encrypted-test-key"));
    }

    private void stored(UUID id, String mediaType, byte[] bytes, boolean generated) {
        when(admin.image(id)).thenReturn(new StoredImage("reference", "ai-studio/" + (generated ? "results/" : "") + id,
                mediaType, new ByteArrayResource(bytes)));
    }

    private void expectReply(Protocol protocol, Consumer<JsonNode> assertion) {
        server.expect(requestTo("https://relay.example/v1/" + protocol.path)).andExpect(method(POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(request -> {
                    if (protocol == Protocol.ANTHROPIC_MESSAGES) {
                        assertEquals("test-api-key", request.getHeaders().getFirst("x-api-key"));
                        assertEquals("2023-06-01", request.getHeaders().getFirst("anthropic-version"));
                        assertNull(request.getHeaders().getFirst("Authorization"));
                    } else assertEquals("Bearer test-api-key", request.getHeaders().getFirst("Authorization"));
                    JsonNode body = mapper.readTree(((MockClientHttpRequest) request).getBodyAsBytes());
                    assertEquals("vision-chat", body.path("model").asText());
                    assertFalse(body.path("stream").asBoolean(true));
                    assertEquals(700, body.path(protocol == Protocol.OPENAI_RESPONSES ? "max_output_tokens" : "max_tokens").asInt());
                    String system = switch (protocol) {
                        case OPENAI_CHAT_COMPLETIONS -> body.path("messages").get(0).path("content").asText();
                        case ANTHROPIC_MESSAGES -> body.path("system").asText();
                        case OPENAI_RESPONSES -> body.path("instructions").asText();
                    };
                    assertTrue(system.contains("仅凭实际收到的图片"));
                    assertTrue(system.contains("空间：客厅"));
                    assertTrue(system.contains("关键要求：保留窗户"));
                    assertion.accept(body);
                }).andRespond(withSuccess(protocol.response, MediaType.APPLICATION_JSON));
    }

    private void assertHistory(Protocol protocol, JsonNode body, List<ChatMessage> expected) {
        JsonNode messages = body.path(protocol == Protocol.OPENAI_RESPONSES ? "input" : "messages");
        int offset = protocol == Protocol.OPENAI_CHAT_COMPLETIONS ? 1 : 0;
        assertEquals(expected.size() + offset, messages.size());
        if (offset == 1) assertEquals("system", messages.get(0).path("role").asText());
        for (int index = 0; index < expected.size(); index++) {
            ChatMessage message = expected.get(index);
            JsonNode item = messages.get(index + offset);
            assertEquals(message.role(), item.path("role").asText(), "Role at turn " + index);
            JsonNode content = item.path("content");
            // The Responses EasyInputMessage assistant string is a valid history message, not user input_text.
            if (message.imageUrl() == null && (protocol != Protocol.OPENAI_RESPONSES || "assistant".equals(message.role()))) {
                assertTrue(content.isTextual(), "Plain text expected for this role");
                assertEquals(message.content(), content.asText());
                continue;
            }
            assertEquals(message.imageUrl() == null ? 1 : 2, content.size());
            assertEquals(protocol == Protocol.OPENAI_RESPONSES ? "input_text" : "text", content.get(0).path("type").asText());
            assertEquals(message.content(), content.get(0).path("text").asText());
            if (message.imageUrl() == null) continue;
            JsonNode image = content.get(1);
            switch (protocol) {
                case OPENAI_CHAT_COMPLETIONS -> {
                    assertEquals("image_url", image.path("type").asText());
                    assertEquals(message.imageUrl(), image.path("image_url").path("url").asText());
                    assertEquals("high", image.path("image_url").path("detail").asText());
                }
                case ANTHROPIC_MESSAGES -> {
                    assertEquals("image", image.path("type").asText());
                    assertEquals("base64", image.path("source").path("type").asText());
                    String media = message.imageUrl().substring(5, message.imageUrl().indexOf(';'));
                    assertEquals(media, image.path("source").path("media_type").asText());
                    assertEquals(message.imageUrl().substring(message.imageUrl().indexOf(',') + 1), image.path("source").path("data").asText());
                }
                case OPENAI_RESPONSES -> {
                    assertEquals("input_image", image.path("type").asText());
                    assertEquals(message.imageUrl(), image.path("image_url").asText());
                }
            }
        }
    }

    private void assertNoProviderCall() {
        verify(admin, never()).decryptKey(any());
        // No expectations are registered: any accidental HTTP call fails immediately in this mock server.
        server.verify();
    }

    private static void assertImageFailure(BusinessApiException error) {
        assertEquals(HttpStatus.BAD_REQUEST, error.status());
        assertEquals("INVALID_REQUEST", error.code());
        assertTrue(error.getMessage().contains("参考图片"));
        assertFalse(error.getMessage().contains("private"));
        assertFalse(error.getMessage().contains("secret"));
        assertFalse(error.getMessage().contains("SQL"));
        assertNull(error.data());
        assertNull(error.getCause());
    }

    private static ChatRequest request(String image) { return new ChatRequest(List.of(new ChatMessage("user", "分析参考图", image)), BRIEF); }
    private static List<ChatMessage> budgetHistory() {
        return List.of(new ChatMessage("user", "旧图", PREFIX + UPLOADED_ID), new ChatMessage("assistant", "继续分析", null),
                new ChatMessage("user", "再次参考同一图", PREFIX + UPLOADED_ID));
    }
    private static String data(String mediaType, byte[] bytes) { return "data:" + mediaType + ";base64," + Base64.getEncoder().encodeToString(bytes); }
    private static byte[] paddedPng(int length) { return Arrays.copyOf(PNG, length); }
    private static byte[] imageBytes(String format) {
        try (var output = new ByteArrayOutputStream()) {
            if (!ImageIO.write(new BufferedImage(1, 1, BufferedImage.TYPE_INT_RGB), format, output)) throw new AssertionError("Image fixture writer missing");
            return output.toByteArray();
        } catch (IOException exception) { throw new AssertionError(exception); }
    }
}
