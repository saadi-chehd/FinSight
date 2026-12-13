package com.finsight.ledger;

import com.finsight.api.FinancialApiModels.TransactionView;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.ledger.LedgerModels.CreateTransactionRequest;
import com.finsight.ledger.LedgerModels.UpdateTransactionRequest;
import com.finsight.ledger.LedgerModels.VoidTransactionRequest;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Thin tenant-authorized HTTP controller for recording, editing, and voiding transactions. */
@RestController
@RequestMapping("/api/smes/{smeId}/transactions")
public class TransactionManagementController {
    private final TransactionManagementService service;
    private final SmeAuthorizationService authorizationService;

    public TransactionManagementController(
        TransactionManagementService service,
        SmeAuthorizationService authorizationService
    ) {
        this.service = service;
        this.authorizationService = authorizationService;
    }

    @PostMapping
    public ResponseEntity<TransactionView> createTransaction(
        @PathVariable long smeId,
        @RequestBody CreateTransactionRequest request
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createTransaction(user, smeId, request));
    }

    @PatchMapping("/{transactionId}")
    public TransactionView updateTransaction(
        @PathVariable long smeId,
        @PathVariable long transactionId,
        @RequestBody UpdateTransactionRequest request
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.updateTransaction(user, smeId, transactionId, request);
    }

    @PostMapping("/{transactionId}/void")
    public TransactionView voidTransaction(
        @PathVariable long smeId,
        @PathVariable long transactionId,
        @RequestBody(required = false) VoidTransactionRequest request
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.voidTransaction(user, smeId, transactionId, request);
    }
}
