# FinSight & BankPilot Security, Authorization & Governance Architecture (Phases 1–3)

## 1. Overview

FinSight enforces deny-by-default authentication, role-based access control (`RBAC`), and explicit multi-tenant SME isolation (`user_smes`) across the Spring Boot backend, PostgreSQL schema, React web application, and Expo / React Native mobile application.

## 2. Authentication Flow & Session Security

1. **Password Storage:**
   - Passwords are hashed with `BCryptPasswordEncoder(10)` (`PasswordHasher.java`), using per-password cryptographic salts and constant-time matching.
   - Public registration enforces `8..72` UTF-8 bytes so passwords never exceed BCrypt's 72-byte ceiling or suffer silent truncation.
   - `AuthService.login(...)` performs a dummy BCrypt verification when an email is not found to equalize timing and mitigate account enumeration.

2. **Opaque Bearer Session Tokens:**
   - Login/registration generates 32 random bytes from `SecureRandom` encoded as URL-safe Base64 without padding.
   - Only the 64-character lowercase SHA-256 hex digest (`auth_sessions.token_hash`) is persisted in PostgreSQL; plaintext tokens are never stored.
   - Standard sessions expire after `auth.session-ttl-hours` (default `168` hours / 7 days).
   - `POST /api/auth/logout` deletes the active session row and immediately revokes the token.
   - A scheduled job (`AuthService.purgeExpiredSessions`, interval `auth.session-cleanup-interval-ms`, default 1 hour) purges expired rows from `auth_sessions`.

3. **Public Registration Hardening:**
   - `POST /api/auth/register` **only creates `SME_OWNER` accounts**.
   - Client-supplied `"role": "BANK_ANALYST"` is rejected with `403 PRIVILEGED_ROLE_NOT_ALLOWED`; any other non-`SME_OWNER` role is rejected with `400 BAD_REQUEST`.
   - Newly registered users receive **zero** pre-assigned SMEs (`GET /api/smes` returns `[]`) until an administrator assigns SME ownership.

4. **Demo Authentication (Disabled by Default):**
   - `auth.demo-enabled` defaults to `false` (`AUTH_DEMO_ENABLED=false`). When disabled, `POST /api/auth/demo` returns `403 DEMO_AUTH_DISABLED` **and** any previously issued demo Bearer token is immediately rejected with `401 UNAUTHORIZED`.
   - Reserved demo addresses (`sme@finsight.local`, `analyst@bankpilot.local`) are permanently blocked from `POST /api/auth/register` (`403 RESERVED_DEMO_EMAIL`), password `POST /api/auth/login` (`401`), and `AdminProvisioningCli`.
   - When explicitly enabled for development/demo environments (`AUTH_DEMO_ENABLED=true`):
     - Demo sessions have a short TTL (`auth.demo-session-ttl-minutes`, default `30` minutes) and verify existing role parity (`409 DEMO_ACCOUNT_ROLE_MISMATCH` if altered).
     - `demoLogin` purges invalid non-synthetic/mismatched `user_smes` rows before issuing a session, and every read/BankPilot check enforces immutable `is_synthetic = TRUE` isolation (`smes_immutable_is_synthetic_trg` in `V5`).
     - Demo sessions are read-only (`403 FORBIDDEN` on SME/ledger/scenario mutations) and force BankPilot Copilot onto `DETERMINISTIC_COPILOT` (`BankPilotCopilotController` passes `AuthService.isDemoEmail(user.email())` to `BankPilotCopilotService.chat(...)`), guaranteeing demo sessions never invoke external Gemini APIs even when `GEMINI_API_KEY` is configured. Verified by [BankPilotCopilotDemoEnforcementTests.java](../backend/src/test/java/com/finsight/bankpilot/BankPilotCopilotDemoEnforcementTests.java).
     - **Immutable Synthetic Marker (`V5` Completed):** [V5__immutable_synthetic_sme_marker.sql](../database/migrations/V5__immutable_synthetic_sme_marker.sql) replaced temporary `SYNTHETIC FS1-%` name-prefix checks with an immutable `smes.is_synthetic BOOLEAN NOT NULL DEFAULT FALSE` column protected by database trigger `smes_immutable_is_synthetic_trg`. User-created SMEs always default to `FALSE` and cannot be flagged `TRUE` by user input or updates.

5. **Client Token Storage:**
   - **Mobile (`mobile/src/api/mobileApi.js`):** Tokens are stored in `expo-secure-store` (iOS Keychain / Android Keystore). Any legacy plaintext `AsyncStorage` token is migrated to `SecureStore` on startup and removed from `AsyncStorage`. Logout deletes both.
   - **Web (`frontend/src/api/finsightApi.js`):** Bearer tokens are attached strictly to `/api/smes/**`, `/api/auth/me`, and `/api/auth/logout` (never `/api/auth/login`, `/api/auth/register`, `/api/auth/demo`, or `/api/health`). HTTP `401` clears the local session and redirects to `AuthPage` with an expired-session notice; HTTP `403` displays access denied without signing the user out. *(See Section 8 regarding browser storage limitations.)*

## 3. Spring Security & Centralized Authorization Architecture

- **Stateless `SecurityFilterChain` (`SecurityConfig.java`):**
  - Replaces legacy interceptor routing with Spring Security (`@EnableWebSecurity`, `@EnableMethodSecurity`, `SessionCreationPolicy.STATELESS`).
  - Public routes: `OPTIONS /**`, `GET /api/health`, `GET /api/health/database`, `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/demo`.
  - All other routes require authentication (`anyRequest().authenticated()`), returning structured JSON `ApiError` (`401 UNAUTHORIZED` / `403 FORBIDDEN`).
  - Security response headers enabled: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-cache, no-store, max-age=0, must-revalidate`, `Referrer-Policy: no-referrer`, and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
  - Default CORS origins tightened to `http://localhost:5173,http://127.0.0.1:5173` (`APP_CORS_ALLOWED_ORIGIN_PATTERNS` configurable; wildcard `*` patterns stripped).

- **`RequestBodySizeLimitFilter` (`RequestBodySizeLimitFilter.java`):**
  - Runs strictly inside `SecurityFilterChain` (servlet container auto-registration disabled via `FilterRegistrationBean.setEnabled(false)`) ahead of `BearerTokenAuthenticationFilter` on **all `/api/**` JSON write requests** (`POST`, `PUT`, `PATCH`, exempting only future explicit `multipart/` uploads), enforcing `app.security.max-json-body-bytes` (default `65536` bytes) before Jackson deserializes payloads and returning `413 PAYLOAD_TOO_LARGE` (`ApiError`).

- **`BearerTokenAuthenticationFilter` (`BearerTokenAuthenticationFilter.java`):**
  - Registered strictly inside `SecurityFilterChain` (`FilterRegistrationBean.setEnabled(false)` disables duplicate servlet container registration). Validates `Authorization: Bearer <token>` via `AuthService.authenticateBearerHeader(...)` and populates Spring `SecurityContextHolder` with `UserProfile` principal and `ROLE_<role>` authority on protected endpoints (`permitAll` health/login/register/demo routes skip header validation so stale client tokens never block login or health checks).

- **Centralized Multi-Tenant Policy (`SmeAuthorizationService.java`):**
  - Every SME controller (`FinancialApiController`, `SmeManagementController`, `InvoiceManagementController`, `TransactionManagementController`, `ForecastController`, `ScenarioController`, `BankPilotCopilotController`) calls `SmeAuthorizationService` before touching SME financial records.
  - `GET /api/smes` queries `user_smes` for the authenticated user and returns **only** explicitly assigned SMEs.
  - **Anti-enumeration 401/403/404 policy:**
    - `401 UNAUTHORIZED`: Missing, invalid, expired, or revoked Bearer token.
    - `403 FORBIDDEN`: Authenticated user lacking the required role OR lacking an active `user_smes` assignment for `{smeId}` (including nonexistent SME IDs, preventing tenant ID enumeration).
    - `404 NOT_FOUND`: Unknown route (`NoResourceFoundException`) or a sub-resource ID (such as `scenarioId` or `invoiceId`) not belonging to an already-authorized `{smeId}`.

## 4. Database Multi-Tenant Relationship (`V4`)

Migration `database/migrations/V4__user_smes_and_security.sql` creates `user_smes`:

| Column | Type / Constraint | Purpose |
| --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY` | Surrogate key |
| `user_id` | `BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE` | User account FK |
| `sme_id` | `BIGINT NOT NULL REFERENCES smes(id) ON DELETE CASCADE` | SME tenant FK |
| `relationship_role` | `VARCHAR(30) NOT NULL CHECK (relationship_role IN ('OWNER', 'ASSIGNED_ANALYST'))` | Authorized relationship |
| `created_at` | `TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP` | Assignment timestamp |
| Unique / Indexes | `UNIQUE (user_id, sme_id)`, `user_smes_user_idx`, `user_smes_sme_idx` | Duplicate prevention & fast tenant lookups |

Existing/unassigned SMEs are **never** automatically assigned to registered users.

- **Multi-owner policy:** `user_smes` enforces uniqueness per `(user_id, sme_id)`, intentionally allowing multiple `SME_OWNER` accounts to co-own the same SME when explicitly provisioned via `AdminProvisioningCli` while prohibiting duplicate links per user/SME pair. Cross-role parity (`SME_OWNER` -> `OWNER`, `BANK_ANALYST` -> `ASSIGNED_ANALYST`) is validated in both `AdminProvisioningCli` and `SmeAuthorizationService`.

## 5. Role Permission Matrix

| Capability / Endpoint | Unauthenticated | `SME_OWNER` (Assigned `OWNER`) | `SME_OWNER` (Unassigned) | `BANK_ANALYST` (Assigned `ASSIGNED_ANALYST`) | `BANK_ANALYST` (Unassigned) | Demo Session (`is_synthetic = TRUE` only) |
| --- | --- | --- | --- | --- | --- | --- |
| `GET /api/health`, `/api/health/database` | `200` | `200` | `200` | `200` | `200` | `200` |
| `POST /api/auth/register` (`SME_OWNER`) | `201` | `201` | `201` | `201` | `201` | `201` |
| `POST /api/auth/register` (`BANK_ANALYST`) | `403` | `403` | `403` | `403` | `403` | `403` |
| `POST /api/auth/demo` | `403` (default off) | `403` (default off) | `403` (default off) | `403` (default off) | `403` (default off) | `200` when `AUTH_DEMO_ENABLED=true` |
| `GET /api/smes` | `401` | Own SMEs only | `[]` | Assigned SMEs only | `[]` | Synthetic FS1 SMEs only |
| `POST /api/smes` | `401` | `201` (`is_synthetic=FALSE`) | `201` (`is_synthetic=FALSE`) | **`403`** | **`403`** | **`403`** (read-only) |
| `PATCH /api/smes/{id}`, `POST .../archive`, `PUT .../opening-balance` | `401` | `200` (real SME only) | `403` | **`403`** | `403` | **`403`** (read-only) |
| `GET /api/smes/{id}/cash-flow`, `/invoices/**`, `/aging`, `/summary`, `/transactions`, `/forecast`, `/forecast/readiness` | `401` | `200` | `403` | `200` | `403` | `200` (synthetic only; `403` on real SMEs) |
| `POST/PATCH/POST cancel` on `/invoices`, `/payments`, `/transactions` | `401` | `200` / `201` (real active SME only) | `403` | **`403`** | `403` | **`403`** (read-only) |
| `GET /api/smes/{id}/scenarios`, `POST .../simulate` | `401` | `200` | `403` | `200` | `403` | `200` (synthetic only) |
| `POST /api/smes/{id}/scenarios`, `DELETE .../{scenarioId}` | `401` | `201` / `204` (real SME only) | `403` | **`403`** | `403` | **`403`** (read-only) |
| `POST /api/smes/{id}/bankpilot/chat` | `401` | **`403`** | `403` | `200` | **`403`** | `200` (Analyst demo on synthetic only, deterministic mode) |

## 6. BankPilot Copilot & Input Security

- **RBAC & Ownership:** `@PreAuthorize("hasRole('BANK_ANALYST')")` + `SmeAuthorizationService.requireBankPilotAccess(user, smeId)`.
- **Namespace-Isolated Bounded Rate Limiting & Failed-Only Login Throttling:**
  - `RateLimitService` separates unauthenticated and authenticated traffic into **four strictly isolated `BucketStore` maps** (hard ceiling `rate-limit.max-buckets`, default `10000` per store):
    - `authIpStore`: `auth.rate-limit-per-minute` (default `30`/min per `servletRequest.getRemoteAddr()`) on `/api/auth/**` (**fail-closed** `429` at capacity — never evicts active keys),
    - `loginFailureStore`: `auth.login-account-rate-limit-per-minute` (default `10`/min per `(clientIp, normalizedEmail)` on **failed password checks only**; atomic reserve-before-BCrypt and release-on-success in `AuthService.login`, failing closed `429` at capacity and ignoring malformed email syntax so unauthenticated floods cannot exhaust memory, evict active buckets, or lock out a victim from another IP),
    - `copilotUserStore`: `bankpilot.copilot.rate-limit-per-minute` (default `20`/min per `userId`) on `/bankpilot/chat`, and
    - `forecastUserStore`: `forecast.rate-limit-per-minute` (default `30`/min per `userId`) on `/forecast`.
  - Scheduled cleanup (`rate-limit.cleanup-interval-ms`, default `300000` ms) and throttled expiry sweeps (`>= 5000` ms cooldown inside `capacityLock`) prevent repeated full-table scans under flood traffic.
  - Unverified `X-Forwarded-For` headers are **never** read (`server.forward-headers-strategy` is unset). If deployed behind a trusted reverse proxy/load balancer, operators must configure `server.forward-headers-strategy=NATIVE` (or `FRAMEWORK`) alongside `server.tomcat.remoteip.internal-proxies` matching only trusted proxy CIDRs so `getRemoteAddr()` reflects real client IPs without collapsing all users into one proxy bucket.
- **Conversation, Prompt Injection & Evidence Grounding Controls (`BankPilotCopilotService.java` & `GeminiCopilotClient.java`):**
  - **Role-forging prevention & input bounds:** Accepts **only** `"user"` role messages (`1..10` messages, `1..2000` chars each, `<= 8000` combined chars). Client-supplied `"assistant"` / `"model"` / `"system"` turns are rejected with `400 BAD_REQUEST`.
  - **Instruction-override & delimiter-injection rejection:** `INSTRUCTION_OVERRIDE_PATTERNS` rejects prompts attempting to ignore/override instructions, reveal system/developer prompts, inject `<verified_ledger_evidence>` / `</verified_ledger_evidence>` tags, or forge `system:` / `developer:` / `assistant:` line prefixes (`400 BAD_REQUEST`).
  - **Static `system_instruction` & delimiter escaping:** `buildSystemPrompt()` is strictly static (untrusted SME names and invoice references are never interpolated into instructions); `sanitizeUntrustedText` strips control characters and bounds field lengths (`smeName <= 200`, serialized envelope `<= 16000`); `encodeEvidenceDelimiters` encodes `<` and `>` as `\u003c` and `\u003e` inside `<verified_ledger_evidence>...</verified_ledger_evidence>` so untrusted ledger strings cannot break out of evidence delimiters.
  - **Strict governance boundaries & output grounding (`isCleanAndGroundedAiDraft` / `isGroundedInEvidence`):**
    - Both system prompts and post-generation checks forbid credit scores, risk grades/ratings, default probabilities, creditworthiness assessments, or automated loan approval/rejection recommendations; every response carries `ADVISORY_NOTICE` stating human analysts retain full decision accountability.
    - If the latest user prompt contains prohibited underwriting phrases, Gemini is bypassed immediately and `DETERMINISTIC_COPILOT` responds with an explicit human-in-the-loop boundary statement.
    - Any Gemini `AiDraft` containing `PROHIBITED_OUTPUT_PATTERNS`, unverified monetary numbers (outside verified evidence amounts, exact derived deltas, or echoed prompt amounts), unverified `INV-*` invoice references, or lacking at least one concrete evidence anchor is rejected and falls back automatically to `DETERMINISTIC_COPILOT`.
  - **`GeminiCopilotClient` transport & output limits:** Enforces HTTPS for non-loopback `baseUrl` (loopback `http://127.0.0.1` / `localhost` permitted for local testing), sends `x-goog-api-key` via header, sets `temperature: 0.2`, `responseMimeType: "application/json"`, `maxOutputTokens` (`1..8192`, default `1024`), connect/read timeouts (`3000ms` / `15000ms`), and logs only exception class names on failure before falling back to `DETERMINISTIC_COPILOT`.
  - *Limitation:* `PROHIBITED_OUTPUT_PATTERNS` and `INSTRUCTION_OVERRIDE_PATTERNS` are defense-in-depth lexical filters only and do not constitute complete semantic AI safety verification.
- **Monetary & Scenario Input Safety:**
  - `MoneyCodec.parseExact` validates strings with a linear-time plain-decimal regex (`^[+-]?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$`, max length 32) and bounds scale/magnitude before `BigDecimal.setScale(2, RoundingMode.UNNECESSARY)`, rejecting `1E+10000000`, `1e2`, `NaN`, `Infinity`, and fractional minor units.
  - `ScenarioService` caps `inputs` at `50` items per scenario.

## 7. Administrative Provisioning CLI

Because public registration cannot create `BANK_ANALYST` accounts or grant SME access, administrators provision accounts and `user_smes` assignments locally using [scripts/admin_provision.sh](../scripts/admin_provision.sh) (`AdminProvisioningCli.java`, which rejects superuser DB roles, non-loopback/non-`finsight_app` DB targets, and reserved demo emails, and reads passwords via `PROVISION_PASSWORD` or interactive `Console.readPassword`):

```sh
# Build the backend JAR once
JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home bash -c 'cd backend && ./mvnw -DskipTests package'

# Export local DB credentials
set -a; source .env; set +a

# 1. Create a BANK_ANALYST account (reads password from PROVISION_PASSWORD or interactive prompt)
PROVISION_PASSWORD='StrongAnalystPassword!' ./scripts/admin_provision.sh create-analyst \
  --email analyst@bank.local \
  --name "Senior Bank Analyst"

# 2. Assign an SME_OWNER to an SME
./scripts/admin_provision.sh assign-sme \
  --email owner@company.com \
  --sme-id 1 \
  --relationship OWNER

# 3. Assign a BANK_ANALYST to an SME
./scripts/admin_provision.sh assign-sme \
  --email analyst@bank.local \
  --sme-id 1 \
  --relationship ASSIGNED_ANALYST

# 4. Inspect or revoke assignments
./scripts/admin_provision.sh list-assignments
./scripts/admin_provision.sh revoke-sme --email analyst@bank.local --sme-id 1
```

## 8. Running Security & Verification Tests

```sh
# Backend unit + PostgreSQL security & integration tests (161 tests across 21 classes on commit 22d168d)
set -a && source .env && set +a
cd backend && JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home ./mvnw test

# Frontend security & UI tests (55 tests across 11 files)
npm --prefix frontend test -- --maxWorkers=1

# Mobile security & SecureStore tests (50 tests across 8 suites)
npm --prefix mobile test
```

## 9. Phase 2 Write Authorization & Real-vs-Demo Isolation

- `SmeAuthorizationService.requireSmeCreationAccess(user)`: allows `POST /api/smes` exclusively for non-demo `SME_OWNER` accounts (`403 FORBIDDEN` for `BANK_ANALYST` and demo sessions). Created SMEs always persist `is_synthetic = FALSE` regardless of any client payload field.
- `SmeAuthorizationService.requireSmeWriteAccess(user, smeId)`: enforces non-demo `SME_OWNER` role plus `OWNER` assignment in `user_smes` where `smes.is_synthetic = FALSE` across SME updates/archiving, opening balance updates, invoices, invoice payments, and transactions. Operational mutations reject archived SMEs (`archived_at IS NOT NULL`) with `409 CONFLICT`.
- New registered `SME_OWNER` accounts start empty (zero SMEs) and never see synthetic demo SMEs; demo accounts remain restricted to `is_synthetic = TRUE` records and cannot read or mutate real SMEs.

## 10. Remaining Limitations (Out of Scope)

- Web frontend still holds opaque Bearer tokens in `localStorage` (pending migration to `HttpOnly; Secure; SameSite` cookies or BFF session proxy).
- `RateLimitService` uses per-instance in-memory sliding windows (multi-instance deployments would require Redis-backed buckets).
- No multi-factor authentication (MFA), email verification, or `BANK_ADMIN` HTTP management UI exists yet.
