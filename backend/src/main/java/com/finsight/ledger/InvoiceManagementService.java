package com.finsight.ledger;

import com.finsight.api.ConflictException;
import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.FinancialApiModels.TransactionView;
import com.finsight.api.FinancialApiRepository;
import com.finsight.api.MoneyCodec;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.financial.FinancialModels.Direction;
import com.finsight.financial.FinancialModels.PaymentStatus;
import com.finsight.ledger.InvoiceManagementRepository.LockedInvoice;
import com.finsight.ledger.LedgerModels.CreateInvoiceRequest;
import com.finsight.ledger.LedgerModels.InvoiceDetailResponse;
import com.finsight.ledger.LedgerModels.InvoicePaymentResponse;
import com.finsight.ledger.LedgerModels.InvoiceRecordView;
import com.finsight.ledger.LedgerModels.PagedInvoicesResponse;
import com.finsight.ledger.LedgerModels.RecordPaymentRequest;
import com.finsight.ledger.LedgerModels.UpdateInvoiceRequest;
import com.finsight.sme.SmeManagementRepository;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** Service enforcing AR/AP invoice invariants, concurrency-safe payments, and cancellation policy. */
@Service
public class InvoiceManagementService {
    private static final int MAX_REFERENCE_LENGTH = 100;
    private static final int MAX_COUNTERPARTY_LENGTH = 200;
    private static final int MAX_NOTES_LENGTH = 1000;
    private static final int MAX_DESCRIPTION_LENGTH = 500;
    private static final int MAX_IDEMPOTENCY_KEY_LENGTH = 128;
    private static final int MAX_PAGE_SIZE = 100;

    private final InvoiceManagementRepository repository;
    private final FinancialApiRepository financialApiRepository;
    private final SmeManagementRepository smeManagementRepository;
    private final SmeAuthorizationService authorizationService;

    public InvoiceManagementService(
        InvoiceManagementRepository repository,
        FinancialApiRepository financialApiRepository,
        SmeManagementRepository smeManagementRepository,
        SmeAuthorizationService authorizationService
    ) {
        this.repository = repository;
        this.financialApiRepository = financialApiRepository;
        this.smeManagementRepository = smeManagementRepository;
        this.authorizationService = authorizationService;
    }

    @Transactional
    public InvoiceRecordView createInvoice(UserProfile user, long smeId, CreateInvoiceRequest request) {
        SmeSummary sme = requireWritableActiveSme(user, smeId);
        if (request == null) {
            throw new IllegalArgumentException("Invoice payload is required");
        }
        String reference = normalizeReference(request.reference());
        if (request.direction() == null) {
            throw new IllegalArgumentException("Invoice direction is required (INFLOW or OUTFLOW)");
        }
        if (request.issueDate() == null || request.dueDate() == null) {
            throw new IllegalArgumentException("Issue date and due date are required");
        }
        if (request.dueDate().isBefore(request.issueDate())) {
            throw new IllegalArgumentException("Due date must be on or after issue date");
        }
        if (request.currency() != null && !request.currency().isBlank()) {
            String suppliedCurrency = MoneyCodec.currency(request.currency());
            if (!sme.currency().equals(suppliedCurrency)) {
                throw new IllegalArgumentException("Invoice currency must match SME currency");
            }
        }

        AmountBreakdown breakdown = resolveAmounts(request.subtotal(), request.taxAmount(), request.amount());
        String counterparty = normalizeOptionalText(request.counterparty(), MAX_COUNTERPARTY_LENGTH, "Counterparty");
        String notes = normalizeOptionalText(request.notes(), MAX_NOTES_LENGTH, "Notes");

        try {
            return repository.insertInvoice(
                smeId,
                sme.currency(),
                reference,
                request.direction(),
                counterparty,
                request.issueDate(),
                request.dueDate(),
                breakdown.subtotal(),
                breakdown.taxAmount(),
                breakdown.totalAmount(),
                notes
            );
        } catch (DataIntegrityViolationException ex) {
            throw new ConflictException("Invoice reference already exists for this SME", ex);
        }
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public PagedInvoicesResponse listInvoices(
        UserProfile user,
        long smeId,
        Direction direction,
        PaymentStatus status,
        boolean overdueOnly,
        LocalDate asOfDate,
        String search,
        int page,
        int size
    ) {
        authorizationService.requireSmeReadAccess(user, smeId);
        if (page < 0) {
            throw new IllegalArgumentException("Page index must be zero or positive");
        }
        if (size < 1 || size > MAX_PAGE_SIZE) {
            throw new IllegalArgumentException("Page size must be between 1 and " + MAX_PAGE_SIZE);
        }
        if (overdueOnly && asOfDate == null) {
            throw new IllegalArgumentException("asOfDate is required when filtering overdue invoices");
        }
        SmeSummary sme = financialApiRepository.findSme(smeId);
        return repository.listInvoicesPaged(smeId, sme.currency(), direction, status, overdueOnly, asOfDate, search, page, size);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public InvoiceDetailResponse getInvoice(UserProfile user, long smeId, long invoiceId, LocalDate asOfDate) {
        authorizationService.requireSmeReadAccess(user, smeId);
        InvoiceRecordView invoice = repository.findInvoice(smeId, invoiceId, asOfDate);
        List<TransactionView> payments = repository.listPaymentsForInvoice(smeId, invoiceId, asOfDate);
        return new InvoiceDetailResponse(invoice, payments);
    }

    @Transactional
    public InvoiceRecordView updateInvoice(UserProfile user, long smeId, long invoiceId, UpdateInvoiceRequest request) {
        requireWritableActiveSme(user, smeId);
        if (request == null) {
            throw new IllegalArgumentException("Invoice update payload is required");
        }
        LockedInvoice locked = repository.lockInvoiceForUpdate(smeId, invoiceId);
        if (locked.recordedStatus() == PaymentStatus.CANCELLED) {
            throw new ConflictException("Cancelled invoices cannot be edited");
        }

        String nextReference = request.reference() == null
            ? locked.reference()
            : normalizeReference(request.reference());
        String nextCounterparty = request.counterparty() == null
            ? locked.counterparty()
            : normalizeOptionalText(request.counterparty(), MAX_COUNTERPARTY_LENGTH, "Counterparty");
        LocalDate nextIssueDate = request.issueDate() != null ? request.issueDate() : locked.issueDate();
        LocalDate nextDueDate = request.dueDate() != null ? request.dueDate() : locked.dueDate();
        if (nextDueDate.isBefore(nextIssueDate)) {
            throw new IllegalArgumentException("Due date must be on or after issue date");
        }
        String nextNotes = request.notes() == null
            ? locked.notes()
            : normalizeOptionalText(request.notes(), MAX_NOTES_LENGTH, "Notes");

        boolean updatingAmounts = request.subtotal() != null || request.taxAmount() != null || request.amount() != null;
        AmountBreakdown nextBreakdown;
        if (updatingAmounts) {
            String subParam = request.subtotal() != null ? request.subtotal()
                : (request.amount() == null ? MoneyCodec.format(locked.subtotal()) : null);
            String taxParam = request.taxAmount() != null ? request.taxAmount()
                : MoneyCodec.format(locked.taxAmount());
            String amtParam = request.amount();
            nextBreakdown = resolveAmounts(subParam, taxParam, amtParam);
        } else {
            nextBreakdown = new AmountBreakdown(locked.subtotal(), locked.taxAmount(), locked.totalAmount());
        }

        BigDecimal paidToDate = repository.sumActivePayments(smeId, invoiceId);
        if (nextBreakdown.totalAmount().compareTo(paidToDate) < 0) {
            throw new ConflictException("Updated invoice total cannot be less than payments already recorded");
        }

        PaymentStatus nextStatus = InvoiceManagementRepository.computeEffectiveStatus(
            locked.recordedStatus(), nextBreakdown.totalAmount(), paidToDate);

        try {
            repository.updateInvoiceFields(
                smeId,
                invoiceId,
                nextReference,
                nextCounterparty,
                nextIssueDate,
                nextDueDate,
                nextBreakdown.subtotal(),
                nextBreakdown.taxAmount(),
                nextBreakdown.totalAmount(),
                nextStatus,
                nextNotes
            );
        } catch (DataIntegrityViolationException ex) {
            throw new ConflictException("Invoice reference already exists for this SME", ex);
        }

        return repository.findInvoice(smeId, invoiceId, null);
    }

    @Transactional
    public InvoiceRecordView cancelInvoice(UserProfile user, long smeId, long invoiceId) {
        requireWritableActiveSme(user, smeId);
        LockedInvoice locked = repository.lockInvoiceForUpdate(smeId, invoiceId);
        if (locked.recordedStatus() == PaymentStatus.CANCELLED) {
            throw new ConflictException("Invoice is already cancelled");
        }
        BigDecimal activePaid = repository.sumActivePayments(smeId, invoiceId);
        if (activePaid.signum() > 0) {
            throw new ConflictException(
                "Cannot cancel an invoice with active recorded payments; void existing payments first");
        }
        repository.cancelInvoice(smeId, invoiceId);
        return repository.findInvoice(smeId, invoiceId, null);
    }

    @Transactional
    public InvoicePaymentResponse recordPayment(
        UserProfile user,
        long smeId,
        long invoiceId,
        RecordPaymentRequest request
    ) {
        requireWritableActiveSme(user, smeId);
        if (request == null) {
            throw new IllegalArgumentException("Payment payload is required");
        }
        if (request.bookedDate() == null) {
            throw new IllegalArgumentException("Payment booked date is required");
        }
        BigDecimal paymentAmount = MoneyCodec.parsePositive(request.amount());
        String idempotencyKey = normalizeOptionalText(
            request.idempotencyKey(), MAX_IDEMPOTENCY_KEY_LENGTH, "Idempotency key");
        if (idempotencyKey != null && repository.existsTransactionByIdempotencyKey(smeId, idempotencyKey)) {
            throw new ConflictException("Duplicate payment request detected");
        }

        // Row-level lock serializes concurrent payments against this invoice to prevent overpayment.
        LockedInvoice locked = repository.lockInvoiceForUpdate(smeId, invoiceId);
        if (locked.recordedStatus() == PaymentStatus.CANCELLED) {
            throw new ConflictException("Cannot record a payment for a cancelled invoice");
        }
        if (request.currency() != null && !request.currency().isBlank()) {
            String paymentCurrency = MoneyCodec.currency(request.currency());
            if (!locked.currency().equals(paymentCurrency)) {
                throw new IllegalArgumentException("Payment currency must match invoice currency");
            }
        }

        BigDecimal paidToDate = repository.sumActivePayments(smeId, invoiceId);
        BigDecimal outstanding = MoneyCodec.exact(locked.totalAmount().subtract(paidToDate).max(MoneyCodec.ZERO));
        if (outstanding.signum() <= 0) {
            throw new ConflictException("Invoice is already paid in full");
        }
        if (paymentAmount.compareTo(outstanding) > 0) {
            throw new ConflictException("Payment amount exceeds remaining outstanding balance");
        }

        String transactionType = locked.direction() == Direction.INFLOW
            ? "CUSTOMER_RECEIPT"
            : "SUPPLIER_PAYMENT";
        String description = normalizeOptionalText(
            request.description(), MAX_DESCRIPTION_LENGTH, "Description");
        if (description == null) {
            description = (locked.direction() == Direction.INFLOW ? "Receipt for " : "Payment for ") + locked.reference();
        }

        final TransactionView createdPayment;
        try {
            createdPayment = repository.insertPaymentTransaction(
                smeId,
                invoiceId,
                locked.currency(),
                request.bookedDate(),
                locked.direction(),
                transactionType,
                paymentAmount,
                description,
                idempotencyKey
            );
        } catch (DataIntegrityViolationException ex) {
            throw new ConflictException("Duplicate payment request detected", ex);
        }

        BigDecimal updatedPaid = MoneyCodec.exact(paidToDate.add(paymentAmount));
        PaymentStatus nextStatus = updatedPaid.compareTo(locked.totalAmount()) >= 0
            ? PaymentStatus.PAID
            : PaymentStatus.PARTIALLY_PAID;
        repository.updatePaymentStatus(smeId, invoiceId, nextStatus);

        InvoiceRecordView updatedInvoice = repository.findInvoice(smeId, invoiceId, null);
        return new InvoicePaymentResponse(createdPayment, updatedInvoice);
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

    private static AmountBreakdown resolveAmounts(String subtotalRaw, String taxRaw, String totalRaw) {
        BigDecimal tax = (taxRaw == null || taxRaw.isBlank())
            ? MoneyCodec.ZERO
            : MoneyCodec.parseNonNegative(taxRaw);

        boolean hasSubtotal = subtotalRaw != null && !subtotalRaw.isBlank();
        boolean hasTotal = totalRaw != null && !totalRaw.isBlank();
        if (!hasSubtotal && !hasTotal) {
            throw new IllegalArgumentException("Either subtotal or total amount is required");
        }

        if (hasSubtotal) {
            BigDecimal sub = MoneyCodec.parseNonNegative(subtotalRaw);
            BigDecimal computedTotal = MoneyCodec.exact(sub.add(tax));
            if (hasTotal) {
                BigDecimal suppliedTotal = MoneyCodec.parsePositive(totalRaw);
                if (suppliedTotal.compareTo(computedTotal) != 0) {
                    throw new IllegalArgumentException("Subtotal plus tax must equal invoice total amount");
                }
            }
            return new AmountBreakdown(sub, tax, MoneyCodec.positive(computedTotal));
        }

        BigDecimal total = MoneyCodec.parsePositive(totalRaw);
        if (tax.compareTo(total) > 0) {
            throw new IllegalArgumentException("Tax amount must not exceed invoice total amount");
        }
        BigDecimal sub = MoneyCodec.exact(total.subtract(tax));
        return new AmountBreakdown(sub, tax, total);
    }

    private static String normalizeReference(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new IllegalArgumentException("Invoice reference is required");
        }
        String trimmed = raw.trim();
        if (trimmed.length() > MAX_REFERENCE_LENGTH) {
            throw new IllegalArgumentException("Invoice reference must be at most " + MAX_REFERENCE_LENGTH + " characters");
        }
        return trimmed;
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

    private record AmountBreakdown(BigDecimal subtotal, BigDecimal taxAmount, BigDecimal totalAmount) { }
}
