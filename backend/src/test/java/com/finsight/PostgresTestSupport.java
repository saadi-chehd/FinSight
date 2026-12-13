package com.finsight;

import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.AuthRepository;
import com.finsight.auth.PasswordHasher;
import com.finsight.auth.RateLimitService;
import com.finsight.auth.UserSmeRepository;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import org.junit.jupiter.api.BeforeEach;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestPropertySource;

@SpringBootTest
@TestPropertySource(properties = {
    "auth.rate-limit-per-minute=10000",
    "auth.login-account-rate-limit-per-minute=10000",
    "bankpilot.copilot.rate-limit-per-minute=10000",
    "forecast.rate-limit-per-minute=10000"
})
public abstract class PostgresTestSupport {
    @Autowired
    protected AuthRepository authRepository;

    @Autowired
    protected UserSmeRepository userSmeRepository;

    @Autowired
    protected PasswordHasher passwordHasher;

    @Autowired
    protected JdbcTemplate jdbc;

    @Autowired
    protected RateLimitService rateLimitService;

    @BeforeEach
    void resetTestRateLimits() {
        rateLimitService.reset();
    }

    @DynamicPropertySource
    static void testDatabase(DynamicPropertyRegistry registry) {
        String url = required("TEST_DB_URL");
        String user = required("TEST_DB_USER");
        // Fail before Spring/Flyway can connect to an accidental development database.
        if (!url.matches("jdbc:postgresql://127[.]0[.]0[.]1:[0-9]+/finsight_test")
                || !user.equals("finsight_test_app")) {
            throw new IllegalStateException("Tests require loopback finsight_test and finsight_test_app");
        }
        String password = required("TEST_DB_PASSWORD");
        registry.add("spring.datasource.url", () -> url);
        registry.add("spring.datasource.username", () -> user);
        registry.add("spring.datasource.password", () -> password);
        registry.add("spring.flyway.url", () -> url);
        registry.add("spring.flyway.user", () -> user);
        registry.add("spring.flyway.password", () -> password);
    }

    protected TestPrincipal createUserAndToken(String email, String fullName, String role) {
        UserProfile profile = authRepository.insertUser(
            email,
            fullName,
            passwordHasher.hash("TestPass#123"),
            role
        );
        String rawToken = passwordHasher.generateOpaqueToken();
        authRepository.insertSession(
            passwordHasher.sha256Hex(rawToken),
            profile.id(),
            OffsetDateTime.now(ZoneOffset.UTC).plusHours(2)
        );
        return new TestPrincipal(profile, rawToken);
    }

    protected void assignSme(long userId, long smeId, String relationshipRole) {
        userSmeRepository.assignSme(userId, smeId, relationshipRole);
    }

    protected void deleteUsersByEmails(Collection<String> emails) {
        for (String email : emails) {
            jdbc.update("DELETE FROM app_users WHERE email = ?", AuthRepository.normalizeEmail(email));
        }
    }

    protected static String bearer(String token) {
        return "Bearer " + token;
    }

    public record TestPrincipal(UserProfile profile, String token) {
        public String authorizationHeader() {
            return "Bearer " + token;
        }
    }

    private static String required(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) throw new IllegalStateException("Set " + name + " for real PostgreSQL tests");
        return value;
    }
}
