# FinSight + BankPilot — Final Verification Report

This document is the authoritative Phase 3 verification record for **FinSight + BankPilot** on branch `main` (verified baseline commit `22d168d`). It consolidates all five verification layers — Java/PostgreSQL backend, Python ML & FastAPI forecasting, React web frontend, Expo React Native mobile app, and live end-to-end smoke + Flyway migration checks — alongside non-Docker local startup instructions, reproducibility metadata, and honest graduation-project limitations.

Historical milestone logs remain preserved for auditability: [database-verification.md](database-verification.md), [financial-engine-verification.md](financial-engine-verification.md), and [synthetic-data-verification.md](synthetic-data-verification.md).

---

## Summary Across Verification Layers (`22d168d`)

| Layer | Subsystem & Runner | Exact Command | Observed Result |
| --- | --- | --- | --- |
| **Layer 1** | Java 17 / Spring Boot 4.1.1 & PostgreSQL 18.6 (`JUnit 5` + `MockMvc` + `finsight_test`) | `set -a && source .env && set +a && cd backend && JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home ./mvnw test` | **161 tests run, 0 failures, 0 errors, 0 skipped** (`BUILD SUCCESS`, 21 test classes) |
| **Layer 2** | Python 3.14 Forecasting & FastAPI (`unittest`) | `forecasting/.venv/bin/python -m unittest discover -s forecasting/tests -p 'test_*.py' -v` | **61 tests run, 0 failures, 0 errors, 0 skipped** (`OK`, 5 test files) |
| **Layer 3** | Web Frontend React 19.3.1 / Vite 8.3.4 (`vitest run`) | `npm --prefix frontend test -- --maxWorkers=1` | **11 test files, 55 tests passed, 0 failed, 0 skipped** |
| **Layer 4** | Mobile Expo / React Native (`jest --runInBand`) | `npm --prefix mobile test` | **8 test suites, 50 tests passed, 0 failed, 0 skipped** |
| **Total (Layers 1–4)** | Automated Test Suites | — | **327 automated tests, 0 failures, 0 errors, 0 skipped** |
| **Layer 5** | Live E2E Smoke & Fresh DB Flyway `V1`–`V6` Check | `set -a && source .env && set +a && JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home ./backend/mvnw -q -f backend/pom.xml -DskipTests package && python3 scripts/smoke_check.py` | **26/26 live E2E checks + teardown passed** (`exit 0`, default `AUTH_DEMO_ENABLED=false`) |

---

## Layer 1 — Java Unit & PostgreSQL 18.6 Integration Tests (161 Tests)

Executed against real local PostgreSQL 18.6 (`TEST_DB_URL=jdbc:postgresql://127.0.0.1:5432/finsight_test`, `TEST_DB_USER=finsight_test_app` via `PostgresTestSupport`; zero H2 substitution and zero silently skipped database tests).

| Test Class | Tests | Scope Covered |
| --- | ---: | --- |
| [`FinancialCalculatorTests`](../backend/src/test/java/com/finsight/financial/FinancialCalculatorTests.java) | 28 | Exact 2-decimal `BigDecimal` roll-forward, leap years, buffer/shortfall thresholds, 5-bucket AR/AP aging, 6-bucket invoice reconciliation |
| [`FinancialDatabaseTests`](../backend/src/test/java/com/finsight/FinancialDatabaseTests.java) | 18 | PostgreSQL `NUMERIC(19,2)` persistence, check constraints, FK/enum/date/reference/ownership invariants |
| [`ForecastControllerIntegrationTests`](../backend/src/test/java/com/finsight/forecast/ForecastControllerIntegrationTests.java) | 11 | `/api/smes/{smeId}/forecast` & `/forecast/readiness` tenant auth, voided-tx exclusion, open-invoice filtering, error handling |
| [`SecurityAuthorizationIntegrationTests`](../backend/src/test/java/com/finsight/auth/SecurityAuthorizationIntegrationTests.java) | 10 | Deny-by-default `401`/`403`, `user_smes` tenant isolation, HTTP 413 JSON body limit, security headers, CORS |
| [`BankPilotCopilotIntegrationTests`](../backend/src/test/java/com/finsight/bankpilot/BankPilotCopilotIntegrationTests.java) | 10 | RBAC (`BANK_ANALYST` only), deterministic + mocked Gemini drafting, grounding/evidence checks, prompt-injection rejection, prohibited phrase fallback |
| [`FinancialEngineValidationIntegrationTests`](../backend/src/test/java/com/finsight/financial/FinancialEngineValidationIntegrationTests.java) | 9 | Phase 3 engine audit: multi-threaded payment/void/opening-balance concurrency, point-in-time historical cutoffs, cross-endpoint cent reconciliation |
| [`Phase2FinancialManagementIntegrationTests`](../backend/src/test/java/com/finsight/api/Phase2FinancialManagementIntegrationTests.java) | 8 | Real SME CRUD/archiving, audited opening balances, invoices, row-locked partial payments, idempotency keys, voiding |
| [`ScenarioCalculatorTests`](../backend/src/test/java/com/finsight/scenario/ScenarioCalculatorTests.java) | 8 | `BASELINE`, `LATE_PAYMENT`, and `NEW_CONTRACT` deterministic delta math and warning comparisons |
| [`FinancialEngineIntegrationTests`](../backend/src/test/java/com/finsight/FinancialEngineIntegrationTests.java) | 7 | `REPEATABLE_READ` JDBC financial report queries on PostgreSQL |
| [`SyntheticGeneratorTests`](../backend/src/test/java/com/finsight/synthetic/SyntheticGeneratorTests.java) | 7 | Deterministic FS1 seed fingerprint (`d6751da8...`), CSV/manifest SHA-256 hashes, zero-corruption guards |
| [`AuthIntegrationTests`](../backend/src/test/java/com/finsight/auth/AuthIntegrationTests.java) | 6 | Registration (`SME_OWNER` only), BCrypt login, SHA-256 session tokens, logout revocation, default-disabled demo auth |
| [`GeminiCopilotClientTests`](../backend/src/test/java/com/finsight/bankpilot/GeminiCopilotClientTests.java) | 6 | HTTPS enforcement, `x-goog-api-key` header, `maxOutputTokens` bounds, JSON/fence parsing, graceful fallback |
| [`ForecastClientTests`](../backend/src/test/java/com/finsight/forecast/ForecastClientTests.java) | 5 | RestClient timeout/error mapping and wire-protocol serialization to FastAPI |
| [`RateLimitServiceTests`](../backend/src/test/java/com/finsight/auth/RateLimitServiceTests.java) | 5 | Namespace-isolated sliding windows (`authIpStore`, `loginFailureStore`, `copilotUserStore`, `forecastUserStore`), fail-closed capacity |
| [`ScenarioIntegrationTests`](../backend/src/test/java/com/finsight/scenario/ScenarioIntegrationTests.java) | 5 | Scenario CRUD, 50-input limit, read-only simulation without ledger mutation |
| [`FinancialApiIntegrationTests`](../backend/src/test/java/com/finsight/api/FinancialApiIntegrationTests.java) | 5 | Core `/cash-flow`, `/invoices/summary`, `/transactions`, `/aging`, `/summary` HTTP integration |
| [`SyntheticDataLoadingTests`](../backend/src/test/java/com/finsight/SyntheticDataLoadingTests.java) | 4 | Atomic `SyntheticDataLoader`, idempotent reload, rollback on injected failure |
| [`MigrationTests`](../backend/src/test/java/com/finsight/MigrationTests.java) | 4 | Disposable schema Flyway `V1`–`V6` + `R__schema_comments.sql` application, `V5` `is_synthetic` immutability trigger, `V6` audit constraints |
| [`ForecastServiceTests`](../backend/src/test/java/com/finsight/forecast/ForecastServiceTests.java) | 3 | Exact `minRequiredHistoryDays` & `maxSupportedHorizon` parity with Python across all 6 models and horizons `0..800` |
| [`BankPilotCopilotDemoEnforcementTests`](../backend/src/test/java/com/finsight/bankpilot/BankPilotCopilotDemoEnforcementTests.java) | 1 | `auth.demo-enabled=true` guarantees zero Gemini API calls, zero DB mutations, and `is_synthetic = TRUE` isolation |
| [`FinSightApplicationTests`](../backend/src/test/java/com/finsight/FinSightApplicationTests.java) | 1 | Spring Boot application context & Flyway startup wiring |
| **Total** | **161** | **0 failures, 0 errors, 0 skipped** |

---

## Layer 2 — Python ML & FastAPI Forecasting Tests (61 Tests)

Executed in `forecasting/.venv` (`Python 3.14`, `scikit-learn 1.9.1`, `scipy 1.18.1`, `numpy 2.5.5`, `FastAPI 0.143.5`):

| Test File | Tests | Scope Covered |
| --- | ---: | --- |
| [`test_baseline_data.py`](../forecasting/tests/test_baseline_data.py) | 9 | FS1 CSV/manifest SHA-256 verification, strict consecutive dates, `NUMERIC(19,2)` `Decimal` parsing, non-synthetic rejection |
| [`test_cash_flow_baseline.py`](../forecasting/tests/test_cash_flow_baseline.py) | 19 | `CB1` chronological split, `naive` vs. `weekly_seasonal` rules, zero future leakage, pooled RMSE & MAE formulas |
| [`test_cash_flow_models.py`](../forecasting/tests/test_cash_flow_models.py) | 9 | `CM1` `drift_calendar` & `ridge_lag_calendar`, split-conformal 80%/95% calibration, negative balances, reproducibility |
| [`test_cash_flow_ml.py`](../forecasting/tests/test_cash_flow_ml.py) | 13 | `CM2` future-balance/invoice/payment perturbation zero-leakage tests, `payment_status_at_cutoff` invariance, horizon-batch invariance, `7/14/30/60d` parity, `CM1`/`CB1` 6-decimal parity |
| [`test_forecast_api.py`](../forecasting/tests/test_forecast_api.py) | 11 | FastAPI `GET /health` & `POST /forecast` happy paths for all 6 models, `open_invoices` mode, HTTP `422` exact boundary checks at `required - 1` vs. `required` days across `30d`/`60d`, offline/live parity |
| **Total** | **61** | **0 failures, 0 errors, 0 skipped** |

---

## Layer 3 — Web Frontend React / Vitest Tests (55 Tests Across 11 Files)

Executed with `npm --prefix frontend test -- --maxWorkers=1` (`--maxWorkers=1` prevents parallel `jsdom` CPU contention during multi-file test runs):

| Test File (`frontend/src/__tests__/`) | Scope Covered |
| --- | --- |
| [`authFlow.test.jsx`](../frontend/src/__tests__/authFlow.test.jsx) | Registration, login, empty real-SME onboarding state, optional demo sign-in gating, `401`/`403` handling |
| [`bankpilotCopilot.test.jsx`](../frontend/src/__tests__/bankpilotCopilot.test.jsx) | BankPilot Analyst Copilot rendering, cited evidence chips, advisory notice, governance rules |
| [`bentoUi.test.jsx`](../frontend/src/__tests__/bentoUi.test.jsx) | Bento dashboard layout, navigation, and summary card states |
| [`dashboardSimplify.test.jsx`](../frontend/src/__tests__/dashboardSimplify.test.jsx) | Streamlined FinSight SME overview and chart controls |
| [`finsightApi.test.js`](../frontend/src/__tests__/finsightApi.test.js) | Bearer header scoping, `401` session clear, HTTP client error normalization |
| [`forecastCm2.test.jsx`](../frontend/src/__tests__/forecastCm2.test.jsx) | `CM1`/`CM2` model selector, `ensemble_ml` weights/metadata, `/forecast/readiness` insufficient-history gating |
| [`governance.test.jsx`](../frontend/src/__tests__/governance.test.jsx) | Strict absence of credit scores, risk grades, default probabilities, and loan-approval wording |
| [`money.test.js`](../frontend/src/__tests__/money.test.js) | `BigInt` minor-unit parsing, formatting, and precision guards |
| [`phase2Management.test.jsx`](../frontend/src/__tests__/phase2Management.test.jsx) | Real SME creation/archiving, audited opening balance, AR/AP invoices, partial payments, voiding |
| [`roleUxAndQuality.test.jsx`](../frontend/src/__tests__/roleUxAndQuality.test.jsx) | `SME_OWNER` vs. `BANK_ANALYST` role separation, action visibility, review workflow polish |
| [`uxPolish.test.jsx`](../frontend/src/__tests__/uxPolish.test.jsx) | Accessibility, empty-state clarity, and responsive interactions |
| **Total** | **11 test files, 55 tests passed, 0 failed, 0 skipped** |

---

## Layer 4 — Mobile Expo / React Native Jest Tests (50 Tests Across 8 Suites)

Executed with `npm --prefix mobile test` (`jest --runInBand`):

| Test Suite (`mobile/__tests__/`) | Scope Covered |
| --- | --- |
| [`bankpilotCopilot.test.js`](../mobile/__tests__/bankpilotCopilot.test.js) | Mobile BankPilot Copilot chat flow, cited evidence, human-accountability notice |
| [`forecastLimits.test.js`](../mobile/__tests__/forecastLimits.test.js) | `CM1`/`CM2` minimum-history readiness limits and horizon validation |
| [`governance.test.js`](../mobile/__tests__/governance.test.js) | Human-in-the-loop BankPilot boundary enforcement (no automated credit/loan wording) |
| [`mobileApi.test.js`](../mobile/__tests__/mobileApi.test.js) | `expo-secure-store` token persistence, legacy `AsyncStorage` migration/cleanup, API client contracts |
| [`money.test.js`](../mobile/__tests__/money.test.js) | `BigInt` 2-decimal minor-unit formatting and arithmetic |
| [`phase2Management.test.js`](../mobile/__tests__/phase2Management.test.js) | SME creation, opening cash sheet, invoice & payment flows on mobile |
| [`roleNavigationAndUx.test.js`](../mobile/__tests__/roleNavigationAndUx.test.js) | Role-aware bottom/tab navigation (`SME_OWNER` vs. `BANK_ANALYST`) and empty-state guidance |
| [`theme.test.js`](../mobile/__tests__/theme.test.js) | Design tokens, contrast, and typography palette |
| **Total** | **8 test suites, 50 tests passed, 0 failed, 0 skipped** |

---

## Layer 5 — Live E2E Smoke & Fresh DB Migration Check

**Status:** **Passed (`26/26` live E2E checks + isolated cleanup passed, exit code `0`)** — executed against local PostgreSQL 18.6 after packaging `backend-0.0.1-SNAPSHOT.jar` with default `AUTH_DEMO_ENABLED=false` (so conditional Step 7 demo-mode assertions were skipped per default-disabled demo configuration).

### Scope Checked by [`scripts/smoke_check.py`](../scripts/smoke_check.py)

`scripts/smoke_check.py` starts the real packaged Spring Boot JAR, Python Uvicorn (`forecasting.app.main:app`), and Vite dev server on free loopback ports (`127.0.0.1`), runs end-to-end checks through Vite's `/api` proxy into PostgreSQL + FastAPI, cleans up its temporary real-user/real-SME PostgreSQL rows, and terminates all child process groups:

1. **Startup & Health Probes:** `GET /api/health` (`{"status":"UP","service":"backend"}`), `GET /api/health/database` (`{"status":"UP","service":"database"}`), Python `GET /health` (`{"status":"UP","service":"forecasting"}`), Vite `/api/health` proxy, and Frontend HTML shell (`<div id="root">` + `/src/main.jsx`).
2. **Deny-by-Default & Registration Hardening:** Unauthenticated `GET /api/smes` (`401`), unauthenticated `POST /api/smes/1/bankpilot/chat` (`401`), privilege-escalation `POST /api/auth/register` with `"role": "BANK_ANALYST"` (`403 PRIVILEGED_ROLE_NOT_ALLOWED`), and `POST /api/auth/demo` when `AUTH_DEMO_ENABLED=false` (`403 DEMO_AUTH_DISABLED`).
3. **Real `SME_OWNER` Onboarding & Tenant Isolation:** Registers a fresh `SME_OWNER` (`201`), verifies `GET /api/auth/me` (`200`), confirms empty initial tenant list (`GET /api/smes` -> `[]`), confirms cross-tenant denial (`GET /api/smes/999999/forecast` -> `403`), creates a real SME with persisted opening cash (`10000.00 USD` on `2025-01-01`, `isSynthetic === false`), and confirms `SME_OWNER` is blocked from BankPilot (`POST /api/smes/{id}/bankpilot/chat` -> `403`).
4. **Exact 2-Decimal Ledger & Cash-Flow Reconciliation:** Creates an AR invoice (`2000.00 + 200.00 tax = 2200.00 USD`), records a partial payment (`1000.00` paid -> `1200.00` outstanding, `PARTIALLY_PAID`), records a standalone payroll outflow (`450.25 USD`), verifies 150-day `/cash-flow` roll-forward (`closingBalance === "10549.75"`), and reconciles `/invoices/summary` (`1200.00` open AR).
5. **Readiness Gating & Live Java -> Python `CM1`/`CM2` Forecasts:** Verifies `GET /forecast/readiness?model=ensemble_ml` (`ready: true`, `availableHistoryDays: 150`, `recordedTransactionCount: 2`), `GET /forecast` (`CM1` default), and `GET /forecast?model=ensemble_ml` (`CM2`, `usesOpenInvoices: true`, `openInvoiceCount: 1`, 2-decimal point/interval strings).
6. **Session Revocation:** `POST /api/auth/logout` (`204`) followed by `GET /api/auth/me` (`401`).
7. **Conditional Demo / BankPilot Governance Check (when `AUTH_DEMO_ENABLED=true`):** Verifies demo `BANK_ANALYST` sees only `isSynthetic === true` SMEs (never the smoke real SME), calls `POST /api/smes/{id}/bankpilot/chat` and asserts valid `citedEvidence`, `recommendedNextSteps`, exact `advisoryNotice`, zero prohibited credit/lending phrases, and clean logout (`204`).
8. **Direct Python Forecasting & Clean Teardown:** Calls Python `POST /forecast` directly with `gbdt_direct` (`150` days, `CM2`, `200`), deletes temporary `smoke-*` user/SME rows from PostgreSQL, and stops all servers.

### Flyway Database Migrations (`V1`–`V6` & `R__schema_comments.sql`)

Applied automatically at Spring Boot startup and verified on disposable schemas by [`MigrationTests.java`](../backend/src/test/java/com/finsight/MigrationTests.java):

- `V1__financial_records.sql` — `smes`, `invoices`, `financial_transactions` (`NUMERIC(19,2)` precision & check constraints)
- `V2__scenario_inputs.sql` — `scenarios` and typed `scenario_inputs`
- `V3__users_and_auth.sql` — `app_users` (BCrypt hashes + roles) and `auth_sessions` (SHA-256 token hashes)
- `V4__user_smes_and_security.sql` — `user_smes` explicit multi-tenant ownership and analyst assignments
- `V5__immutable_synthetic_sme_marker.sql` — immutable `smes.is_synthetic` column + `smes_immutable_is_synthetic_trg` trigger
- `V6__phase2_financial_management.sql` — SME `archived_at`, audited opening cash (`sme_opening_balance_audit`), invoice `counterparty`/`subtotal`/`tax_amount`/`notes`/`cancelled_at`, transaction `voided_at`/`void_reason`/`idempotency_key`
- `R__schema_comments.sql` — repeatable PostgreSQL schema documentation

---

## Non-Docker Local Setup & Startup Instructions

All services run natively on macOS/Linux without Docker.

### 1. Prerequisites & Environment

- **PostgreSQL 18.6** (`brew install postgresql@18`), **Java 17** (`Temurin 17`), **Python 3.14**, **Node 24 / npm 11** (`^20.19.0 || >=22.12.0`).
- On a fresh machine, start PostgreSQL manually and provision isolated `finsight` / `finsight_test` databases and non-superuser roles (`finsight_app` / `finsight_test_app`), which writes owner-only `.env` (`0600`) from `.env.example`:

```sh
mkdir -p .cache
/opt/homebrew/opt/postgresql@18/bin/pg_ctl -D /opt/homebrew/var/postgresql@18 -l "$PWD/.cache/postgresql.log" -w start
/opt/homebrew/opt/postgresql@18/bin/pg_isready -h 127.0.0.1 -p 5432

# Fresh machine only (do not run if .env and databases already exist):
python3 scripts/setup_local_database.py
python3 scripts/configure_postgres_auth.py
/opt/homebrew/opt/postgresql@18/bin/pg_ctl -D /opt/homebrew/var/postgresql@18 reload

set -a && source .env && set +a
python3 scripts/verify_local_database.py
```

### 2. Install Dependencies & Build Backend

```sh
set -a && source .env && set +a
npm --prefix frontend ci --cache .cache/npm
npm --prefix mobile ci --cache .cache/npm        # optional for mobile app
python3 -m venv forecasting/.venv
forecasting/.venv/bin/python -m pip install -r forecasting/requirements.txt --cache-dir .cache/pip
JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home ./backend/mvnw -B -ntp -f backend/pom.xml -DskipTests package
```

### 3. Start Application Services (Separate Terminals)

- **Terminal 1 — Spring Boot Backend (`127.0.0.1:8080`, runs Flyway `V1`–`V6` on startup):**
  ```sh
  set -a && source .env && set +a
  JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home java -jar backend/target/backend-0.0.1-SNAPSHOT.jar
  ```
- **Terminal 2 — Python FastAPI Forecasting (`127.0.0.1:8000`):**
  ```sh
  set -a && source .env && set +a
  forecasting/.venv/bin/python -m uvicorn forecasting.app.main:app --host 127.0.0.1 --port "${FORECAST_PORT:-8000}"
  ```
- **Terminal 3 — React Web Frontend (`127.0.0.1:5173`, proxies `/api` to backend):**
  ```sh
  npm --prefix frontend run dev
  ```
- **Terminal 4 (Optional) — Expo Mobile App:**
  ```sh
  npm --prefix mobile start
  ```

### 4. Optional Synthetic FS1 Dataset & Analyst Provisioning

- Load canonical synthetic FS1 demo data (`AUTH_DEMO_ENABLED=true` required only if using demo login):
  ```sh
  set -a && source .env && set +a
  ./scripts/synthetic_data.sh generate --seed 20261018 --output data/synthetic/FS1-20261018
  ./scripts/synthetic_data.sh load --seed 20261018
  ./scripts/synthetic_data.sh verify --seed 20261018
  ```
- Provision a real `BANK_ANALYST` and assign an SME:
  ```sh
  set -a && source .env && set +a
  PROVISION_PASSWORD='StrongAnalystPassword!' ./scripts/admin_provision.sh create-analyst --email analyst@bank.local --name "Senior Bank Analyst"
  ./scripts/admin_provision.sh assign-sme --email analyst@bank.local --sme-id 1 --relationship ASSIGNED_ANALYST
  ```

---

## CI & Reproducibility Notes

- **Pinned toolchains & lockfiles:** `frontend/package-lock.json`, `mobile/package-lock.json`, `forecasting/requirements.txt`, `backend/pom.xml` (Spring Boot `4.1.1`, Flyway `12.4.0`, PostgreSQL JDBC `42.7.13`).
- **Deterministic ML evaluation & SHA-256 provenance:** `forecasting/results/fs1-closing-balance-models-v2/results.json` records SHA-256 hashes of all five FS1 input CSVs, `manifest.json`, and Python source files (`baseline_data.py`, `cash_flow_models.py`, `cash_flow_ml.py`), plus `random_state=42` and 80-digit `Decimal` metric rounding (`ROUND_HALF_UP`).
- **Test-database isolation:** Backend integration tests enforce `TEST_DB_URL` targeting `finsight_test` (isolated from development `finsight`), and `frontend` Vitest runs single-threaded (`--maxWorkers=1`) on resource-constrained hosts to prevent jsdom CPU timeouts.

---

## Known Limitations & Future Work

1. **Academic graduation-project scope & synthetic ML validation:** Forecasting accuracy (`CB1`/`CM1`/`CM2`) is benchmarked strictly on 3 synthetic FS1 profiles across seeds `20261018`, `20261019`, and `20261020`. Synthetic performance proves zero-leakage and software correctness, not real-world SME accuracy.
2. **Cold-start history thresholds & regime shifts:** Newly registered SMEs require `27–197` consecutive calendar days of history (plus `>= 1` non-voided transaction) before `/forecast/readiness` permits calibrated forecasting; `invoice_aware_ml` overfits at `30d`/`60d`, and split-conformal intervals under-cover nominal `95%` targets under sustained balance growth.
3. **Manual ledger entry vs. bank-feed ingestion:** FinSight currently relies on explicit SME ledger/invoice entry (or FS1 synthetic import); automated Open Banking / PSD2 / CSV bank-statement reconciliation and multi-currency FX conversion remain future work.
4. **Point-in-time cancellation audit boundary:** `invoices` stores `cancelled_at` without a historical status-transition log, so an invoice cancelled today is excluded across historical `asOfDate` views.
5. **Security & deployment scope:**
   - Web frontend stores opaque Bearer tokens in `localStorage` (production web deployment should migrate to `HttpOnly; Secure; SameSite` cookies / BFF session proxy).
   - `RateLimitService` uses per-JVM in-memory sliding windows (multi-instance deployments require shared Redis buckets).
   - Multi-factor authentication (MFA), email verification, and an HTTP `BANK_ADMIN` provisioning UI are out of scope (`BANK_ANALYST` provisioning is CLI-only via `scripts/admin_provision.sh`).
6. **Human-in-the-loop BankPilot boundary:** BankPilot Copilot (`PROHIBITED_OUTPUT_PATTERNS` + grounding validator + deterministic fallback) uses lexical defense-in-depth guards rather than formal semantic verification; human analysts retain full decision accountability at all times.
