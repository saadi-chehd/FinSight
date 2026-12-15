package com.finsight.sme;

import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.MoneyCodec;
import com.finsight.api.ResourceNotFoundException;
import com.finsight.sme.SmeManagementModels.OpeningBalanceAuditEntry;
import java.math.BigDecimal;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** PostgreSQL persistence for real SME CRUD, soft archiving, and audited opening cash balances. */
@Repository
public class SmeManagementRepository {
    private final JdbcClient jdbc;

    public SmeManagementRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public SmeSummary createRealSme(
        String name,
        String currency,
        LocalDate openingCashDate,
        BigDecimal openingCashAmount
    ) {
        return jdbc.sql("""
            INSERT INTO smes (
                name, currency, is_synthetic,
                opening_cash_date, opening_cash_amount, opening_cash_updated_at
            )
            VALUES (
                :name, :currency, FALSE,
                :openingCashDate, :openingCashAmount,
                CASE WHEN :openingCashDate IS NULL THEN NULL ELSE CURRENT_TIMESTAMP END
            )
            RETURNING id, name, currency, created_at, is_synthetic, archived_at,
                      opening_cash_date, opening_cash_amount, opening_cash_updated_at
            """)
            .param("name", name)
            .param("currency", currency)
            .param("openingCashDate", openingCashDate)
            .param("openingCashAmount", openingCashAmount)
            .query(SmeManagementRepository::mapSme)
            .single();
    }

    public SmeSummary findSmeForUpdate(long smeId) {
        return jdbc.sql("""
            SELECT id, name, currency, created_at, is_synthetic, archived_at,
                   opening_cash_date, opening_cash_amount, opening_cash_updated_at
            FROM smes
            WHERE id = :smeId
            FOR UPDATE
            """)
            .param("smeId", smeId)
            .query(SmeManagementRepository::mapSme)
            .optional()
            .orElseThrow(() -> new ResourceNotFoundException("Unknown SME"));
    }

    public SmeSummary findSmeForShare(long smeId) {
        return jdbc.sql("""
            SELECT id, name, currency, created_at, is_synthetic, archived_at,
                   opening_cash_date, opening_cash_amount, opening_cash_updated_at
            FROM smes
            WHERE id = :smeId
            FOR SHARE
            """)
            .param("smeId", smeId)
            .query(SmeManagementRepository::mapSme)
            .optional()
            .orElseThrow(() -> new ResourceNotFoundException("Unknown SME"));
    }

    public boolean hasFinancialRecords(long smeId) {
        Integer found = jdbc.sql("""
            SELECT CASE
                WHEN EXISTS (SELECT 1 FROM invoices WHERE sme_id = :smeId)
                  OR EXISTS (SELECT 1 FROM financial_transactions WHERE sme_id = :smeId)
                  OR EXISTS (SELECT 1 FROM scenarios WHERE sme_id = :smeId)
                  OR EXISTS (SELECT 1 FROM sme_opening_balance_audit WHERE sme_id = :smeId)
                THEN 1 ELSE 0
            END
            """)
            .param("smeId", smeId)
            .query(Integer.class)
            .single();
        return found != null && found > 0;
    }

    public SmeSummary updateSme(long smeId, String name, String currency) {
        return jdbc.sql("""
            UPDATE smes
            SET name = :name,
                currency = :currency
            WHERE id = :smeId
            RETURNING id, name, currency, created_at, is_synthetic, archived_at,
                      opening_cash_date, opening_cash_amount, opening_cash_updated_at
            """)
            .param("smeId", smeId)
            .param("name", name)
            .param("currency", currency)
            .query(SmeManagementRepository::mapSme)
            .single();
    }

    public SmeSummary archiveSme(long smeId) {
        return jdbc.sql("""
            UPDATE smes
            SET archived_at = CURRENT_TIMESTAMP
            WHERE id = :smeId
            RETURNING id, name, currency, created_at, is_synthetic, archived_at,
                      opening_cash_date, opening_cash_amount, opening_cash_updated_at
            """)
            .param("smeId", smeId)
            .query(SmeManagementRepository::mapSme)
            .single();
    }

    public SmeSummary updateOpeningBalance(long smeId, LocalDate openingDate, BigDecimal openingAmount) {
        return jdbc.sql("""
            UPDATE smes
            SET opening_cash_date = :openingDate,
                opening_cash_amount = :openingAmount,
                opening_cash_updated_at = clock_timestamp()
            WHERE id = :smeId
            RETURNING id, name, currency, created_at, is_synthetic, archived_at,
                      opening_cash_date, opening_cash_amount, opening_cash_updated_at
            """)
            .param("smeId", smeId)
            .param("openingDate", openingDate)
            .param("openingAmount", openingAmount)
            .query(SmeManagementRepository::mapSme)
            .single();
    }

    public void insertOpeningBalanceAudit(
        long smeId,
        String currency,
        LocalDate previousDate,
        BigDecimal previousAmount,
        LocalDate newDate,
        BigDecimal newAmount,
        long changedByUserId,
        String note
    ) {
        jdbc.sql("""
            INSERT INTO sme_opening_balance_audit (
                sme_id, currency, previous_date, previous_amount,
                new_date, new_amount, changed_by_user_id, note, created_at
            )
            VALUES (
                :smeId, :currency, :previousDate, :previousAmount,
                :newDate, :newAmount, :changedByUserId, :note, clock_timestamp()
            )
            """)
            .param("smeId", smeId)
            .param("currency", currency)
            .param("previousDate", previousDate)
            .param("previousAmount", previousAmount)
            .param("newDate", newDate)
            .param("newAmount", newAmount)
            .param("changedByUserId", changedByUserId)
            .param("note", note)
            .update();
    }

    public List<OpeningBalanceAuditEntry> listOpeningBalanceAudit(long smeId) {
        return jdbc.sql("""
            SELECT id, sme_id, currency, previous_date, previous_amount,
                   new_date, new_amount, changed_by_user_id, note, created_at
            FROM sme_opening_balance_audit
            WHERE sme_id = :smeId
            ORDER BY id DESC
            """)
            .param("smeId", smeId)
            .query((rs, row) -> {
                BigDecimal prevAmt = rs.getBigDecimal("previous_amount");
                return new OpeningBalanceAuditEntry(
                    rs.getLong("id"),
                    rs.getLong("sme_id"),
                    rs.getString("currency"),
                    rs.getObject("previous_date", LocalDate.class),
                    prevAmt == null ? null : MoneyCodec.format(prevAmt),
                    rs.getObject("new_date", LocalDate.class),
                    MoneyCodec.format(rs.getBigDecimal("new_amount")),
                    rs.getObject("changed_by_user_id", Long.class),
                    rs.getString("note"),
                    rs.getObject("created_at", OffsetDateTime.class)
                );
            })
            .list();
    }

    private static SmeSummary mapSme(ResultSet rs, int row) throws SQLException {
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
    }
}
