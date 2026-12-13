package com.finsight.api;

import com.finsight.FinancialRecordRepository;
import com.finsight.PostgresTestSupport;
import com.finsight.auth.UserSmeRepository;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import static org.junit.jupiter.api.Assertions.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

/** Comprehensive PostgreSQL integration tests for Phase 2 SME, invoice, payment, transaction, aging, and forecast workflows. */
@AutoConfigureMockMvc
@TestPropertySource(properties = {
    "auth.demo-enabled=true",
    "auth.rate-limit-per-minute=10000",
    "auth.login-account-rate-limit-per-minute=10000",
    "bankpilot.copilot.rate-limit-per-minute=10000",
    "forecast.rate-limit-per-minute=10000"
})
class Phase2FinancialManagementIntegrationTests extends PostgresTestSupport {
    @Autowired
    private MockMvc mockMvc;

    @Autowired
    private ObjectMapper objectMapper;

    @Autowired
    private FinancialRecordRepository records;

    @Autowired
    private JdbcTemplate jdbc;

    private final List<String> createdEmails = new ArrayList<>();
    private final List<Long> createdSmeIds = new ArrayList<>();

    private TestPrincipal ownerA;
    private TestPrincipal ownerB;
    private TestPrincipal analyst;
    private TestPrincipal demoOwner;
    private long syntheticSmeId;

    @BeforeEach
    void setUp() {
        deleteUsersByEmails(List.of("sme@finsight.local"));
        String suffix = UUID.randomUUID().toString();
        ownerA = createTrackedUser("phase2-owner-a-" + suffix + "@test.local", "Owner A", "SME_OWNER");
        ownerB = createTrackedUser("phase2-owner-b-" + suffix + "@test.local", "Owner B", "SME_OWNER");
        analyst = createTrackedUser("phase2-analyst-" + suffix + "@test.local", "Bank Analyst", "BANK_ANALYST");
        demoOwner = createTrackedUser("sme@finsight.local", "Demo SME User", "SME_OWNER");

        syntheticSmeId = records.createSyntheticSme("SYNTHETIC FS1-20261018-A Phase2 Fixture", "USD");
        createdSmeIds.add(syntheticSmeId);
        assignSme(demoOwner.profile().id(), syntheticSmeId, UserSmeRepository.ROLE_OWNER);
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

    @Test
    void newlyRegisteredRealOwnerStartsEmptyCannotSeeSyntheticAndClientCannotForgeIsSynthetic() throws Exception {
        // Real owner A sees 0 SMEs (never sees synthetic demo SMEs)
        mockMvc.perform(get("/api/smes").header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(0));

        // Demo owner only sees synthetic SMEs
        mockMvc.perform(get("/api/smes").header(HttpHeaders.AUTHORIZATION, demoOwner.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(1))
            .andExpect(jsonPath("$[0].id").value(syntheticSmeId))
            .andExpect(jsonPath("$[0].isSynthetic").value(true));

        // Bank analyst and demo owner cannot create SMEs
        String createBody = """
            {"name":"Analyst Attempt LLC","currency":"USD"}
            """;
        mockMvc.perform(post("/api/smes")
                .header(HttpHeaders.AUTHORIZATION, analyst.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content(createBody))
            .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/smes")
                .header(HttpHeaders.AUTHORIZATION, demoOwner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content(createBody))
            .andExpect(status().isForbidden());

        // Real owner A creates SME even with spoofed isSynthetic=true -> stored and returned as isSynthetic=false
        MvcResult createResult = mockMvc.perform(post("/api/smes")
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "name": "SYNTHETIC FS1-Spoof Real Co",
                      "currency": "USD",
                      "openingCashDate": "2026-01-01",
                      "openingCashAmount": "2500.00",
                      "openingBalanceNote": "Bank statement opening",
                      "isSynthetic": true
                    }
                    """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.name").value("SYNTHETIC FS1-Spoof Real Co"))
            .andExpect(jsonPath("$.currency").value("USD"))
            .andExpect(jsonPath("$.isSynthetic").value(false))
            .andExpect(jsonPath("$.openingCashDate").value("2026-01-01"))
            .andExpect(jsonPath("$.openingCashAmount").value("2500.00"))
            .andReturn();

        long realSmeId = trackSmeId(readJson(createResult).get("id").asLong());
        assertEquals(Boolean.FALSE, jdbc.queryForObject(
            "SELECT is_synthetic FROM smes WHERE id = ?", Boolean.class, realSmeId));

        // Demo owner still cannot access real SME
        mockMvc.perform(get("/api/smes/{id}", realSmeId)
                .header(HttpHeaders.AUTHORIZATION, demoOwner.authorizationHeader()))
            .andExpect(status().isForbidden());

        // Real SME starts empty (0 invoices, 0 transactions)
        mockMvc.perform(get("/api/smes/{id}/invoices", realSmeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(0))
            .andExpect(jsonPath("$.items.length()").value(0));

        mockMvc.perform(get("/api/smes/{id}/transactions", realSmeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.transactions.length()").value(0));
    }

    @Test
    void smeUpdateOpeningBalanceAuditAndArchiveEnforceValidationAndImmutability() throws Exception {
        long smeId = createSmeViaApi(ownerA, "Cedar Logistics", "EUR", "2026-01-01", "1000.00");

        // Update SME name succeeds
        mockMvc.perform(patch("/api/smes/{id}", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"name\":\"Cedar Logistics Holdings\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.name").value("Cedar Logistics Holdings"))
            .andExpect(jsonPath("$.isSynthetic").value(false));

        // Currency change rejected because opening balance audit record already exists
        mockMvc.perform(patch("/api/smes/{id}", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"currency\":\"USD\"}"))
            .andExpect(status().isConflict());

        // Audited opening balance update records previous & new values
        mockMvc.perform(put("/api/smes/{id}/opening-balance", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "openingDate": "2026-01-05",
                      "openingAmount": "1750.50",
                      "currency": "EUR",
                      "note": "Reconciled Jan 5 bank statement"
                    }
                    """))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.openingCashDate").value("2026-01-05"))
            .andExpect(jsonPath("$.openingCashAmount").value("1750.50"));

        mockMvc.perform(get("/api/smes/{id}/opening-balance/audit", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(2))
            .andExpect(jsonPath("$[0].previousDate").value("2026-01-01"))
            .andExpect(jsonPath("$[0].previousAmount").value("1000.00"))
            .andExpect(jsonPath("$[0].newDate").value("2026-01-05"))
            .andExpect(jsonPath("$[0].newAmount").value("1750.50"))
            .andExpect(jsonPath("$[0].note").value("Reconciled Jan 5 bank statement"));

        // Archive SME hides it from default active list, shows in includeArchived=true, and blocks writes
        mockMvc.perform(post("/api/smes/{id}/archive", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.archivedAt").isNotEmpty());

        mockMvc.perform(get("/api/smes")
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(0));

        mockMvc.perform(get("/api/smes")
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("includeArchived", "true"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.length()").value(1));

        mockMvc.perform(post("/api/smes/{id}/invoices", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "reference": "INV-ARCHIVED",
                      "direction": "INFLOW",
                      "issueDate": "2026-01-06",
                      "dueDate": "2026-01-20",
                      "amount": "100.00"
                    }
                    """))
            .andExpect(status().isConflict());
    }

    @Test
    void crossTenantAccessToInvoicesTransactionsPaymentsAndAssignedAnalystWriteAttemptAreDenied() throws Exception {
        long smeA = createSmeViaApi(ownerA, "Tenant A Cafe", "USD", "2026-01-01", "5000.00");
        long smeB = createSmeViaApi(ownerB, "Tenant B Florist", "USD", "2026-01-01", "3000.00");
        assignSme(analyst.profile().id(), smeA, UserSmeRepository.ROLE_ASSIGNED_ANALYST);

        long invA = createInvoiceViaApi(ownerA, smeA, "INV-A1", "INFLOW", "Client A", "2026-01-02", "2026-01-15", "400.00", "0.00", "400.00");
        long invB = createInvoiceViaApi(ownerB, smeB, "INV-B1", "INFLOW", "Client B", "2026-01-02", "2026-01-15", "900.00", "0.00", "900.00");

        // Owner B cannot access SME A or SME A's invoices/payments/aging/summary
        mockMvc.perform(get("/api/smes/{id}/invoices", smeA).header(HttpHeaders.AUTHORIZATION, ownerB.authorizationHeader()))
            .andExpect(status().isForbidden());
        mockMvc.perform(get("/api/smes/{id}/aging", smeA)
                .header(HttpHeaders.AUTHORIZATION, ownerB.authorizationHeader())
                .param("asOfDate", "2026-01-20"))
            .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeA, invA)
                .header(HttpHeaders.AUTHORIZATION, ownerB.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-01-10\",\"amount\":\"100.00\",\"currency\":\"USD\"}"))
            .andExpect(status().isForbidden());

        // Owner A cannot access SME B's invoice ID even via SME A's authorized URL (404)
        mockMvc.perform(get("/api/smes/{id}/invoices/{invId}", smeA, invB)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isNotFound());
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeA, invB)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-01-10\",\"amount\":\"100.00\",\"currency\":\"USD\"}"))
            .andExpect(status().isNotFound());

        // Assigned BANK_ANALYST can read SME A aging/summary, but cannot mutate invoices/payments/transactions/opening balance (403)
        mockMvc.perform(get("/api/smes/{id}/aging", smeA)
                .header(HttpHeaders.AUTHORIZATION, analyst.authorizationHeader())
                .param("asOfDate", "2026-01-20"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.receivables.totalOutstanding").value("400.00"));

        mockMvc.perform(post("/api/smes/{id}/invoices", smeA)
                .header(HttpHeaders.AUTHORIZATION, analyst.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reference\":\"INV-ANALYST\",\"direction\":\"INFLOW\",\"issueDate\":\"2026-01-03\",\"dueDate\":\"2026-01-10\",\"amount\":\"50.00\"}"))
            .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeA, invA)
                .header(HttpHeaders.AUTHORIZATION, analyst.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-01-10\",\"amount\":\"100.00\"}"))
            .andExpect(status().isForbidden());

        mockMvc.perform(post("/api/smes/{id}/transactions", smeA)
                .header(HttpHeaders.AUTHORIZATION, analyst.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-01-10\",\"direction\":\"INFLOW\",\"transactionType\":\"OTHER\",\"amount\":\"50.00\"}"))
            .andExpect(status().isForbidden());

        // Unassigned analyst cannot read SME B
        mockMvc.perform(get("/api/smes/{id}/summary", smeB)
                .header(HttpHeaders.AUTHORIZATION, analyst.authorizationHeader())
                .param("asOfDate", "2026-01-20"))
            .andExpect(status().isForbidden());
    }

    @Test
    void invoicesPaymentsOverpaymentIdempotencyCancellationAndCashReconciliationWorkEndToEnd() throws Exception {
        long smeId = createSmeViaApi(ownerA, "Atlas Retail", "USD", "2026-01-01", "5000.00");

        // Receivable with subtotal + tax = 1150.00
        long arInvoiceId = createInvoiceViaApi(
            ownerA, smeId, "AR-001", "INFLOW", "Northwind Corp",
            "2026-01-02", "2026-01-10", "1000.00", "150.00", "1150.00");

        // Payable for 600.00
        long apInvoiceId = createInvoiceViaApi(
            ownerA, smeId, "AP-001", "OUTFLOW", "Utility Supplier",
            "2026-01-03", "2026-02-15", "600.00", "0.00", "600.00");

        // Duplicate reference within same SME rejected (409)
        mockMvc.perform(post("/api/smes/{id}/invoices", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "reference": "AR-001",
                      "direction": "INFLOW",
                      "issueDate": "2026-01-02",
                      "dueDate": "2026-01-10",
                      "amount": "100.00"
                    }
                    """))
            .andExpect(status().isConflict());

        // Critical accounting check: unpaid invoices DO NOT increase or decrease cash balance!
        mockMvc.perform(get("/api/smes/{id}/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", "2026-01-25"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.cashFlowAvailable").value(true))
            .andExpect(jsonPath("$.closingBalance").value("5000.00"))
            .andExpect(jsonPath("$.totalInflows").value("0.00"))
            .andExpect(jsonPath("$.totalOutflows").value("0.00"))
            .andExpect(jsonPath("$.receivablesOutstanding").value("1150.00"))
            .andExpect(jsonPath("$.receivablesOverdue").value("1150.00"))
            .andExpect(jsonPath("$.payablesOutstanding").value("600.00"))
            .andExpect(jsonPath("$.payablesOverdue").value("0.00"));

        // Currency mismatch payment rejected (400)
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, arInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "bookedDate": "2026-01-08",
                      "amount": "400.00",
                      "currency": "EUR"
                    }
                    """))
            .andExpect(status().isBadRequest());

        // Partial payment on AR-001 -> status PARTIALLY_PAID, cash increases by 400.00 once (not double-counted)
        MvcResult paymentRes = mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, arInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "bookedDate": "2026-01-08",
                      "amount": "400.00",
                      "currency": "USD",
                      "description": "Wire installment 1",
                      "idempotencyKey": "pay-ar-1-part1"
                    }
                    """))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.payment.amount").value("400.00"))
            .andExpect(jsonPath("$.payment.invoiceId").value(arInvoiceId))
            .andExpect(jsonPath("$.invoice.effectiveStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.invoice.paidToDate").value("400.00"))
            .andExpect(jsonPath("$.invoice.outstanding").value("750.00"))
            .andReturn();
        long paymentTxId = readJson(paymentRes).get("payment").get("id").asLong();

        // Duplicate payment idempotencyKey rejected (409)
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, arInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "bookedDate": "2026-01-08",
                      "amount": "400.00",
                      "currency": "USD",
                      "idempotencyKey": "pay-ar-1-part1"
                    }
                    """))
            .andExpect(status().isConflict());

        // Overpayment (> 750.00) rejected (409)
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, arInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {
                      "bookedDate": "2026-01-09",
                      "amount": "750.01",
                      "currency": "USD"
                    }
                    """))
            .andExpect(status().isConflict());

        // Invoice with active payment cannot be cancelled (409)
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/cancel", smeId, arInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isConflict());

        // Pay AP-001 in full (600.00) and record standalone expense (250.00 PAYROLL)
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, apInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-01-12\",\"amount\":\"600.00\",\"currency\":\"USD\"}"))
            .andExpect(status().isCreated())
            .andExpect(jsonPath("$.invoice.effectiveStatus").value("PAID"))
            .andExpect(jsonPath("$.invoice.outstanding").value("0.00"));

        mockMvc.perform(post("/api/smes/{id}/transactions", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-01-15\",\"direction\":\"OUTFLOW\",\"transactionType\":\"PAYROLL\",\"amount\":\"250.00\",\"description\":\"Staff payroll\"}"))
            .andExpect(status().isCreated());

        // Reconcile cash & aging as of 2026-01-25: 5000.00 + 400.00 - 600.00 - 250.00 = 4550.00
        mockMvc.perform(get("/api/smes/{id}/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", "2026-01-25"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.closingBalance").value("4550.00"))
            .andExpect(jsonPath("$.totalInflows").value("400.00"))
            .andExpect(jsonPath("$.totalOutflows").value("850.00"))
            .andExpect(jsonPath("$.netCashMovement").value("-450.00"))
            .andExpect(jsonPath("$.receivablesOutstanding").value("750.00"))
            .andExpect(jsonPath("$.receivablesOverdue").value("750.00"))
            .andExpect(jsonPath("$.payablesOutstanding").value("0.00"))
            .andExpect(jsonPath("$.receivablesAging.buckets[1].bucket").value("DAYS_1_30"))
            .andExpect(jsonPath("$.receivablesAging.buckets[1].outstanding").value("750.00"));

        // Voiding the linked AR payment restores cash (5000 - 850 = 4150), sets AR-001 back to UNPAID (1150.00), and then permits cancellation!
        mockMvc.perform(post("/api/smes/{id}/transactions/{txId}/void", smeId, paymentTxId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"reason\":\"Wire bounced\"}"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.voidedAt").isNotEmpty())
            .andExpect(jsonPath("$.voidReason").value("Wire bounced"));

        mockMvc.perform(get("/api/smes/{id}/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", "2026-01-25"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.closingBalance").value("4150.00"))
            .andExpect(jsonPath("$.receivablesOutstanding").value("1150.00"));

        // Cancelled unpaid invoice drops receivables outstanding to 0.00 without removing history
        mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/cancel", smeId, arInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.effectiveStatus").value("CANCELLED"))
            .andExpect(jsonPath("$.outstanding").value("0.00"));

        mockMvc.perform(get("/api/smes/{id}/transactions", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("includeVoided", "true"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalCount").value(3));
    }

    @Test
    void concurrentInvoicePaymentsCannotOverpayDueToRowLocking() throws Exception {
        long smeId = createSmeViaApi(ownerA, "Concurrency Guard SME", "USD", "2026-01-01", "2000.00");
        long invoiceId = createInvoiceViaApi(
            ownerA, smeId, "AR-RACE-1", "INFLOW", "Race Customer",
            "2026-01-02", "2026-01-30", "1000.00", "0.00", "1000.00");

        CountDownLatch ready = new CountDownLatch(2);
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            Callable<Integer> attemptPayment = () -> {
                ready.countDown();
                assertTrue(start.await(5, TimeUnit.SECONDS));
                MvcResult res = mockMvc.perform(post("/api/smes/{id}/invoices/{invId}/payments", smeId, invoiceId)
                        .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"bookedDate\":\"2026-01-10\",\"amount\":\"600.00\",\"currency\":\"USD\"}"))
                    .andReturn();
                return res.getResponse().getStatus();
            };

            Future<Integer> f1 = executor.submit(attemptPayment);
            Future<Integer> f2 = executor.submit(attemptPayment);
            assertTrue(ready.await(5, TimeUnit.SECONDS));
            start.countDown();

            int status1 = f1.get(15, TimeUnit.SECONDS);
            int status2 = f2.get(15, TimeUnit.SECONDS);

            List<Integer> statuses = List.of(status1, status2);
            assertEquals(1, statuses.stream().filter(s -> s == 201).count(), "Expected exactly one 201, got " + statuses);
            assertEquals(1, statuses.stream().filter(s -> s == 409).count(), "Expected exactly one 409, got " + statuses);
        } finally {
            executor.shutdownNow();
        }

        // Verify final invoice paidToDate is 600.00 and outstanding is 400.00 (never 1200.00)
        mockMvc.perform(get("/api/smes/{id}/invoices/{invId}", smeId, invoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoice.paidToDate").value("600.00"))
            .andExpect(jsonPath("$.invoice.outstanding").value("400.00"))
            .andExpect(jsonPath("$.invoice.effectiveStatus").value("PARTIALLY_PAID"));
    }

    @Test
    void forecastReadinessExplainsInsufficientHistoryForNewRealSmeWithoutMixingSyntheticData() throws Exception {
        long realSmeId = createSmeViaApi(ownerA, "Fresh Startup Ltd", "USD", "2026-02-01", "1000.00");

        // Record 1 transaction so we test short calendar history (10 days < 109 days for drift_calendar / 27+ for naive)
        mockMvc.perform(post("/api/smes/{id}/transactions", realSmeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"bookedDate\":\"2026-02-05\",\"direction\":\"INFLOW\",\"transactionType\":\"CUSTOMER_RECEIPT\",\"amount\":\"250.00\"}"))
            .andExpect(status().isCreated());

        mockMvc.perform(get("/api/smes/{id}/forecast/readiness", realSmeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("endDate", "2026-02-10")
                .param("model", "ensemble_ml")
                .param("horizons", "7,30"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.smeId").value(realSmeId))
            .andExpect(jsonPath("$.availableHistoryDays").value(10))
            .andExpect(jsonPath("$.recordedTransactionCount").value(1))
            .andExpect(jsonPath("$.minimumHistoryDaysRequired").value(139))
            .andExpect(jsonPath("$.ready").value(false))
            .andExpect(jsonPath("$.maxSupportedHorizon").value(0))
            .andExpect(jsonPath("$.guidance").value(org.hamcrest.Matchers.containsString("Insufficient history")));
    }

    @Test
    void historicalInvoiceListAndDetailMatchSummaryAndAgingAtAsOfDate() throws Exception {
        long smeId = createSmeViaApi(ownerA, "Historical Cutoff SME", "USD", "2026-01-01", "1000.00");

        long historicalInvoiceId = createInvoiceViaApi(
            ownerA,
            smeId,
            "INV-HIST-1",
            "INFLOW",
            "Alpha Client",
            "2026-01-10",
            "2026-01-20",
            "100.00",
            "0.00",
            "100.00"
        );
        long futureInvoiceId = createInvoiceViaApi(
            ownerA,
            smeId,
            "INV-HIST-FUTURE",
            "INFLOW",
            "Beta Client",
            "2026-02-12",
            "2026-02-20",
            "250.00",
            "0.00",
            "250.00"
        );

        // Partial payment before cutoff (2026-01-25) and final settlement after cutoff (2026-02-15)
        mockMvc.perform(post("/api/smes/{id}/invoices/{invoiceId}/payments", smeId, historicalInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"bookedDate":"2026-01-25","amount":"40.00","idempotencyKey":"hist-pay-1"}
                    """))
            .andExpect(status().isCreated());
        mockMvc.perform(post("/api/smes/{id}/invoices/{invoiceId}/payments", smeId, historicalInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content("""
                    {"bookedDate":"2026-02-15","amount":"60.00","idempotencyKey":"hist-pay-2"}
                    """))
            .andExpect(status().isCreated());

        String cutoff = "2026-02-01";

        // List with asOfDate excludes future invoice and ignores payment booked after cutoff
        mockMvc.perform(get("/api/smes/{id}/invoices", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", cutoff))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(1))
            .andExpect(jsonPath("$.items[0].id").value(historicalInvoiceId))
            .andExpect(jsonPath("$.items[0].paidToDate").value("40.00"))
            .andExpect(jsonPath("$.items[0].outstanding").value("60.00"))
            .andExpect(jsonPath("$.items[0].effectiveStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.items[0].overdue").value(true));

        // Status & overdue filters also evaluate as-of cutoff
        mockMvc.perform(get("/api/smes/{id}/invoices", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", cutoff)
                .param("overdueOnly", "true"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(1))
            .andExpect(jsonPath("$.items[0].id").value(historicalInvoiceId));

        mockMvc.perform(get("/api/smes/{id}/invoices", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", cutoff)
                .param("status", "PAID"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(0));

        // Detail endpoint with asOfDate agrees with list and hides post-cutoff invoice
        mockMvc.perform(get("/api/smes/{id}/invoices/{invoiceId}", smeId, historicalInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", cutoff))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoice.paidToDate").value("40.00"))
            .andExpect(jsonPath("$.invoice.outstanding").value("60.00"))
            .andExpect(jsonPath("$.invoice.effectiveStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.invoice.overdue").value(true))
            .andExpect(jsonPath("$.payments.length()").value(1))
            .andExpect(jsonPath("$.payments[0].bookedDate").value("2026-01-25"));

        mockMvc.perform(get("/api/smes/{id}/invoices/{invoiceId}", smeId, futureInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", cutoff))
            .andExpect(status().isNotFound());

        // Aging and invoice summary agree on 60.00 open overdue receivable as of 2026-02-01
        mockMvc.perform(get("/api/smes/{id}/aging", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", cutoff))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.receivables.totalOutstanding").value("60.00"))
            .andExpect(jsonPath("$.receivables.buckets[1].bucket").value("DAYS_1_30"))
            .andExpect(jsonPath("$.receivables.buckets[1].outstanding").value("60.00"));

        mockMvc.perform(get("/api/smes/{id}/invoices/summary", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                .param("asOfDate", cutoff))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoices.length()").value(1))
            .andExpect(jsonPath("$.invoices[0].id").value(historicalInvoiceId))
            .andExpect(jsonPath("$.invoices[0].paidToDate").value("40.00"))
            .andExpect(jsonPath("$.invoices[0].outstanding").value("60.00"))
            .andExpect(jsonPath("$.invoices[0].effectiveStatus").value("PARTIALLY_PAID"))
            .andExpect(jsonPath("$.invoices[0].overdue").value(true));

        // Live view without asOfDate sees both invoices and full settlement
        mockMvc.perform(get("/api/smes/{id}/invoices", smeId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.totalElements").value(2));

        mockMvc.perform(get("/api/smes/{id}/invoices/{invoiceId}", smeId, historicalInvoiceId)
                .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.invoice.paidToDate").value("100.00"))
            .andExpect(jsonPath("$.invoice.outstanding").value("0.00"))
            .andExpect(jsonPath("$.invoice.effectiveStatus").value("PAID"))
            .andExpect(jsonPath("$.payments.length()").value(2));
    }

    @Test
    void archiveSmeSerializesWithConcurrentInvoiceCreationWithoutDeadlockOrPostArchiveWrite() throws Exception {
        ExecutorService executor = Executors.newFixedThreadPool(2);
        try {
            for (int iteration = 0; iteration < 5; iteration++) {
                long smeId = createSmeViaApi(
                    ownerA, "Archive Race SME " + iteration, "USD", "2026-01-01", "500.00"
                );
                CountDownLatch startGate = new CountDownLatch(1);
                String invoiceBody = """
                    {
                      "reference": "INV-RACE-%d",
                      "direction": "INFLOW",
                      "counterparty": "Race Client",
                      "issueDate": "2026-01-10",
                      "dueDate": "2026-01-20",
                      "subtotal": "100.00",
                      "taxAmount": "0.00",
                      "amount": "100.00"
                    }
                    """.formatted(iteration);

                Callable<Integer> archiveCall = () -> {
                    startGate.await();
                    return mockMvc.perform(post("/api/smes/{id}/archive", smeId)
                            .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader()))
                        .andReturn()
                        .getResponse()
                        .getStatus();
                };
                Callable<Integer> createInvoiceCall = () -> {
                    startGate.await();
                    return mockMvc.perform(post("/api/smes/{id}/invoices", smeId)
                            .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content(invoiceBody))
                        .andReturn()
                        .getResponse()
                        .getStatus();
                };

                Future<Integer> archiveFuture = executor.submit(archiveCall);
                Future<Integer> createFuture = executor.submit(createInvoiceCall);
                startGate.countDown();

                int archiveStatus = archiveFuture.get(10, TimeUnit.SECONDS);
                int createStatus = createFuture.get(10, TimeUnit.SECONDS);

                assertEquals(200, archiveStatus, "Archive should succeed cleanly");
                assertTrue(
                    createStatus == 201 || createStatus == 409,
                    "Concurrent invoice create must either commit before archive (201) or fail with 409, got "
                        + createStatus
                );

                Integer persistedInvoices = jdbc.queryForObject(
                    "SELECT COUNT(*) FROM invoices WHERE sme_id = ?",
                    Integer.class,
                    smeId
                );
                assertEquals(createStatus == 201 ? 1 : 0, persistedInvoices);

                // Subsequent financial writes must deterministically fail with 409 once archived
                mockMvc.perform(post("/api/smes/{id}/invoices", smeId)
                        .header(HttpHeaders.AUTHORIZATION, ownerA.authorizationHeader())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                            {
                              "reference": "INV-AFTER-ARCHIVE",
                              "direction": "INFLOW",
                              "issueDate": "2026-01-10",
                              "dueDate": "2026-01-20",
                              "subtotal": "50.00",
                              "taxAmount": "0.00",
                              "amount": "50.00"
                            }
                            """))
                    .andExpect(status().isConflict());
            }
        } finally {
            executor.shutdownNow();
        }
    }

    private long createSmeViaApi(
        TestPrincipal owner,
        String name,
        String currency,
        String openingDate,
        String openingAmount
    ) throws Exception {
        MvcResult result = mockMvc.perform(post("/api/smes")
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(java.util.Map.of(
                    "name", name,
                    "currency", currency,
                    "openingCashDate", openingDate,
                    "openingCashAmount", openingAmount
                ))))
            .andExpect(status().isCreated())
            .andReturn();
        return trackSmeId(readJson(result).get("id").asLong());
    }

    private long createInvoiceViaApi(
        TestPrincipal owner,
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
                .header(HttpHeaders.AUTHORIZATION, owner.authorizationHeader())
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(java.util.Map.of(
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

    private TestPrincipal createTrackedUser(String email, String fullName, String role) {
        createdEmails.add(email);
        return createUserAndToken(email, fullName, role);
    }

    private long trackSmeId(long smeId) {
        createdSmeIds.add(smeId);
        return smeId;
    }

    private JsonNode readJson(MvcResult result) throws Exception {
        return objectMapper.readTree(result.getResponse().getContentAsString());
    }
}
