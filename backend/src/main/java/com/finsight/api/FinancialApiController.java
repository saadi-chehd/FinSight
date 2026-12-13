package com.finsight.api;

import com.finsight.api.FinancialApiModels.CashFlowResponse;
import com.finsight.api.FinancialApiModels.InvoiceSummaryResponse;
import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.FinancialApiModels.TransactionsResponse;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.financial.FinancialModels.OpeningCash;
import com.finsight.financial.FinancialReportService;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Tenant-isolated read-only HTTP API exposing authorized SME listings, cash flow, invoices, and transactions. */
@RestController
@RequestMapping("/api/smes")
public class FinancialApiController {
    private final FinancialApiRepository repository;
    private final FinancialReportService reportService;
    private final SmeAuthorizationService authorizationService;

    public FinancialApiController(
        FinancialApiRepository repository,
        FinancialReportService reportService,
        SmeAuthorizationService authorizationService
    ) {
        this.repository = repository;
        this.reportService = reportService;
        this.authorizationService = authorizationService;
    }

    @GetMapping
    public List<SmeSummary> listSmes() {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return authorizationService.findAccessibleSmes(user);
    }

    @GetMapping("/{smeId}/cash-flow")
    public CashFlowResponse cashFlow(
        @PathVariable long smeId,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate openingDate,
        @RequestParam String openingAmount,
        @RequestParam String currency,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate endDate
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        authorizationService.requireSmeReadAccess(user, smeId);
        BigDecimal parsedAmount = MoneyCodec.parseExact(openingAmount);
        String validCurrency = MoneyCodec.currency(currency);
        return CashFlowResponse.from(
            reportService.dailyCashFlow(smeId, new OpeningCash(openingDate, validCurrency, parsedAmount), endDate)
        );
    }

    @GetMapping("/{smeId}/invoices/summary")
    public InvoiceSummaryResponse invoiceSummary(
        @PathVariable long smeId,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOfDate
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        authorizationService.requireSmeReadAccess(user, smeId);
        return InvoiceSummaryResponse.from(reportService.invoiceSummary(smeId, asOfDate));
    }

    @GetMapping("/{smeId}/transactions")
    public TransactionsResponse transactions(
        @PathVariable long smeId,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        authorizationService.requireSmeReadAccess(user, smeId);
        if (from != null && to != null && to.isBefore(from)) {
            throw new IllegalArgumentException("End date must not precede start date");
        }
        return repository.findTransactions(smeId, from, to);
    }
}
