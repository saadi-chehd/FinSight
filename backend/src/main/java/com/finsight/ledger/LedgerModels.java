package com.finsight.ledger;

import com.finsight.api.FinancialApiModels.TransactionView;
import com.finsight.financial.FinancialModels.Direction;
import com.finsight.financial.FinancialModels.PaymentStatus;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;

/** Request and response DTOs for invoice, payment, and ledger transaction management. */
public final class LedgerModels {
    private LedgerModels() { }

    public record CreateInvoiceRequest(
        String reference,
        Direction direction,
        String counterparty,
        LocalDate issueDate,
        LocalDate dueDate,
        String currency,
        String subtotal,
        String taxAmount,
        String amount,
        String notes
    ) { }

    public record UpdateInvoiceRequest(
        String reference,
        String counterparty,
        LocalDate issueDate,
        LocalDate dueDate,
        String subtotal,
        String taxAmount,
        String amount,
        String notes
    ) { }

    public record RecordPaymentRequest(
        LocalDate bookedDate,
        String amount,
        String currency,
        String description,
        String idempotencyKey
    ) { }

    public record InvoiceRecordView(
        long id,
        long smeId,
        String reference,
        Direction direction,
        String counterparty,
        LocalDate issueDate,
        LocalDate dueDate,
        String currency,
        String subtotal,
        String taxAmount,
        String totalAmount,
        String paidToDate,
        String outstanding,
        PaymentStatus recordedStatus,
        PaymentStatus effectiveStatus,
        boolean overdue,
        String notes,
        OffsetDateTime cancelledAt,
        OffsetDateTime createdAt,
        OffsetDateTime updatedAt
    ) { }

    public record InvoiceDetailResponse(
        InvoiceRecordView invoice,
        List<TransactionView> payments
    ) {
        public InvoiceDetailResponse {
            payments = List.copyOf(payments);
        }
    }

    public record PagedInvoicesResponse(
        long smeId,
        String currency,
        LocalDate asOfDate,
        int page,
        int size,
        long totalElements,
        int totalPages,
        List<InvoiceRecordView> items
    ) {
        public PagedInvoicesResponse {
            items = List.copyOf(items);
        }
    }

    public record InvoicePaymentResponse(
        TransactionView payment,
        InvoiceRecordView invoice
    ) { }

    public record CreateTransactionRequest(
        LocalDate bookedDate,
        Direction direction,
        String transactionType,
        String amount,
        String currency,
        String description,
        String idempotencyKey
    ) { }

    public record UpdateTransactionRequest(
        LocalDate bookedDate,
        String transactionType,
        String amount,
        String description
    ) { }

    public record VoidTransactionRequest(
        String reason
    ) { }
}
