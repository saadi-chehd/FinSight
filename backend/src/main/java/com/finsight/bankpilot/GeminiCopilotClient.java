package com.finsight.bankpilot;

import com.finsight.bankpilot.BankPilotCopilotModels.ChatMessage;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.MediaType;
import org.springframework.http.client.SimpleClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

/** Optional Gemini REST client for BankPilot advisory review drafts. */
@Component
public class GeminiCopilotClient {
    public record AiDraft(String reply, List<String> recommendedNextSteps) {
        public AiDraft {
            recommendedNextSteps = recommendedNextSteps == null ? List.of() : List.copyOf(recommendedNextSteps);
        }
    }

    private final RestClient restClient;
    private final ObjectMapper objectMapper;
    private final String apiKey;
    private final String model;

    @Autowired
    public GeminiCopilotClient(
        @Value("${bankpilot.gemini.api-key:}") String apiKey,
        @Value("${bankpilot.gemini.model:gemini-2.5-flash}") String model,
        @Value("${bankpilot.gemini.base-url:https://generativelanguage.googleapis.com}") String baseUrl,
        @Value("${bankpilot.gemini.connect-timeout-ms:3000}") long connectTimeoutMs,
        @Value("${bankpilot.gemini.read-timeout-ms:15000}") long readTimeoutMs,
        ObjectMapper objectMapper
    ) {
        this(
            configureBuilder(RestClient.builder(), baseUrl, connectTimeoutMs, readTimeoutMs),
            objectMapper,
            apiKey,
            model
        );
    }

    GeminiCopilotClient(RestClient.Builder builder, ObjectMapper objectMapper, String apiKey, String model) {
        this.restClient = builder.build();
        this.objectMapper = objectMapper;
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.model = (model == null || model.isBlank()) ? "gemini-2.5-flash" : model.trim();
    }

    private static RestClient.Builder configureBuilder(
        RestClient.Builder builder,
        String baseUrl,
        long connectTimeoutMs,
        long readTimeoutMs
    ) {
        if (baseUrl == null || baseUrl.isBlank()) {
            throw new IllegalArgumentException("bankpilot.gemini.base-url must not be blank");
        }
        if (connectTimeoutMs <= 0 || readTimeoutMs <= 0) {
            throw new IllegalArgumentException("Gemini client timeouts must be positive");
        }
        SimpleClientHttpRequestFactory requestFactory = new SimpleClientHttpRequestFactory();
        requestFactory.setConnectTimeout(Duration.ofMillis(connectTimeoutMs));
        requestFactory.setReadTimeout(Duration.ofMillis(readTimeoutMs));
        return builder.baseUrl(baseUrl.trim()).requestFactory(requestFactory);
    }

    public boolean isConfigured() {
        return !apiKey.isBlank();
    }

    public Optional<AiDraft> generateAdvisory(String systemPrompt, List<ChatMessage> conversation) {
        if (!isConfigured() || systemPrompt == null || systemPrompt.isBlank()
            || conversation == null || conversation.isEmpty()) {
            return Optional.empty();
        }
        try {
            List<Map<String, Object>> contents = new ArrayList<>(conversation.size());
            for (ChatMessage message : conversation) {
                String geminiRole = "assistant".equalsIgnoreCase(message.role()) ? "model" : "user";
                contents.add(Map.of(
                    "role", geminiRole,
                    "parts", List.of(Map.of("text", message.content()))
                ));
            }
            Map<String, Object> requestBody = Map.of(
                "system_instruction", Map.of("parts", List.of(Map.of("text", systemPrompt))),
                "contents", contents,
                "generationConfig", Map.of(
                    "temperature", 0.2,
                    "responseMimeType", "application/json"
                )
            );

            String rawResponse = restClient.post()
                .uri("/v1beta/models/{model}:generateContent", model)
                .header("x-goog-api-key", apiKey)
                .contentType(MediaType.APPLICATION_JSON)
                .accept(MediaType.APPLICATION_JSON)
                .body(requestBody)
                .retrieve()
                .body(String.class);

            return parseResponse(rawResponse);
        } catch (RuntimeException ex) {
            return Optional.empty();
        }
    }

    private Optional<AiDraft> parseResponse(String rawResponse) {
        if (rawResponse == null || rawResponse.isBlank()) {
            return Optional.empty();
        }
        JsonNode root = objectMapper.readTree(rawResponse);
        JsonNode candidates = root.get("candidates");
        if (candidates == null || !candidates.isArray() || candidates.isEmpty()) {
            return Optional.empty();
        }
        JsonNode parts = candidates.get(0).path("content").path("parts");
        if (!parts.isArray() || parts.isEmpty()) {
            return Optional.empty();
        }
        JsonNode textNode = parts.get(0).get("text");
        if (textNode == null || !textNode.isString()) {
            return Optional.empty();
        }
        String cleaned = stripCodeFences(textNode.asString());
        if (cleaned.isBlank()) {
            return Optional.empty();
        }
        JsonNode payload = objectMapper.readTree(cleaned);
        JsonNode replyNode = payload.get("reply");
        if (replyNode == null || !replyNode.isString()) {
            return Optional.empty();
        }
        String reply = replyNode.asString().trim();
        if (reply.isEmpty()) {
            return Optional.empty();
        }
        List<String> steps = new ArrayList<>();
        JsonNode stepsNode = payload.get("recommendedNextSteps");
        if (stepsNode != null && stepsNode.isArray()) {
            for (JsonNode step : stepsNode) {
                if (step != null && step.isString()) {
                    String trimmed = step.asString().trim();
                    if (!trimmed.isEmpty()) {
                        steps.add(trimmed);
                    }
                }
            }
        }
        return Optional.of(new AiDraft(reply, steps));
    }

    static String stripCodeFences(String text) {
        String trimmed = text.trim();
        if (!trimmed.startsWith("```")) {
            return trimmed;
        }
        int firstNewline = trimmed.indexOf('\n');
        if (firstNewline < 0) {
            return trimmed;
        }
        String withoutOpening = trimmed.substring(firstNewline + 1);
        int lastFence = withoutOpening.lastIndexOf("```");
        if (lastFence >= 0) {
            return withoutOpening.substring(0, lastFence).trim();
        }
        return withoutOpening.trim();
    }
}
