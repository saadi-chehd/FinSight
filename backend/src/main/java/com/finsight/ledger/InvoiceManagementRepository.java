package com.finsight.ledger;

import com.finsight.api.FinancialApiModels.TransactionView;
import com.finsight.api.MoneyCodec;
import com.finsight.api.ResourceNotFoundException;
import com.finsight.financial.FinancialModels.Direction;
import com.finsight.financial.FinancialModels.PaymentStatus;
import com.finsight.ledger.LedgerModels.InvoiceRecordView;
import com.finsight.ledger.LedgerModels.PagedInvoicesResponse;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** PostgreSQL persistence and row-locked payment queries for invoices. */
@Repository
public class InvoiceManagementRepository {
    private final JdbcClient jdbc;

    public InvoiceManagementRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public InvoiceRecordView insertInvoice(
        long smeId,
        String currency,
        String reference,
        Direction direction,
        String counterparty,
        LocalDate issueDate,
        LocalDate dueDate,
        BigDecimal subtotal,
        BigDecimal taxAmount,
        BigDecimal totalAmount,
        String notes
    ) {
        long id = jdbc.sql("""
            INSERT INTO invoices (
                sme_id, currency, reference, direction, counterparty,
                subtotal, tax_amount, amount, issue_date, due_date,
                payment_status, notes, updated_at
            )
            VALUES (
                :smeId, :currency, :reference, :direction, :counterparty,
                :subtotal, :taxAmount, :totalAmount, :issueDate, :dueDate,
                'UNPAID', :notes, CURRENT_TIMESTAMP
            )
            RETURNING id
            """)
            .param("smeId", smeId)
            .param("currency", currency)
            .param("reference", reference)
            .param("direction", direction.name())
            .param("counterparty", counterparty)
            .param("subtotal", subtotal)
            .param("taxAmount", taxAmount)
            .param("totalAmount", totalAmount)
            .param("issueDate", issueDate)
            .param("dueDate", dueDate)
            .param("notes", notes)
            .query(Long.class)
            .single();

        return findInvoice(smeId, id, null);
    }

    public LockedInvoice lockInvoiceForUpdate(long smeId, long invoiceId) {
        return jdbc.sql("""
            SELECT id, sme_id, currency, reference, direction, counterparty,
                   issue_date, due_date, subtotal, tax_amount, amount,
                   payment_status, notes, cancelled_at, created_at, updated_at
            FROM invoices
            WHERE id = :invoiceId
              AND sme_id = :smeId
            FOR UPDATE
            """)
            .param("invoiceId", invoiceId)
            .param("smeId", smeId)
            .query((rs, row) -> new LockedInvoice(
                rs.getLong("id"),
                rs.getLong("sme_id"),
                rs.getString("currency"),
                rs.getString("reference"),
                Direction.valueOf(rs.getString("direction")),
                rs.getString("counterparty"),
                rs.getObject("issue_date", LocalDate.class),
                rs.getObject("due_date", LocalDate.class),
                MoneyCodec.exact(rs.getBigDecimal("subtotal") != null
                    ? rs.getBigDecimal("subtotal")
                    : rs.getBigDecimal("amount").subtract(rs.getBigDecimal("tax_amount"))),
                MoneyCodec.exact(rs.getBigDecimal("tax_amount")),
                MoneyCodec.exact(rs.getBigDecimal("amount")),
                PaymentStatus.valueOf(rs.getString("payment_status")),
                rs.getString("notes"),
                rs.getObject("cancelled_at", OffsetDateTime.class),
                rs.getObject("created_at", OffsetDateTime.class),
                rs.getObject("updated_at", OffsetDateTime.class)
            ))
            .optional()
            .orElseThrow(() -> new ResourceNotFoundException("Invoice not found for SME"));
    }

    public BigDecimal sumActivePayments(long smeId, long invoiceId) {
        BigDecimal sum = jdbc.sql("""
            SELECT COALESCE(SUM(amount), 0.00)
            FROM financial_transactions
            WHERE sme_id = :smeId
              AND invoice_id = :invoiceId
              AND voided_at IS NULL
            """)
            .param("smeId", smeId)
            .param("invoiceId", invoiceId)
            .query(BigDecimal.class)
            .single();
        return MoneyCodec.exact(sum);
    }

    public boolean existsTransactionByIdempotencyKey(long smeId, String idempotencyKey) {
        Integer found = jdbc.sql("""
            SELECT 1
            FROM financial_transactions
            WHERE sme_id = :smeId
              AND idempotency_key = :idempotencyKey
            LIMIT 1
            """)
            .param("smeId", smeId)
            .param("idempotencyKey", idempotencyKey)
            .query(Integer.class)
            .optional()
            .orElse(null);
        return found != null;
    }

    public TransactionView insertPaymentTransaction(
        long smeId,
        long invoiceId,
        String currency,
        LocalDate bookedDate,
        Direction direction,
        String transactionType,
        BigDecimal amount,
        String description,
        String idempotencyKey
    ) {
        return jdbc.sql("""
            INSERT INTO financial_transactions (
                sme_id, currency, invoice_id, booked_date, direction,
                transaction_type, amount, description, idempotency_key, updated_at
            )
            VALUES (
                :smeId, :currency, :invoiceId, :bookedDate, :direction,
                :transactionType, :amount, :description, :idempotencyKey, CURRENT_TIMESTAMP
            )
            RETURNING id, invoice_id, booked_date, currency, direction, transaction_type,
                      amount, description, voided_at, void_reason
            """)
            .param("smeId", smeId)
            .param("currency", currency)
            .param("invoiceId", invoiceId)
            .param("bookedDate", bookedDate)
            .param("direction", direction.name())
            .param("transactionType", transactionType)
            .param("amount", amount)
            .param("description", description)
            .param("idempotencyKey", idempotencyKey)
            .query((rs, row) -> new TransactionView(
                rs.getLong("id"),
                rs.getObject("invoice_id", Long.class),
                rs.getObject("booked_date", LocalDate.class),
                rs.getString("currency"),
                Direction.valueOf(rs.getString("direction")),
                rs.getString("transaction_type"),
                MoneyCodec.format(rs.getBigDecimal("amount")),
                rs.getString("description"),
                rs.getObject("voided_at", OffsetDateTime.class),
                rs.getString("void_reason")
            ))
            .single();
    }

    public void updateInvoiceFields(
        long smeId,
        long invoiceId,
        String reference,
        String counterparty,
        LocalDate issueDate,
        LocalDate dueDate,
        BigDecimal subtotal,
        BigDecimal taxAmount,
        BigDecimal totalAmount,
        PaymentStatus paymentStatus,
        String notes
    ) {
        jdbc.sql("""
            UPDATE invoices
            SET reference = :reference,
                counterparty = :counterparty,
                issue_date = :issueDate,
                due_date = :dueDate,
                subtotal = :subtotal,
                tax_amount = :taxAmount,
                amount = :totalAmount,
                payment_status = :paymentStatus,
                notes = :notes,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = :invoiceId
              AND sme_id = :smeId
            """)
            .param("reference", reference)
            .param("counterparty", counterparty)
            .param("issueDate", issueDate)
            .param("dueDate", dueDate)
            .param("subtotal", subtotal)
            .param("taxAmount", taxAmount)
            .param("totalAmount", totalAmount)
            .param("paymentStatus", paymentStatus.name())
            .param("notes", notes)
            .param("invoiceId", invoiceId)
            .param("smeId", smeId)
            .update();
    }

    public void updatePaymentStatus(long smeId, long invoiceId, PaymentStatus paymentStatus) {
        jdbc.sql("""
            UPDATE invoices
            SET payment_status = :paymentStatus,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = :invoiceId
              AND sme_id = :smeId
            """)
            .param("paymentStatus", paymentStatus.name())
            .param("invoiceId", invoiceId)
            .param("smeId", smeId)
            .update();
    }

    public void cancelInvoice(long smeId, long invoiceId) {
        jdbc.sql("""
            UPDATE invoices
            SET payment_status = 'CANCELLED',
                cancelled_at = CURRENT_TIMESTAMP,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = :invoiceId
              AND sme_id = :smeId
            """)
            .param("invoiceId", invoiceId)
            .param("smeId", smeId)
            .update();
    }

    public InvoiceRecordView findInvoice(long smeId, long invoiceId, LocalDate asOfDate) {
        String paidFilter = asOfDate != null
            ? "WHERE t.voided_at IS NULL AND t.booked_date <= :asOfDate"
            : "WHERE t.voided_at IS NULL";
        String issueClause = asOfDate != null
            ? "\n  AND i.issue_date <= :asOfDate"
            : "";
        JdbcClient.StatementSpec spec = jdbc.sql("""
            SELECT i.id, i.sme_id, i.reference, i.direction, i.counterparty,
                   i.issue_date, i.due_date, i.currency,
                   COALESCE(i.subtotal, i.amount - i.tax_amount) AS subtotal,
                   i.tax_amount, i.amount AS total_amount, i.payment_status AS recorded_status,
                   i.notes, i.cancelled_at, i.created_at, i.updated_at,
                   COALESCE(SUM(t.amount) FILTER (%s), 0.00) AS paid_to_date
            FROM invoices i
            LEFT JOIN financial_transactions t
                   ON t.invoice_id = i.id AND t.sme_id = i.sme_id
            WHERE i.sme_id = :smeId
              AND i.id = :invoiceId%s
            GROUP BY i.id
            """.formatted(paidFilter, issueClause))
            .param("smeId", smeId)
            .param("invoiceId", invoiceId);
        if (asOfDate != null) {
            spec = spec.param("asOfDate", asOfDate);
        }
        return spec
            .query((rs, row) -> mapInvoiceRecord(rs, asOfDate))
            .optional()
            .orElseThrow(() -> new ResourceNotFoundException("Invoice not found for SME"));
    }

    public List<TransactionView> listPaymentsForInvoice(long smeId, long invoiceId) {
        return listPaymentsForInvoice(smeId, invoiceId, null);
    }

    public List<TransactionView> listPaymentsForInvoice(long smeId, long invoiceId, LocalDate asOfDate) {
        String bookedClause = asOfDate != null
            ? "\n  AND booked_date <= :asOfDate"
            : "";
        JdbcClient.StatementSpec spec = jdbc.sql("""
            SELECT id, invoice_id, booked_date, currency, direction, transaction_type,
                   amount, description, voided_at, void_reason
            FROM financial_transactions
            WHERE sme_id = :smeId
              AND invoice_id = :invoiceId%s
            ORDER BY booked_date, id
            """.formatted(bookedClause))
            .param("smeId", smeId)
            .param("invoiceId", invoiceId);
        if (asOfDate != null) {
            spec = spec.param("asOfDate", asOfDate);
        }
        return spec
            .query((rs, row) -> new TransactionView(
                rs.getLong("id"),
                rs.getObject("invoice_id", Long.class),
                rs.getObject("booked_date", LocalDate.class),
                rs.getString("currency"),
                Direction.valueOf(rs.getString("direction")),
                rs.getString("transaction_type"),
                MoneyCodec.format(rs.getBigDecimal("amount")),
                rs.getString("description"),
                rs.getObject("voided_at", OffsetDateTime.class),
                rs.getString("void_reason")
            ))
            .list();
    }

    public PagedInvoicesResponse listInvoicesPaged(
        long smeId,
        String currency,
        Direction direction,
        PaymentStatus status,
        boolean overdueOnly,
        LocalDate asOfDate,
        String search,
        int page,
        int size
    ) {
        StringBuilder filterWhere = new StringBuilder(" WHERE 1=1");
        if (direction != null) {
            filterWhere.append(" AND direction = :direction");
        }
        if (status != null) {
            filterWhere.append(" AND effective_status = :status");
        }
        if (overdueOnly) {
            filterWhere.append(" AND effective_status IN ('UNPAID', 'PARTIALLY_PAID') AND due_date < :asOfDate");
        }
        if (search != null && !search.isBlank()) {
            filterWhere.append(" AND (reference ILIKE :searchPattern OR COALESCE(counterparty, '') ILIKE :searchPattern)");
        }

        String paidFilter = asOfDate != null
            ? "WHERE t.voided_at IS NULL AND t.booked_date <= :asOfDate"
            : "WHERE t.voided_at IS NULL";
        String issueClause = asOfDate != null
            ? "\n  AND i.issue_date <= :asOfDate"
            : "";

        String baseCte = """
            WITH invoice_paid AS (
                SELECT i.id, i.sme_id, i.reference, i.direction, i.counterparty,
                       i.issue_date, i.due_date, i.currency,
                       COALESCE(i.subtotal, i.amount - i.tax_amount) AS subtotal,
                       i.tax_amount, i.amount AS total_amount,
                       i.payment_status AS recorded_status,
                       i.notes, i.cancelled_at, i.created_at, i.updated_at,
                       COALESCE(SUM(t.amount) FILTER (%s), 0.00) AS paid_to_date
                FROM invoices i
                LEFT JOIN financial_transactions t
                       ON t.invoice_id = i.id AND t.sme_id = i.sme_id
                WHERE i.sme_id = :smeId%s
                GROUP BY i.id
            ),
            enriched AS (
                SELECT *,
                       CASE
                           WHEN recorded_status = 'CANCELLED' THEN 'CANCELLED'
                           WHEN paid_to_date = 0.00 THEN 'UNPAID'
                           WHEN paid_to_date < total_amount THEN 'PARTIALLY_PAID'
                           ELSE 'PAID'
                       END AS effective_status
                FROM invoice_paid
            )
            """.formatted(paidFilter, issueClause);

        String countSql = baseCte + "SELECT COUNT(*) FROM enriched" + filterWhere;
        long totalElements = bindFilterParams(
            jdbc.sql(countSql), smeId, direction, status, asOfDate, search
        ).query(Long.class).single();

        String pageSql = baseCte
            + "SELECT * FROM enriched" + filterWhere
            + " ORDER BY issue_date DESC, id DESC LIMIT :limit OFFSET :offset";
        List<InvoiceRecordView> items = bindFilterParams(
            jdbc.sql(pageSql), smeId, direction, status, asOfDate, search
        )
            .param("limit", size)
            .param("offset", (long) page * size)
            .query((rs, row) -> mapInvoiceRecord(rs, asOfDate))
            .list();

        int totalPages = totalElements == 0 ? 0 : (int) Math.ceil((double) totalElements / size);
        return new PagedInvoicesResponse(smeId, currency, asOfDate, page, size, totalElements, totalPages, items);
    }

    private static JdbcClient.StatementSpec bindFilterParams(
        JdbcClient.StatementSpec spec,
        long smeId,
        Direction direction,
        PaymentStatus status,
        LocalDate asOfDate,
        String search
    ) {
        JdbcClient.StatementSpec bound = spec.param("smeId", smeId);
        if (direction != null) {
            bound = bound.param("direction", direction.name());
        }
        if (status != null) {
            bound = bound.param("status", status.name());
        }
        if (asOfDate != null) {
            bound = bound.param("asOfDate", asOfDate);
        }
        if (search != null && !search.isBlank()) {
            bound = bound.param("searchPattern", "%" + escapeLike(search.trim()) + "%");
        }
        return bound;
    }

    private static String escapeLike(String value) {
        return value
            .replace("\\", "\\\\")
            .replace("%", "\\%")
            .replace("_", "\\_");
    }

    private static InvoiceRecordView mapInvoiceRecord(ResultSet rs, LocalDate asOfDate) throws SQLException {
        Direction direction = Direction.valueOf(rs.getString("direction"));
        BigDecimal subtotal = MoneyCodec.exact(rs.getBigDecimal("subtotal"));
        BigDecimal taxAmount = MoneyCodec.exact(rs.getBigDecimal("tax_amount"));
        BigDecimal totalAmount = MoneyCodec.exact(rs.getBigDecimal("total_amount"));
        BigDecimal paidToDate = MoneyCodec.exact(rs.getBigDecimal("paid_to_date"));
        PaymentStatus recordedStatus = PaymentStatus.valueOf(rs.getString("recorded_status"));
        LocalDate dueDate = rs.getObject("due_date", LocalDate.class);

        boolean cancelled = recordedStatus == PaymentStatus.CANCELLED;
        BigDecimal outstanding = cancelled
            ? MoneyCodec.ZERO
            : MoneyCodec.exact(totalAmount.subtract(paidToDate).max(MoneyCodec.ZERO));
        PaymentStatus effectiveStatus = computeEffectiveStatus(recordedStatus, totalAmount, paidToDate);
        boolean overdue = asOfDate != null && !cancelled && outstanding.signum() > 0 && dueDate.isBefore(asOfDate);

        return new InvoiceRecordView(
            rs.getLong("id"),
            rs.getLong("sme_id"),
            rs.getString("reference"),
            direction,
            rs.getString("counterparty"),
            rs.getObject("issue_date", LocalDate.class),
            dueDate,
            rs.getString("currency"),
            MoneyCodec.format(subtotal),
            MoneyCodec.format(taxAmount),
            MoneyCodec.format(totalAmount),
            MoneyCodec.format(paidToDate),
            MoneyCodec.format(outstanding),
            recordedStatus,
            effectiveStatus,
            overdue,
            rs.getString("notes"),
            rs.getObject("cancelled_at", OffsetDateTime.class),
            rs.getObject("created_at", OffsetDateTime.class),
            rs.getObject("updated_at", OffsetDateTime.class)
        );
    }

    public static PaymentStatus computeEffectiveStatus(
        PaymentStatus recordedStatus,
        BigDecimal totalAmount,
        BigDecimal paidToDate
    ) {
        if (recordedStatus == PaymentStatus.CANCELLED) {
            return PaymentStatus.CANCELLED;
        }
        if (paidToDate.signum() == 0) {
            return PaymentStatus.UNPAID;
        }
        return paidToDate.compareTo(totalAmount) < 0
            ? PaymentStatus.PARTIALLY_PAID
            : PaymentStatus.PAID;
    }

    public record LockedInvoice(
        long id,
        long smeId,
        String currency,
        String reference,
        Direction direction,
        String counterparty,
        LocalDate issueDate,
        LocalDate dueDate,
        BigDecimal subtotal,
        BigDecimal taxAmount,
        BigDecimal totalAmount,
        PaymentStatus recordedStatus,
        String notes,
        OffsetDateTime cancelledAt,
        OffsetDateTime createdAt,
        OffsetDateTime updatedAt
    ) { }
}
