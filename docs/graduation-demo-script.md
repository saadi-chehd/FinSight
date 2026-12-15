# FinSight + BankPilot — Graduation Presentation & Live Demo Script

This guide provides the pre-demo environment checklist, 15-second intro outline, 90-second screen-recording script, and jury Q&A cheat sheet for **FinSight + BankPilot** (verified on branch `main` at commit `22d168d`).

---

## 1. Clean-Environment Pre-Demo Checklist

Run all commands from the repository root (`FinSight-main/`). No Docker is required.

### Step 1 — Verify PostgreSQL 18 Readiness

```sh
# Start PostgreSQL 18 if not already running:
mkdir -p .cache
/opt/homebrew/opt/postgresql@18/bin/pg_ctl -D /opt/homebrew/var/postgresql@18 -l "$PWD/.cache/postgresql.log" -w start

# Check cluster readiness and DB role isolation:
/opt/homebrew/opt/postgresql@18/bin/pg_isready -h 127.0.0.1 -p 5432
set -a && source .env && set +a
python3 scripts/verify_local_database.py
```

### Step 2 — Choose Demo Auth Mode & Optional Synthetic Data

- **For 1-click demo accounts (`Demo as SME Owner` / `Demo as BankPilot Analyst`) + real SME walkthrough:** Ensure `AUTH_DEMO_ENABLED=true` in `.env` before starting the backend, and ensure FS1 synthetic seed `20261018` is loaded:
  ```sh
  set -a && source .env && set +a
  ./scripts/synthetic_data.sh load --seed 20261018
  ./scripts/synthetic_data.sh verify --seed 20261018
  ```
- **For fresh real-only SME + provisioned `BANK_ANALYST` walkthrough (`AUTH_DEMO_ENABLED=false`):** Register a real `SME_OWNER` account in the UI (`Get Started` -> `Create Account`), and optionally provision a real `BANK_ANALYST` assigned to an SME via [admin_provision.sh](../scripts/admin_provision.sh):
  ```sh
  PROVISION_PASSWORD='StrongAnalystPassword!' ./scripts/admin_provision.sh create-analyst \
    --email analyst@bank.local --name "Senior Bank Analyst"
  ./scripts/admin_provision.sh assign-sme --email analyst@bank.local --sme-id 1 --relationship ASSIGNED_ANALYST
  ```

### Step 3 — Build Backend JAR & Start All Services

Open three terminals (plus an optional fourth for Expo Go mobile):

```sh
# Terminal 1 — Build JAR & start Spring Boot (runs Flyway V1–V6 + R__schema_comments.sql automatically):
set -a && source .env && set +a
JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home ./backend/mvnw -q -f backend/pom.xml -DskipTests package
# Use BACKEND_HOST=0.0.0.0 if also demoing Expo Go on a physical phone on LAN:
JAVA_HOME=/Library/Java/JavaVirtualMachines/temurin-17.jdk/Contents/Home java -jar backend/target/backend-0.0.1-SNAPSHOT.jar
```

```sh
# Terminal 2 — Start Python 3.14 FastAPI ML Forecasting Service:
set -a && source .env && set +a
forecasting/.venv/bin/python -m uvicorn forecasting.app.main:app --host 127.0.0.1 --port "${FORECAST_PORT:-8000}"
```

```sh
# Terminal 3 — Start React 19 + Vite Web Dashboard:
npm --prefix frontend run dev
```

```sh
# Terminal 4 (Optional) — Start Expo Go Mobile App:
npm --prefix mobile start
```

### Step 4 — Pre-Recording Health & E2E Smoke Verification

```sh
# Confirm live endpoints before hitting Record:
curl -fsS http://127.0.0.1:8080/api/health
curl -fsS http://127.0.0.1:8080/api/health/database
curl -fsS http://127.0.0.1:8000/health
```

If you want a full automated check before recording (without touching your running ports, as it spawns temporary loopback ports and cleans up its own smoke records):

```sh
set -a && source .env && set +a
python3 scripts/smoke_check.py
```

Open `http://127.0.0.1:5173` in a clean browser window (1440×900 recommended, zoom 100%, bookmarks bar hidden).

---

## 2. 15-Second Intro Presentation Outline

- **Project Title:** **FinSight + BankPilot**
- **Team & Context:** University Graduation Project by **Chehd Lina Saadi** and **Taha İlhan** (equal collaborators across backend, database, ML forecasting, web, and mobile).
- **One-Sentence Value Proposition:**
  > *"FinSight + BankPilot combines an exact `BigDecimal` financial calculation, invoice-aging, and scenario-simulation engine with strictly causal `CM2` conformal cash-flow forecasting and a human-governed banking analyst dossier—delivering transparent liquidity intelligence with zero black-box credit scoring."*

---

## 3. 90-Second Demo Screen-Recording Script

**Pacing target:** ~225 spoken words (~150 words/minute). Have two browser tabs or fast sign-out ready (or a fresh `SME_OWNER` account pre-created if skipping typing during recording).

| Time | Screen / Visual Cue | Spoken Narration |
| --- | --- | --- |
| **0:00–0:15** | **WelcomePage (`http://127.0.0.1:5173`) → Sign In (`AuthPage`):** Show landing hero (*"See cash gaps before they happen"*), click **Sign In** (or **Get Started**). Highlight the split-screen trust highlights (*Exact BigDecimal roll-forward*, *Conformal 80%/95% intervals*, *Zero automated credit scoring*) and sign in as a real `SME_OWNER`. | *"Welcome to FinSight + BankPilot. Public registration creates isolated SME Owner accounts, while BankPilot Analyst accounts are strictly administrator-provisioned. Let’s sign in as a real SME Owner."* |
| **0:15–0:35** | **Real `SME_OWNER` Workspace Lifecycle:** Show the clean empty tenant state (`0 SMEs`), click **+ New SME** to create a real SME with a mandatory dated **opening cash balance** (`10,000.00 USD`, audited in `sme_opening_balance_audit`). Switch to **Invoices & Ledger**, create a receivable invoice (`2,200.00`), record a row-locked **partial payment** (`1,000.00` → `1,200.00` open AR), and briefly open **Scenario Simulator** to run a non-mutating late-payment/new-contract comparison. | *"A new owner starts completely isolated from other tenants and synthetic data. Creating an SME requires an explicit, audited opening cash balance. In Invoices & Ledger, creating an invoice records an obligation without fabricating cash; recording a row-locked partial payment updates cash and aging simultaneously, and Scenario Simulator models timing shocks without mutating the ledger."* |
| **0:35–0:55** | **FS1 Cash Flow, `CM2` `ensemble_ml` Forecast & Readiness:** Show `/forecast/readiness` gating on the brand-new SME (insufficient history warning instead of fabricated ML predictions), then switch to an **FS1 Synthetic Demo** `SME_OWNER` session (or loaded FS1 SME, `731` days). Open **Overview** (`Cash Flow & Forecast Overview`), select model **`ensemble_ml`**, show the deterministic daily closing roll-forward, `LIQUIDITY_WARNING_THRESHOLD` alerts, **80% / 95% split-conformal bands**, and CSV export. | *"For brand-new SMEs, our readiness endpoint enforces minimum history gates rather than guessing. On a 2-year FS1 ledger, FinSight bridges Spring Boot to our Python FastAPI service running `ensemble_ml`—combining `drift_calendar`, `gbdt_direct`, and `invoice_aware_ml` with split-conformal 80% and 95% intervals."* |
| **0:55–1:15** | **`BANK_ANALYST` BankPilot Portfolio Review & Dossier:** Sign out and click **Demo as BankPilot Analyst** (or sign in as a provisioned `BANK_ANALYST`). Open **BankPilot Portfolio Review**, load FS1 opening preset, inspect liquidity warnings and overdue receivables, click into the **Review Dossier** (calculation provenance & analyst checklist), and show the **Export Brief** / **Print** controls. | *"Now switching to a BankPilot Analyst. Analysts only see explicitly assigned SMEs—and demo sessions are strictly isolated to immutable `is_synthetic` records. BankPilot aggregates audited opening balances, liquidity shortfall dates, overdue aging, and conformal lower bounds into an exportable Review Dossier with full provenance."* |
| **1:15–1:30** | **Evidence-Grounded BankPilot AI Copilot & Boundary:** In the **BankPilot Copilot** drawer (`POST /api/smes/{smeId}/bankpilot/chat`), click *"What should I check next for this SME?"*. Highlight the **Cited Evidence** strip (ending cash, overdue invoices, 30d forecast & 95% lower bound), the **Next Steps** list, and the explicit **Advisory Notice**: *"Human analysts retain full decision accountability."* | *"Finally, the evidence-grounded BankPilot Copilot drafts next-step review checks strictly from verified ledger and forecast data—with deterministic fallback, prompt-injection delimiters, and zero credit scores or loan recommendations. Human analysts always retain full decision accountability."* |

---

## 4. Jury Q&A Cheat Sheet

### (a) How do your ML models compare against the baselines on FS1?

On the canonical **FS1 / seed `20261018`** chronological holdout (`2025-01-01` to `2025-12-31`, `336` shared rolling origins per SME, `N = 1,008` pooled pairs per horizon/model, values from [metrics.csv](../forecasting/results/fs1-closing-balance-models-v2/metrics.csv) and [baseline metrics.csv](../forecasting/results/fs1-closing-balance-baseline/metrics.csv)):

| Horizon (`N=1,008`) | Model | Pooled MAE (USD) | Pooled RMSE (USD) | MAE Impr. vs. Naïve | Cov 80% / Cov 95% |
| ---: | --- | ---: | ---: | ---: | --- |
| **7d** | `naive` | `2,151.94` | `2,781.51` | `0.00%` | `80.06%` / `93.95%` |
| **7d** | `drift_calendar` (`CM1`) | **`1,410.50`** | `1,900.50` | **`34.45%`** | `81.35%` / `95.14%` |
| **7d** | `gbdt_direct` (`CM2`) | `1,439.74` | `1,887.69` | `33.10%` | `79.86%` / `94.25%` |
| **7d** | `invoice_aware_ml` (`CM2`) | `1,520.42` | `1,985.52` | `29.35%` | `81.94%` / `93.35%` |
| **7d** | `ensemble_ml` (`CM2`) | `1,421.33` | **`1,886.85`** | `33.95%` | `80.65%` / `93.95%` |
| **30d** | `naive` | `5,628.01` | `6,657.47` | `0.00%` | `78.57%` / `91.27%` |
| **30d** | `weekly_seasonal` (`CB1`) | `6,571.69` | `7,660.74` | `-16.77%` *(worse)* | — |
| **30d** | `drift_calendar` (`CM1`) | `2,817.64` | `3,731.60` | `49.94%` | `82.54%` / `95.14%` |
| **30d** | `gbdt_direct` (`CM2`) | `2,764.18` | `3,590.51` | `50.89%` | `77.98%` / `92.06%` |
| **30d** | `invoice_aware_ml` (`CM2`) | `2,994.33` | `3,838.12` | `46.80%` | `75.89%` / `92.46%` |
| **30d** | `ensemble_ml` (`CM2`) | **`2,683.44`** | **`3,491.79`** | **`52.32%`** | `78.27%` / `91.57%` |

- **Key takeaways:**
  - `ensemble_ml` achieves the lowest pooled **30-day MAE (`$2,683.44`, `-52.32%`) and RMSE (`$3,491.79`, `-47.55%`)**, lowest **7-day RMSE (`$1,886.85`)**, and lowest magnitude signed bias (`ME = +$37.17` at 7d, `+$237.21` at 30d).
  - Where invoice schedules carry strong signal (`FS1-20261018-C`), `invoice_aware_ml` cuts 30d RMSE by **`59.97%`** (`$3,024.42` vs. `$7,555.17` naïve), while inverse-squared-MAE adaptive weighting in `ensemble_ml` protects pooled accuracy when noisy invoice schedules underperform (`FS1-20261018-B`).
  - **Honest scientific reporting:** On multi-horizon (`7/14/30/60d`) and cross-seed checks (`20261019`, `20261020`), `gbdt_direct` generalizes tightly (`1.07x–1.22x` OOS/in-sample MAE ratio), whereas `invoice_aware_ml` (87 features) overfits at `30d`/`60d` (`2.38x` / `2.96x` OOS/in-sample MAE gap) because future unissued invoices dominate `31–60d` cash flows. At `60d`, simple linear `drift_calendar` / `ridge_lag_calendar` baselines rival or beat ML on unseen seeds (`20261019`, `20261020`). See [docs/forecasting-models.md](forecasting-models.md).

### (b) How do you prevent time-series data leakage and handle new SMEs with short histories?

1. **Zero-leakage chronological protocol:** Every model receives strictly origin-bounded closing-balance prefixes (`date <= origin`). Point-in-time open invoices and empirical settlement lags at `origin` are reconstructed strictly from `issue_date <= origin` and `booked_date <= origin`; the end-of-dataset `payment_status_at_cutoff` CSV column is never parsed or branched on. Split-conformal residuals come strictly from out-of-sample past rolling pairs satisfying `s + h <= origin`, with per-horizon `min_fit_idx_h` guaranteeing batch-horizon invariance. Perturbation unit tests mutate future balances, invoices, and payments and assert earlier predictions and intervals change by `0.00`.
2. **Minimum-history gating (exact Java/Python parity):** Both Python `POST /forecast` (HTTP `422`) and Java `GET /api/smes/{smeId}/forecast/readiness` enforce exact calendar-day thresholds:
   - `CM2` (`gbdt_direct`, `invoice_aware_ml`, `ensemble_ml`): `max(90, 58 + maxH) + maxH + 19` (`116` days at `7d`, `123` at `14d`, `139` at `30d`, `197` at `60d`).
   - `CM1` (`drift_calendar`, `ridge_lag_calendar`): `maxH + 79` (`86` at `7d`, `109` at `30d`, `139` at `60d`).
   - `CM1` (`naive`): `maxH + 20` (`27` at `7d`, `50` at `30d`).
   - SMEs with `recordedTransactionCount = 0` return `maxSupportedHorizon = 0` so an unpopulated ledger never triggers misleading forecasts.

### (c) How do you guarantee exact monetary accounting and prevent concurrent double-payments?

- **Zero binary floating point for money:** PostgreSQL stores `NUMERIC(19,2)`; Java parses inputs with `MoneyCodec.parseExact` (`BigDecimal` + `RoundingMode.UNNECESSARY`, rejecting scientific notation and `> 2` decimal places); React/React Native use `BigInt` minor-unit arithmetic (`parseMoneyToCents`); Python uses `Decimal` for monetary validation and evaluation.
- **No double counting & concurrency control:** Creating an invoice records an obligation (`UNPAID`) with zero cash movement. Recording a payment executes inside a database transaction that locks the target `(id, sme_id)` row in `invoices` with **`SELECT ... FOR UPDATE`**, sums active (`voided_at IS NULL`) payments, rejects any overpayment (`409 CONFLICT`), and enforces per-SME `idempotency_key` uniqueness (`transactions_sme_idempotency_uidx`). Report and scenario computations execute inside **`REPEATABLE_READ`** read-only transactions.

### (d) How are multi-tenant RBAC and synthetic-vs-real data isolation enforced?

- **Deny-by-default Spring Security:** Stateless `SecurityFilterChain` with BCrypt(10) passwords, SHA-256 hashed opaque Bearer tokens (`auth_sessions`), namespace-isolated rate limiting (`RateLimitService`), and `RequestBodySizeLimitFilter` (`65,536` bytes).
- **Tenant & role separation:** Public `/api/auth/register` only allows `SME_OWNER` (`403 PRIVILEGED_ROLE_NOT_ALLOWED` for `BANK_ANALYST`). `BANK_ANALYST` accounts and `user_smes` (`OWNER` / `ASSIGNED_ANALYST`) links are provisioned only locally via `AdminProvisioningCli`. Every SME controller routes through `SmeAuthorizationService`, returning `403` for both unassigned and nonexistent SME IDs to prevent ID enumeration.
- **Immutable `smes.is_synthetic` (`V5`):** Protected by PostgreSQL trigger `smes_immutable_is_synthetic_trg`. Real user-created SMEs always persist `is_synthetic = FALSE` and start in an empty tenant (`[]`). Demo sessions (`AUTH_DEMO_ENABLED=false` by default) are read-only, strictly scoped to `is_synthetic = TRUE`, and forced onto `DETERMINISTIC_COPILOT`.

### (e) Why does BankPilot forbid automated credit scores, risk grades, or loan recommendations?

1. **Epistemic boundary:** FinSight's deterministic ledgers, scenario shocks, and conformal intervals model cash timing within the recorded ledger scope—they do not observe external credit bureaus, collateral, legal encumbrances, or off-platform debt. Presenting a conditional cash-flow estimate as a credit score, default probability, or loan approval recommendation would be scientifically invalid.
2. **Governance & regulatory accountability:** BankPilot is strictly a **human-in-the-loop analyst review tool**. Every Copilot response returns an immutable `advisoryNotice` (*"Advisory review copilot grounded in verified ledger evidence and conditional estimates. Human analysts retain full decision accountability."*), uses static system prompts with escaped `<verified_ledger_evidence>` delimiters, rejects client-supplied `"assistant"`/`"system"` prompt turns (`400`), and enforces defense-in-depth output checks verified in Java unit tests and `scripts/smoke_check.py`.
