package com.finsight.financial;

import com.finsight.PostgresTestSupport;
import com.finsight.auth.UserSmeRepository;
import com.finsight.financial.FinancialModels.OpeningCash;
import com.finsight.forecast.ForecastClient;
import com.finsight.forecast.ForecastModels.PythonForecastRequest;
import com.finsight.forecast.ForecastModels.PythonForecastResponse;
import com.finsight.forecast.ForecastModels.PythonHistoryEntry;
import com.finsight.forecast.ForecastModels.PythonHorizonForecast;
import com.finsight.forecast.ForecastModels.PythonIntervalBounds;
import com.finsight.forecast.ForecastModels.PythonModelMetadata;
import com.finsight.forecast.ForecastModels.PythonOpenInvoice;
import com.finsight.synthetic.SyntheticDataLoader;
import com.finsight.synthetic.SyntheticDataset;
import com.finsight.synthetic.SyntheticGenerator;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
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

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/**
 * Phase 3 Workstream B end-to-end PostgreSQL validation suite for the FinSight financial & ledger engine:
 * 1. Exact 2-decimal opening balance roll-forward precision (zero floating-point drift).
 * 2. Complete ledger operations, invoice edits/status transitions, overpayment guards, 6-bucket summary & 5-bucket AR/AP aging.
 * 3. Strict exclusion of voided transactions from cash flow, invoice totals, aging, summary, readiness, and forecast payloads.
 * 4. Point-in-time historical asOfDate reporting with zero future transaction/payment/invoice leakage.
 * 5. Concurrency consistency under high contention (payments, idempotency keys, mixed ledger writes, voids, updates/cancellations, opening balances).
 * 6. Cross-endpoint reconciliation (/cash-flow, /invoices/summary, /aging, /summary, /transactions, /forecast) for both real and synthetic FS1 SMEs.
 */
@AutoConfigureMockMvc
@TestPropertySource(properties = {
    "financial.liquidity-warning-threshold=100.00",
    "financial.max-report-days=3660",
    "auth.rate-limit-per-minute=10000",
    "auth.login-account-rate-limit-per-minute=10000",
    "bankpilot.copilot.rate-limit-per-minute=10000",
    "forecast.rate-limit-per-minute=10000"
})
class FinancialEngineValidationIntegrationTests extends PostgresTestSupport {
    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private FinancialReportService reportService;

    @Autowired
    private DataSource dataSource;

    @MockitoBean
    private ForecastClient forecastClient;

    private final List<String> createdEmails = new ArrayList<>();
    private final List<Long> createdSmeIds = new ArrayList<>();

    private TestPrincipal owner;
    private TestPrincipal analyst;

    @BeforeEach
    void setUp() {
        String suffix = UUID.randomUUID().toString();
        owner = createTrackedUser("finval-owner-" + suffix + "@test.local", "Validation Owner", "SME_OWNER");
        analyst = createTrackedUser("finval-analyst-" + suffix + "@test.local", "Validation Analyst", "BANK_ANALYST");
    }

    @AfterEach
    void tearDown() {
        deleteUsersByEmails(createdEmails);
        for (Long smeId : createdSmeIds) {
            for (String table : List.of(
                "sme_opening_balance_audit",
                "scenario_inputs",
                "financial_transactions",
                "scenarios",
                "invoices",
                "user_smes"
            )) {
                jdbc.update("DELETE FROM " + table + " WHERE sme_id = ?", smeId);
            }
            jdbc.update("DELETE FROM smes WHERE id = ?", smeId);
        }
    }

    // =========================================================================
    // 1. Opening Balance Roll-Forward Precision & Defensive Input Checks
    // =========================================================================

    @Test
    void multiDayMultiTransactionPostgresRollForwardHasZeroRoundingDriftAndExactWarnings() throws Exception {
        long smeId = createSmeViaApi(owner, "Precision Roll-Forward Co", "USD", "2024-02-27", "150.05");

        // Sub-dollar fractional cent amounts that cause binary float drift if summed as double
        createTransactionViaApi(owner, smeId, "2024-02-27", "INFLOW", "CUSTOMER_RECEIPT", "0.10", "Cent drift A");
        createTransactionViaApi(owner, smeId, "2024-02-27", "INFLOW", "CUSTOMER_RECEIPT", "0.20", "Cent drift B");
        createTransactionViaApi(owner, smeId, "2024-02-27", "INFLOW", "FINANCING_RECEIPT", "19.99", "Small receipt");
        createTransactionViaApi(owner, smeId, "2024-02-27", "OUTFLOW", "SUPPLIER_PAYMENT", "0.07", "Micro fee");
        createTransactionViaApi(owner, smeId, "2024-02-27", "OUTFLOW", "TAX", "33.33", "Tax debit");
        // 2024-02-28: empty day (must carry exact balance)
        // 2024-02-29: leap day drops below 100.00 buffer -> BELOW_CONFIGURED_BUFFER
        createTransactionViaApi(owner, smeId, "2024-02-29", "OUTFLOW", "PAYROLL", "50.00", "Leap day payroll");
        // 2024-03-01: drops negative -> POTENTIAL_CASH_SHORTFALL
        createTransactionViaApi(owner, smeId, "2024-03-01", "OUTFLOW", "FINANCING_REPAYMENT", "100.14", "Loan repayment");
        // 2024-03-02: recovers above buffer exactly to 100.00 (equality does NOT warn)
        createTransactionViaApi(owner, smeId, "2024-03-02", "INFLOW", "OTHER", "113.20", "Recovery deposit");

        // Pre-opening and post-end transactions MUST be excluded from this roll-forward window
        createTransactionViaApi(owner, smeId, "2024-02-26", "INFLOW", "OTHER", "9999.99", "Before opening");
        createTransactionViaApi(owner, smeId, "2024-03-03", "OUTFLOW", "OTHER", "8888.88", "After end");

        MvcResult res = mockMvc.perform(get("/api/smes/{id}/cash-flow", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("openingDate", "2024-02-27")
                .param("openingAmount", "150.05")
                .param("currency", "USD")
                .param("endDate", "2024-03-02"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.days.length()").value(5))
            // Day 0 (2024-02-27): 150.05 + (0.10 + 0.20 + 19.99) - (0.07 + 33.33) = 150.05 + 20.29 - 33.40 = 136.94
            .andExpect(jsonPath("$.days[0].date").value("2024-02-27"))
            .andExpect(jsonPath("$.days[0].openingBalance").value("150.05"))
            .andExpect(jsonPath("$.days[0].inflow").value("20.29"))
            .andExpect(jsonPath("$.days[0].outflow").value("33.40"))
            .andExpect(jsonPath("$.days[0].netMovement").value("-13.11"))
            .andExpect(jsonPath("$.days[0].closingBalance").value("136.94"))
            // Day 1 (2024-02-28): empty day carries 136.94
            .andExpect(jsonPath("$.days[1].date").value("2024-02-28"))
            .andExpect(jsonPath("$.days[1].openingBalance").value("136.94"))
            .andExpect(jsonPath("$.days[1].closingBalance").value("136.94"))
            // Day 2 (2024-02-29 leap day): 136.94 - 50.00 = 86.94 (< 100.00 threshold, gap 13.06)
            .andExpect(jsonPath("$.days[2].date").value("2024-02-29"))
            .andExpect(jsonPath("$.days[2].closingBalance").value("86.94"))
            // Day 3 (2024-03-01): 86.94 - 100.14 = -13.20 (negative shortfall, gap 113.20)
            .andExpect(jsonPath("$.days[3].date").value("2024-03-01"))
            .andExpect(jsonPath("$.days[3].closingBalance").value("-13.20"))
            // Day 4 (2024-03-02): -13.20 + 113.20 = 100.00 (exact threshold -> no warning)
            .andExpect(jsonPath("$.days[4].date").value("2024-03-02"))
            .andExpect(jsonPath("$.days[4].closingBalance").value("100.00"))
            .andExpect(jsonPath("$.warnings.length()").value(2))
            .andExpect(jsonPath("$.warnings[0].date").value("2024-02-29"))
            .andExpect(jsonPath("$.warnings[0].kind").value("BELOW_CONFIGURED_BUFFER"))
            .andExpect(jsonPath("$.warnings[0].gapToThreshold").value("13.06"))
            .andExpect(jsonPath("$.warnings[1].date").value("2024-03-01"))
            .andExpect(jsonPath("$.warnings[1].kind").value("POTENTIAL_CASH_SHORTFALL"))
            .andExpect(jsonPath("$.warnings[1].gapToThreshold").value("113.20"))
            .andReturn();

        // Verify telescoping identity across all returned days
        JsonNode root = readJson(res);
        BigDecimal expectedOpening = new BigDecimal("150.05");
        BigDecimal totalIn = new BigDecimal("0.00");
        BigDecimal totalOut = new BigDecimal("0.00");
        for (JsonNode day : root.get("days")) {
            assertEquals(expectedOpening, new BigDecimal(day.get("openingBalance").asString()));
            BigDecimal in = new BigDecimal(day.get("inflow").asString());
            BigDecimal out = new BigDecimal(day.get("outflow").asString());
            BigDecimal net = new BigDecimal(day.get("netMovement").asString());
            BigDecimal close = new BigDecimal(day.get("closingBalance").asString());
            assertEquals(in.subtract(out), net);
            assertEquals(expectedOpening.add(net), close);
            totalIn = totalIn.add(in);
            totalOut = totalOut.add(out);
            expectedOpening = close;
        }
        assertEquals(new BigDecimal("100.00"), new BigDecimal("150.05").add(totalIn).subtract(totalOut));

        // Defensive check: summarySnapshot rejects OpeningCash with null date via IllegalArgumentException (not NPE)
        IllegalArgumentException nullDateEx = assertThrows(
            IllegalArgumentException.class,
            () -> reportService.summarySnapshot(smeId, new OpeningCash(null, "USD", new BigDecimal("10.00")), LocalDate.of(2024, 3, 2))
        );
        assertTrue(nullDateEx.getMessage().contains("Opening date"));
    }

    // =========================================================================
    // 2. Ledger Operations, Status Transitions, Overpayment Guards & Aging
    // =========================================================================

    @Test
    void ledgerOperationsStatusTransitionsOverpaymentGuardsSixSummaryBucketsAndFiveAgingBuckets() throws Exception {
        long smeId = createSmeViaApi(owner, "Ledger & Aging Co", "EUR", "2026-01-01", "10000.00");
        LocalDate asOf = LocalDate.of(2026, 6, 30);

        // Standalone income & expense + edit standalone transaction
        long standaloneTxId = createTransactionViaApi(owner, smeId, "2026-02-01", "INFLOW", "FINANCING_RECEIPT", "500.00", "Initial grant");
        mockMvc.perform(patch("/api/smes/{id}/transactions/{txId}", smeId, standaloneTxId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"amount\":\"550.25\",\"description\":\"Adjusted grant\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.amount").value("550.25"))
            .andExpect(jsonPath("$.description").value("Adjusted grant"));
        createTransactionViaApi(owner, smeId, "2026-02-02", "OUTFLOW", "PAYROLL", "200.10", "Feb payroll");

        // AR invoices hitting all 5 aging buckets at exact boundaries relative to 2026-06-30:
        long arNotDue = createInvoiceViaApi(owner, smeId, "AR-0D", "INFLOW", "Client 0", "2026-01-05", "2026-06-30", "100.00", "20.00", "120.00");
        long ar1To30 = createInvoiceViaApi(owner, smeId, "AR-30D", "INFLOW", "Client 1", "2026-01-05", "2026-05-31", "250.00", "0.00", "250.00");
        long ar31To60 = createInvoiceViaApi(owner, smeId, "AR-31D", "INFLOW", "Client 2", "2026-01-05", "2026-05-30", "300.00", "0.00", "300.00");
        long ar61To90 = createInvoiceViaApi(owner, smeId, "AR-90D", "INFLOW", "Client 3", "2026-01-05", "2026-04-01", "400.00", "0.00", "400.00");
        long arOver90 = createInvoiceViaApi(owner, smeId, "AR-91D", "INFLOW", "Client 4", "2026-01-05", "2026-03-31", "500.00", "0.00", "500.00");
        long arPaid = createInvoiceViaApi(owner, smeId, "AR-PAID", "INFLOW", "Client 5", "2026-01-05", "2026-03-01", "150.00", "0.00", "150.00");

        // AP invoices hitting unpaid, partially paid, and paid buckets
        long apUnpaid = createInvoiceViaApi(owner, smeId, "AP-1D", "OUTFLOW", "Vendor 1", "2026-01-10", "2026-06-29", "200.00", "0.00", "200.00");
        long apPartial = createInvoiceViaApi(owner, smeId, "AP-61D", "OUTFLOW", "Vendor 2", "2026-01-10", "2026-04-30", "350.00", "0.00", "350.00");
        long apPaid = createInvoiceViaApi(owner, smeId, "AP-PAID", "OUTFLOW", "Vendor 3", "2026-01-10", "2026-02-15", "80.00", "0.00", "80.00");

        // Partial payment on ar31To60 (100.00 -> PARTIALLY_PAID, 200.00 left)
        long linkedPayId = recordPaymentViaApi(owner, smeId, ar31To60, "2026-05-01", "100.00", "EUR", null);
        // Editing linked invoice payment directly MUST fail with 409
        mockMvc.perform(patch("/api/smes/{id}/transactions/{txId}", smeId, linkedPayId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"amount\":\"120.00\"}"))
            .andExpect(status().isConflict());

        // Overpayment guard: paying 200.01 against 200.00 remaining -> 409
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, ar31To60)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-05-05\",\"amount\":\"200.01\",\"currency\":\"EUR\"}"))
            .andExpect(status().isConflict());

        // Pay arPaid in full -> PAID; further payment -> 409; increase amount -> transitions back to PARTIALLY_PAID; then revert -> PAID
        recordPaymentViaApi(owner, smeId, arPaid, "2026-03-01", "150.00", "EUR", null);
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, arPaid)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-03-02\",\"amount\":\"0.01\",\"currency\":\"EUR\"}"))
            .andExpect(status().isConflict());

        // Increasing total from 150.00 to 175.00 transitions PAID -> PARTIALLY_PAID
        mockMvc.perform(patch("/api/smes/{id}/invoices/{invId}", smeId, arPaid)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"amount\":\"175.00\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.recordedStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.effectiveStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.outstanding").value("25.00"));

        // Reducing total below already-paid 150.00 -> 409
        mockMvc.perform(patch("/api/smes/{id}/invoices/{invId}", smeId, arPaid)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"amount\":\"149.99\"}"))
            .andExpect(status().isConflict());

        // Reducing total back to 150.00 transitions PARTIALLY_PAID -> PAID
        mockMvc.perform(patch("/api/smes/{id}/invoices/{invId}", smeId, arPaid)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"amount\":\"150.00\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.recordedStatus").value("PAID"))
            .andExpect(jsonPath("$.effectiveStatus").value("PAID"))
            .andExpect(jsonPath("$.outstanding").value("0.00"));

        // Partial AP payment (150.00 of 350.00 -> 200.00 left) and full AP payment (80.00)
        recordPaymentViaApi(owner, smeId, apPartial, "2026-04-20", "150.00", "EUR", null);
        recordPaymentViaApi(owner, smeId, apPaid, "2026-02-10", "80.00", "EUR", null);

        // Overdue boundary check on arNotDue (due 2026-06-30): NOT overdue on 2026-06-30, overdue on 2026-07-01
        mockMvc.perform(get("/api/smes/{id}/invoices/{invId}", smeId, arNotDue)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", "2026-06-30"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoice.overdue").value(false));
        mockMvc.perform(get("/api/smes/{id}/invoices/{invId}", smeId, arNotDue)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", "2026-07-01"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoice.overdue").value(true));

        // Verify all 6 InvoiceSummary buckets (INFLOW/OUTFLOW x UNPAID/PARTIALLY_PAID/PAID)
        MvcResult invSummaryRes = mockMvc.perform(get("/api/smes/{id}/invoices/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", asOf.toString()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.buckets.length()").value(6))
            .andReturn();
        JsonNode invSummary = readJson(invSummaryRes);
        assertInvoiceBucket(invSummary, "INFLOW", "UNPAID", 4, "1270.00", "0.00", "1270.00", 3, "1150.00");
        assertInvoiceBucket(invSummary, "INFLOW", "PARTIALLY_PAID", 1, "300.00", "100.00", "200.00", 1, "200.00");
        assertInvoiceBucket(invSummary, "INFLOW", "PAID", 1, "150.00", "150.00", "0.00", 0, "0.00");
        assertInvoiceBucket(invSummary, "OUTFLOW", "UNPAID", 1, "200.00", "0.00", "200.00", 1, "200.00");
        assertInvoiceBucket(invSummary, "OUTFLOW", "PARTIALLY_PAID", 1, "350.00", "150.00", "200.00", 1, "200.00");
        assertInvoiceBucket(invSummary, "OUTFLOW", "PAID", 1, "80.00", "80.00", "0.00", 0, "0.00");

        // Verify all 5 AR/AP aging buckets at exact day boundaries
        mockMvc.perform(get("/api/smes/{id}/aging", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", asOf.toString()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.receivables.openCount").value(5))
            .andExpect(jsonPath("$.receivables.totalOutstanding").value("1470.00"))
            .andExpect(jsonPath("$.receivables.overdueCount").value(4))
            .andExpect(jsonPath("$.receivables.overdueOutstanding").value("1350.00"))
            .andExpect(jsonPath("$.receivables.buckets[0].bucket").value("NOT_YET_DUE"))
            .andExpect(jsonPath("$.receivables.buckets[0].outstanding").value("120.00"))
            .andExpect(jsonPath("$.receivables.buckets[1].bucket").value("DAYS_1_30"))
            .andExpect(jsonPath("$.receivables.buckets[1].outstanding").value("250.00"))
            .andExpect(jsonPath("$.receivables.buckets[2].bucket").value("DAYS_31_60"))
            .andExpect(jsonPath("$.receivables.buckets[2].outstanding").value("200.00"))
            .andExpect(jsonPath("$.receivables.buckets[3].bucket").value("DAYS_61_90"))
            .andExpect(jsonPath("$.receivables.buckets[3].outstanding").value("400.00"))
            .andExpect(jsonPath("$.receivables.buckets[4].bucket").value("OVER_90"))
            .andExpect(jsonPath("$.receivables.buckets[4].outstanding").value("500.00"))
            .andExpect(jsonPath("$.payables.openCount").value(2))
            .andExpect(jsonPath("$.payables.totalOutstanding").value("400.00"))
            .andExpect(jsonPath("$.payables.overdueCount").value(2))
            .andExpect(jsonPath("$.payables.overdueOutstanding").value("400.00"))
            .andExpect(jsonPath("$.payables.buckets[1].bucket").value("DAYS_1_30"))
            .andExpect(jsonPath("$.payables.buckets[1].outstanding").value("200.00"))
            .andExpect(jsonPath("$.payables.buckets[3].bucket").value("DAYS_61_90"))
            .andExpect(jsonPath("$.payables.buckets[3].outstanding").value("200.00"));

        // Verify /summary matches cash roll-forward (10000 + 550.25 - 200.10 + 100 + 150 - 150 - 80 = 10370.15)
        mockMvc.perform(get("/api/smes/{id}/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", asOf.toString()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.closingBalance").value("10370.15"))
            .andExpect(jsonPath("$.receivablesOutstanding").value("1470.00"))
            .andExpect(jsonPath("$.payablesOutstanding").value("400.00"));
    }

    // =========================================================================
    // 3. Voided Transaction Exclusion Across Cash Flow, Invoices & Forecasts
    // =========================================================================

    @Test
    void voidedTransactionsAreStrictlyExcludedFromCashFlowInvoiceTotalsAgingReadinessAndForecasts() throws Exception {
        long smeId = createSmeViaApi(owner, "Void Exclusion Co", "USD", "2026-01-01", "5000.00");

        long activeIncomeId = createTransactionViaApi(owner, smeId, "2026-01-02", "INFLOW", "OTHER", "300.00", "Active inflow");
        long voidedExpenseId = createTransactionViaApi(owner, smeId, "2026-01-03", "OUTFLOW", "PAYROLL", "450.00", "Erroneous payroll");

        long invoiceId = createInvoiceViaApi(owner, smeId, "INV-VOID-1", "INFLOW", "Delta Co", "2026-01-02", "2026-01-20", "1000.00", "0.00", "1000.00");
        long keptPaymentId = recordPaymentViaApi(owner, smeId, invoiceId, "2026-01-04", "250.00", "USD", null);
        long voidedPaymentId = recordPaymentViaApi(owner, smeId, invoiceId, "2026-01-05", "750.00", "USD", null);

        // Before voiding, invoice is PAID (1000.00)
        mockMvc.perform(get("/api/smes/{id}/invoices/{invId}", smeId, invoiceId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoice.effectiveStatus").value("PAID"))
            .andExpect(jsonPath("$.invoice.paidToDate").value("1000.00"));

        // Void both the erroneous standalone expense and the 750.00 invoice payment
        mockMvc.perform(post("/api/smes/{id}/transactions/{txId}/void", smeId, voidedExpenseId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"Duplicate entry\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.voidedAt").isNotEmpty());

        mockMvc.perform(post("/api/smes/{id}/transactions/{txId}/void", smeId, voidedPaymentId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"Payment reversed\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.voidedAt").isNotEmpty());

        // Double-voiding and editing a voided transaction MUST fail with 409
        mockMvc.perform(post("/api/smes/{id}/transactions/{txId}/void", smeId, voidedPaymentId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
            .andExpect(status().isConflict());
        mockMvc.perform(patch("/api/smes/{id}/transactions/{txId}", smeId, voidedExpenseId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"amount\":\"100.00\"}"))
            .andExpect(status().isConflict());

        // 1) Cash flow: 5000.00 + 300.00 (Jan 2) + 250.00 (Jan 4) = 5550.00 (Jan 3 and Jan 5 have 0.00 movement)
        mockMvc.perform(get("/api/smes/{id}/cash-flow", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("openingDate", "2026-01-01")
                .param("openingAmount", "5000.00")
                .param("currency", "USD")
                .param("endDate", "2026-01-06"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.days[1].closingBalance").value("5300.00"))
            .andExpect(jsonPath("$.days[2].outflow").value("0.00"))
            .andExpect(jsonPath("$.days[2].closingBalance").value("5300.00"))
            .andExpect(jsonPath("$.days[3].inflow").value("250.00"))
            .andExpect(jsonPath("$.days[3].closingBalance").value("5550.00"))
            .andExpect(jsonPath("$.days[4].inflow").value("0.00"))
            .andExpect(jsonPath("$.days[4].closingBalance").value("5550.00"))
            .andExpect(jsonPath("$.days[5].closingBalance").value("5550.00"));

        // 2) Invoice summary: invoice reverted to PARTIALLY_PAID with paidToDate=250.00, outstanding=750.00
        mockMvc.perform(get("/api/smes/{id}/invoices/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", "2026-01-06"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoices[0].recordedStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.invoices[0].effectiveStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.invoices[0].paidToDate").value("250.00"))
            .andExpect(jsonPath("$.invoices[0].outstanding").value("750.00"));

        // 3) Transactions default excludes voided (2 active: activeIncomeId + keptPaymentId), includeVoided=true preserves all 4
        mockMvc.perform(get("/api/smes/{id}/transactions", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalCount").value(2))
            .andExpect(jsonPath("$.transactions[0].id").value(activeIncomeId))
            .andExpect(jsonPath("$.transactions[1].id").value(keptPaymentId));
        mockMvc.perform(get("/api/smes/{id}/transactions", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("includeVoided", "true"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalCount").value(4));

        // 4) Forecast readiness excludes voided transactions from recordedTransactionCount (must be 2, not 4)
        mockMvc.perform(get("/api/smes/{id}/forecast/readiness", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("endDate", "2026-01-06")
                .param("model", "ensemble_ml"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.recordedTransactionCount").value(2));

        // 5) Forecast payload for ensemble_ml strictly excludes voided cash movements AND restores 750.00 open invoice!
        stubForecastResponse("USD", LocalDate.of(2026, 1, 1), LocalDate.of(2026, 1, 6), 6, "ensemble_ml", 1, "5600.00");
        mockMvc.perform(get("/api/smes/{id}/forecast", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("endDate", "2026-01-06")
                .param("horizons", "7")
                .param("model", "ensemble_ml"))
            .andExpect(status().isOk());

        ArgumentCaptor<PythonForecastRequest> captor = ArgumentCaptor.forClass(PythonForecastRequest.class);
        verify(forecastClient).forecast(captor.capture());
        PythonForecastRequest sent = captor.getValue();
        assertEquals(List.of(
            new PythonHistoryEntry(LocalDate.of(2026, 1, 1), "5000.00"),
            new PythonHistoryEntry(LocalDate.of(2026, 1, 2), "5300.00"),
            new PythonHistoryEntry(LocalDate.of(2026, 1, 3), "5300.00"),
            new PythonHistoryEntry(LocalDate.of(2026, 1, 4), "5550.00"),
            new PythonHistoryEntry(LocalDate.of(2026, 1, 5), "5550.00"),
            new PythonHistoryEntry(LocalDate.of(2026, 1, 6), "5550.00")
        ), sent.history());
        assertEquals(List.of(
            new PythonOpenInvoice("INFLOW", LocalDate.of(2026, 1, 20), "750.00")
        ), sent.openInvoices());
    }

    // =========================================================================
    // 4. Point-in-Time Historical Reporting (Zero Future Leakage)
    // =========================================================================

    @Test
    void pointInTimeHistoricalReportingHasZeroFutureLeakageAcrossAllEndpoints() throws Exception {
        long smeId = createSmeViaApi(owner, "Point In Time Co", "USD", "2026-01-01", "2000.00");

        // Historical activity (<= 2026-01-20)
        createTransactionViaApi(owner, smeId, "2026-01-03", "INFLOW", "OTHER", "500.00", "Jan 3 revenue");
        createTransactionViaApi(owner, smeId, "2026-01-12", "OUTFLOW", "PAYROLL", "200.00", "Jan 12 payroll");

        long histInvoiceId = createInvoiceViaApi(
            owner, smeId, "PIT-HIST", "INFLOW", "Client Hist", "2026-01-05", "2026-01-15", "1000.00", "0.00", "1000.00");
        recordPaymentViaApi(owner, smeId, histInvoiceId, "2026-01-10", "350.00", "USD", null);

        // Future activity (> 2026-01-20)
        recordPaymentViaApi(owner, smeId, histInvoiceId, "2026-01-25", "650.00", "USD", null);
        long futureInvoiceId = createInvoiceViaApi(
            owner, smeId, "PIT-FUTURE", "OUTFLOW", "Vendor Future", "2026-01-22", "2026-01-30", "800.00", "0.00", "800.00");
        recordPaymentViaApi(owner, smeId, futureInvoiceId, "2026-01-24", "400.00", "USD", null);
        createTransactionViaApi(owner, smeId, "2026-01-28", "INFLOW", "FINANCING_RECEIPT", "5000.00", "Future funding");

        LocalDate cutoff = LocalDate.of(2026, 1, 20);
        // Expected cash as of 2026-01-20: 2000 + 500 - 200 + 350 = 2650.00 (3 active txns up to cutoff)

        mockMvc.perform(get("/api/smes/{id}/cash-flow", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("openingDate", "2026-01-01")
                .param("openingAmount", "2000.00")
                .param("currency", "USD")
                .param("endDate", cutoff.toString()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.days.length()").value(20))
            .andExpect(jsonPath("$.days[19].date").value(cutoff.toString()))
            .andExpect(jsonPath("$.days[19].closingBalance").value("2650.00"));

        mockMvc.perform(get("/api/smes/{id}/invoices/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", cutoff.toString()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoices.length()").value(1))
            .andExpect(jsonPath("$.invoices[0].id").value(histInvoiceId))
            .andExpect(jsonPath("$.invoices[0].recordedStatus").value("PAID"))
            .andExpect(jsonPath("$.invoices[0].effectiveStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.invoices[0].statusMismatch").value(true))
            .andExpect(jsonPath("$.invoices[0].paidToDate").value("350.00"))
            .andExpect(jsonPath("$.invoices[0].outstanding").value("650.00"))
            .andExpect(jsonPath("$.invoices[0].overdue").value(true));

        mockMvc.perform(get("/api/smes/{id}/aging", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", cutoff.toString()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.receivables.openCount").value(1))
            .andExpect(jsonPath("$.receivables.totalOutstanding").value("650.00"))
            .andExpect(jsonPath("$.receivables.overdueOutstanding").value("650.00"))
            .andExpect(jsonPath("$.payables.openCount").value(0))
            .andExpect(jsonPath("$.payables.totalOutstanding").value("0.00"));

        mockMvc.perform(get("/api/smes/{id}/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", cutoff.toString()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.closingBalance").value("2650.00"))
            .andExpect(jsonPath("$.receivablesOutstanding").value("650.00"))
            .andExpect(jsonPath("$.payablesOutstanding").value("0.00"))
            .andExpect(jsonPath("$.activeTransactionCount").value(3));

        mockMvc.perform(get("/api/smes/{id}/invoices/{invId}", smeId, futureInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", cutoff.toString()))
            .andExpect(status().isNotFound());

        // Forecast as of cutoff MUST see closingBalance=2650.00 on 2026-01-20 and 650.00 open receivable (no future leak)
        stubForecastResponse("USD", LocalDate.of(2026, 1, 1), cutoff, 20, "ensemble_ml", 1, "3000.00");
        mockMvc.perform(get("/api/smes/{id}/forecast", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("endDate", cutoff.toString())
                .param("horizons", "7")
                .param("model", "ensemble_ml"))
            .andExpect(status().isOk());

        ArgumentCaptor<PythonForecastRequest> captor = ArgumentCaptor.forClass(PythonForecastRequest.class);
        verify(forecastClient).forecast(captor.capture());
        PythonForecastRequest sent = captor.getValue();
        assertEquals(20, sent.history().size());
        assertEquals(new PythonHistoryEntry(cutoff, "2650.00"), sent.history().get(19));
        assertEquals(List.of(new PythonOpenInvoice("INFLOW", LocalDate.of(2026, 1, 15), "650.00")), sent.openInvoices());

        // Advancing cutoff to 2026-01-30 reflects the full later ledger cleanly:
        // cash: 2650 + 650 - 400 + 5000 = 7900.00, receivables = 0.00, payables = 400.00, activeTx = 6
        mockMvc.perform(get("/api/smes/{id}/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("asOfDate", "2026-01-30"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.closingBalance").value("7900.00"))
            .andExpect(jsonPath("$.receivablesOutstanding").value("0.00"))
            .andExpect(jsonPath("$.payablesOutstanding").value("400.00"))
            .andExpect(jsonPath("$.activeTransactionCount").value(6));
    }

    // =========================================================================
    // 5. Concurrency Consistency (Row Locks, Idempotency, Mixed Writes, Races)
    // =========================================================================

    @Test
    void highContentionConcurrentPaymentsPreventOverpaymentAndDoubleSettlement() throws Exception {
        long smeId = createSmeViaApi(owner, "High Contention Payments Co", "USD", "2026-01-01", "5000.00");
        long invoiceId = createInvoiceViaApi(
            owner, smeId, "AR-STRESS-1", "INFLOW", "Stress Customer", "2026-01-02", "2026-01-30", "1000.00", "0.00", "1000.00");

        // Wave 1: 8 threads race to pay 300.00 each against 1000.00 -> exactly 3 succeed (900.00), 5 get 409
        List<Integer> wave1 = runConcurrently(8, idx -> mockMvc.perform(
                post("/api/smes/{id}/invoices/{invId}/payments", smeId, invoiceId)
                    .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"bookedDate\":\"2026-01-10\",\"amount\":\"300.00\",\"currency\":\"USD\"}"))
            .andReturn().getResponse().getStatus());

        assertEquals(3, wave1.stream().filter(s -> s == 201).count(), "Expected 3 created payments, got " + wave1);
        assertEquals(5, wave1.stream().filter(s -> s == 409).count(), "Expected 5 conflict rejections, got " + wave1);
        assertEquals(new BigDecimal("900.00"), queryActiveInvoicePaid(smeId, invoiceId));
        assertEquals("PARTIALLY_PAID", queryInvoiceStatus(invoiceId));

        // Wave 2: 4 threads race to settle the final 100.00 -> exactly 1 succeeds, 3 get 409 (zero double-settlement)
        List<Integer> wave2 = runConcurrently(4, idx -> mockMvc.perform(
                post("/api/smes/{id}/invoices/{invId}/payments", smeId, invoiceId)
                    .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"bookedDate\":\"2026-01-11\",\"amount\":\"100.00\",\"currency\":\"USD\"}"))
            .andReturn().getResponse().getStatus());

        assertEquals(1, wave2.stream().filter(s -> s == 201).count(), "Expected exactly 1 final settlement, got " + wave2);
        assertEquals(3, wave2.stream().filter(s -> s == 409).count(), "Expected 3 conflicts, got " + wave2);
        assertEquals(new BigDecimal("1000.00"), queryActiveInvoicePaid(smeId, invoiceId));
        assertEquals("PAID", queryInvoiceStatus(invoiceId));

        // Verify cash-flow closing balance reconciles identically: 5000.00 + 1000.00 = 6000.00
        mockMvc.perform(get("/api/smes/{id}/cash-flow", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("openingDate", "2026-01-01")
                .param("openingAmount", "5000.00")
                .param("currency", "USD")
                .param("endDate", "2026-01-11"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.days[10].closingBalance").value("6000.00"));
    }

    @Test
    void concurrentDuplicateIdempotencyKeysAndConcurrentMixedLedgerWritesMaintainExactBalances() throws Exception {
        long smeId = createSmeViaApi(owner, "Concurrent Ledger Co", "USD", "2026-01-01", "1000.00");
        long invoiceId = createInvoiceViaApi(
            owner, smeId, "AR-IDEMP-1", "INFLOW", "Idem Client", "2026-01-02", "2026-01-30", "1000.00", "0.00", "1000.00");

        // 6 concurrent identical-idempotency-key payments of 100.00 -> exactly 1 succeeds, 5 fail with 409
        List<Integer> idemStatuses = runConcurrently(6, idx -> mockMvc.perform(
                post("/api/smes/{id}/invoices/{invId}/payments", smeId, invoiceId)
                    .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"bookedDate\":\"2026-01-05\",\"amount\":\"100.00\",\"currency\":\"USD\",\"idempotencyKey\":\"same-key-race\"}"))
            .andReturn().getResponse().getStatus());
        assertEquals(1, idemStatuses.stream().filter(s -> s == 201).count(), "Expected 1 idempotent insert, got " + idemStatuses);
        assertEquals(5, idemStatuses.stream().filter(s -> s == 409).count(), "Expected 5 duplicate rejections, got " + idemStatuses);
        assertEquals(new BigDecimal("100.00"), queryActiveInvoicePaid(smeId, invoiceId));

        // 12 concurrent mixed standalone ledger writes (6 inflows of 125.35, 6 outflows of 47.15) on same SME
        List<Integer> ledgerStatuses = runConcurrently(12, idx -> {
            boolean inflow = idx % 2 == 0;
            String body = inflow
                ? "{\"bookedDate\":\"2026-01-06\",\"direction\":\"INFLOW\",\"transactionType\":\"OTHER\",\"amount\":\"125.35\"}"
                : "{\"bookedDate\":\"2026-01-06\",\"direction\":\"OUTFLOW\",\"transactionType\":\"PAYROLL\",\"amount\":\"47.15\"}";
            return mockMvc.perform(post("/api/smes/{id}/transactions", smeId)
                    .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(body))
                .andReturn().getResponse().getStatus();
        });
        assertEquals(12, ledgerStatuses.stream().filter(s -> s == 201).count(), "All 12 concurrent ledger writes must succeed: " + ledgerStatuses);

        // Expected closing on 2026-01-06: 1000.00 + 100.00 + 6*125.35 - 6*47.15 = 1100.00 + 752.10 - 282.90 = 1569.20
        mockMvc.perform(get("/api/smes/{id}/cash-flow", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .param("openingDate", "2026-01-01")
                .param("openingAmount", "1000.00")
                .param("currency", "USD")
                .param("endDate", "2026-01-06"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.days[5].closingBalance").value("1569.20"));
    }

    @Test
    void concurrentVoidUpdateCancelAndOpeningBalanceRacesPreserveDbInvariantsWithoutDeadlock() throws Exception {
        long smeId = createSmeViaApi(owner, "Lock Ordering Race Co", "USD", "2026-01-01", "500.00");

        // A) Double-void race on the same linked payment -> exactly one 200 and one 409, invoice status = UNPAID
        long invVoid = createInvoiceViaApi(owner, smeId, "INV-RACE-VOID", "INFLOW", "Client V", "2026-01-02", "2026-01-20", "400.00", "0.00", "400.00");
        long payToVoid = recordPaymentViaApi(owner, smeId, invVoid, "2026-01-05", "400.00", "USD", null);

        List<Integer> voidRace = runConcurrently(2, idx -> mockMvc.perform(
                post("/api/smes/{id}/transactions/{txId}/void", smeId, payToVoid)
                    .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"reason\":\"Concurrent void " + idx + "\"}"))
            .andReturn().getResponse().getStatus());
        assertEquals(1, voidRace.stream().filter(s -> s == 200).count(), "Expected 1 void success, got " + voidRace);
        assertEquals(1, voidRace.stream().filter(s -> s == 409).count(), "Expected 1 already-voided conflict, got " + voidRace);
        assertEquals("UNPAID", queryInvoiceStatus(invVoid));
        assertEquals(new BigDecimal("0.00"), queryActiveInvoicePaid(smeId, invVoid));

        // B) Concurrent payment vs invoice total reduction -> never allows paid > totalAmount, status always matches
        for (int iter = 0; iter < 5; iter++) {
            long invEdit = createInvoiceViaApi(
                owner, smeId, "INV-RACE-EDIT-" + iter, "INFLOW", "Client E", "2026-01-02", "2026-01-20", "1000.00", "0.00", "1000.00");
            recordPaymentViaApi(owner, smeId, invEdit, "2026-01-05", "400.00", "USD", null);

            List<Integer> editPayRace = runConcurrently(2, idx -> {
                if (idx == 0) {
                    return mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, invEdit)
                            .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"bookedDate\":\"2026-01-06\",\"amount\":\"300.00\",\"currency\":\"USD\"}"))
                        .andReturn().getResponse().getStatus();
                }
                return mockMvc.perform(patch("/api/smes/{id}/invoices/{invId}", smeId, invEdit)
                        .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"amount\":\"500.00\"}"))
                    .andReturn().getResponse().getStatus();
            });
            assertTrue(editPayRace.stream().allMatch(s -> s == 200 || s == 201 || s == 409), "Unexpected statuses: " + editPayRace);
            BigDecimal total = jdbc.queryForObject("SELECT amount FROM invoices WHERE id = ?", BigDecimal.class, invEdit);
            BigDecimal paid = queryActiveInvoicePaid(smeId, invEdit);
            assertTrue(paid.compareTo(total) <= 0, "Invariant violated: paid=" + paid + " > total=" + total);
            String expectedStatus = paid.signum() == 0 ? "UNPAID" : (paid.compareTo(total) < 0 ? "PARTIALLY_PAID" : "PAID");
            assertEquals(expectedStatus, queryInvoiceStatus(invEdit));
        }

        // C) Concurrent void payment vs cancel invoice -> never ends CANCELLED with active payments > 0
        for (int iter = 0; iter < 5; iter++) {
            long invCancel = createInvoiceViaApi(
                owner, smeId, "INV-RACE-CANCEL-" + iter, "INFLOW", "Client C", "2026-01-02", "2026-01-20", "300.00", "0.00", "300.00");
            long payId = recordPaymentViaApi(owner, smeId, invCancel, "2026-01-05", "100.00", "USD", null);

            List<Integer> voidCancelRace = runConcurrently(2, idx -> {
                if (idx == 0) {
                    return mockMvc.perform(post("/api/smes/{id}/transactions/{txId}/void", smeId, payId)
                            .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
                        .andReturn().getResponse().getStatus();
                }
                return mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/cancel", smeId, invCancel)
                        .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
                    .andReturn().getResponse().getStatus();
            });
            assertEquals(200, voidCancelRace.get(0), "Void must succeed cleanly");
            assertTrue(voidCancelRace.get(1) == 200 || voidCancelRace.get(1) == 409, "Cancel must be 200 or 409");
            BigDecimal activePaid = queryActiveInvoicePaid(smeId, invCancel);
            assertEquals(new BigDecimal("0.00"), activePaid);
            String status = queryInvoiceStatus(invCancel);
            assertEquals(voidCancelRace.get(1) == 200 ? "CANCELLED" : "UNPAID", status);
        }

        // D) 5 concurrent opening-balance updates serialize cleanly into an unbroken audit chain
        List<Integer> obStatuses = runConcurrently(5, idx -> mockMvc.perform(
                put("/api/smes/{id}/opening-balance", smeId)
                    .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("""
                        {"openingDate":"2026-01-01","openingAmount":"%d.00","currency":"USD","note":"Update %d"}
                        """.formatted(600 + idx * 100, idx)))
            .andReturn().getResponse().getStatus());
        assertEquals(5, obStatuses.stream().filter(s -> s == 200).count(), "All opening-balance updates must succeed: " + obStatuses);

        MvcResult auditRes = mockMvc.perform(get("/api/smes/{id}/opening-balance/audit", smeId)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(6)) // 1 initial + 5 updates
            .andReturn();
        JsonNode audit = readJson(auditRes);
        // Audit is returned newest-first; verify unbroken chain prev[i] == new[i+1] and monotonic timestamps
        for (int i = 0; i < audit.size() - 1; i++) {
            assertEquals(audit.get(i + 1).get("newAmount").asString(), audit.get(i).get("previousAmount").asString());
            assertEquals(audit.get(i + 1).get("newDate").asString(), audit.get(i).get("previousDate").asString());
            java.time.OffsetDateTime newer = java.time.OffsetDateTime.parse(audit.get(i).get("createdAt").asString());
            java.time.OffsetDateTime older = java.time.OffsetDateTime.parse(audit.get(i + 1).get("createdAt").asString());
            assertFalse(newer.isBefore(older), "Audit timestamps must be monotonically ordered: " + newer + " < " + older);
        }
        String persistedOpening = jdbc.queryForObject("SELECT opening_cash_amount FROM smes WHERE id = ?", BigDecimal.class, smeId).toPlainString();
        assertEquals(audit.get(0).get("newAmount").asString(), persistedOpening);
    }

    // =========================================================================
    // 6. Cross-Endpoint Ledger Consistency (Real User SME + Synthetic FS1 SME)
    // =========================================================================

    @Test
    void crossEndpointLedgerConsistencyHoldsForRealUserCreatedSme() throws Exception {
        LocalDate openingDate = LocalDate.of(2026, 1, 1);
        LocalDate cutoff = LocalDate.of(2026, 2, 15);
        BigDecimal openingAmount = new BigDecimal("7500.25");
        long smeId = createSmeViaApi(owner, "Cross-Endpoint Real SME", "USD", openingDate.toString(), openingAmount.toPlainString());

        // Populate rich real-SME ledger: AR/AP invoices (unpaid, partial, paid, cancelled, future), standalone txns, voided txns
        long arUnpaid = createInvoiceViaApi(owner, smeId, "CE-AR-1", "INFLOW", "Alpha", "2026-01-05", "2026-01-20", "1200.50", "0.00", "1200.50");
        long arPartial = createInvoiceViaApi(owner, smeId, "CE-AR-2", "INFLOW", "Beta", "2026-01-08", "2026-02-01", "800.00", "80.00", "880.00");
        long arPaid = createInvoiceViaApi(owner, smeId, "CE-AR-3", "INFLOW", "Gamma", "2026-01-10", "2026-01-25", "450.75", "0.00", "450.75");
        long arCancelled = createInvoiceViaApi(owner, smeId, "CE-AR-4", "INFLOW", "Delta", "2026-01-12", "2026-01-30", "300.00", "0.00", "300.00");
        createInvoiceViaApi(owner, smeId, "CE-AR-FUT", "INFLOW", "Future", "2026-02-20", "2026-03-10", "999.00", "0.00", "999.00");

        long apUnpaid = createInvoiceViaApi(owner, smeId, "CE-AP-1", "OUTFLOW", "Supp A", "2026-01-06", "2026-02-25", "525.30", "0.00", "525.30");
        long apPartial = createInvoiceViaApi(owner, smeId, "CE-AP-2", "OUTFLOW", "Supp B", "2026-01-09", "2026-01-28", "610.00", "0.00", "610.00");

        // Payments (including one voided payment and one post-cutoff payment)
        recordPaymentViaApi(owner, smeId, arPartial, "2026-01-20", "330.00", "USD", null);
        recordPaymentViaApi(owner, smeId, arPartial, "2026-02-18", "550.00", "USD", null); // after cutoff!
        recordPaymentViaApi(owner, smeId, arPaid, "2026-01-24", "450.75", "USD", null);
        long voidedArPay = recordPaymentViaApi(owner, smeId, arUnpaid, "2026-01-18", "200.00", "USD", null);
        recordPaymentViaApi(owner, smeId, apPartial, "2026-01-29", "210.00", "USD", null);

        // Standalone transactions (including one voided and one post-cutoff)
        createTransactionViaApi(owner, smeId, "2026-01-15", "INFLOW", "FINANCING_RECEIPT", "1500.00", "Working capital");
        createTransactionViaApi(owner, smeId, "2026-01-31", "OUTFLOW", "PAYROLL", "1120.40", "Jan payroll");
        long voidedOut = createTransactionViaApi(owner, smeId, "2026-02-02", "OUTFLOW", "TAX", "350.00", "Reversed tax");
        createTransactionViaApi(owner, smeId, "2026-02-22", "OUTFLOW", "OTHER", "400.00", "Post-cutoff expense");

        // Cancel arCancelled & void the two reversed transactions
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/cancel", smeId, arCancelled)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
            .andExpect(status().isOk());
        mockMvc.perform(post("/api/smes/{id}/transactions/{txId}/void", smeId, voidedArPay)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
            .andExpect(status().isOk());
        mockMvc.perform(post("/api/smes/{id}/transactions/{txId}/void", smeId, voidedOut)
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader()))
            .andExpect(status().isOk());

        assertCrossEndpointConsistency(owner, smeId, "USD", openingDate, openingAmount, cutoff);
    }

    @Test
    void crossEndpointLedgerConsistencyHoldsForSyntheticFs1SmeAtHistoricalAndEndCutoffs() throws Exception {
        // Load a full deterministic FS1 synthetic dataset into finsight_test (tracked & cleaned in @AfterEach)
        SyntheticDataset dataset = SyntheticGenerator.generate(900000314L);
        SyntheticDataLoader loader = new SyntheticDataLoader(dataSource, reportService);
        SyntheticDataLoader.Result loaded = loader.load(dataset);
        createdSmeIds.addAll(loaded.companyIds().values());

        // Test the first FS1 company with an assigned BANK_ANALYST (keeps auth.demo-enabled=false default)
        SyntheticDataset.Company company = dataset.companies().get(0);
        long fs1SmeId = loaded.companyIds().get(company.key());
        assignSme(analyst.profile().id(), fs1SmeId, UserSmeRepository.ROLE_ASSIGNED_ANALYST);

        // Cross-check at BOTH a mid-horizon historical cutoff (start + 365 days) AND final dataset end date
        assertCrossEndpointConsistency(analyst, fs1SmeId, company.currency(), dataset.start(), company.opening(), dataset.start().plusDays(365));
        assertCrossEndpointConsistency(analyst, fs1SmeId, company.currency(), dataset.start(), company.opening(), dataset.end());
    }

    // =========================================================================
    // Cross-Endpoint Assertion Harness & Helpers
    // =========================================================================

    private void assertCrossEndpointConsistency(
        TestPrincipal principal,
        long smeId,
        String currency,
        LocalDate openingDate,
        BigDecimal openingAmount,
        LocalDate cutoff
    ) throws Exception {
        // 1) /cash-flow
        JsonNode cashFlow = readJson(mockMvc.perform(get("/api/smes/{id}/cash-flow", smeId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .param("openingDate", openingDate.toString())
                .param("openingAmount", openingAmount.toPlainString())
                .param("currency", currency)
                .param("endDate", cutoff.toString()))
            .andExpect(status().isOk())
            .andReturn());

        // 2) /invoices/summary
        JsonNode invoiceSummary = readJson(mockMvc.perform(get("/api/smes/{id}/invoices/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .param("asOfDate", cutoff.toString()))
            .andExpect(status().isOk())
            .andReturn());

        // 3) /aging
        JsonNode aging = readJson(mockMvc.perform(get("/api/smes/{id}/aging", smeId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .param("asOfDate", cutoff.toString()))
            .andExpect(status().isOk())
            .andReturn());

        // 4) /summary (with explicit opening so it works uniformly for synthetic FS1 & real SMEs)
        JsonNode summary = readJson(mockMvc.perform(get("/api/smes/{id}/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .param("asOfDate", cutoff.toString())
                .param("openingDate", openingDate.toString())
                .param("openingAmount", openingAmount.toPlainString())
                .param("currency", currency))
            .andExpect(status().isOk())
            .andReturn());

        // 5) /transactions (active only, within [openingDate, cutoff])
        JsonNode transactions = readJson(mockMvc.perform(get("/api/smes/{id}/transactions", smeId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .param("from", openingDate.toString())
                .param("to", cutoff.toString()))
            .andExpect(status().isOk())
            .andReturn());

        // 6) /forecast (capture exact PythonForecastRequest sent for ensemble_ml)
        reset(forecastClient);
        int expectedDays = cashFlow.get("days").size();
        String expectedClosingStr = cashFlow.get("days").get(expectedDays - 1).get("closingBalance").asString();
        stubForecastResponse(currency, openingDate, cutoff, expectedDays, "ensemble_ml", 0, expectedClosingStr);

        mockMvc.perform(get("/api/smes/{id}/forecast", smeId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .param("openingDate", openingDate.toString())
                .param("openingAmount", openingAmount.toPlainString())
                .param("currency", currency)
                .param("endDate", cutoff.toString())
                .param("horizons", "7")
                .param("model", "ensemble_ml"))
            .andExpect(status().isOk());

        ArgumentCaptor<PythonForecastRequest> captor = ArgumentCaptor.forClass(PythonForecastRequest.class);
        verify(forecastClient).forecast(captor.capture());
        PythonForecastRequest forecastPayload = captor.getValue();

        // ---- Cross-check A: /transactions vs /cash-flow vs /summary ----
        BigDecimal txInflows = new BigDecimal("0.00");
        BigDecimal txOutflows = new BigDecimal("0.00");
        Map<Long, BigDecimal> txPaidByInvoice = new HashMap<>();
        for (JsonNode tx : transactions.get("transactions")) {
            assertTrue(tx.get("voidedAt").isNull(), "Default /transactions must not return voided transactions");
            BigDecimal amt = new BigDecimal(tx.get("amount").asString());
            if ("INFLOW".equals(tx.get("direction").asString())) {
                txInflows = txInflows.add(amt);
            } else {
                txOutflows = txOutflows.add(amt);
            }
            if (!tx.get("invoiceId").isNull()) {
                txPaidByInvoice.merge(tx.get("invoiceId").asLong(), amt, BigDecimal::add);
            }
        }

        BigDecimal cfInflows = new BigDecimal("0.00");
        BigDecimal cfOutflows = new BigDecimal("0.00");
        List<PythonHistoryEntry> expectedForecastHistory = new ArrayList<>();
        for (JsonNode day : cashFlow.get("days")) {
            cfInflows = cfInflows.add(new BigDecimal(day.get("inflow").asString()));
            cfOutflows = cfOutflows.add(new BigDecimal(day.get("outflow").asString()));
            expectedForecastHistory.add(new PythonHistoryEntry(
                LocalDate.parse(day.get("date").asString()),
                day.get("closingBalance").asString()
            ));
        }
        BigDecimal cfClosing = new BigDecimal(expectedClosingStr);

        assertEquals(txInflows, cfInflows, "/transactions inflows must equal /cash-flow total inflows");
        assertEquals(txOutflows, cfOutflows, "/transactions outflows must equal /cash-flow total outflows");
        assertEquals(openingAmount.add(txInflows).subtract(txOutflows), cfClosing, "Opening + net txns must equal /cash-flow closing");

        assertEquals(cfInflows, new BigDecimal(summary.get("totalInflows").asString()), "/summary totalInflows mismatch");
        assertEquals(cfOutflows, new BigDecimal(summary.get("totalOutflows").asString()), "/summary totalOutflows mismatch");
        assertEquals(cfInflows.subtract(cfOutflows), new BigDecimal(summary.get("netCashMovement").asString()), "/summary net mismatch");
        assertEquals(cfClosing, new BigDecimal(summary.get("closingBalance").asString()), "/summary closingBalance mismatch");

        // ---- Cross-check B: /cash-flow vs /forecast history ----
        assertEquals(expectedForecastHistory, forecastPayload.history(), "/forecast history must match /cash-flow daily closing balances exactly");

        // ---- Cross-check C: /invoices/summary vs /aging vs /summary vs /transactions ----
        BigDecimal arSummaryOutstanding = new BigDecimal("0.00");
        BigDecimal arSummaryOverdue = new BigDecimal("0.00");
        BigDecimal apSummaryOutstanding = new BigDecimal("0.00");
        BigDecimal apSummaryOverdue = new BigDecimal("0.00");
        for (JsonNode bucket : invoiceSummary.get("buckets")) {
            BigDecimal out = new BigDecimal(bucket.get("outstanding").asString());
            BigDecimal ovd = new BigDecimal(bucket.get("overdueOutstanding").asString());
            if ("INFLOW".equals(bucket.get("direction").asString())) {
                arSummaryOutstanding = arSummaryOutstanding.add(out);
                arSummaryOverdue = arSummaryOverdue.add(ovd);
            } else {
                apSummaryOutstanding = apSummaryOutstanding.add(out);
                apSummaryOverdue = apSummaryOverdue.add(ovd);
            }
        }

        assertEquals(arSummaryOutstanding, new BigDecimal(aging.get("receivables").get("totalOutstanding").asString()));
        assertEquals(arSummaryOverdue, new BigDecimal(aging.get("receivables").get("overdueOutstanding").asString()));
        assertEquals(apSummaryOutstanding, new BigDecimal(aging.get("payables").get("totalOutstanding").asString()));
        assertEquals(apSummaryOverdue, new BigDecimal(aging.get("payables").get("overdueOutstanding").asString()));

        assertEquals(arSummaryOutstanding, new BigDecimal(summary.get("receivablesOutstanding").asString()));
        assertEquals(arSummaryOverdue, new BigDecimal(summary.get("receivablesOverdue").asString()));
        assertEquals(apSummaryOutstanding, new BigDecimal(summary.get("payablesOutstanding").asString()));
        assertEquals(apSummaryOverdue, new BigDecimal(summary.get("payablesOverdue").asString()));

        // Invoice paid totals vs linked active transactions + open invoices vs /forecast openInvoices
        List<PythonOpenInvoice> expectedOpenInvoices = new ArrayList<>();
        Set<Long> includedInvoiceIds = new HashSet<>();
        for (JsonNode inv : invoiceSummary.get("invoices")) {
            long invId = inv.get("id").asLong();
            includedInvoiceIds.add(invId);
            BigDecimal paidInSummary = new BigDecimal(inv.get("paidToDate").asString());
            BigDecimal paidInTx = txPaidByInvoice.getOrDefault(invId, new BigDecimal("0.00"));
            assertEquals(paidInTx, paidInSummary, "Invoice " + invId + " paidToDate must equal sum of active linked transactions");

            BigDecimal outstanding = new BigDecimal(inv.get("outstanding").asString());
            if (!"CANCELLED".equals(inv.get("effectiveStatus").asString()) && outstanding.signum() > 0) {
                expectedOpenInvoices.add(new PythonOpenInvoice(
                    inv.get("direction").asString(),
                    LocalDate.parse(inv.get("dueDate").asString()),
                    inv.get("outstanding").asString()
                ));
            }
        }
        assertEquals(expectedOpenInvoices, forecastPayload.openInvoices(), "/forecast openInvoices must match /invoices/summary open non-cancelled invoices exactly");
        assertTrue(includedInvoiceIds.size() == invoiceSummary.get("invoices").size());
    }

    private void stubForecastResponse(
        String currency,
        LocalDate historyStart,
        LocalDate origin,
        int historyDays,
        String modelName,
        int openInvoiceCount,
        String predictedClosing
    ) {
        PythonForecastResponse response = new PythonForecastResponse(
            currency,
            origin,
            historyStart,
            historyDays,
            new PythonModelMetadata(
                modelName,
                "CM2",
                "Test stub model",
                "split_conformal_past_rolling_residuals",
                139,
                180,
                true,
                openInvoiceCount,
                List.of("drift_calendar", "gbdt_direct", "invoice_aware_ml"),
                Map.of("7", Map.of("drift_calendar", 0.3, "gbdt_direct", 0.3, "invoice_aware_ml", 0.4))
            ),
            List.of(new PythonHorizonForecast(
                7,
                origin.plusDays(7),
                predictedClosing,
                new PythonIntervalBounds(predictedClosing, predictedClosing),
                new PythonIntervalBounds(predictedClosing, predictedClosing),
                100
            )),
            "Conditional mathematical estimates."
        );
        when(forecastClient.forecast(any())).thenReturn(response);
    }

    @FunctionalInterface
    private interface CheckedIntTask {
        int run(int index) throws Exception;
    }

    private List<Integer> runConcurrently(int threads, CheckedIntTask task) throws Exception {
        CountDownLatch ready = new CountDownLatch(threads);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(threads);
        try {
            List<Future<Integer>> futures = new ArrayList<>();
            for (int i = 0; i < threads; i++) {
                final int index = i;
                Callable<Integer> callable = () -> {
                    ready.countDown();
                    assertTrue(start.await(5, TimeUnit.SECONDS));
                    return task.run(index);
                };
                futures.add(executor.submit(callable));
            }
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();
            List<Integer> results = new ArrayList<>();
            for (Future<Integer> future : futures) {
                results.add(future.get(15, TimeUnit.SECONDS));
            }
            return results;
        } finally {
            executor.shutdownNow();
        }
    }

    private void assertInvoiceBucket(
        JsonNode summary,
        String direction,
        String status,
        long count,
        String faceAmount,
        String paidToDate,
        String outstanding,
        long overdueCount,
        String overdueOutstanding
    ) {
        for (JsonNode bucket : summary.get("buckets")) {
            if (direction.equals(bucket.get("direction").asString()) && status.equals(bucket.get("status").asString())) {
                assertEquals(count, bucket.get("count").asLong(), direction + "/" + status + " count");
                assertEquals(faceAmount, bucket.get("faceAmount").asString(), direction + "/" + status + " faceAmount");
                assertEquals(paidToDate, bucket.get("paidToDate").asString(), direction + "/" + status + " paidToDate");
                assertEquals(outstanding, bucket.get("outstanding").asString(), direction + "/" + status + " outstanding");
                assertEquals(overdueCount, bucket.get("overdueCount").asLong(), direction + "/" + status + " overdueCount");
                assertEquals(overdueOutstanding, bucket.get("overdueOutstanding").asString(), direction + "/" + status + " overdueOutstanding");
                return;
            }
        }
        fail("Missing bucket " + direction + "/" + status);
    }

    private BigDecimal queryActiveInvoicePaid(long smeId, long invoiceId) {
        return jdbc.queryForObject("""
            SELECT COALESCE(SUM(amount), 0.00)
            FROM financial_transactions
            WHERE sme_id = ? AND invoice_id = ? AND voided_at IS NULL
            """, BigDecimal.class, smeId, invoiceId);
    }

    private String queryInvoiceStatus(long invoiceId) {
        return jdbc.queryForObject("SELECT payment_status FROM invoices WHERE id = ?", String.class, invoiceId);
    }

    private long createSmeViaApi(
        TestPrincipal principal,
        String name,
        String currency,
        String openingDate,
        String openingAmount
    ) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/smes")
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "name", name,
                    "currency", currency,
                    "openingCashDate", openingDate,
                    "openingCashAmount", openingAmount
                ))))
            .andExpect(status().isCreated())
            .andReturn();
        long smeId = readJson(result).get("id").asLong();
        createdSmeIds.add(smeId);
        return smeId;
    }

    private long createInvoiceViaApi(
        TestPrincipal principal,
        long smeId,
        String reference,
        String direction,
        String counterparty,
        String issueDate,
        String dueDate,
        String subtotal,
        String taxAmount,
        String amount
    ) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/smes/{id}/invoices", smeId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "reference", reference,
                    "direction", direction,
                    "counterparty", counterparty,
                    "issueDate", issueDate,
                    "dueDate", dueDate,
                    "subtotal", subtotal,
                    "taxAmount", taxAmount,
                    "amount", amount
                ))))
            .andExpect(status().isCreated())
            .andReturn();
        return readJson(result).get("id").asLong();
    }

    private long recordPaymentViaApi(
        TestPrincipal principal,
        long smeId,
        long invoiceId,
        String bookedDate,
        String amount,
        String currency,
        String idempotencyKey
    ) throws Exception {
        Map<String, Object> body = new HashMap<>();
        body.put("bookedDate", bookedDate);
        body.put("amount", amount);
        body.put("currency", currency);
        if (idempotencyKey != null) {
            body.put("idempotencyKey", idempotencyKey);
        }
        MvcResult result = mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, invoiceId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(body)))
            .andExpect(status().isCreated())
            .andReturn();
        return readJson(result).get("payment").get("id").asLong();
    }

    private long createTransactionViaApi(
        TestPrincipal principal,
        long smeId,
        String bookedDate,
        String direction,
        String transactionType,
        String amount,
        String description
    ) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/smes/{id}/transactions", smeId)
                .header(HttpHeaders.AUTHORIZATION, principal.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of(
                    "bookedDate", bookedDate,
                    "direction", direction,
                    "transactionType", transactionType,
                    "amount", amount,
                    "description", description
                ))))
            .andExpect(status().isCreated())
            .andReturn();
        return readJson(result).get("id").asLong();
    }

    private TestPrincipal createTrackedUser(String email, String fullName, String role) {
        createdEmails.add(email);
        return createUserAndToken(email, fullName, role);
    }

    private JsonNode readJson(MvcResult result) throws Exception {
        return objectMapper.readTree(result.getResponse().getContentAsString());
    }
}
