package com.finsight.auth;

import com.finsight.auth.AuthModels.UserProfile;
import java.time.OffsetDateTime;
import java.util.Locale;
import java.util.Optional;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** JDBC repository for app_users and auth_sessions tables. */
@Repository
public class AuthRepository {
    private static final RowMapper<UserProfile> USER_PROFILE_MAPPER = (rs, rowNum) -> new UserProfile(
        rs.getLong("id"),
        rs.getString("email"),
        rs.getString("full_name"),
        rs.getString("role")
    );

    private static final RowMapper<StoredUser> STORED_USER_MAPPER = (rs, rowNum) -> new StoredUser(
        new UserProfile(
            rs.getLong("id"),
            rs.getString("email"),
            rs.getString("full_name"),
            rs.getString("role")
        ),
        rs.getString("password_hash")
    );

    private final JdbcClient jdbc;

    public AuthRepository(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    public static String normalizeEmail(String email) {
        return email == null ? "" : email.trim().toLowerCase(Locale.ROOT);
    }

    public Optional<StoredUser> findUserByEmail(String email) {
        String normalized = normalizeEmail(email);
        if (normalized.isEmpty()) {
            return Optional.empty();
        }
        return jdbc.sql("""
            SELECT id, email, full_name, password_hash, role
            FROM app_users
            WHERE email = :email
            """)
            .param("email", normalized)
            .query(STORED_USER_MAPPER)
            .optional();
    }

    public UserProfile insertUser(String email, String fullName, String passwordHash, String role) {
        String normalized = normalizeEmail(email);
        return jdbc.sql("""
            INSERT INTO app_users (email, full_name, password_hash, role)
            VALUES (:email, :fullName, :passwordHash, :role)
            RETURNING id, email, full_name, role
            """)
            .param("email", normalized)
            .param("fullName", fullName)
            .param("passwordHash", passwordHash)
            .param("role", role)
            .query(USER_PROFILE_MAPPER)
            .single();
    }

    public UserProfile ensureDemoUser(String email, String fullName, String passwordHash, String role) {
        String normalized = normalizeEmail(email);
        jdbc.sql("""
            INSERT INTO app_users (email, full_name, password_hash, role)
            VALUES (:email, :fullName, :passwordHash, :role)
            ON CONFLICT (email) DO NOTHING
            """)
            .param("email", normalized)
            .param("fullName", fullName)
            .param("passwordHash", passwordHash)
            .param("role", role)
            .update();

        return jdbc.sql("""
            SELECT id, email, full_name, role
            FROM app_users
            WHERE email = :email
            """)
            .param("email", normalized)
            .query(USER_PROFILE_MAPPER)
            .single();
    }

    public void insertSession(String tokenHash, long userId, OffsetDateTime expiresAt) {
        jdbc.sql("""
            INSERT INTO auth_sessions (token_hash, user_id, expires_at)
            VALUES (:tokenHash, :userId, :expiresAt)
            """)
            .param("tokenHash", tokenHash)
            .param("userId", userId)
            .param("expiresAt", expiresAt)
            .update();
    }

    public Optional<UserProfile> findActiveUserByTokenHash(String tokenHash) {
        if (tokenHash == null || tokenHash.length() != 64) {
            return Optional.empty();
        }
        return jdbc.sql("""
            SELECT u.id, u.email, u.full_name, u.role
            FROM auth_sessions s
            JOIN app_users u ON u.id = s.user_id
            WHERE s.token_hash = :tokenHash
              AND s.expires_at > CURRENT_TIMESTAMP
            """)
            .param("tokenHash", tokenHash)
            .query(USER_PROFILE_MAPPER)
            .optional();
    }

    public boolean deleteSessionByTokenHash(String tokenHash) {
        if (tokenHash == null || tokenHash.length() != 64) {
            return false;
        }
        int deleted = jdbc.sql("""
            DELETE FROM auth_sessions
            WHERE token_hash = :tokenHash
            """)
            .param("tokenHash", tokenHash)
            .update();
        return deleted > 0;
    }

    public int deleteExpiredSessions() {
        return jdbc.sql("""
            DELETE FROM auth_sessions
            WHERE expires_at <= CURRENT_TIMESTAMP
            """)
            .update();
    }

    public int deleteSessionsByUserId(long userId) {
        return jdbc.sql("""
            DELETE FROM auth_sessions
            WHERE user_id = :userId
            """)
            .param("userId", userId)
            .update();
    }

    public record StoredUser(UserProfile profile, String passwordHash) { }
}
