package com.finsight.api;

import com.finsight.api.FinancialApiModels.AgingReportResponse;
import com.finsight.api.FinancialApiModels.CashFlowResponse;
import com.finsight.api.FinancialApiModels.FinancialSummaryResponse;
import com.finsight.api.FinancialApiModels.InvoiceSummaryResponse;
import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.FinancialApiModels.TransactionsResponse;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.financial.FinancialModels.OpeningCash;
import com.finsight.financial.FinancialReportService;
import com.finsight.financial.FinancialReportService.SummarySnapshot;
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
    public List<SmeSummary> listSmes(@RequestParam(defaultValue = "false") boolean includeArchived) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return authorizationService.findAccessibleSmes(user, includeArchived);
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

    @GetMapping("/{smeId}/aging")
    public AgingReportResponse aging(
        @PathVariable long smeId,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOfDate
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        authorizationService.requireSmeReadAccess(user, smeId);
        return AgingReportResponse.from(reportService.agingReport(smeId, asOfDate));
    }

    @GetMapping("/{smeId}/summary")
    public FinancialSummaryResponse summary(
        @PathVariable long smeId,
        @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOfDate,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate openingDate,
        @RequestParam(required = false) String openingAmount,
        @RequestParam(required = false) String currency
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        authorizationService.requireSmeReadAccess(user, smeId);
        SmeSummary sme = repository.findSme(smeId);

        boolean anyExplicit = openingDate != null
            || (openingAmount != null && !openingAmount.isBlank())
            || (currency != null && !currency.isBlank());
        boolean allExplicit = openingDate != null
            && (openingAmount != null && !openingAmount.isBlank())
            && (currency != null && !currency.isBlank());
        if (anyExplicit && !allExplicit) {
            throw new IllegalArgumentException("openingDate, openingAmount, and currency must all be provided together");
        }

        OpeningCash resolvedOpening = null;
        if (allExplicit) {
            resolvedOpening = new OpeningCash(openingDate, MoneyCodec.currency(currency), MoneyCodec.parseExact(openingAmount));
        } else if (sme.openingCashDate() != null
            && sme.openingCashAmount() != null
            && !sme.openingCashDate().isAfter(asOfDate)) {
            resolvedOpening = new OpeningCash(
                sme.openingCashDate(), sme.currency(), MoneyCodec.parseExact(sme.openingCashAmount()));
        }

        SummarySnapshot snapshot = reportService.summarySnapshot(smeId, resolvedOpening, asOfDate);
        return FinancialSummaryResponse.from(
            sme, asOfDate, snapshot.cashFlow(), snapshot.aging(), snapshot.activeTransactionCount());
    }

    @GetMapping("/{smeId}/transactions")
    public TransactionsResponse transactions(
        @PathVariable long smeId,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate from,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate to,
        @RequestParam(required = false) com.finsight.financial.FinancialModels.Direction direction,
        @RequestParam(required = false) String transactionType,
        @RequestParam(defaultValue = "false") boolean includeVoided,
        @RequestParam(required = false) Integer page,
        @RequestParam(required = false) Integer size
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        authorizationService.requireSmeReadAccess(user, smeId);
        if (from != null && to != null && to.isBefore(from)) {
            throw new IllegalArgumentException("End date must not precede start date");
        }
        if ((page != null) != (size != null)) {
            throw new IllegalArgumentException("Both page and size must be provided together when paginating");
        }
        if (page != null && (page < 0 || size < 1 || size > 200)) {
            throw new IllegalArgumentException("Pagination requires page >= 0 and 1 <= size <= 200");
        }
        return repository.findTransactions(smeId, from, to, direction, transactionType, includeVoided, page, size);
    }
}
