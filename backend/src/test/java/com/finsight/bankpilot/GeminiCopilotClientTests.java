package com.finsight.bankpilot;

import com.finsight.bankpilot.BankPilotCopilotModels.ChatMessage;
import com.finsight.bankpilot.GeminiCopilotClient.AiDraft;
import java.io.IOException;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.web.client.RestClient;
import tools.jackson.databind.json.JsonMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.*;
import static org.springframework.test.web.client.response.MockRestResponseCreators.*;

class GeminiCopilotClientTests {
    private RestClient.Builder builder;
    private MockRestServiceServer server;

    @BeforeEach
    void setUp() {
        builder = RestClient.builder().baseUrl("https://generativelanguage.googleapis.com");
        server = MockRestServiceServer.bindTo(builder).build();
    }

    @Test
    void returnsEmptyImmediatelyWhenApiKeyIsBlank() {
        GeminiCopilotClient client = new GeminiCopilotClient(builder, JsonMapper.builder().build(), "   ", "gemini-2.5-flash");
        assertFalse(client.isConfigured());

        Optional<AiDraft> result = client.generateAdvisory(
            "System instructions",
            List.of(new ChatMessage("user", "What should I check next?"))
        );
        assertTrue(result.isEmpty());
        server.verify();
    }

    @Test
    void sendsExpectedPayloadAndParsesFencedJsonDraft() {
        GeminiCopilotClient client = new GeminiCopilotClient(
            builder,
            JsonMapper.builder().build(),
            "test-api-key",
            "gemini-2.5-flash"
        );
        assertTrue(client.isConfigured());

        String geminiResponse = """
            {
              "candidates": [
                {
                  "content": {
                    "parts": [
                      {
                        "text": "```json\\n{\\"reply\\":\\"Ending cash is USD 5100.50 with 1 overdue receivable.\\",\\"recommendedNextSteps\\":[\\"Follow up on INV-101.\\",\\"Verify cash trough.\\"]}\\n```"
                      }
                    ]
                  }
                }
              ]
            }
            """;

        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andExpect(method(HttpMethod.POST))
            .andExpect(header("x-goog-api-key", "test-api-key"))
            .andExpect(content().contentType(MediaType.APPLICATION_JSON))
            .andExpect(jsonPath("$.system_instruction.parts[0].text").value("System prompt"))
            .andExpect(jsonPath("$.contents[0].role").value("user"))
            .andExpect(jsonPath("$.contents[0].parts[0].text").value("First question"))
            .andExpect(jsonPath("$.contents[1].role").value("model"))
            .andExpect(jsonPath("$.contents[1].parts[0].text").value("Prior reply"))
            .andExpect(jsonPath("$.contents[2].role").value("user"))
            .andExpect(jsonPath("$.contents[2].parts[0].text").value("Follow-up"))
            .andExpect(jsonPath("$.generationConfig.temperature").value(0.2))
            .andExpect(jsonPath("$.generationConfig.maxOutputTokens").value(1024))
            .andExpect(jsonPath("$.generationConfig.responseMimeType").value("application/json"))
            .andRespond(withSuccess(geminiResponse, MediaType.APPLICATION_JSON));

        Optional<AiDraft> result = client.generateAdvisory(
            "System prompt",
            List.of(
                new ChatMessage("user", "First question"),
                new ChatMessage("assistant", "Prior reply"),
                new ChatMessage("user", "Follow-up")
            )
        );
        server.verify();

        assertTrue(result.isPresent());
        assertEquals("Ending cash is USD 5100.50 with 1 overdue receivable.", result.get().reply());
        assertEquals(List.of("Follow up on INV-101.", "Verify cash trough."), result.get().recommendedNextSteps());
    }

    @Test
    void returnsEmptyOnServerErrorMalformedJsonOrIoFailure() {
        GeminiCopilotClient client = new GeminiCopilotClient(
            builder,
            JsonMapper.builder().build(),
            "test-api-key",
            "gemini-2.5-flash"
        );

        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withServerError().body("upstream error"));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();

        server.reset();
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withSuccess("""
                {"candidates":[{"content":{"parts":[{"text":"not valid json"}]}}]}
                """, MediaType.APPLICATION_JSON));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();

        server.reset();
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withException(new IOException("Connection reset")));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();
    }

    @Test
    void rejectsCleartextNonLoopbackUrlAndInvalidOutputTokenCap() {
        assertThrows(IllegalArgumentException.class, () -> new GeminiCopilotClient(
            "key",
            "gemini-2.5-flash",
            "http://example.com",
            3000,
            15000,
            1024,
            JsonMapper.builder().build()
        ));
        assertThrows(IllegalArgumentException.class, () -> new GeminiCopilotClient(
            builder,
            JsonMapper.builder().build(),
            "key",
            "gemini-2.5-flash",
            0
        ));
    }
}
