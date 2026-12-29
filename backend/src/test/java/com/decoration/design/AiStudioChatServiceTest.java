package com.decoration.design;

import com.decoration.design.AiStudioAdminService.StoredImage;
import com.decoration.design.AiStudioChatController.ChatMessage;
import com.decoration.design.AiStudioChatController.ChatRequest;
import com.decoration.design.AiStudioChatController.DesignBrief;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;

import java.util.List;
import java.util.UUID;

import static org.hamcrest.Matchers.allOf;
import static org.hamcrest.Matchers.containsString;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

class AiStudioChatServiceTest {
    private static final UUID IMAGE_ID = UUID.fromString("27a0f57b-f41c-4427-95c1-8a329a76e7b4");

    @Test
    void sendsConversationHistoryAndStoredReferenceImageToOpenAiCompatibleProtocol() {
        var admin = mock(AiStudioAdminService.class);
        when(admin.chatSettings()).thenReturn(new AiStudioAdminService.ChatSettings(
                "https://relay.example/v1", "OPENAI_CHAT_COMPLETIONS", "chat-test", "encrypted"));
        when(admin.decryptKey("encrypted")).thenReturn("test-key");
        when(admin.image(IMAGE_ID)).thenReturn(new StoredImage(
                "plan.png", "reference.png", "image/png",
                new ByteArrayResource(new byte[] { (byte) 0x89, 'P', 'N', 'G', 13, 10, 26, 10 })));

        RestClient.Builder builder = RestClient.builder();
        MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
        server.expect(requestTo("https://relay.example/v1/chat/completions"))
                .andExpect(method(HttpMethod.POST))
                .andExpect(content().contentTypeCompatibleWith(MediaType.APPLICATION_JSON))
                .andExpect(content().string(allOf(
                        containsString("\"model\":\"chat-test\""),
                        containsString("\"role\":\"system\""),
                        containsString("\"role\":\"user\",\"content\":\"第一轮：我想做原木风客厅\""),
                        containsString("\"role\":\"assistant\",\"content\":\"第一轮回答：建议浅木色与暖白搭配\""),
                        containsString("\"type\":\"image_url\""),
                        containsString("data:image/png;base64,iVBORw0KGgo="))))
                .andRespond(withSuccess("{\"choices\":[{\"message\":{\"content\":\"主卧在西南角\"}}]}", MediaType.APPLICATION_JSON));

        var service = new AiStudioChatService(admin, new ObjectMapper(), builder);
        var response = service.chat(new ChatRequest(List.of(
                new ChatMessage("user", "第一轮：我想做原木风客厅", null),
                new ChatMessage("assistant", "第一轮回答：建议浅木色与暖白搭配", null),
                new ChatMessage("user", "结合这张户型图，主卧在哪里？", "/api/v1/ai-studio/templates/images/" + IMAGE_ID)),
                new DesignBrief("客厅", "现代简约", "", "结合户型图确认主卧位置")));

        assertEquals("主卧在西南角", response.reply());
        server.verify();
    }
}
