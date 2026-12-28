package com.decoration.design;

import com.decoration.shared.api.ApiExceptionHandler;
import com.decoration.shared.api.BusinessApiException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;

import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.stream.Stream;

import static com.decoration.design.AiStudioChatController.*;
import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Standalone DTO and API error-contract tests: no application context or database is needed. */
class AiStudioChatControllerTest {
    private static final String API = "/api/v1/ai-studio/chat";
    private static final String IMAGE_PATH = "/api/v1/ai-studio/templates/images/27a0f57b-f41c-4427-95c1-8a329a76e7b4";
    private final ObjectMapper mapper = new ObjectMapper();
    private AiStudioChatService service;
    private LocalValidatorFactoryBean validator;
    private MockMvc mvc;

    @BeforeEach
    void setup() {
        service = mock(AiStudioChatService.class);
        when(service.chat(any())).thenReturn(new ChatResponse("设计建议"));
        validator = new LocalValidatorFactoryBean();
        validator.afterPropertiesSet();
        mvc = MockMvcBuilders.standaloneSetup(new AiStudioChatController(service))
                .setControllerAdvice(new ApiExceptionHandler()).setValidator(validator).build();
    }

    @AfterEach
    void closeValidator() { validator.close(); }

    @Test
    void acceptsLegacyTextOnlyJsonWithOmittedImageField() throws Exception {
        mvc.perform(post(API).contentType(MediaType.APPLICATION_JSON).content("""
                {"messages":[{"role":"user","content":"客厅设计"},
                 {"role":"assistant","content":"喜欢什么风格？"},
                 {"role":"user","content":"原木风"}],"brief":{}}
                """))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.reply").value("设计建议"));
        var request = ArgumentCaptor.forClass(ChatRequest.class);
        verify(service).chat(request.capture());
        assertEquals(List.of("user", "assistant", "user"), request.getValue().messages().stream().map(ChatMessage::role).toList());
        assertTrue(request.getValue().messages().stream().allMatch(message -> message.imageUrl() == null));
    }

    @ParameterizedTest
    @ValueSource(strings = {IMAGE_PATH, "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j19sAAAAASUVORK5CYII="})
    void acceptsOptionalUserImageAndPreservesItInTheDto(String image) throws Exception {
        ChatRequest request = request(image);
        mvc.perform(post(API).contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(request)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.data.reply").value("设计建议"));
        verify(service).chat(request);
        assertFalse(mapper.writeValueAsString(request).contains("userImageValid"));
    }

    @Test
    void acceptsExactlyThirtyHistoryMessagesAndMaximumTextAndBriefLengths() throws Exception {
        List<ChatMessage> messages = new ArrayList<>();
        for (int index = 0; index < 30; index++) {
            messages.add(new ChatMessage(index % 2 == 0 ? "assistant" : "user", "文".repeat(4000), null));
        }
        var request = new ChatRequest(messages, new DesignBrief("间".repeat(80), "风".repeat(80), "光".repeat(80), "要".repeat(1200)));
        mvc.perform(post(API).contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(request)))
                .andExpect(status().isOk());
        verify(service).chat(request);
    }

    @Test
    void allowsBase64ForATenMebibyteImageRatherThanThePreviousTwelveMillionCharacterLimit() throws Exception {
        byte[] image = new byte[AiStudioChatService.MAX_IMAGE_BYTES];
        System.arraycopy(new byte[] {(byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10}, 0, image, 0, 8);
        String data = "data:image/png;base64," + Base64.getEncoder().encodeToString(image);
        assertTrue(data.length() > 12_000_000);
        mvc.perform(post(API).contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(request(data))))
                .andExpect(status().isOk());
        verify(service).chat(request(data));
    }

    @Test
    void rejectsImageStringAboveTheEncodedLimitBeforeCallingService() throws Exception {
        var request = request("x".repeat(AiStudioChatService.MAX_IMAGE_URL_LENGTH + 1));
        mvc.perform(post(API).contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(request)))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION_ERROR"))
                .andExpect(jsonPath("$.message", containsString("参考图片不能超过 10 MB")));
        verifyNoInteractions(service);
    }

    @ParameterizedTest(name = "invalid DTO {index}")
    @MethodSource("invalidDtos")
    void rejectsMalformedNestedDtosBeforeCallingService(String body) throws Exception {
        mvc.perform(post(API).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("VALIDATION_ERROR"));
        verifyNoInteractions(service);
    }

    static Stream<String> invalidDtos() {
        String user = "{\"role\":\"user\",\"content\":\"设计\"}";
        String[] invalidMessages = {
                "null", "[]", "[null]", "[{\"content\":\"设计\"}]", "[{\"role\":\"system\",\"content\":\"设计\"}]",
                "[{\"role\":\" \u0020\",\"content\":\"设计\"}]", "[{\"role\":\"user\"}]",
                "[{\"role\":\"user\",\"content\":\"\"}]", "[{\"role\":\"user\",\"content\":\"  \"}]",
                "[{\"role\":\"user\",\"content\":\"" + "a".repeat(4001) + "\"}]",
                "[{\"role\":\"user\",\"content\":\"设计\",\"imageUrl\":\"\"}]",
                "[{\"role\":\"user\",\"content\":\"设计\",\"imageUrl\":\"  \"}]",
                "[{\"role\":\"assistant\",\"content\":\"回复\",\"imageUrl\":\"" + IMAGE_PATH + "\"}," + user + "]",
                "[" + String.join(",", java.util.Collections.nCopies(31, user)) + "]"
        };
        Stream<String> messageCases = Stream.of(invalidMessages).map(messages -> "{\"messages\":" + messages + ",\"brief\":{}}");
        String[] invalidBriefs = {"null", "{\"space\":\"" + "x".repeat(81) + "\"}",
                "{\"style\":\"" + "x".repeat(81) + "\"}", "{\"mood\":\"" + "x".repeat(81) + "\"}",
                "{\"notes\":\"" + "x".repeat(1201) + "\"}"};
        Stream<String> briefCases = Stream.of(invalidBriefs).map(brief -> "{\"messages\":[" + user + "],\"brief\":" + brief + "}");
        return Stream.concat(Stream.concat(messageCases, briefCases), Stream.of("{}", "{\"brief\":{}}", "{\"messages\":[" + user + "]}"));
    }

    @Test
    void returnsExplicitSanitizedImageErrorsFromTheService() throws Exception {
        when(service.chat(any())).thenThrow(new BusinessApiException(HttpStatus.BAD_REQUEST, "INVALID_REQUEST",
                "参考图片不存在或无法读取，请重新上传图片"));
        mvc.perform(post(API).contentType(MediaType.APPLICATION_JSON).content(mapper.writeValueAsBytes(request(IMAGE_PATH))))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("INVALID_REQUEST"))
                .andExpect(jsonPath("$.message").value("参考图片不存在或无法读取，请重新上传图片"));
    }

    private static ChatRequest request(String image) {
        return new ChatRequest(List.of(new ChatMessage("user", "分析参考图", image)), new DesignBrief(null, null, null, null));
    }
}
