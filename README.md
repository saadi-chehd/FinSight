# FinSight + BankPilot

University graduation project by **Chehd Lina Saadi** and **Taha İlhan** (equal collaborators rotating implementation and review across all subsystems).

**FinSight + BankPilot** pairs a deterministic Spring Boot + PostgreSQL financial calculation and scenario engine with a Python FastAPI forecasting microservice (`CM1` statistical baselines and `CM2` causal ML / invoice-aware models with split-conformal prediction intervals), an interactive React 19 + Vite web dashboard, and an optional React Native (Expo Go) mobile companion.

- **FinSight (`SME_OWNER` workspace):** Multi-tenant SME ledger & cash-flow workspace with audited opening cash balances, AR/AP invoice lifecycle & partial payments, non-destructive transaction voiding, 5-bucket AR/AP aging, non-mutating scenario simulations (`BASELINE`, `LATE_PAYMENT`, `NEW_CONTRACT`), forecast readiness checks, and interactive cash-flow projections.
- **BankPilot (`BANK_ANALYST` workspace):** Strictly human-governed analyst portfolio review workspace for assigned SMEs, featuring explicit opening-cash inputs, audited liquidity/overdue/forecast indicators, a clickable Review Dossier with calculation provenance, an evidence-grounded AI Analyst Copilot (`POST /api/smes/{smeId}/bankpilot/chat`, deterministic fallback plus optional Gemini advisory drafting), analyst checklists/notes, and printable/exportable Markdown briefs. BankPilot never computes automated credit scores, risk grades, default probabilities, or loan approval recommendations; human analysts retain full decision accountability.

---

## Architecture & Implemented Capabilities

- **Deterministic Financial Engine & Real SME Management (Java / PostgreSQL):** Real SME CRUD & non-destructive archiving, audited opening cash balance revisions (`sme_opening_balance_audit`), AR/AP invoice creation/editing/cancellation, concurrency-safe row-locked invoice payments (`SELECT ... FOR UPDATE`) with per-SME `idempotency_key` deduplication, standalone transaction recording & non-destructive voiding, 5-bucket AR/AP aging (`/aging`), consolidated `/summary`, and explicit daily cash-flow roll-forwards with configurable `LIQUIDITY_WARNING_THRESHOLD`.
- **Scenario Engine & Simulation APIs (Java):** Persistent `BASELINE`, `LATE_PAYMENT`, and `NEW_CONTRACT` scenario CRUD plus read-only `REPEATABLE_READ` simulations comparing baseline vs. scenario closing cash and liquidity warnings without mutating ledger records.
- **Cash-Flow Forecasting (`CM1` / `CM2`) & Bridge (Python + Java):** FastAPI `POST /forecast` service supporting `CM1` models (`naive`, `drift_calendar`, `ridge_lag_calendar`) and `CM2` models (`gbdt_direct`, `invoice_aware_ml`, `ensemble_ml`) with split-conformal 80% and 95% prediction intervals, exposed through Java `GET /api/smes/{smeId}/forecast` and `GET /api/smes/{smeId}/forecast/readiness` with explicit minimum-history gating for new real SMEs.
- **Authentication, RBAC & Multi-Tenant Isolation (Spring Security + `user_smes`):** Deny-by-default Spring Security `SecurityFilterChain` with BCrypt(10) passwords, SHA-256 hashed opaque Bearer tokens (`auth_sessions`), strict `user_smes` tenant isolation (`SME_OWNER` vs. administrator-assigned `BANK_ANALYST`), `SME_OWNER`-only public registration, immutable `smes.is_synthetic` isolation (`smes_immutable_is_synthetic_trg`) between real customer accounts and synthetic FS1 demo data, default-disabled short-lived demo access (`AUTH_DEMO_ENABLED=false`), namespace-isolated rate limiting, and [admin_provision.sh](scripts/admin_provision.sh). See [security-architecture.md](docs/security-architecture.md).
- **Interactive Web Dashboard & Mobile Companion:** Real `SME_OWNER` accounts start with an empty, isolated workspace (`[]`), create real SMEs with persisted opening cash, manage invoices/payments/ledger movements, run scenarios, and inspect forecast readiness. `BANK_ANALYST` accounts review assigned SMEs in BankPilot without mutating owner ledgers.

---

## Pinned Technology Stack

| Layer | Pinned Versions & Notes |
| --- | --- |
| **Web Frontend** | Node `24` / npm `11` recommended (minimum `^20.19.0 \|\| >=22.12.0`; verified on Node `22.18.0` / npm `10.9.3`), React & React DOM `19.3.1`, Vite `8.3.4`, Vitest `^5.1.2`, `lucide-react` `^1.80.0` (locked in [frontend/package-lock.json](frontend/package-lock.json)). |
| **Mobile (Optional)** | Expo `~58.1.1` (Expo Go), React Native `0.88.1`, React `19.3.0`, Jest `^29.7.0`, `expo-secure-store` `~58.0.4` (defined in [mobile/package.json](mobile/package.json)). |
| **Backend** | Java `17` (Temurin `17.0.10`), Spring Boot `4.1.1` ([backend/pom.xml](backend/pom.xml)), Maven Wrapper `3.3.4` (Maven `3.10.0`), Flyway `12.4.0` (migrations `V1`–`V6` + `R__schema_comments.sql`), PostgreSQL JDBC `42.7.13`. |
| **Database** | PostgreSQL `18.6` via Homebrew `postgresql@18` (formula revision `18.6_1`). **No Docker is required.** |
| **ML Forecasting** | Python `3.14` (`3.14.0` / `3.14.10`), FastAPI `0.143.5`, Uvicorn `0.54.0`, NumPy `2.5.5`, scikit-learn `1.9.1`, SciPy `1.18.1` (pinned in [forecasting/requirements.txt](forecasting/requirements.txt)). |

---

## Financial Calculation & Governance Invariants

- **Explicit opening cash:** Opening cash is a mandatory dated input in the SME's currency (`USD`, `EUR`, `GBP`, `TRY`) and is never silently defaulted to `0.00`. Daily closing equals opening plus recorded inflows minus recorded outflows; both date boundaries are inclusive.
- **Exact 2-decimal monetary precision:** Monetary values use exact 2-decimal representation across every layer: `NUMERIC(19,2)` in PostgreSQL, `BigDecimal` (`RoundingMode.UNNECESSARY`) in Java, `BigInt` minor-unit math in JavaScript/React Native, and exact `Decimal` in Python evaluation/validation. Binary floating-point (`float`/`double`) is never used for money storage or arithmetic.
- **Invoice & scenario separation:** Invoice summaries reconcile linked payments through an explicit `asOfDate`, while overdue flags compare `dueDate < asOfDate`. Invoices and scenario assumptions never mutate stored ledger cash movements.
- **Configurable liquidity rule:** `LIQUIDITY_WARNING_THRESHOLD` defaults to `0.00` and warns strictly below the buffer (`POTENTIAL_CASH_SHORTFALL` when negative, `BELOW_CONFIGURED_BUFFER` otherwise); `FINANCIAL_MAX_REPORT_DAYS` defaults to `3660`.
- **Decision-support boundary:** Cash-flow reports, scenario simulations, conformal forecast intervals, and BankPilot Copilot outputs are conditional mathematical/analytical tools — never solvency proofs, credit scores, risk grades, default probabilities, or automated lending decisions.

---

## Quick Start for Reviewers & Graders (No Docker Required)

Run all commands from the repository root (`FinSight-main/`).

### 1. Environment Configuration (`.env`) & Fresh PostgreSQL 18 Setup

On a fresh macOS machine with Homebrew `postgresql@18` installed and running:

```sh
HOMEBREW_NO_AUTO_UPDATE=1 brew install postgresql@18
mkdir -p .cache
/opt/homebrew/opt/postgresql@18/bin/pg_ctl -D /opt/homebrew/var/postgresql@18 -l "$PWD/.cache/postgresql.log" -w start
/opt/homebrew/opt/postgresql@18/bin/pg_isready -h 127.0.0.1 -p 5432
```

**Option A — Automated one-time local provisioning (recommended on a fresh cluster without `.env`):**

```sh
python3 scripts/setup_local_database.py
python3 scripts/configure_postgres_auth.py
/opt/homebrew/opt/postgresql@18/bin/pg_ctl -D /opt/homebrew/var/postgresql@18 reload
set -a && source .env && set +a
python3 scripts/verify_local_database.py
```

`setup_local_database.py` creates nonsuperuser roles (`finsight_app`, `finsight_test_app`), isolated UTC databases (`finsight`, `finsight_test`), generates random passwords, and copies [.env.example](.env.example) to ignored root `.env` (`chmod 600`).

**Option B — Manual `.env` & PostgreSQL initialization:**

1. Copy the template (only if `.env` does not already exist):
   ```sh
   cp .env.example .env
   chmod 600 .env
   ```
2. Create the two nonsuperuser roles and databases in `psql` (see exact SQL and SCRAM rules in [docs/database.md](docs/database.md)) and update `DB_PASSWORD` and `TEST_DB_PASSWORD` in `.env` with distinct local passwords.
3. Verify connectivity and isolation:
   ```sh
   set -a && source .env && set +a
   python3 scripts/verify_local_database.py
   ```

> **Note on existing environments:** If `.env` and PostgreSQL roles already exist on the host machine, do **not** overwrite `.env`. Just start PostgreSQL (`pg_ctl ... start`) if stopped, verify with `pg_isready -h 127.0.0.1 -p 5432`, and run `set -a && source .env && set +a`.

To stop PostgreSQL manually when finished:

```sh
/opt/homebrew/opt/postgresql@18/bin/pg_ctl -D /opt/homebrew/var/postgresql@18 -m fast -w stop
```

### 2. Install Dependencies & Build Backend JAR

```sh
set -a && source .env && set +a
npm --prefix frontend ci --cache .cache/npm
python3 -m venv forecasting/.venv
forecasting/.venv/bin/python -m pip install -r forecasting/requirements.txt --cache-dir .cache/pip
MAVEN_USER_HOME="$PWD/.cache/maven" ./backend/mvnw -B -ntp -f backend/pom.xml -Dmaven.repo.local="$PWD/.cache/m2" -DskipTests package
```

Flyway migrations (`V1`–`V6` and `R__schema_comments.sql`) are packaged into the JAR and execute automatically when Spring Boot starts (or during `./mvnw test`). No separate Flyway CLI is needed.

### 3. Optional Setup: Demo Mode, Bank Analyst Accounts & FS1 Synthetic Data

- **Enable 1-click demo accounts (disabled by default):** Set `AUTH_DEMO_ENABLED=true` in `.env` before starting the backend to enable read-only demo sign-in for `SME_OWNER` and `BANK_ANALYST` isolated strictly to synthetic FS1 SMEs (`AUTH_DEMO_ENABLED=false` rejects `/api/auth/demo` with `403 DEMO_AUTH_DISABLED`).
- **Provision a real `BANK_ANALYST` account and assign SMEs:** Public registration (`/api/auth/register`) only creates `SME_OWNER` accounts. Administrators provision `BANK_ANALYST` users and `user_smes` assignments locally with [scripts/admin_provision.sh](scripts/admin_provision.sh):
  ```sh
  set -a && source .env && set +a
  PROVISION_PASSWORD='StrongAnalystPassword!' ./scripts/admin_provision.sh create-analyst \
    --email analyst@bank.local \
    --name "Senior Bank Analyst"
  ./scripts/admin_provision.sh assign-sme --email analyst@bank.local --sme-id 1 --relationship ASSIGNED_ANALYST
  ./scripts/admin_provision.sh list-assignments
  ```
- **Load FS1 synthetic dataset (optional, manual only):** Seed `20261018` spans `2024-01-01` through `2025-12-31` across 3 fictional USD SMEs (`FS1-20261018-A`: `5000.00`, `FS1-20261018-B`: `12000.00`, `FS1-20261018-C`: `8000.00`), 942 invoices, 2,514 transactions (932 linked payments), and 2,193 daily rows:
  ```sh
  set -a && source .env && set +a
  ./scripts/synthetic_data.sh generate --seed 20261018 --output data/synthetic/FS1-20261018
  ./scripts/synthetic_data.sh load --seed 20261018
  ./scripts/synthetic_data.sh verify --seed 20261018
  ```
- **Optional Gemini Copilot key:** Setting `GEMINI_API_KEY` in `.env` enables Gemini advisory drafting for authenticated non-demo `BANK_ANALYST` sessions; when unset (or in demo sessions), BankPilot uses `DETERMINISTIC_COPILOT` automatically.

### 4. Start All Applications (Without Docker)

Open separate terminals at the repository root:

- **Terminal 1 — Spring Boot Backend (requires running PostgreSQL):**
  ```sh
  set -a && source .env && set +a
  JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home java -jar backend/target/backend-0.0.1-SNAPSHOT.jar
  ```
- **Terminal 2 — Python FastAPI ML Forecasting Service:**
  ```sh
  set -a && source .env && set +a
  forecasting/.venv/bin/python -m uvicorn forecasting.app.main:app --host 127.0.0.1 --port "${FORECAST_PORT:-8000}"
  ```
- **Terminal 3 — React + Vite Web Dashboard:**
  ```sh
  npm --prefix frontend run dev
  ```
  Open `http://127.0.0.1:5173` (Vite proxies `/api` to `http://127.0.0.1:8080`).

- **Terminal 4 — Mobile App via Expo Go (optional):**
  Bind Spring Boot to `0.0.0.0` in Terminal 1 (`BACKEND_HOST=0.0.0.0 ... java -jar ...`) so a phone on the same Wi-Fi LAN can reach port `8080`, then install once and start Expo:
  ```sh
  npm --prefix mobile install --cache .cache/npm
  npm --prefix mobile start
  ```
  Scan the QR code in Expo Go (iOS/Android). The app auto-detects the host LAN IP from Expo `hostUri` and can be overridden via `EXPO_PUBLIC_API_BASE_URL` or the collapsible **Backend Server URL** input on Sign In.

---

## Verification, Test Suites & Live E2E Smoke Check

Verified on commit `22d168d` (PostgreSQL 18.6 running locally, root `.env` exported):

| Subsystem | Exact Command | Observed Result |
| --- | --- | --- |
| **Backend (Java / PostgreSQL 18.6)** | `set -a && source .env && set +a && cd backend && JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home ./mvnw test` | **161 tests run, 0 failures, 0 errors, 0 skipped** |
| **Forecasting (Python / FastAPI / ML)** | `forecasting/.venv/bin/python -m unittest discover -s forecasting/tests -p 'test_*.py' -v` | **61 tests run, 0 failures, 0 errors, 0 skipped** |
| **Web Frontend (React / Vitest)** | `npm --prefix frontend test -- --maxWorkers=1` *(package script: `npm --prefix frontend test`; single worker avoids jsdom CPU contention)* | **11 test files, 55 tests passed, 0 failed, 0 skipped** |
| **Mobile (React Native / Jest)** | `npm --prefix mobile test` | **8 test suites, 50 tests passed, 0 failed, 0 skipped** |
| **Live E2E Smoke Check** | `set -a && source .env && set +a && ./backend/mvnw -q -f backend/pom.xml -DskipTests package && python3 scripts/smoke_check.py` | **All E2E checks passed** |

What [scripts/smoke_check.py](scripts/smoke_check.py) exercises live on temporary loopback ports (without mutating persistent state):
1. Starts Spring Boot JAR, FastAPI Uvicorn, and Vite dev server; checks `/api/health`, `/api/health/database`, Python `/health`, Vite `/api` proxy, and HTML shell.
2. Verifies security boundaries: unauthenticated `401` on `/api/smes` and `/api/smes/1/bankpilot/chat`, `403 PRIVILEGED_ROLE_NOT_ALLOWED` on public `BANK_ANALYST` registration, and `403 DEMO_AUTH_DISABLED` when `AUTH_DEMO_ENABLED=false`.
3. Executes a full real-user E2E workflow: registers a real `SME_OWNER`, verifies empty tenant isolation (`[]`), verifies cross-tenant `403`, creates a real `isSynthetic=false` SME with persisted opening cash (`10000.00 USD`), confirms `SME_OWNER` is blocked (`403`) from BankPilot Copilot, creates a receivable invoice (`2200.00`), records a partial payment (`1000.00`), records a standalone outflow (`450.25`), verifies exact 2-decimal daily cash-flow roll-forward (`10549.75 USD` across 150 days) and invoice reconciliation (`1200.00` open AR), verifies `/forecast/readiness` and live Java→Python `CM1` + `CM2` (`ensemble_ml` with 1 open invoice) forecasts, and verifies logout token revocation (`401`).
4. When `AUTH_DEMO_ENABLED=true`, additionally verifies `BANK_ANALYST` demo isolation to synthetic SMEs only, BankPilot Copilot (`advisoryNotice` + absence of prohibited credit-scoring terms), and logout; checks direct Python `POST /forecast` (`gbdt_direct`), and cleans up temporary smoke records in PostgreSQL.

Additional checks:

```sh
npm --prefix frontend run build
forecasting/.venv/bin/python -m pip check
forecasting/.venv/bin/python -m forecasting.experiments.cash_flow_baseline
forecasting/.venv/bin/python -m forecasting.experiments.cash_flow_models
forecasting/.venv/bin/python -m forecasting.experiments.cash_flow_ml
```

---

## Documentation Index (`docs/`)

| Document | Contents |
| --- | --- |
| [docs/architecture.md](docs/architecture.md) | High-level system architecture, module responsibilities, and service boundaries |
| [docs/api-contract.md](docs/api-contract.md) | Full HTTP API contract, payloads, status codes, and validation rules |
| [docs/security-architecture.md](docs/security-architecture.md) | Spring Security `SecurityFilterChain`, BCrypt/Bearer auth, RBAC matrix, `user_smes` isolation, rate limiting, and Copilot prompt guards |
| [docs/database.md](docs/database.md) | Local PostgreSQL 18 provisioning, SCRAM auth, manual start/stop, and Flyway operations |
| [docs/database-schema.md](docs/database-schema.md) | Normalized schema (`V1`–`V6`), constraints, triggers, and monetary types |
| [docs/database-verification.md](docs/database-verification.md) | PostgreSQL integration and Flyway checksum verification records |
| [docs/financial-engine.md](docs/financial-engine.md) | Deterministic `BigDecimal` roll-forward formulas, invoice/payment semantics, aging buckets, and liquidity warnings |
| [docs/financial-engine-verification.md](docs/financial-engine-verification.md) | Verification log for the financial calculation and scenario engines |
| [docs/forecasting-baseline.md](docs/forecasting-baseline.md) | `CB1` chronological baseline protocol (`naive` vs. `weekly_seasonal`) |
| [docs/forecasting-models.md](docs/forecasting-models.md) | `CM1` & `CM2` forecasting models (`drift_calendar`, `ridge_lag_calendar`, `gbdt_direct`, `invoice_aware_ml`, `ensemble_ml`), split-conformal intervals, multi-seed evaluation, and overfitting diagnostics |
| [docs/evaluation-plan.md](docs/evaluation-plan.md) | Chronological evaluation protocol, anti-leakage controls, and multi-horizon summary |
| [docs/synthetic-data.md](docs/synthetic-data.md) | FS1 synthetic SME dataset design, generator rules, and provenance policy |
| [docs/synthetic-data-verification.md](docs/synthetic-data-verification.md) | Checksum and deterministic reload verification for FS1 |
| [docs/verification.md](docs/verification.md) | Foundation milestone verification record |
| [docs/graduation-demo-script.md](docs/graduation-demo-script.md) | Pre-demo checklist, 15s intro outline, 90s screen-recording script, and jury Q&A cheat sheet |

---

## Repository Structure

- `backend/` — Spring Boot 4.1.1 / Java 17 REST API, JDBC repositories, pure `BigDecimal` financial & scenario engine, forecast bridge, BankPilot Copilot, Flyway integration, and unit/PostgreSQL tests.
- `forecasting/` — Python 3.14 FastAPI `/forecast` & `/health` service, `CM1`/`CM2` models, split-conformal calibration, offline experiments/results, and unit tests.
- `frontend/` — React 19.3.1 + Vite 8.3.4 **FinSight + BankPilot** web dashboard and Vitest unit/component tests.
- `mobile/` — Standalone React Native / Expo Go (`~58.1.1`) **FinSight + BankPilot** mobile workspace and Jest tests.
- `database/migrations/` — Authoritative Flyway SQL migrations (`V1`–`V6` + `R__schema_comments.sql`), packaged into the backend JAR.
- `data/` — Synthetic FS1 CSVs (`data/synthetic/FS1-20261018/`), opening balance CSVs, checksum manifest, and provenance policy.
- `scripts/` — Local PostgreSQL provisioning (`setup_local_database.py`, `configure_postgres_auth.py`, `verify_local_database.py`), admin CLI (`admin_provision.sh`), synthetic data CLI (`synthetic_data.sh`), and live E2E smoke test (`smoke_check.py`).
- `docs/` — Architecture, API, security, database, financial engine, ML evaluation, verification, and graduation demo documentation.

Work happens on `main` synced with `origin/main` (`saadi-chehd/FinSight`). Never commit `.env`, local databases, `node_modules/`, `.venv/`, `target/`, or `.cache/` logs.
