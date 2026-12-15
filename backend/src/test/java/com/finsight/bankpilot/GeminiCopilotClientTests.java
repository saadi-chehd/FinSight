package com.finsight.bankpilot;

import com.finsight.bankpilot.BankPilotCopilotModels.ChatMessage;
import com.finsight.bankpilot.GeminiCopilotClient.AiDraft;
import java.io.IOException;
import java.net.SocketTimeoutException;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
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
    void returnsEmptyOnTimeoutRateLimitUnauthorizedMalformedOuterJsonOrBlockedCandidates() {
        GeminiCopilotClient client = new GeminiCopilotClient(
            builder,
            JsonMapper.builder().build(),
            "test-api-key",
            "gemini-2.5-flash"
        );

        // Read timeout
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withException(new SocketTimeoutException("Read timed out")));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();

        // HTTP 429 Too Many Requests
        server.reset();
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withStatus(HttpStatus.TOO_MANY_REQUESTS).body("rate limited"));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();

        // HTTP 401 Unauthorized (invalid API key)
        server.reset();
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withUnauthorizedRequest().body("invalid key"));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();

        // Malformed outer JSON
        server.reset();
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withSuccess("{broken json", MediaType.APPLICATION_JSON));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();

        // Empty candidates
        server.reset();
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withSuccess("{\"candidates\":[]}", MediaType.APPLICATION_JSON));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();

        // Safety-blocked candidate without content
        server.reset();
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withSuccess("{\"candidates\":[{\"finishReason\":\"SAFETY\"}]}", MediaType.APPLICATION_JSON));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();

        // Blank reply inside valid JSON
        server.reset();
        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withSuccess("""
                {"candidates":[{"content":{"parts":[{"text":"{\\"reply\\":\\"   \\",\\"recommendedNextSteps\\":[\\"Step 1\\"]}"}]}}]}
                """, MediaType.APPLICATION_JSON));
        assertTrue(client.generateAdvisory("System", List.of(new ChatMessage("user", "Hi"))).isEmpty());
        server.verify();
    }

    @Test
    void skipsThoughtPartAndParsesJsonAnswerPart() {
        GeminiCopilotClient client = new GeminiCopilotClient(
            builder,
            JsonMapper.builder().build(),
            "test-api-key",
            "gemini-2.5-flash"
        );

        String multiPartResponse = """
            {
              "candidates": [
                {
                  "content": {
                    "parts": [
                      {
                        "thought": true,
                        "text": "Internal reasoning before formatting JSON."
                      },
                      {
                        "text": "{\\"reply\\":\\"Ending cash is USD 3900.00.\\",\\"recommendedNextSteps\\":[\\"Check INV-AR-BIG.\\"]}"
                      }
                    ]
                  }
                }
              ]
            }
            """;

        server.expect(requestTo("https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent"))
            .andRespond(withSuccess(multiPartResponse, MediaType.APPLICATION_JSON));

        Optional<AiDraft> result = client.generateAdvisory("System", List.of(new ChatMessage("user", "Summary")));
        server.verify();

        assertTrue(result.isPresent());
        assertEquals("Ending cash is USD 3900.00.", result.get().reply());
        assertEquals(List.of("Check INV-AR-BIG."), result.get().recommendedNextSteps());
    }

    @Test
    void rejectsCleartextNonLoopbackUrlInvalidTimeoutsAndInvalidOutputTokenCap() {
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
            "key",
            "gemini-2.5-flash",
            "   ",
            3000,
            15000,
            1024,
            JsonMapper.builder().build()
        ));
        assertThrows(IllegalArgumentException.class, () -> new GeminiCopilotClient(
            "key",
            "gemini-2.5-flash",
            "https://generativelanguage.googleapis.com",
            0,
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
        assertThrows(IllegalArgumentException.class, () -> new GeminiCopilotClient(
            builder,
            JsonMapper.builder().build(),
            "key",
            "gemini-2.5-flash",
            9000
        ));

        // Loopback HTTP is allowed for local mock servers
        GeminiCopilotClient loopbackClient = new GeminiCopilotClient(
            "key",
            "gemini-2.5-flash",
            "http://127.0.0.1:8089",
            1000,
            2000,
            512,
            JsonMapper.builder().build()
        );
        assertTrue(loopbackClient.isConfigured());
    }
}
