package com.finsight.ledger;

import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.financial.FinancialModels.Direction;
import com.finsight.financial.FinancialModels.PaymentStatus;
import com.finsight.ledger.LedgerModels.CreateInvoiceRequest;
import com.finsight.ledger.LedgerModels.InvoiceDetailResponse;
import com.finsight.ledger.LedgerModels.InvoicePaymentResponse;
import com.finsight.ledger.LedgerModels.InvoiceRecordView;
import com.finsight.ledger.LedgerModels.PagedInvoicesResponse;
import com.finsight.ledger.LedgerModels.RecordPaymentRequest;
import com.finsight.ledger.LedgerModels.UpdateInvoiceRequest;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Thin tenant-authorized HTTP controller for SME invoices and payments. */
@RestController
@RequestMapping("/api/smes/{smeId}/invoices")
public class InvoiceManagementController {
    private final InvoiceManagementService service;
    private final SmeAuthorizationService authorizationService;

    public InvoiceManagementController(
        InvoiceManagementService service,
        SmeAuthorizationService authorizationService
    ) {
        this.service = service;
        this.authorizationService = authorizationService;
    }

    @PostMapping
    public ResponseEntity<InvoiceRecordView> createInvoice(
        @PathVariable long smeId,
        @RequestBody CreateInvoiceRequest request
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createInvoice(user, smeId, request));
    }

    @GetMapping
    public PagedInvoicesResponse listInvoices(
        @PathVariable long smeId,
        @RequestParam(required = false) Direction direction,
        @RequestParam(required = false) PaymentStatus status,
        @RequestParam(defaultValue = "false") boolean overdueOnly,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOfDate,
        @RequestParam(required = false) String search,
        @RequestParam(defaultValue = "0") int page,
        @RequestParam(defaultValue = "25") int size
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.listInvoices(user, smeId, direction, status, overdueOnly, asOfDate, search, page, size);
    }

    @GetMapping("/{invoiceId}")
    public InvoiceDetailResponse getInvoice(
        @PathVariable long smeId,
        @PathVariable long invoiceId,
        @RequestParam(required = false) @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate asOfDate
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.getInvoice(user, smeId, invoiceId, asOfDate);
    }

    @PatchMapping("/{invoiceId}")
    public InvoiceRecordView updateInvoice(
        @PathVariable long smeId,
        @PathVariable long invoiceId,
        @RequestBody UpdateInvoiceRequest request
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.updateInvoice(user, smeId, invoiceId, request);
    }

    @PostMapping("/{invoiceId}/cancel")
    public InvoiceRecordView cancelInvoice(
        @PathVariable long smeId,
        @PathVariable long invoiceId
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.cancelInvoice(user, smeId, invoiceId);
    }

    @PostMapping("/{invoiceId}/payments")
    public ResponseEntity<InvoicePaymentResponse> recordPayment(
        @PathVariable long smeId,
        @PathVariable long invoiceId,
        @RequestBody RecordPaymentRequest request
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return ResponseEntity.status(HttpStatus.CREATED).body(service.recordPayment(user, smeId, invoiceId, request));
    }
}
