package com.finsight.api;

import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.FinancialApiModels.TransactionView;
import com.finsight.api.FinancialApiModels.TransactionsResponse;
import com.finsight.financial.FinancialModels.Direction;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

/** Read-only JDBC queries for SME retrieval and transaction filtering/pagination. */
@Repository
public class FinancialApiRepository {
    private final JdbcClient jdbc;

    public FinancialApiRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public SmeSummary findSme(long smeId) {
        return jdbc.sql("""
                SELECT id, name, currency, created_at, is_synthetic, archived_at,
                       opening_cash_date, opening_cash_amount, opening_cash_updated_at
                FROM smes
                WHERE id = :smeId
                """)
            .param("smeId", smeId)
            .query((rs, row) -> {
                BigDecimal openingAmount = rs.getBigDecimal("opening_cash_amount");
                return new SmeSummary(
                    rs.getLong("id"),
                    rs.getString("name"),
                    rs.getString("currency"),
                    rs.getObject("created_at", OffsetDateTime.class),
                    rs.getBoolean("is_synthetic"),
                    rs.getObject("archived_at", OffsetDateTime.class),
                    rs.getObject("opening_cash_date", LocalDate.class),
                    openingAmount == null ? null : MoneyCodec.format(openingAmount),
                    rs.getObject("opening_cash_updated_at", OffsetDateTime.class)
                );
            })
            .optional()
            .orElseThrow(() -> new ResourceNotFoundException("Unknown SME"));
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public TransactionsResponse findTransactions(long smeId, LocalDate from, LocalDate to) {
        return findTransactions(smeId, from, to, null, null, false, null, null);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public TransactionsResponse findTransactions(
        long smeId,
        LocalDate from,
        LocalDate to,
        Direction direction,
        String transactionType,
        boolean includeVoided,
        Integer page,
        Integer size
    ) {
        String currency = jdbc.sql("SELECT currency FROM smes WHERE id = :smeId")
            .param("smeId", smeId)
            .query(String.class)
            .optional()
            .orElseThrow(() -> new ResourceNotFoundException("Unknown SME"));

        StringBuilder where = new StringBuilder(" WHERE sme_id = :smeId");
        if (!includeVoided) {
            where.append(" AND voided_at IS NULL");
        }
        if (from != null) {
            where.append(" AND booked_date >= :from");
        }
        if (to != null) {
            where.append(" AND booked_date <= :to");
        }
        if (direction != null) {
            where.append(" AND direction = :direction");
        }
        if (transactionType != null && !transactionType.isBlank()) {
            where.append(" AND transaction_type = :transactionType");
        }

        String countSql = "SELECT COUNT(*) FROM financial_transactions" + where;
        JdbcClient.StatementSpec countSpec = bindFilterParams(jdbc.sql(countSql), smeId, from, to, direction, transactionType);
        long totalCount = countSpec.query(Long.class).single();

        StringBuilder dataSql = new StringBuilder("""
            SELECT id, invoice_id, booked_date, currency, direction, transaction_type, amount, description, voided_at, void_reason
            FROM financial_transactions
            """).append(where).append(" ORDER BY booked_date, id");

        boolean paged = page != null && size != null;
        if (paged) {
            dataSql.append(" LIMIT :limit OFFSET :offset");
        }

        JdbcClient.StatementSpec dataSpec = bindFilterParams(jdbc.sql(dataSql.toString()), smeId, from, to, direction, transactionType);
        if (paged) {
            dataSpec = dataSpec.param("limit", size).param("offset", (long) page * size);
        }

        List<TransactionView> transactions = dataSpec.query((rs, row) -> new TransactionView(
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

        int resolvedTotalPages = paged
            ? (totalCount == 0 ? 0 : (int) Math.ceil((double) totalCount / size))
            : (totalCount == 0 ? 0 : 1);

        return new TransactionsResponse(smeId, currency, from, to, transactions, page, size, totalCount, resolvedTotalPages);
    }

    private static JdbcClient.StatementSpec bindFilterParams(
        JdbcClient.StatementSpec spec,
        long smeId,
        LocalDate from,
        LocalDate to,
        Direction direction,
        String transactionType
    ) {
        JdbcClient.StatementSpec bound = spec.param("smeId", smeId);
        if (from != null) {
            bound = bound.param("from", from);
        }
        if (to != null) {
            bound = bound.param("to", to);
        }
        if (direction != null) {
            bound = bound.param("direction", direction.name());
        }
        if (transactionType != null && !transactionType.isBlank()) {
            bound = bound.param("transactionType", transactionType.trim());
        }
        return bound;
    }
}
