package com.finsight.auth;

import com.finsight.PostgresTestSupport;
import com.finsight.auth.AuthModels.DemoLoginRequest;
import java.time.OffsetDateTime;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.options;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@AutoConfigureMockMvc
@TestPropertySource(properties = {
    "auth.require-api-auth=true",
    "auth.demo-enabled=true"
})
class AuthIntegrationTests extends PostgresTestSupport {
    @Autowired MockMvc mockMvc;
    @Autowired ObjectMapper objectMapper;
    @Autowired JdbcTemplate jdbc;
    @Autowired AuthRepository authRepository;
    @Autowired PasswordHasher passwordHasher;

    private final Set<String> createdEmails = new HashSet<>(Set.of("sme@finsight.local", "analyst@bankpilot.local"));

    @AfterEach
    void cleanupUsers() {
        for (String email : createdEmails) {
            jdbc.update("DELETE FROM app_users WHERE email = ?", email);
        }
    }

    private String uniqueEmail(String prefix) {
        String email = (prefix + "-" + UUID.randomUUID() + "@test.local").toLowerCase();
        createdEmails.add(email);
        return email;
    }

    @Test
    void registersUserHashesPasswordAndTokenAndRejectsDuplicatesAndInvalidInput() throws Exception {
        String rawEmail = "  Owner." + UUID.randomUUID() + "@Example.COM  ";
        String normalizedEmail = rawEmail.trim().toLowerCase();
        createdEmails.add(normalizedEmail);

        MvcResult registerResult = mockMvc.perform(post("/api/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "email", rawEmail,
                    "fullName", "Alice Owner",
                    "password", "SuperSecret123!",
                    "role", "SME_OWNER"
                ))))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.user.email").value(normalizedEmail))
            .andExpect(jsonPath("$.user.fullName").value("Alice Owner"))
            .andExpect(jsonPath("$.user.role").value("SME_OWNER"))
            .andReturn();

        JsonNode registerJson = objectMapper.readTree(registerResult.getResponse().getContentAsString());
        String token = registerJson.get("token").asString();
        assertNotNull(token);
        assertFalse(token.isBlank());
        assertDoesNotThrow(() -> OffsetDateTime.parse(registerJson.get("expiresAt").asString()));
        assertNull(registerJson.get("user").get("passwordHash"));

        long userId = registerJson.get("user").get("id").asLong();
        String storedPasswordHash = jdbc.queryForObject(
            "SELECT password_hash FROM app_users WHERE id = ?",
            String.class,
            userId
        );
        assertNotNull(storedPasswordHash);
        assertTrue(storedPasswordHash.startsWith("$2"));
        assertNotEquals("SuperSecret123!", storedPasswordHash);

        String storedTokenHash = jdbc.queryForObject(
            "SELECT token_hash FROM auth_sessions WHERE user_id = ?",
            String.class,
            userId
        );
        assertEquals(64, storedTokenHash.length());
        assertNotEquals(token, storedTokenHash);
        assertEquals(passwordHasher.sha256Hex(token), storedTokenHash);

        // Duplicate email (case-insensitive) -> 409 ApiError
        assertApiError(
            mockMvc.perform(post("/api/auth/register")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(Map.of(
                        "email", normalizedEmail.toUpperCase(),
                        "fullName", "Duplicate Owner",
                        "password", "AnotherSecret123!",
                        "role", "SME_OWNER"
                    ))))
                .andExpect(status().isConflict())
                .andReturn(),
            409,
            "/api/auth/register"
        );

        // Invalid inputs -> 400 ApiError
        for (Map<String, String> badPayload : List.of(
            Map.of("email", uniqueEmail("shortpw"), "fullName", "Bob", "password", "short", "role", "SME_OWNER"),
            Map.of("email", uniqueEmail("badrole"), "fullName", "Bob", "password", "ValidPass123", "role", "ADMIN"),
            Map.of("email", "not-an-email", "fullName", "Bob", "password", "ValidPass123", "role", "SME_OWNER"),
            Map.of("email", uniqueEmail("blankname"), "fullName", "   ", "password", "ValidPass123", "role", "BANK_ANALYST")
        )) {
            assertApiError(
                mockMvc.perform(post("/api/auth/register")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(objectMapper.writeValueAsString(badPayload)))
                    .andExpect(status().isBadRequest())
                    .andReturn(),
                400,
                "/api/auth/register"
            );
        }
    }

    @Test
    void logsInWithValidCredentialsAndRejectsBadCredentials() throws Exception {
        String email = uniqueEmail("analyst");
        mockMvc.perform(post("/api/auth/register")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "email", email,
                    "fullName", "Bank Analyst",
                    "password", "CorrectPass#1",
                    "role", "BANK_ANALYST"
                ))))
            .andExpect(status().isCreated());

        MvcResult loginResult = mockMvc.perform(post("/api/auth/login")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "email", "  " + email.toUpperCase() + " ",
                    "password", "CorrectPass#1"
                ))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.user.email").value(email))
            .andExpect(jsonPath("$.user.role").value("BANK_ANALYST"))
            .andReturn();

        JsonNode loginJson = objectMapper.readTree(loginResult.getResponse().getContentAsString());
        assertFalse(loginJson.get("token").asString("").isBlank());

        // Wrong password -> 401
        assertApiError(
            mockMvc.perform(post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(Map.of(
                        "email", email,
                        "password", "WrongPass#1"
                    ))))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/auth/login"
        );

        // Unknown email -> 401
        assertApiError(
            mockMvc.perform(post("/api/auth/login")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(Map.of(
                        "email", "missing-" + UUID.randomUUID() + "@test.local",
                        "password", "CorrectPass#1"
                    ))))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/auth/login"
        );
    }

    @Test
    void supportsIdempotentDemoLoginForBothRolesAndRejectsWhenDisabled() throws Exception {
        MvcResult smeDemo1 = mockMvc.perform(post("/api/auth/demo")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("role", "SME_OWNER"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.user.email").value("sme@finsight.local"))
            .andExpect(jsonPath("$.user.fullName").value("Demo SME Owner"))
            .andExpect(jsonPath("$.user.role").value("SME_OWNER"))
            .andReturn();

        MvcResult smeDemo2 = mockMvc.perform(post("/api/auth/demo")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("role", "SME_OWNER"))))
            .andExpect(status().isOk())
            .andReturn();

        JsonNode json1 = objectMapper.readTree(smeDemo1.getResponse().getContentAsString());
        JsonNode json2 = objectMapper.readTree(smeDemo2.getResponse().getContentAsString());
        assertEquals(json1.get("user").get("id").asLong(), json2.get("user").get("id").asLong());
        assertNotEquals(json1.get("token").asString(), json2.get("token").asString());

        mockMvc.perform(post("/api/auth/demo")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("role", "BANK_ANALYST"))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.user.email").value("analyst@bankpilot.local"))
            .andExpect(jsonPath("$.user.fullName").value("Demo BankPilot Analyst"))
            .andExpect(jsonPath("$.user.role").value("BANK_ANALYST"));

        assertApiError(
            mockMvc.perform(post("/api/auth/demo")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(Map.of("role", "INVALID"))))
                .andExpect(status().isBadRequest())
                .andReturn(),
            400,
            "/api/auth/demo"
        );

        AuthService disabledDemoService = new AuthService(authRepository, passwordHasher, false, 168);
        AuthException ex = assertThrows(
            AuthException.class,
            () -> disabledDemoService.demoLogin(new DemoLoginRequest("SME_OWNER"))
        );
        assertEquals(HttpStatus.FORBIDDEN, ex.status());
    }

    @Test
    void enforcesBearerAuthOnProtectedEndpointsAllowsPublicHealthAndRevokesOnLogout() throws Exception {
        // Health endpoints remain public
        mockMvc.perform(get("/api/health"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("UP"));
        mockMvc.perform(get("/api/health/database"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.status").value("UP"));

        // Protected endpoints fail without Bearer token
        assertApiError(
            mockMvc.perform(get("/api/smes"))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/smes"
        );
        assertApiError(
            mockMvc.perform(get("/api/smes")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer invalid-token"))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/smes"
        );

        // /api/auth/me and /api/auth/logout reject missing/invalid tokens
        assertApiError(
            mockMvc.perform(get("/api/auth/me"))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/auth/me"
        );
        assertApiError(
            mockMvc.perform(post("/api/auth/logout"))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/auth/logout"
        );

        // CORS preflight OPTIONS on protected endpoint succeeds without auth
        mockMvc.perform(options("/api/smes")
                .header(HttpHeaders.ORIGIN, "http://localhost:5173")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_METHOD, "GET")
                .header(HttpHeaders.ACCESS_CONTROL_REQUEST_HEADERS, "Authorization,Content-Type"))
            .andExpect(status().isOk())
            .andExpect(header().exists(HttpHeaders.ACCESS_CONTROL_ALLOW_ORIGIN));

        // Sign in via demo endpoint
        MvcResult demoResult = mockMvc.perform(post("/api/auth/demo")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("role", "SME_OWNER"))))
            .andExpect(status().isOk())
            .andReturn();
        String token = objectMapper.readTree(demoResult.getResponse().getContentAsString()).get("token").asString();

        // Valid token unlocks /api/auth/me and /api/smes
        mockMvc.perform(get("/api/auth/me")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.user.email").value("sme@finsight.local"))
            .andExpect(jsonPath("$.user.role").value("SME_OWNER"));

        mockMvc.perform(get("/api/smes")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
            .andExpect(status().isOk());

        // Expired token is rejected
        String expiredToken = passwordHasher.generateOpaqueToken();
        long smeDemoId = objectMapper.readTree(demoResult.getResponse().getContentAsString())
            .get("user").get("id").asLong();
        authRepository.insertSession(
            passwordHasher.sha256Hex(expiredToken),
            smeDemoId,
            OffsetDateTime.now().minusMinutes(5)
        );
        assertApiError(
            mockMvc.perform(get("/api/auth/me")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + expiredToken))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/auth/me"
        );

        // Logout revokes token -> 204, subsequent calls -> 401
        mockMvc.perform(post("/api/auth/logout")
                .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
            .andExpect(status().isNoContent());

        assertApiError(
            mockMvc.perform(get("/api/auth/me")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/auth/me"
        );
        assertApiError(
            mockMvc.perform(get("/api/smes")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/smes"
        );
        assertApiError(
            mockMvc.perform(post("/api/auth/logout")
                    .header(HttpHeaders.AUTHORIZATION, "Bearer " + token))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/auth/logout"
        );
    }

    @Test
    void rejectsUnauthenticatedBankPilotCopilotChat() throws Exception {
        String payload = objectMapper.writeValueAsString(Map.of(
            "openingDate", "2024-01-01",
            "openingAmount", "5000.00",
            "currency", "USD",
            "endDate", "2024-01-10",
            "model", "ensemble_ml",
            "messages", List.of(Map.of("role", "user", "content", "What should I check next?"))
        ));

        assertApiError(
            mockMvc.perform(post("/api/smes/1/bankpilot/chat")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(payload))
                .andExpect(status().isUnauthorized())
                .andReturn(),
            401,
            "/api/smes/1/bankpilot/chat"
        );
    }

    private void assertApiError(MvcResult result, int expectedStatus, String expectedPath) throws Exception {
        String body = result.getResponse().getContentAsString();
        JsonNode json = objectMapper.readTree(body);
        assertEquals(expectedStatus, json.get("status").asInt());
        assertFalse(json.get("error").asString("").isBlank());
        assertFalse(json.get("message").asString("").isBlank());
        assertEquals(expectedPath, json.get("path").asString());
        assertFalse(body.contains("SELECT"));
        assertFalse(body.contains("org.springframework"));
    }
}
