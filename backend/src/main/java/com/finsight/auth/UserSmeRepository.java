package com.finsight.auth;

import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.MoneyCodec;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** JDBC repository for explicit multi-tenant user_smes ownership and analyst assignments. */
@Repository
public class UserSmeRepository {
    public static final String ROLE_OWNER = "OWNER";
    public static final String ROLE_ASSIGNED_ANALYST = "ASSIGNED_ANALYST";

    private final JdbcClient jdbc;

    public UserSmeRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public boolean hasAccess(long userId, long smeId, String relationshipRole) {
        Integer found = jdbc.sql("""
            SELECT 1
            FROM user_smes
            WHERE user_id = :userId
              AND sme_id = :smeId
              AND relationship_role = :relationshipRole
            LIMIT 1
            """)
            .param("userId", userId)
            .param("smeId", smeId)
            .param("relationshipRole", relationshipRole)
            .query(Integer.class)
            .optional()
            .orElse(null);
        return found != null;
    }

    public boolean hasSyntheticAccess(long userId, long smeId, String relationshipRole) {
        Integer found = jdbc.sql("""
            SELECT 1
            FROM user_smes us
            JOIN smes s ON s.id = us.sme_id
            WHERE us.user_id = :userId
              AND us.sme_id = :smeId
              AND us.relationship_role = :relationshipRole
              AND s.is_synthetic = TRUE
            LIMIT 1
            """)
            .param("userId", userId)
            .param("smeId", smeId)
            .param("relationshipRole", relationshipRole)
            .query(Integer.class)
            .optional()
            .orElse(null);
        return found != null;
    }

    public boolean hasRealOwnerAccess(long userId, long smeId) {
        Integer found = jdbc.sql("""
            SELECT 1
            FROM user_smes us
            JOIN smes s ON s.id = us.sme_id
            WHERE us.user_id = :userId
              AND us.sme_id = :smeId
              AND us.relationship_role = :relationshipRole
              AND s.is_synthetic = FALSE
            LIMIT 1
            """)
            .param("userId", userId)
            .param("smeId", smeId)
            .param("relationshipRole", ROLE_OWNER)
            .query(Integer.class)
            .optional()
            .orElse(null);
        return found != null;
    }

    public List<SmeSummary> findAccessibleSmes(long userId, String relationshipRole) {
        return findAccessibleSmes(userId, relationshipRole, false);
    }

    public List<SmeSummary> findAccessibleSmes(long userId, String relationshipRole, boolean includeArchived) {
        String archiveClause = includeArchived ? "" : " AND s.archived_at IS NULL ";
        return jdbc.sql("""
            SELECT s.id, s.name, s.currency, s.created_at, s.is_synthetic, s.archived_at,
                   s.opening_cash_date, s.opening_cash_amount, s.opening_cash_updated_at
            FROM smes s
            JOIN user_smes us ON us.sme_id = s.id
            WHERE us.user_id = :userId
              AND us.relationship_role = :relationshipRole
            """ + archiveClause + "\nORDER BY s.id\n")
            .param("userId", userId)
            .param("relationshipRole", relationshipRole)
            .query(UserSmeRepository::mapSmeSummary)
            .list();
    }

    public List<SmeSummary> findAccessibleSyntheticSmes(long userId, String relationshipRole) {
        return findAccessibleSyntheticSmes(userId, relationshipRole, false);
    }

    public List<SmeSummary> findAccessibleSyntheticSmes(long userId, String relationshipRole, boolean includeArchived) {
        String archiveClause = includeArchived ? "" : " AND s.archived_at IS NULL ";
        return jdbc.sql("""
            SELECT s.id, s.name, s.currency, s.created_at, s.is_synthetic, s.archived_at,
                   s.opening_cash_date, s.opening_cash_amount, s.opening_cash_updated_at
            FROM smes s
            JOIN user_smes us ON us.sme_id = s.id
            WHERE us.user_id = :userId
              AND us.relationship_role = :relationshipRole
              AND s.is_synthetic = TRUE
            """ + archiveClause + "\nORDER BY s.id\n")
            .param("userId", userId)
            .param("relationshipRole", relationshipRole)
            .query(UserSmeRepository::mapSmeSummary)
            .list();
    }

    private static SmeSummary mapSmeSummary(java.sql.ResultSet rs, int row) throws java.sql.SQLException {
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

    public int revokeInvalidDemoAssignments(long userId, String expectedRelationshipRole) {
        return jdbc.sql("""
            DELETE FROM user_smes
            WHERE user_id = :userId
              AND (
                relationship_role <> :expectedRelationshipRole
                OR NOT EXISTS (
                    SELECT 1 FROM smes s
                    WHERE s.id = user_smes.sme_id
                      AND s.is_synthetic = TRUE
                )
              )
            """)
            .param("userId", userId)
            .param("expectedRelationshipRole", expectedRelationshipRole)
            .update();
    }

    public boolean assignSme(long userId, long smeId, String relationshipRole) {
        int inserted = jdbc.sql("""
            INSERT INTO user_smes (user_id, sme_id, relationship_role)
            VALUES (:userId, :smeId, :relationshipRole)
            ON CONFLICT (user_id, sme_id) DO NOTHING
            """)
            .param("userId", userId)
            .param("smeId", smeId)
            .param("relationshipRole", relationshipRole)
            .update();
        return inserted > 0;
    }

    public boolean revokeSme(long userId, long smeId) {
        int deleted = jdbc.sql("""
            DELETE FROM user_smes
            WHERE user_id = :userId
              AND sme_id = :smeId
            """)
            .param("userId", userId)
            .param("smeId", smeId)
            .update();
        return deleted > 0;
    }

    public List<Long> findSyntheticDemoSmeIds() {
        return jdbc.sql("""
            SELECT id
            FROM smes
            WHERE is_synthetic = TRUE
            ORDER BY id
            """)
            .query(Long.class)
            .list();
    }

    public List<SmeAssignmentView> listAssignments(String optionalEmail) {
        String normalized = AuthRepository.normalizeEmail(optionalEmail);
        if (normalized.isEmpty()) {
            return jdbc.sql("""
                SELECT us.id, u.email, u.role AS user_role, us.sme_id, s.name AS sme_name,
                       us.relationship_role, us.created_at
                FROM user_smes us
                JOIN app_users u ON u.id = us.user_id
                JOIN smes s ON s.id = us.sme_id
                ORDER BY u.email, us.sme_id
                """)
                .query((rs, row) -> new SmeAssignmentView(
                    rs.getLong("id"),
                    rs.getString("email"),
                    rs.getString("user_role"),
                    rs.getLong("sme_id"),
                    rs.getString("sme_name"),
                    rs.getString("relationship_role"),
                    rs.getObject("created_at", OffsetDateTime.class)
                ))
                .list();
        }
        return jdbc.sql("""
            SELECT us.id, u.email, u.role AS user_role, us.sme_id, s.name AS sme_name,
                   us.relationship_role, us.created_at
            FROM user_smes us
            JOIN app_users u ON u.id = us.user_id
            JOIN smes s ON s.id = us.sme_id
            WHERE u.email = :email
            ORDER BY us.sme_id
            """)
            .param("email", normalized)
            .query((rs, row) -> new SmeAssignmentView(
                rs.getLong("id"),
                rs.getString("email"),
                rs.getString("user_role"),
                rs.getLong("sme_id"),
                rs.getString("sme_name"),
                rs.getString("relationship_role"),
                rs.getObject("created_at", OffsetDateTime.class)
            ))
            .list();
    }

    public record SmeAssignmentView(
        long id,
        String email,
        String userRole,
        long smeId,
        String smeName,
        String relationshipRole,
        OffsetDateTime createdAt
    ) { }
}
