package com.finsight.auth;

import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.AuthRepository.StoredUser;
import com.finsight.auth.UserSmeRepository.SmeAssignmentView;
import java.io.Console;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.jdbc.datasource.DriverManagerDataSource;

/**
 * Trusted local administrative CLI for provisioning BANK_ANALYST accounts and explicit user_smes
 * assignments. Never exposed over HTTP and never accepts passwords as command-line arguments.
 */
public final class AdminProvisioningCli {
    private static final Pattern EMAIL_PATTERN = Pattern.compile("^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$");

    private AdminProvisioningCli() { }

    public static void main(String[] args) {
        try {
            run(args);
        } catch (Exception ex) {
            String message = (ex instanceof IllegalArgumentException || ex instanceof IllegalStateException)
                ? ex.getMessage()
                : "Administrative provisioning failed; check local database/configuration";
            System.err.println("Admin provisioning failed: " + message);
            System.exit(1);
        }
    }

    private static void run(String[] args) {
        if (args.length < 1 || !Set.of("create-analyst", "assign-sme", "revoke-sme", "list-assignments").contains(args[0])) {
            throw new IllegalArgumentException(
                "Use create-analyst|assign-sme|revoke-sme|list-assignments [options]"
            );
        }

        String command = args[0];
        Map<String, String> options = parseOptions(args);

        String url = requiredEnv("DB_URL");
        String dbUser = requiredEnv("DB_USER");
        String dbPassword = requiredEnv("DB_PASSWORD");
        if (!url.matches("jdbc:postgresql://127[.]0[.]0[.]1:[0-9]+/finsight") || !"finsight_app".equals(dbUser)) {
            throw new IllegalArgumentException("Admin CLI accepts only loopback finsight / finsight_app");
        }

        DriverManagerDataSource source = new DriverManagerDataSource(url, dbUser, dbPassword);
        JdbcTemplate jdbc = new JdbcTemplate(source);
        if (!Boolean.FALSE.equals(jdbc.queryForObject("SELECT rolsuper FROM pg_roles WHERE rolname = current_user", Boolean.class))) {
            throw new IllegalArgumentException("Admin CLI must not use a PostgreSQL superuser");
        }

        JdbcClient client = JdbcClient.create(source);
        AuthRepository authRepository = new AuthRepository(client);
        UserSmeRepository userSmeRepository = new UserSmeRepository(client);
        PasswordHasher passwordHasher = new PasswordHasher();

        switch (command) {
            case "create-analyst" -> {
                String email = requireEmail(options.get("--email"));
                if (AuthService.isDemoEmail(email)) {
                    throw new IllegalArgumentException("Reserved demo email addresses cannot be provisioned via CLI");
                }
                String name = requireNonBlank(options.get("--name"), "--name");
                if (name.length() > 200) {
                    throw new IllegalArgumentException("Full name must be at most 200 characters");
                }
                if (authRepository.findUserByEmail(email).isPresent()) {
                    throw new IllegalStateException("User already exists for email: " + email);
                }
                String password = readProvisionPassword();
                UserProfile analyst = authRepository.insertUser(email, name, passwordHasher.hash(password), "BANK_ANALYST");
                System.out.println("Provisioned BANK_ANALYST id=" + analyst.id() + " email=" + analyst.email());
            }
            case "assign-sme" -> {
                String email = requireEmail(options.get("--email"));
                if (AuthService.isDemoEmail(email)) {
                    throw new IllegalArgumentException("Reserved demo accounts cannot be manually assigned SMEs");
                }
                long smeId = parsePositiveLong(options.get("--sme-id"), "--sme-id");
                String relationship = requireNonBlank(options.get("--relationship"), "--relationship").toUpperCase(Locale.ROOT);
                if (!UserSmeRepository.ROLE_OWNER.equals(relationship)
                    && !UserSmeRepository.ROLE_ASSIGNED_ANALYST.equals(relationship)) {
                    throw new IllegalArgumentException("--relationship must be OWNER or ASSIGNED_ANALYST");
                }

                StoredUser stored = authRepository.findUserByEmail(email)
                    .orElseThrow(() -> new IllegalArgumentException("Unknown user email: " + email));
                UserProfile user = stored.profile();

                if ("SME_OWNER".equals(user.role()) && !UserSmeRepository.ROLE_OWNER.equals(relationship)) {
                    throw new IllegalArgumentException("SME_OWNER accounts require relationship OWNER");
                }
                if ("BANK_ANALYST".equals(user.role()) && !UserSmeRepository.ROLE_ASSIGNED_ANALYST.equals(relationship)) {
                    throw new IllegalArgumentException("BANK_ANALYST accounts require relationship ASSIGNED_ANALYST");
                }

                Integer smeExists = client.sql("SELECT 1 FROM smes WHERE id = :smeId")
                    .param("smeId", smeId)
                    .query(Integer.class)
                    .optional()
                    .orElse(null);
                if (smeExists == null) {
                    throw new IllegalArgumentException("Unknown SME ID: " + smeId);
                }

                boolean inserted = userSmeRepository.assignSme(user.id(), smeId, relationship);
                System.out.println((inserted ? "Assigned" : "Already assigned")
                    + " user=" + user.email() + " (" + user.role() + ") -> smeId=" + smeId
                    + " as " + relationship);
            }
            case "revoke-sme" -> {
                String email = requireEmail(options.get("--email"));
                long smeId = parsePositiveLong(options.get("--sme-id"), "--sme-id");
                StoredUser stored = authRepository.findUserByEmail(email)
                    .orElseThrow(() -> new IllegalArgumentException("Unknown user email: " + email));
                boolean removed = userSmeRepository.revokeSme(stored.profile().id(), smeId);
                System.out.println((removed ? "Revoked" : "No assignment existed for")
                    + " user=" + stored.profile().email() + " smeId=" + smeId);
            }
            case "list-assignments" -> {
                List<SmeAssignmentView> rows = userSmeRepository.listAssignments(options.get("--email"));
                if (rows.isEmpty()) {
                    System.out.println("No user_smes assignments found.");
                } else {
                    for (SmeAssignmentView row : rows) {
                        System.out.println(
                            row.email() + " [" + row.userRole() + "] -> smeId=" + row.smeId()
                            + " (" + row.smeName() + ") as " + row.relationshipRole()
                        );
                    }
                }
            }
            default -> throw new IllegalArgumentException("Unsupported command");
        }
    }

    private static Map<String, String> parseOptions(String[] args) {
        Map<String, String> options = new HashMap<>();
        for (int i = 1; i < args.length; i += 2) {
            if (i + 1 >= args.length) {
                throw new IllegalArgumentException("Missing value for option " + args[i]);
            }
            String key = args[i];
            if (!Set.of("--email", "--name", "--sme-id", "--relationship").contains(key)) {
                throw new IllegalArgumentException("Unknown option: " + key);
            }
            if (options.put(key, args[i + 1]) != null) {
                throw new IllegalArgumentException("Repeated option: " + key);
            }
        }
        return options;
    }

    private static String readProvisionPassword() {
        String envPassword = System.getenv("PROVISION_PASSWORD");
        String password;
        if (envPassword != null && !envPassword.isEmpty()) {
            password = envPassword;
        } else {
            Console console = System.console();
            if (console == null) {
                throw new IllegalArgumentException("Set PROVISION_PASSWORD or run from an interactive terminal");
            }
            char[] chars = console.readPassword("Analyst password (8-72 UTF-8 bytes): ");
            if (chars == null) {
                throw new IllegalArgumentException("Password input cancelled");
            }
            try {
                password = new String(chars);
            } finally {
                Arrays.fill(chars, '\0');
            }
        }
        int byteLength = password.getBytes(StandardCharsets.UTF_8).length;
        if (password.isBlank() || byteLength < 8 || byteLength > 72) {
            throw new IllegalArgumentException("Password must be non-blank and between 8 and 72 UTF-8 bytes");
        }
        return password;
    }

    private static String requireEmail(String raw) {
        String email = AuthRepository.normalizeEmail(requireNonBlank(raw, "--email"));
        if (email.length() > 255 || !EMAIL_PATTERN.matcher(email).matches()) {
            throw new IllegalArgumentException("Valid email is required");
        }
        return email;
    }

    private static String requireNonBlank(String value, String option) {
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException(option + " is required");
        }
        return value.trim();
    }

    private static long parsePositiveLong(String value, String option) {
        String trimmed = requireNonBlank(value, option);
        long parsed = Long.parseLong(trimmed);
        if (parsed <= 0) {
            throw new IllegalArgumentException(option + " must be positive");
        }
        return parsed;
    }

    private static String requiredEnv(String name) {
        String value = System.getenv(name);
        if (value == null || value.isBlank()) {
            throw new IllegalArgumentException("Export " + name + " from ignored .env");
        }
        return value;
    }
}
