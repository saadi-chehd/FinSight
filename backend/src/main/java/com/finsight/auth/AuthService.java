package com.finsight.auth;

import com.finsight.auth.AuthModels.AuthResponse;
import com.finsight.auth.AuthModels.DemoLoginRequest;
import com.finsight.auth.AuthModels.LoginRequest;
import com.finsight.auth.AuthModels.RegisterRequest;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.AuthRepository.StoredUser;
import java.nio.charset.StandardCharsets;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Business logic for hardened user registration, login, short-lived demo sessions, and Bearer token management. */
@Service
public class AuthService {
    private static final Logger log = LoggerFactory.getLogger(AuthService.class);
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");
    private static final Set<String> VALID_ROLES = Set.of("SME_OWNER", "BANK_ANALYST");
    private static final int MIN_PASSWORD_BYTES = 8;
    private static final int MAX_PASSWORD_BYTES = 72; // Matches BCrypt's 72-byte limit without silent truncation.
    private static final int MAX_EMAIL_LENGTH = 255;
    private static final int MAX_FULL_NAME_LENGTH = 200;

    static final String DEMO_SME_EMAIL = "sme@finsight.local";
    private static final String DEMO_SME_NAME = "Demo SME Owner";
    static final String DEMO_ANALYST_EMAIL = "analyst@bankpilot.local";
    private static final String DEMO_ANALYST_NAME = "Demo BankPilot Analyst";

    private final AuthRepository authRepository;
    private final UserSmeRepository userSmeRepository;
    private final PasswordHasher passwordHasher;
    private final RateLimitService rateLimitService;
    private final boolean demoEnabled;
    private final long sessionTtlHours;
    private final long demoSessionTtlMinutes;
    private final String dummyPasswordHash;

    @Autowired
    public AuthService(
        AuthRepository authRepository,
        UserSmeRepository userSmeRepository,
        PasswordHasher passwordHasher,
        RateLimitService rateLimitService,
        @Value("${auth.demo-enabled:false}") boolean demoEnabled,
        @Value("${auth.session-ttl-hours:168}") long sessionTtlHours,
        @Value("${auth.demo-session-ttl-minutes:30}") long demoSessionTtlMinutes
    ) {
        if (sessionTtlHours <= 0 || demoSessionTtlMinutes <= 0) {
            throw new IllegalArgumentException("Session TTL settings must be positive");
        }
        this.authRepository = authRepository;
        this.userSmeRepository = userSmeRepository;
        this.passwordHasher = passwordHasher;
        this.rateLimitService = rateLimitService;
        this.demoEnabled = demoEnabled;
        this.sessionTtlHours = sessionTtlHours;
        this.demoSessionTtlMinutes = demoSessionTtlMinutes;
        this.dummyPasswordHash = passwordHasher.hash("dummy-timing-equalizer-secret-value");
    }

    public AuthService(
        AuthRepository authRepository,
        UserSmeRepository userSmeRepository,
        PasswordHasher passwordHasher,
        boolean demoEnabled,
        long sessionTtlHours,
        long demoSessionTtlMinutes
    ) {
        this(
            authRepository,
            userSmeRepository,
            passwordHasher,
            new RateLimitService(10_000, 10_000),
            demoEnabled,
            sessionTtlHours,
            demoSessionTtlMinutes
        );
    }

    public static boolean isDemoEmail(String email) {
        String normalized = AuthRepository.normalizeEmail(email);
        return DEMO_SME_EMAIL.equals(normalized) || DEMO_ANALYST_EMAIL.equals(normalized);
    }

    @Transactional
    public AuthResponse register(RegisterRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("Registration request is required");
        }
        String email = validateEmail(request.email());
        if (isDemoEmail(email)) {
            log.warn("Rejected registration attempt for reserved demo email");
            throw new AuthException(
                HttpStatus.FORBIDDEN,
                "RESERVED_DEMO_EMAIL",
                "Reserved demo email addresses cannot be registered"
            );
        }
        String fullName = validateFullName(request.fullName());
        String password = validateNewPassword(request.password());
        String role = validatePublicRegistrationRole(request.role());

        if (authRepository.findUserByEmail(email).isPresent()) {
            throw new AuthException(HttpStatus.CONFLICT, "EMAIL_ALREADY_EXISTS", "Email is already registered");
        }

        String passwordHash = passwordHasher.hash(password);
        UserProfile user;
        try {
            user = authRepository.insertUser(email, fullName, passwordHash, role);
        } catch (DuplicateKeyException ex) {
            throw new AuthException(HttpStatus.CONFLICT, "EMAIL_ALREADY_EXISTS", "Email is already registered");
        }

        log.info("Registered public SME_OWNER userId={}", user.id());
        return issueSession(user, OffsetDateTime.now(ZoneOffset.UTC).plusHours(sessionTtlHours));
    }

    @Transactional
    public AuthResponse login(LoginRequest request) {
        return login(request, "unknown");
    }

    @Transactional
    public AuthResponse login(LoginRequest request, String clientIp) {
        if (request == null) {
            throw new IllegalArgumentException("Login request is required");
        }
        String email = AuthRepository.normalizeEmail(request.email());
        if (email.isEmpty() || email.length() > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.matcher(email).matches()) {
            throw new IllegalArgumentException("Valid email is required");
        }
        String password = request.password();
        if (password == null || password.isBlank()) {
            throw new IllegalArgumentException("Password is required");
        }

        // Reserve a failure slot atomically before BCrypt; released immediately on valid credentials.
        long reservedSlot = rateLimitService.reserveLoginFailureSlot(clientIp, email);

        if (isDemoEmail(email)) {
            passwordHasher.matches(password, dummyPasswordHash);
            log.warn("Rejected password login attempt for reserved demo account");
            throw new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Invalid email or password");
        }

        var storedOpt = authRepository.findUserByEmail(email);
        if (storedOpt.isEmpty()) {
            // Equalize BCrypt work factor on unknown emails to reduce account-enumeration timing side channels.
            passwordHasher.matches(password, dummyPasswordHash);
            log.warn("Failed login attempt for unknown email");
            throw new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Invalid email or password");
        }

        StoredUser stored = storedOpt.get();
        if (!passwordHasher.matches(password, stored.passwordHash())) {
            log.warn("Failed login attempt for userId={}", stored.profile().id());
            throw new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Invalid email or password");
        }

        rateLimitService.releaseLoginFailureSlot(clientIp, email, reservedSlot);
        return issueSession(stored.profile(), OffsetDateTime.now(ZoneOffset.UTC).plusHours(sessionTtlHours));
    }

    @Transactional
    public AuthResponse demoLogin(DemoLoginRequest request) {
        if (!demoEnabled) {
            log.warn("Rejected demo login attempt while auth.demo-enabled=false");
            throw new AuthException(HttpStatus.FORBIDDEN, "DEMO_AUTH_DISABLED", "Demo authentication is disabled");
        }
        if (request == null) {
            throw new IllegalArgumentException("Demo login request is required");
        }
        String role = validateDemoRole(request.role());
        String email = "SME_OWNER".equals(role) ? DEMO_SME_EMAIL : DEMO_ANALYST_EMAIL;
        String fullName = "SME_OWNER".equals(role) ? DEMO_SME_NAME : DEMO_ANALYST_NAME;

        UserProfile user = authRepository.findUserByEmail(email)
            .map(StoredUser::profile)
            .orElseGet(() -> authRepository.ensureDemoUser(
                email,
                fullName,
                passwordHasher.hash(passwordHasher.generateOpaqueToken()),
                role
            ));

        if (!role.equals(user.role())) {
            log.error("Rejected demo login due to role mismatch userId={} existingRole={} requestedRole={}",
                user.id(), user.role(), role);
            throw new AuthException(
                HttpStatus.CONFLICT,
                "DEMO_ACCOUNT_ROLE_MISMATCH",
                "Demo account role configuration mismatch"
            );
        }

        // Grant demo sessions read-only access strictly to synthetic FS1 demo SMEs, never real customer SMEs.
        String relationshipRole = "SME_OWNER".equals(role)
            ? UserSmeRepository.ROLE_OWNER
            : UserSmeRepository.ROLE_ASSIGNED_ANALYST;
        userSmeRepository.revokeInvalidDemoAssignments(user.id(), relationshipRole);
        List<Long> syntheticIds = userSmeRepository.findSyntheticDemoSmeIds();
        for (Long smeId : syntheticIds) {
            userSmeRepository.assignSme(user.id(), smeId, relationshipRole);
        }

        log.info("Issued short-lived demo session userId={} role={} syntheticSmeCount={}",
            user.id(), user.role(), syntheticIds.size());
        return issueSession(user, OffsetDateTime.now(ZoneOffset.UTC).plusMinutes(demoSessionTtlMinutes));
    }

    public UserProfile authenticateBearerHeader(String authorizationHeader) {
        String token = extractBearerToken(authorizationHeader);
        String tokenHash = passwordHasher.sha256Hex(token);
        UserProfile user = authRepository.findActiveUserByTokenHash(tokenHash)
            .orElseThrow(() -> new AuthException(
                HttpStatus.UNAUTHORIZED,
                "UNAUTHORIZED",
                "Invalid or expired authentication token"
            ));
        if (!demoEnabled && isDemoEmail(user.email())) {
            log.warn("Rejected demo Bearer token while auth.demo-enabled=false userId={}", user.id());
            throw new AuthException(
                HttpStatus.UNAUTHORIZED,
                "UNAUTHORIZED",
                "Invalid or expired authentication token"
            );
        }
        return user;
    }

    @Transactional
    public void logout(String authorizationHeader) {
        String token = extractBearerToken(authorizationHeader);
        String tokenHash = passwordHasher.sha256Hex(token);
        authRepository.findActiveUserByTokenHash(tokenHash)
            .orElseThrow(() -> new AuthException(
                HttpStatus.UNAUTHORIZED,
                "UNAUTHORIZED",
                "Invalid or expired authentication token"
            ));
        boolean revoked = authRepository.deleteSessionByTokenHash(tokenHash);
        if (!revoked) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Invalid or expired authentication token");
        }
    }

    @Scheduled(fixedDelayString = "${auth.session-cleanup-interval-ms:3600000}")
    @Transactional
    public int purgeExpiredSessions() {
        int removed = authRepository.deleteExpiredSessions();
        if (removed > 0) {
            log.info("Purged {} expired auth session(s)", removed);
        }
        return removed;
    }

    private AuthResponse issueSession(UserProfile user, OffsetDateTime expiresAt) {
        String rawToken = passwordHasher.generateOpaqueToken();
        String tokenHash = passwordHasher.sha256Hex(rawToken);
        authRepository.insertSession(tokenHash, user.id(), expiresAt);
        return new AuthResponse(rawToken, expiresAt, user);
    }

    private static String extractBearerToken(String authorizationHeader) {
        if (authorizationHeader == null || !authorizationHeader.regionMatches(true, 0, "Bearer ", 0, 7)) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Missing or invalid Authorization header");
        }
        String token = authorizationHeader.substring(7).trim();
        if (token.isEmpty()) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Missing Bearer token");
        }
        return token;
    }

    private static String validateEmail(String rawEmail) {
        String email = AuthRepository.normalizeEmail(rawEmail);
        if (email.isEmpty() || email.length() > MAX_EMAIL_LENGTH || !EMAIL_PATTERN.matcher(email).matches()) {
            throw new IllegalArgumentException("Valid email is required");
        }
        return email;
    }

    private static String validateFullName(String rawFullName) {
        if (rawFullName == null || rawFullName.trim().isEmpty()) {
            throw new IllegalArgumentException("Full name is required");
        }
        String trimmed = rawFullName.trim();
        if (trimmed.length() > MAX_FULL_NAME_LENGTH) {
            throw new IllegalArgumentException("Full name must be at most 200 characters");
        }
        return trimmed;
    }

    private static String validateNewPassword(String password) {
        if (password == null || password.isBlank()) {
            throw new IllegalArgumentException("Password is required");
        }
        int utf8Bytes = password.getBytes(StandardCharsets.UTF_8).length;
        if (utf8Bytes < MIN_PASSWORD_BYTES || utf8Bytes > MAX_PASSWORD_BYTES) {
            throw new IllegalArgumentException("Password must be between 8 and 72 bytes");
        }
        return password;
    }

    private static String validatePublicRegistrationRole(String rawRole) {
        if (rawRole == null || rawRole.isBlank()) {
            return "SME_OWNER";
        }
        String role = rawRole.trim().toUpperCase(Locale.ROOT);
        if ("BANK_ANALYST".equals(role)) {
            throw new AuthException(
                HttpStatus.FORBIDDEN,
                "PRIVILEGED_ROLE_NOT_ALLOWED",
                "Public registration only permits SME_OWNER accounts; BANK_ANALYST accounts require administrative provisioning"
            );
        }
        if (!"SME_OWNER".equals(role)) {
            throw new IllegalArgumentException("Public registration only permits SME_OWNER accounts");
        }
        return "SME_OWNER";
    }

    private static String validateDemoRole(String rawRole) {
        String role = rawRole == null ? "" : rawRole.trim();
        if (!VALID_ROLES.contains(role)) {
            throw new IllegalArgumentException("Role must be SME_OWNER or BANK_ANALYST");
        }
        return role;
    }
}
