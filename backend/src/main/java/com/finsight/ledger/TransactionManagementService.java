package com.finsight.ledger;

import com.finsight.api.ConflictException;
import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.FinancialApiModels.TransactionView;
import com.finsight.api.MoneyCodec;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.financial.FinancialModels.Direction;
import com.finsight.financial.FinancialModels.PaymentStatus;
import com.finsight.ledger.InvoiceManagementRepository.LockedInvoice;
import com.finsight.ledger.LedgerModels.CreateTransactionRequest;
import com.finsight.ledger.LedgerModels.UpdateTransactionRequest;
import com.finsight.ledger.LedgerModels.VoidTransactionRequest;
import com.finsight.ledger.TransactionManagementRepository.LockedTransaction;
import com.finsight.sme.SmeManagementRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Optional;
import java.util.Set;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Service enforcing transaction validation, voiding audit preservation, and invoice reconciliation. */
@Service
public class TransactionManagementService {
    private static final int MAX_DESCRIPTION_LENGTH = 500;
    private static final int MAX_IDEMPOTENCY_KEY_LENGTH = 128;
    private static final Set<String> INFLOW_TYPES = Set.of("CUSTOMER_RECEIPT", "FINANCING_RECEIPT", "OTHER");
    private static final Set<String> OUTFLOW_TYPES = Set.of(
        "SUPPLIER_PAYMENT", "PAYROLL", "TAX", "FINANCING_REPAYMENT", "OTHER"
    );

    private final TransactionManagementRepository repository;
    private final InvoiceManagementRepository invoiceRepository;
    private final SmeManagementRepository smeManagementRepository;
    private final SmeAuthorizationService authorizationService;

    public TransactionManagementService(
        TransactionManagementRepository repository,
        InvoiceManagementRepository invoiceRepository,
        SmeManagementRepository smeManagementRepository,
        SmeAuthorizationService authorizationService
    ) {
        this.repository = repository;
        this.invoiceRepository = invoiceRepository;
        this.smeManagementRepository = smeManagementRepository;
        this.authorizationService = authorizationService;
    }

    @Transactional
    public TransactionView createTransaction(UserProfile user, long smeId, CreateTransactionRequest request) {
        SmeSummary sme = requireWritableActiveSme(user, smeId);
        if (request == null) {
            throw new IllegalArgumentException("Transaction payload is required");
        }
        if (request.bookedDate() == null) {
            throw new IllegalArgumentException("Booked date is required");
        }
        if (request.direction() == null) {
            throw new IllegalArgumentException("Direction is required (INFLOW or OUTFLOW)");
        }
        String txType = validateTransactionType(request.direction(), request.transactionType());
        if (request.currency() != null && !request.currency().isBlank()) {
            String suppliedCurrency = MoneyCodec.currency(request.currency());
            if (!sme.currency().equals(suppliedCurrency)) {
                throw new IllegalArgumentException("Transaction currency must match SME currency");
            }
        }
        BigDecimal amount = MoneyCodec.parsePositive(request.amount());
        String description = normalizeOptionalText(request.description(), MAX_DESCRIPTION_LENGTH, "Description");
        String idempotencyKey = normalizeOptionalText(
            request.idempotencyKey(), MAX_IDEMPOTENCY_KEY_LENGTH, "Idempotency key");
        if (idempotencyKey != null && repository.existsByIdempotencyKey(smeId, idempotencyKey)) {
            throw new ConflictException("Duplicate transaction request detected");
        }

        try {
            return repository.insertStandaloneTransaction(
                smeId,
                sme.currency(),
                request.bookedDate(),
                request.direction(),
                txType,
                amount,
                description,
                idempotencyKey
            );
        } catch (DataIntegrityViolationException ex) {
            throw new ConflictException("Duplicate transaction request detected", ex);
        }
    }

    @Transactional
    public TransactionView updateTransaction(
        UserProfile user,
        long smeId,
        long transactionId,
        UpdateTransactionRequest request
    ) {
        requireWritableActiveSme(user, smeId);
        if (request == null) {
            throw new IllegalArgumentException("Transaction update payload is required");
        }
        LockedTransaction locked = repository.lockTransactionForUpdate(smeId, transactionId);
        if (locked.voidedAt() != null) {
            throw new ConflictException("Voided transactions cannot be edited");
        }
        if (locked.invoiceId() != null) {
            throw new ConflictException(
                "Invoice payment transactions cannot be edited directly; void the payment and record a new payment");
        }

        LocalDate nextDate = request.bookedDate() != null ? request.bookedDate() : locked.bookedDate();
        String nextType = request.transactionType() == null || request.transactionType().isBlank()
            ? locked.transactionType()
            : validateTransactionType(locked.direction(), request.transactionType());
        BigDecimal nextAmount = request.amount() == null || request.amount().isBlank()
            ? locked.amount()
            : MoneyCodec.parsePositive(request.amount());
        String nextDescription = request.description() == null
            ? locked.description()
            : normalizeOptionalText(request.description(), MAX_DESCRIPTION_LENGTH, "Description");

        return repository.updateTransaction(smeId, transactionId, nextDate, nextType, nextAmount, nextDescription);
    }

    @Transactional
    public TransactionView voidTransaction(
        UserProfile user,
        long smeId,
        long transactionId,
        VoidTransactionRequest request
    ) {
        requireWritableActiveSme(user, smeId);
        // Enforce global lock order: smes (FOR SHARE) -> invoices (FOR UPDATE) -> financial_transactions (FOR UPDATE).
        Optional<Long> parentInvoiceId = repository.findInvoiceIdForTransaction(smeId, transactionId);
        LockedInvoice parentInvoice = parentInvoiceId
            .map(invoiceId -> invoiceRepository.lockInvoiceForUpdate(smeId, invoiceId))
            .orElse(null);
        LockedTransaction locked = repository.lockTransactionForUpdate(smeId, transactionId);
        if (locked.voidedAt() != null) {
            throw new ConflictException("Transaction is already voided");
        }
        String reason = request == null
            ? null
            : normalizeOptionalText(request.reason(), MAX_DESCRIPTION_LENGTH, "Void reason");

        TransactionView voided = repository.voidTransaction(smeId, transactionId, reason);

        if (parentInvoice != null && parentInvoice.recordedStatus() != PaymentStatus.CANCELLED) {
            BigDecimal remainingPaid = invoiceRepository.sumActivePayments(smeId, parentInvoice.id());
            PaymentStatus nextStatus = InvoiceManagementRepository.computeEffectiveStatus(
                parentInvoice.recordedStatus(), parentInvoice.totalAmount(), remainingPaid);
            invoiceRepository.updatePaymentStatus(smeId, parentInvoice.id(), nextStatus);
        }

        return voided;
    }

    private SmeSummary requireWritableActiveSme(UserProfile user, long smeId) {
        authorizationService.requireSmeWriteAccess(user, smeId);
        SmeSummary sme = smeManagementRepository.findSmeForShare(smeId);
        if (sme.isSynthetic()) {
            throw new ConflictException("Synthetic demo SMEs cannot be modified");
        }
        if (sme.archivedAt() != null) {
            throw new ConflictException("Archived SME cannot be modified");
        }
        return sme;
    }

    private static String validateTransactionType(Direction direction, String rawType) {
        if (rawType == null || rawType.isBlank()) {
            throw new IllegalArgumentException("Transaction type is required");
        }
        String normalized = rawType.trim().toUpperCase();
        boolean valid = direction == Direction.INFLOW
            ? INFLOW_TYPES.contains(normalized)
            : OUTFLOW_TYPES.contains(normalized);
        if (!valid) {
            throw new IllegalArgumentException(
                "Invalid transaction type '" + normalized + "' for direction " + direction);
        }
        return normalized;
    }

    private static String normalizeOptionalText(String raw, int maxLen, String label) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.length() > maxLen) {
            throw new IllegalArgumentException(label + " must be at most " + maxLen + " characters");
        }
        return trimmed;
    }
}
