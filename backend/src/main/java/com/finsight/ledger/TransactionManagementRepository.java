package com.finsight.ledger;

import com.finsight.api.FinancialApiModels.TransactionView;
import com.finsight.api.MoneyCodec;
import com.finsight.api.ResourceNotFoundException;
import com.finsight.financial.FinancialModels.Direction;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Optional;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** PostgreSQL persistence and row-locked mutations for standalone and linked transactions. */
@Repository
public class TransactionManagementRepository {
    private final JdbcClient jdbc;

    public TransactionManagementRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public boolean existsByIdempotencyKey(long smeId, String idempotencyKey) {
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

    public TransactionView insertStandaloneTransaction(
        long smeId,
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
                :smeId, :currency, NULL, :bookedDate, :direction,
                :transactionType, :amount, :description, :idempotencyKey, CURRENT_TIMESTAMP
            )
            RETURNING id, invoice_id, booked_date, currency, direction, transaction_type,
                      amount, description, voided_at, void_reason
            """)
            .param("smeId", smeId)
            .param("currency", currency)
            .param("bookedDate", bookedDate)
            .param("direction", direction.name())
            .param("transactionType", transactionType)
            .param("amount", amount)
            .param("description", description)
            .param("idempotencyKey", idempotencyKey)
            .query(TransactionManagementRepository::mapView)
            .single();
    }

    public Optional<Long> findInvoiceIdForTransaction(long smeId, long transactionId) {
        TransactionInvoiceRef ref = jdbc.sql("""
            SELECT invoice_id
            FROM financial_transactions
            WHERE id = :transactionId
              AND sme_id = :smeId
            """)
            .param("transactionId", transactionId)
            .param("smeId", smeId)
            .query((rs, row) -> new TransactionInvoiceRef(rs.getObject("invoice_id", Long.class)))
            .optional()
            .orElseThrow(() -> new ResourceNotFoundException("Transaction not found for SME"));
        return Optional.ofNullable(ref.invoiceId());
    }

    public LockedTransaction lockTransactionForUpdate(long smeId, long transactionId) {
        return jdbc.sql("""
            SELECT id, sme_id, currency, invoice_id, booked_date, direction,
                   transaction_type, amount, description, voided_at, void_reason
            FROM financial_transactions
            WHERE id = :transactionId
              AND sme_id = :smeId
            FOR UPDATE
            """)
            .param("transactionId", transactionId)
            .param("smeId", smeId)
            .query((rs, row) -> new LockedTransaction(
                rs.getLong("id"),
                rs.getLong("sme_id"),
                rs.getString("currency"),
                rs.getObject("invoice_id", Long.class),
                rs.getObject("booked_date", LocalDate.class),
                Direction.valueOf(rs.getString("direction")),
                rs.getString("transaction_type"),
                MoneyCodec.exact(rs.getBigDecimal("amount")),
                rs.getString("description"),
                rs.getObject("voided_at", OffsetDateTime.class),
                rs.getString("void_reason")
            ))
            .optional()
            .orElseThrow(() -> new ResourceNotFoundException("Transaction not found for SME"));
    }

    public TransactionView updateTransaction(
        long smeId,
        long transactionId,
        LocalDate bookedDate,
        String transactionType,
        BigDecimal amount,
        String description
    ) {
        return jdbc.sql("""
            UPDATE financial_transactions
            SET booked_date = :bookedDate,
                transaction_type = :transactionType,
                amount = :amount,
                description = :description,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = :transactionId
              AND sme_id = :smeId
            RETURNING id, invoice_id, booked_date, currency, direction, transaction_type,
                      amount, description, voided_at, void_reason
            """)
            .param("bookedDate", bookedDate)
            .param("transactionType", transactionType)
            .param("amount", amount)
            .param("description", description)
            .param("transactionId", transactionId)
            .param("smeId", smeId)
            .query(TransactionManagementRepository::mapView)
            .single();
    }

    public TransactionView voidTransaction(long smeId, long transactionId, String reason) {
        return jdbc.sql("""
            UPDATE financial_transactions
            SET voided_at = CURRENT_TIMESTAMP,
                void_reason = :reason,
                updated_at = CURRENT_TIMESTAMP
            WHERE id = :transactionId
              AND sme_id = :smeId
            RETURNING id, invoice_id, booked_date, currency, direction, transaction_type,
                      amount, description, voided_at, void_reason
            """)
            .param("reason", reason)
            .param("transactionId", transactionId)
            .param("smeId", smeId)
            .query(TransactionManagementRepository::mapView)
            .single();
    }

    private static TransactionView mapView(ResultSet rs, int row) throws SQLException {
        return new TransactionView(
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
        );
    }

    private record TransactionInvoiceRef(Long invoiceId) { }

    public record LockedTransaction(
        long id,
        long smeId,
        String currency,
        Long invoiceId,
        LocalDate bookedDate,
        Direction direction,
        String transactionType,
        BigDecimal amount,
        String description,
        OffsetDateTime voidedAt,
        String voidReason
    ) { }
}
