package com.finsight.auth;

import com.finsight.auth.AuthModels.AuthResponse;
import com.finsight.auth.AuthModels.DemoLoginRequest;
import com.finsight.auth.AuthModels.LoginRequest;
import com.finsight.auth.AuthModels.RegisterRequest;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.AuthRepository.StoredUser;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Business logic for user registration, login, demo sessions, and Bearer token verification. */
@Service
public class AuthService {
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");
    private static final Set<String> VALID_ROLES = Set.of("SME_OWNER", "BANK_ANALYST");
    private static final int MIN_PASSWORD_LENGTH = 8;
    private static final int MAX_PASSWORD_LENGTH = 128;
    private static final int MAX_EMAIL_LENGTH = 255;
    private static final int MAX_FULL_NAME_LENGTH = 200;

    private static final String DEMO_SME_EMAIL = "sme@finsight.local";
    private static final String DEMO_SME_NAME = "Demo SME Owner";
    private static final String DEMO_ANALYST_EMAIL = "analyst@bankpilot.local";
    private static final String DEMO_ANALYST_NAME = "Demo BankPilot Analyst";

    private final AuthRepository authRepository;
    private final PasswordHasher passwordHasher;
    private final boolean demoEnabled;
    private final long sessionTtlHours;

    public AuthService(
        AuthRepository authRepository,
        PasswordHasher passwordHasher,
        @Value("${auth.demo-enabled:true}") boolean demoEnabled,
        @Value("${auth.session-ttl-hours:168}") long sessionTtlHours
    ) {
        if (sessionTtlHours <= 0) {
            throw new IllegalArgumentException("auth.session-ttl-hours must be positive");
        }
        this.authRepository = authRepository;
        this.passwordHasher = passwordHasher;
        this.demoEnabled = demoEnabled;
        this.sessionTtlHours = sessionTtlHours;
    }

    @Transactional
    public AuthResponse register(RegisterRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("Registration request is required");
        }
        String email = validateEmail(request.email());
        String fullName = validateFullName(request.fullName());
        String password = validateNewPassword(request.password());
        String role = validateRole(request.role());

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

        return issueSession(user);
    }

    @Transactional
    public AuthResponse login(LoginRequest request) {
        if (request == null) {
            throw new IllegalArgumentException("Login request is required");
        }
        String email = AuthRepository.normalizeEmail(request.email());
        if (email.isEmpty() || !EMAIL_PATTERN.matcher(email).matches()) {
            throw new IllegalArgumentException("Valid email is required");
        }
        String password = request.password();
        if (password == null || password.isBlank()) {
            throw new IllegalArgumentException("Password is required");
        }

        StoredUser stored = authRepository.findUserByEmail(email)
            .orElseThrow(() -> new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Invalid email or password"));

        if (!passwordHasher.matches(password, stored.passwordHash())) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Invalid email or password");
        }

        return issueSession(stored.profile());
    }

    @Transactional
    public AuthResponse demoLogin(DemoLoginRequest request) {
        if (!demoEnabled) {
            throw new AuthException(HttpStatus.FORBIDDEN, "DEMO_AUTH_DISABLED", "Demo authentication is disabled");
        }
        if (request == null) {
            throw new IllegalArgumentException("Demo login request is required");
        }
        String role = validateRole(request.role());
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

        return issueSession(user);
    }

    public UserProfile authenticateBearerHeader(String authorizationHeader) {
        String token = extractBearerToken(authorizationHeader);
        String tokenHash = passwordHasher.sha256Hex(token);
        return authRepository.findActiveUserByTokenHash(tokenHash)
            .orElseThrow(() -> new AuthException(
                HttpStatus.UNAUTHORIZED,
                "UNAUTHORIZED",
                "Invalid or expired authentication token"
            ));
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

    private AuthResponse issueSession(UserProfile user) {
        String rawToken = passwordHasher.generateOpaqueToken();
        String tokenHash = passwordHasher.sha256Hex(rawToken);
        OffsetDateTime expiresAt = OffsetDateTime.now(ZoneOffset.UTC).plusHours(sessionTtlHours);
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
        if (password.length() < MIN_PASSWORD_LENGTH || password.length() > MAX_PASSWORD_LENGTH) {
            throw new IllegalArgumentException("Password must be between 8 and 128 characters");
        }
        return password;
    }

    private static String validateRole(String rawRole) {
        String role = rawRole == null ? "" : rawRole.trim();
        if (!VALID_ROLES.contains(role)) {
            throw new IllegalArgumentException("Role must be SME_OWNER or BANK_ANALYST");
        }
        return role;
    }
}
