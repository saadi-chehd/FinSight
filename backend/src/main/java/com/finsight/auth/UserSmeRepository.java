package com.finsight.auth;

import com.finsight.api.FinancialApiModels.SmeSummary;
import java.time.OffsetDateTime;
import java.util.List;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** JDBC repository for explicit multi-tenant user_smes ownership and analyst assignments. */
@Repository
public class UserSmeRepository {
    public static final String ROLE_OWNER = "OWNER";
    public static final String ROLE_ASSIGNED_ANALYST = "ASSIGNED_ANALYST";
    // Interim Phase 1.1 marker; replace with an immutable synthetic column before Phase 2 adds SME creation/renaming.
    public static final String SYNTHETIC_DEMO_NAME_PREFIX = "SYNTHETIC FS1-";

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
              AND s.name LIKE 'SYNTHETIC FS1-%'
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

    public List<SmeSummary> findAccessibleSmes(long userId, String relationshipRole) {
        return jdbc.sql("""
            SELECT s.id, s.name, s.currency, s.created_at
            FROM smes s
            JOIN user_smes us ON us.sme_id = s.id
            WHERE us.user_id = :userId
              AND us.relationship_role = :relationshipRole
            ORDER BY s.id
            """)
            .param("userId", userId)
            .param("relationshipRole", relationshipRole)
            .query((rs, row) -> new SmeSummary(
                rs.getLong("id"),
                rs.getString("name"),
                rs.getString("currency"),
                rs.getObject("created_at", OffsetDateTime.class)
            ))
            .list();
    }

    public List<SmeSummary> findAccessibleSyntheticSmes(long userId, String relationshipRole) {
        return jdbc.sql("""
            SELECT s.id, s.name, s.currency, s.created_at
            FROM smes s
            JOIN user_smes us ON us.sme_id = s.id
            WHERE us.user_id = :userId
              AND us.relationship_role = :relationshipRole
              AND s.name LIKE 'SYNTHETIC FS1-%'
            ORDER BY s.id
            """)
            .param("userId", userId)
            .param("relationshipRole", relationshipRole)
            .query((rs, row) -> new SmeSummary(
                rs.getLong("id"),
                rs.getString("name"),
                rs.getString("currency"),
                rs.getObject("created_at", OffsetDateTime.class)
            ))
            .list();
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
                      AND s.name LIKE 'SYNTHETIC FS1-%'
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
            WHERE name LIKE 'SYNTHETIC FS1-%'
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
