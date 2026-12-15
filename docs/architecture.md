# FinSight System Architecture

## 1. High-Level Overview

FinSight is a multi-tenant SME cash-flow management, deterministic financial reporting, scenario simulation, probabilistic forecasting, and human-in-the-loop BankPilot analyst review platform. Across Phases 1–3, the system spans four runtime components:

1. **Web Client (`frontend/`):** React `19.3.1` single-page application built with Vite `8.3.4` (`vitest` test suite). Uses `BigInt` minor-unit money helpers (`frontend/src/utils/money.js`) and proxies `/api` requests to the backend during local development.
2. **Mobile Client (`mobile/`):** Expo `~58.1.1` / React Native `0.88.1` (`react` `19.3.0`) iOS/Android application (`jest` test suite). Stores Bearer tokens in `expo-secure-store` (migrating legacy `AsyncStorage` keys) and resolves loopback or LAN backend URLs dynamically.
3. **Core Application Backend (`backend/`):** Spring Boot `4.1.1` (Java 17) with Spring Security 7 stateless `SecurityFilterChain`, Spring WebMVC, and explicit Spring JDBC (`JdbcClient` and `JdbcTemplate`, with no ORM or JPA). Hosts authentication, multi-tenant authorization, SME/invoice/payment/transaction management, deterministic financial and scenario engines, the forecast bridge, and the BankPilot AI analyst copilot.
4. **Data, Forecasting & AI Services:**
   - **PostgreSQL 18 (`18.6`) + Flyway:** Sole relational store and schema lifecycle manager (`database/migrations/V1`–`V6` plus repeatable `R__schema_comments.sql`).
   - **Python `3.14` FastAPI ML Service (`forecasting/app/main.py`):** Independent Uvicorn/FastAPI (`0.143.5`) HTTP service providing CM1 baselines (`naive`, `drift_calendar`, `ridge_lag_calendar`) and CM2 ML/invoice-aware models (`gbdt_direct`, `invoice_aware_ml`, `ensemble_ml`) with split-conformal prediction intervals.
   - **Optional Google Gemini API (`GeminiCopilotClient`):** External HTTPS REST integration (`gemini-2.5-flash` by default) used only for authenticated non-demo BankPilot analyst sessions when `GEMINI_API_KEY` is configured, with automatic fallback to `DETERMINISTIC_COPILOT`.

## 2. System Topology Diagram

```mermaid
flowchart LR
    Web["Web App (React 19 / Vite 127.0.0.1:5173)"]
    Mobile["Mobile App (Expo / React Native)"]
    ViteProxy["Vite /api Proxy"]

    subgraph SpringBoot["Spring Boot 4.1.1 Backend (127.0.0.1:8080)"]
        SizeFilter["RequestBodySizeLimitFilter (64 KiB cap)"]
        BearerFilter["BearerTokenAuthenticationFilter (SHA-256 lookup)"]
        SecChain["SecurityFilterChain + CORS + Headers"]
        RateLimit["RateLimitService (4 isolated BucketStores)"]
        SmeAuth["SmeAuthorizationService (user_smes RBAC)"]
        Controllers["REST Controllers (Auth, SME, Ledger, Financial, Scenario, Forecast, BankPilot, Health)"]
        Engines["Deterministic Engines (FinancialCalculator, ScenarioCalculator)"]
        Services["Domain Services (Auth, SME, Invoice, Transaction, Forecast, BankPilotCopilot)"]
        Jdbc["Spring JDBC (JdbcClient / JdbcTemplate)"]
        Flyway["Flyway Migrations (V1-V6 + R)"]
    end

    Postgres[("PostgreSQL 18 (127.0.0.1:5432)")]
    FastAPI["Python 3.14 FastAPI Service (127.0.0.1:8000 /forecast)"]
    Gemini["Google Gemini API (generativelanguage.googleapis.com)"]
    CliTools["Local CLIs (synthetic_data.sh, admin_provision.sh)"]

    Web -->|"HTTP /api/*"| ViteProxy
    ViteProxy -->|"Proxy to BACKEND_TARGET"| SizeFilter
    Mobile -->|"HTTP + Bearer Token"| SizeFilter
    SizeFilter --> BearerFilter
    BearerFilter --> SecChain
    SecChain --> Controllers
    Controllers --> RateLimit
    Controllers --> SmeAuth
    Controllers --> Services
    Services --> Engines
    Services --> Jdbc
    Flyway -->|"Startup migrations"| Postgres
    Jdbc -->|"SQL / REPEATABLE_READ & FOR UPDATE"| Postgres
    Services -->|"RestClient POST /forecast"| FastAPI
    Services -->|"Optional HTTPS x-goog-api-key"| Gemini
    CliTools -->|"Loopback finsight_app JDBC"| Postgres
```

## 3. Request & Authentication Lifecycle

Spring Boot disables default `UserDetailsServiceAutoConfiguration` (`FinSightApplication.java`) and configures a deny-by-default stateless pipeline in `SecurityConfig.java`:

1. **Pre-Deserialization Body Size Cap (`RequestBodySizeLimitFilter`):**
   - Registered inside `SecurityFilterChain` before `BearerTokenAuthenticationFilter` (standalone servlet auto-registration is disabled via `FilterRegistrationBean.setEnabled(false)`).
   - Intercepts all `POST`, `PUT`, and `PATCH` requests under `/api/` (except `multipart/` content types).
   - Rejects requests whose `Content-Length` or streamed byte count exceeds `app.security.max-json-body-bytes` (default `65536` bytes) before Jackson deserializes JSON, returning HTTP `413 PAYLOAD_TOO_LARGE` (`ApiError`).
2. **Opaque Bearer Authentication (`BearerTokenAuthenticationFilter`):**
   - Skips `OPTIONS` preflight requests, `GET /api/health`, `GET /api/health/database`, and `POST /api/auth/{register,login,demo}` so stale tokens do not block public login or liveness probes.
   - Extracts `Authorization: Bearer <token>`, computes its lowercase 64-character SHA-256 hex digest (`PasswordHasher.sha256Hex`), and resolves the active non-expired session in `auth_sessions` joined to `app_users`.
   - Populates `SecurityContextHolder` with a `UserProfile` principal and `ROLE_<role>` authority (`ROLE_SME_OWNER` or `ROLE_BANK_ANALYST`).
   - Invalid, expired, or demo tokens when `auth.demo-enabled=false` return HTTP `401 UNAUTHORIZED` (`ApiError`).
3. **Stateless Security Policy & Headers (`SecurityConfig`):**
   - `SessionCreationPolicy.STATELESS`, with CSRF, HTTP Basic, form login, and default logout disabled.
   - Emits strict API security headers: `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cache-Control: no-store` (on security errors) / `no-cache`, `Referrer-Policy: no-referrer`, and `Content-Security-Policy: default-src 'none'; frame-ancestors 'none'`.
   - Permits only `OPTIONS /**`, `GET /api/health`, `GET /api/health/database`, and `POST /api/auth/{register,login,demo}`; all other endpoints require authentication (`anyRequest().authenticated()`).
4. **Rate Limiting (`RateLimitService`):**
   - Enforces four namespace-isolated sliding-window `BucketStore` maps (each bounded by `rate-limit.max-buckets`, default `10000`, with periodic cleanup every `300000` ms):
     - `authIpStore`: `30`/min per `remoteAddr` on `/api/auth/{register,login,demo}` (fail-closed `429 RATE_LIMITED` at bucket capacity).
     - `loginFailureStore`: `10`/min per `(clientIp, normalizedEmail)` reserved atomically before BCrypt and released immediately on valid login (fail-closed `429`).
     - `copilotUserStore`: `20`/min per `userId` on `POST /api/smes/{smeId}/bankpilot/chat`.
     - `forecastUserStore`: `30`/min per `userId` on `GET /api/smes/{smeId}/forecast` and `/forecast/readiness`.
   - `X-Forwarded-For` is not read by default (`server.forward-headers-strategy` is unset).
5. **Centralized Multi-Tenant Authorization (`SmeAuthorizationService`):**
   - Every `/api/smes/{smeId}/**` controller verifies authenticated identity and explicit `user_smes` membership:
     - `SME_OWNER` requires `relationship_role = 'OWNER'`; `BANK_ANALYST` requires `relationship_role = 'ASSIGNED_ANALYST'`.
     - SME/ledger/scenario writes require a non-demo `SME_OWNER` assigned as `OWNER` to a non-synthetic (`is_synthetic = FALSE`), non-archived (`archived_at IS NULL`) SME.
     - BankPilot copilot additionally enforces `@PreAuthorize("hasRole('BANK_ANALYST')")` and `requireBankPilotAccess`.
     - Unauthorized or nonexistent `smeId` values both return `403 FORBIDDEN` to prevent tenant ID enumeration.
6. **Scheduled Housekeeping (`@EnableScheduling`):**
   - `AuthService.purgeExpiredSessions` deletes expired rows from `auth_sessions` every `auth.session-cleanup-interval-ms` (default `3600000` ms).
   - `RateLimitService.purgeExpiredBuckets` sweeps expired rate-limit entries every `rate-limit.cleanup-interval-ms` (default `300000` ms).

## 4. Network, CORS, Vite Proxy & Sandbox Boundaries

- **Loopback Defaults & Secret Isolation:**
  - Backend binds to `127.0.0.1:8080` (`BACKEND_HOST` / `BACKEND_PORT`), PostgreSQL to `127.0.0.1:5432`, Python FastAPI to `127.0.0.1:8000` (`FORECAST_PORT`), and Vite dev server to `127.0.0.1:5173` (`VITE_PORT` with `strictPort: true`).
  - Database passwords, `GEMINI_API_KEY`, and test credentials live in ignored root `.env`. Vite (`frontend/vite.config.js`) sets `envDir` to the repository root with prefix `'VITE_'`, preventing server secrets from entering browser bundles.
- **Vite `/api` Proxy:**
  - `frontend/vite.config.js` proxies `/api` to `VITE_BACKEND_TARGET` (default `http://127.0.0.1:8080`), keeping browser web requests same-origin during local development.
- **CORS Boundaries:**
  - `SecurityConfig.corsConfigurationSource` applies only to `/api/**`, restricts origins via `app.cors.allowed-origin-patterns` (default `http://localhost:5173,http://127.0.0.1:5173`, automatically stripping any `*` wildcard), allows methods `GET, POST, PUT, PATCH, DELETE, OPTIONS`, headers `Authorization, Content-Type, Accept`, and sets `allowCredentials = false`.
- **Mobile API Resolution & Token Storage:**
  - `mobile/src/api/mobileApi.js` resolves the backend base URL in order: user custom URL (`AsyncStorage`) → `EXPO_PUBLIC_API_BASE_URL` → Expo packager `hostUri` port `8080` → `http://127.0.0.1:8080`. Tokens persist in `expo-secure-store` (Keychain/Keystore).
- **Synthetic Demo Sandbox (`AUTH_DEMO_ENABLED`):**
  - Demo sign-in (`POST /api/auth/demo`) is disabled by default (`auth.demo-enabled=false`).
  - When enabled (`AUTH_DEMO_ENABLED=true`), demo sessions (`sme@finsight.local` and `analyst@bankpilot.local`, TTL `30` minutes) are restricted exclusively to `smes.is_synthetic = TRUE` rows (`V5` immutable trigger `smes_immutable_is_synthetic_trg`), cannot perform SME/ledger/scenario writes, and force BankPilot Copilot onto `DETERMINISTIC_COPILOT` without invoking Gemini.
- **Database Ownership & Flyway Lifecycle:**
  - Maven packages `database/migrations/*.sql` into `classpath:db/migration`. Spring Boot runs Flyway migrations on startup (`spring.flyway.clean-disabled=true`, `baseline-on-migrate=false`, `spring.sql.init.mode=never`).
  - Local development uses `finsight` / `finsight_app`; integration tests enforce a loopback guard requiring `finsight_test` / `finsight_test_app`. Both PostgreSQL roles are non-superusers without `CREATEDB`, `CREATEROLE`, `REPLICATION`, or `BYPASSRLS`.

## 5. Downstream ML & AI Integrations

- **Java → Python FastAPI (`ForecastClient` / `ForecastService`):**
  - `ForecastClient` uses Spring `RestClient` with `SimpleClientHttpRequestFactory` (`connectTimeout = 2000ms`, `readTimeout = 20000ms`) targeting `http://127.0.0.1:8000/forecast` (`forecast.base-url`).
  - For `invoice_aware_ml` and `ensemble_ml`, `ForecastService` computes a `REPEATABLE_READ` daily closing-cash series plus point-in-time `open_invoices` (`issue_date <= endDate`, `outstanding > 0`, non-cancelled) and sends them to FastAPI.
  - Downstream `400`/`422` errors map to `422 FORECAST_VALIDATION_ERROR`; network/timeout/`5xx` errors map to `503 FORECAST_SERVICE_UNAVAILABLE`.
- **Java → Google Gemini (`GeminiCopilotClient` / `BankPilotCopilotService`):**
  - Activated only when `bankpilot.gemini.api-key` (`GEMINI_API_KEY`) is non-blank, the session is not a demo session, and the user prompt passes prohibited-phrase checks.
  - Enforces HTTPS for non-loopback `bankpilot.gemini.base-url` (default `https://generativelanguage.googleapis.com`), passes `x-goog-api-key` via HTTP header, uses a static `system_instruction`, wraps serialized ledger evidence in `<verified_ledger_evidence>` delimiters (escaping `<` and `>` as `\u003c` and `\u003e`), and requests JSON (`temperature = 0.2`, `maxOutputTokens = 1024`).
  - All Gemini responses pass strict governance (`PROHIBITED_OUTPUT_PATTERNS`) and numerical/reference grounding verification (`isGroundedInEvidence`) before acceptance; any error or failed check falls back transparently to `DETERMINISTIC_COPILOT`.

## 6. Operational CLIs

Both CLIs invoke alternate main classes from the packaged Spring Boot JAR (`backend/target/backend-0.0.1-SNAPSHOT.jar`) via `org.springframework.boot.loader.launch.PropertiesLauncher` without starting the web server or Spring context:

- **Synthetic Data CLI ([`scripts/synthetic_data.sh`](../scripts/synthetic_data.sh) → `com.finsight.synthetic.SyntheticDataCli`):**
  - Subcommands: `generate [--seed N] [--output DIR]`, `load [--seed N]`, `verify [--seed N]`.
  - `generate` deterministically writes CSV artifacts and manifest (default `data/synthetic/FS1-<seed>`) without touching PostgreSQL.
  - `load` and `verify` require `DB_URL=jdbc:postgresql://127.0.0.1:<port>/finsight` as non-superuser `finsight_app`, mark inserted SMEs `is_synthetic = TRUE`, and validate closing cash balances through `FinancialReportService` in one transaction. Ordinary application startup never seeds synthetic data.
- **Admin Provisioning CLI ([`scripts/admin_provision.sh`](../scripts/admin_provision.sh) → `com.finsight.auth.AdminProvisioningCli`):**
  - Subcommands: `create-analyst`, `assign-sme`, `revoke-sme`, `list-assignments`.
  - Enforces loopback `finsight` / non-superuser `finsight_app`, rejects reserved demo emails, reads passwords via interactive `Console.readPassword` or `PROVISION_PASSWORD` environment variable (`8..72` UTF-8 bytes, never CLI arguments), and enforces `SME_OWNER <-> OWNER` and `BANK_ANALYST <-> ASSIGNED_ANALYST` role parity in `user_smes`.

## Related Documentation

- [Database Schema](database-schema.md)
- [Financial Calculation Engine](financial-engine.md)
- [API Contract](api-contract.md)
- [Security Architecture](security-architecture.md)
