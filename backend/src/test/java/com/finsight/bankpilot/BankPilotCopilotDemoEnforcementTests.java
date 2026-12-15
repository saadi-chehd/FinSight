package com.finsight.bankpilot;

import com.finsight.FinancialRecordRepository;
import com.finsight.PostgresTestSupport;
import com.finsight.auth.UserSmeRepository;
import com.finsight.forecast.ForecastClient;
import com.finsight.forecast.ForecastModels.PythonForecastResponse;
import com.finsight.forecast.ForecastModels.PythonHorizonForecast;
import com.finsight.forecast.ForecastModels.PythonIntervalBounds;
import com.finsight.forecast.ForecastModels.PythonModelMetadata;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Verifies BankPilot copilot demo session enforcement when auth.demo-enabled=true:
 * - Demo BANK_ANALYST sessions NEVER invoke external Gemini APIs even when configured.
 * - Demo sessions are strictly deterministic and read-only (zero DB mutations).
 * - Demo BANK_ANALYST cannot query non-synthetic (real) SMEs (403).
 * - Demo SME_OWNER cannot access BankPilot copilot (403).
 */
@AutoConfigureMockMvc
@TestPropertySource(properties = {
    "auth.demo-enabled=true"
})
class BankPilotCopilotDemoEnforcementTests extends PostgresTestSupport {
    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private FinancialRecordRepository records;

    @Autowired
    private ObjectMapper objectMapper;

    @MockitoBean
    private ForecastClient forecastClient;

    @MockitoBean
    private GeminiCopilotClient geminiCopilotClient;

    private long syntheticSmeId;
    private long realSmeId;

    @BeforeEach
    void setUp() {
        syntheticSmeId = records.createSyntheticSme("SYNTHETIC FS1-20261018-A Demo Copilot Check", "USD");
        realSmeId = records.createSme("Real Customer Private LLC", "USD");

        records.recordTransaction(syntheticSmeId, "USD", LocalDate.of(2024, 1, 1), "INFLOW", "CUSTOMER_RECEIPT", new BigDecimal("800.00"));
        records.recordTransaction(syntheticSmeId, "USD", LocalDate.of(2024, 1, 2), "OUTFLOW", "SUPPLIER_PAYMENT", new BigDecimal("300.00"));
        jdbc.queryForObject("""
            INSERT INTO invoices(sme_id, currency, reference, direction, amount, payment_status, issue_date, due_date)
            VALUES (?, 'USD', 'INV-DEMO-1', 'INFLOW', 450.00, 'UNPAID', '2024-01-01', '2024-01-05') RETURNING id
            """, Long.class, syntheticSmeId);
    }

    @AfterEach
    void cleanUp() {
        deleteUsersByEmails(List.of("analyst@bankpilot.local", "sme@finsight.local"));
        for (long id : List.of(syntheticSmeId, realSmeId)) {
            for (String table : List.of("scenario_inputs", "financial_transactions", "scenarios", "invoices")) {
                jdbc.update("DELETE FROM " + table + " WHERE sme_id = ?", id);
            }
            jdbc.update("DELETE FROM smes WHERE id = ?", id);
        }
    }

    @Test
    void demoAnalystSessionEnforcesDeterministicModeWithoutCallingGeminiOrMutatingDatabase() throws Exception {
        // Even with Gemini configured and ready to return a draft, demo sessions MUST NOT call Gemini.
        when(geminiCopilotClient.isConfigured()).thenReturn(true);
        when(geminiCopilotClient.generateAdvisory(any(), any())).thenReturn(Optional.of(
            new GeminiCopilotClient.AiDraft("Should never be called", List.of("Never called"))
        ));
        when(forecastClient.forecast(any())).thenReturn(sampleForecastResponse());

        MvcResult loginResult = mockMvc.perform(post("/api/auth/demo")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"role\":\"BANK_ANALYST\"}"))
            .andExpect(status().isOk())
            .andReturn();
        JsonNode loginJson = objectMapper.readTree(loginResult.getResponse().getContentAsString());
        String demoToken = loginJson.get("token").asString();
        long demoUserId = loginJson.path("user").get("id").asLong();

        Integer txBefore = jdbc.queryForObject("SELECT COUNT(*) FROM financial_transactions WHERE sme_id = ?", Integer.class, syntheticSmeId);
        Integer invBefore = jdbc.queryForObject("SELECT COUNT(*) FROM invoices WHERE sme_id = ?", Integer.class, syntheticSmeId);
        Integer scenBefore = jdbc.queryForObject("SELECT COUNT(*) FROM scenarios WHERE sme_id = ?", Integer.class, syntheticSmeId);

        mockMvc.perform(post("/api/smes/{smeId}/bankpilot/chat", syntheticSmeId)
                .header(HttpHeaders.AUTHORIZATION, bearer(demoToken))
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "openingDate", "2024-01-01",
                    "openingAmount", "5000.00",
                    "currency", "USD",
                    "endDate", "2024-01-10",
                    "model", "ensemble_ml",
                    "messages", List.of(Map.of("role", "user", "content", "What should I check next for this SME?"))
                ))))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.engineMode").value("DETERMINISTIC_COPILOT"))
            .andExpect(jsonPath("$.citedEvidence.endingCash").value("5500.00"))
            .andExpect(jsonPath("$.citedEvidence.overdueReceivablesCount").value(1))
            .andExpect(jsonPath("$.citedEvidence.overdueReceivablesAmount").value("450.00"))
            .andExpect(jsonPath("$.advisoryNotice").value(BankPilotCopilotService.ADVISORY_NOTICE));

        // Strictly zero external Gemini API invocations on demo sessions
        verify(geminiCopilotClient, never()).generateAdvisory(any(), any());

        // Strictly read-only (zero DB mutations)
        assertEquals(txBefore, jdbc.queryForObject("SELECT COUNT(*) FROM financial_transactions WHERE sme_id = ?", Integer.class, syntheticSmeId));
        assertEquals(invBefore, jdbc.queryForObject("SELECT COUNT(*) FROM invoices WHERE sme_id = ?", Integer.class, syntheticSmeId));
        assertEquals(scenBefore, jdbc.queryForObject("SELECT COUNT(*) FROM scenarios WHERE sme_id = ?", Integer.class, syntheticSmeId));

        // Demo BANK_ANALYST MUST NOT access a real (non-synthetic) SME even if assigned in user_smes
        assignSme(demoUserId, realSmeId, UserSmeRepository.ROLE_ASSIGNED_ANALYST);
        mockMvc.perform(post("/api/smes/{smeId}/bankpilot/chat", realSmeId)
                .header(HttpHeaders.AUTHORIZATION, bearer(demoToken))
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "openingDate", "2024-01-01",
                    "openingAmount", "5000.00",
                    "currency", "USD",
                    "endDate", "2024-01-10",
                    "model", "ensemble_ml",
                    "messages", List.of(Map.of("role", "user", "content", "Review real SME"))
                ))))
            .andExpect(status().isForbidden())
            .andExpect(jsonPath("$.error").value("FORBIDDEN"));

        // Demo SME_OWNER MUST receive 403 on BankPilot copilot
        MvcResult ownerDemoLogin = mockMvc.perform(post("/api/auth/demo")
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"role\":\"SME_OWNER\"}"))
            .andExpect(status().isOk())
            .andReturn();
        String demoOwnerToken = objectMapper.readTree(ownerDemoLogin.getResponse().getContentAsString())
            .get("token").asString();

        mockMvc.perform(post("/api/smes/{smeId}/bankpilot/chat", syntheticSmeId)
                .header(HttpHeaders.AUTHORIZATION, bearer(demoOwnerToken))
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "openingDate", "2024-01-01",
                    "openingAmount", "5000.00",
                    "currency", "USD",
                    "endDate", "2024-01-10",
                    "model", "ensemble_ml",
                    "messages", List.of(Map.of("role", "user", "content", "Review SME"))
                ))))
            .andExpect(status().isForbidden())
            .andExpect(jsonPath("$.error").value("FORBIDDEN"));

        verify(geminiCopilotClient, never()).generateAdvisory(any(), any());
    }

    private static PythonForecastResponse sampleForecastResponse() {
        return new PythonForecastResponse(
            "USD",
            LocalDate.of(2024, 1, 10),
            LocalDate.of(2024, 1, 1),
            10,
            new PythonModelMetadata(
                "ensemble_ml",
                "CM2",
                "Ensemble model",
                "split_conformal_past_rolling_residuals",
                139,
                180,
                true,
                1,
                List.of("drift_calendar", "gbdt_direct", "invoice_aware_ml"),
                null
            ),
            List.of(
                new PythonHorizonForecast(7, LocalDate.of(2024, 1, 17), "5600.00",
                    new PythonIntervalBounds("5400.00", "5800.00"),
                    new PythonIntervalBounds("5200.00", "6000.00"), 60),
                new PythonHorizonForecast(30, LocalDate.of(2024, 2, 9), "5900.00",
                    new PythonIntervalBounds("5500.00", "6300.00"),
                    new PythonIntervalBounds("5100.00", "6700.00"), 60)
            ),
            "Conditional mathematical estimates."
        );
    }
}
