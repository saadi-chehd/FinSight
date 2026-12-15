# FinSight API Contract

## 1. Cross-Cutting Conventions

### 1.1 Exact 2-Decimal Monetary Rules
- **Supported currencies:** `USD`, `EUR`, `GBP`, `TRY`.
- **String formatting:** All monetary values in JSON requests and responses are exact 2-decimal plain decimal strings (e.g. `"5000.00"`, `"-4.70"`), backed by `BigDecimal` / PostgreSQL `NUMERIC(19,2)` with signed magnitude bound `99999999999999999.99`.
- **Strict validation:** `MoneyCodec.parseExact` rejects scientific notation (`1e2`), `NaN`, `Infinity`, strings `> 32` characters, and fractional minor units (`> 2` decimal places) with HTTP `400 BAD_REQUEST` on Java routes (and HTTP `422` on Python `POST /forecast`).

### 1.2 Request Size Limit & Security Filter Chain
- `RequestBodySizeLimitFilter` intercepts all `POST`, `PUT`, and `PATCH` requests under `/api/` (excluding `multipart/` uploads) before Jackson JSON deserialization, capping bodies at `app.security.max-json-body-bytes` (default `65536` bytes) and returning HTTP `413 PAYLOAD_TOO_LARGE`.
- `BearerTokenAuthenticationFilter` validates `Authorization: Bearer <token>` on all routes except `OPTIONS /**`, `GET /api/health`, `GET /api/health/database`, and `POST /api/auth/{register,login,demo}`.
- `SecurityConfig` enforces stateless `SessionCreationPolicy.STATELESS` with `anyRequest().authenticated()`. Every `/api/smes/{smeId}/**` endpoint enforces explicit `user_smes` assignment via `SmeAuthorizationService`, returning `403 FORBIDDEN` for both unauthorized and nonexistent `smeId` values (anti-enumeration).

### 1.3 Standard Error Format (`ApiError`)
All Java error responses emit `ApiError` JSON without exposing SQL queries, credentials, or stack traces:

```json
{
  "status": 400,
  "error": "BAD_REQUEST",
  "message": "Invalid monetary amount",
  "path": "/api/smes/1/cash-flow"
}
```

| HTTP Status | `error` Code(s) | Trigger Conditions |
| --- | --- | --- |
| `400` | `BAD_REQUEST` | Missing/malformed query or body parameters, invalid ISO dates or reversed date ranges, fractional minor units / invalid money strings, unsupported/mismatched currency, invalid scenario (`> 50` inputs) or forecast params, invalid auth fields, non-`user` copilot message role, instruction-override patterns, or oversized copilot messages (`> 10` items, `> 2000` chars/msg, `> 8000` total chars) |
| `401` | `UNAUTHORIZED` | Missing, malformed, invalid, expired, or revoked `Authorization: Bearer <token>`, demo token while `auth.demo-enabled=false`, or invalid login credentials |
| `403` | `FORBIDDEN`, `DEMO_AUTH_DISABLED`, `PRIVILEGED_ROLE_NOT_ALLOWED`, `RESERVED_DEMO_EMAIL` | Lacking required role (`BANK_ANALYST` for BankPilot, `SME_OWNER` for SME/ledger/scenario writes), accessing an unassigned/nonexistent `smeId`, writing in a read-only demo session, mutating a synthetic SME via authorization check, attempting public `BANK_ANALYST` or reserved demo email registration, or calling `/api/auth/demo` while `auth.demo-enabled=false` |
| `404` | `NOT_FOUND` | Unknown endpoint path (`NoResourceFoundException`) or sub-resource (`scenarioId`, `invoiceId`, `transactionId`) not belonging to an authorized `smeId` |
| `405` | `METHOD_NOT_ALLOWED` | Unsupported HTTP method on a valid route |
| `409` | `CONFLICT`, `EMAIL_ALREADY_EXISTS`, `DEMO_ACCOUNT_ROLE_MISMATCH` | Duplicate registration email, demo account role mismatch, duplicate per-SME invoice `reference` or `idempotencyKey`, mutating/archiving a synthetic or archived SME, changing SME currency after records exist, editing/cancelling a `CANCELLED` invoice, cancelling an invoice with active payments, overpayment or paying a `PAID`/`CANCELLED` invoice, editing a voided or invoice-linked transaction, or voiding an already-voided transaction |
| `413` | `PAYLOAD_TOO_LARGE` | Request body exceeds `app.security.max-json-body-bytes` (`65536` bytes default) on any `/api/**` `POST`/`PUT`/`PATCH` JSON route |
| `415` | `UNSUPPORTED_MEDIA_TYPE` | Unsupported `Content-Type` header |
| `422` | `FORECAST_VALIDATION_ERROR` | Python forecasting service returned `400`/`422` (e.g. `historyDays < minHistoryDays` for the chosen model and max horizon) |
| `429` | `RATE_LIMITED` | Exceeded per-IP auth limit (`30`/min), per-`(clientIp, email)` failed-login limit (`10`/min), per-user forecast limit (`30`/min), or per-user BankPilot copilot limit (`20`/min) |
| `500` | `INTERNAL_SERVER_ERROR` | Unexpected unhandled server error (generic message) |
| `503` | `SERVICE_UNAVAILABLE`, `FORECAST_SERVICE_UNAVAILABLE` | PostgreSQL unavailable (`DataAccessException` / `/api/health/database`) or Python forecasting service unreachable, timed out, or returned `5xx` / malformed output |

### 1.4 Decision-Support Disclaimers
- **Deterministic cash-flow & scenario simulations:** Conditional arithmetic roll-forwards based strictly on supplied/persisted opening cash, recorded active movements, and explicit user assumptions. They do not invent receipts or constitute solvency proofs.
- **ML forecasts:** Conditional mathematical estimates derived from historical closing cash balances (and point-in-time open-invoice schedules for CM2 invoice-aware models). Not solvency proofs, financial advice, or credit/lending decisions.
- **BankPilot AI Copilot:** Strictly a human-in-the-loop analyst review tool (`advisoryNotice`: `"Advisory review copilot grounded in verified ledger evidence and conditional estimates. Human analysts retain full decision accountability."`). It never produces credit scores, risk grades, default probabilities, or loan approval/rejection determinations.

---

## 2. Health & Readiness Endpoints

### 2.1 Java Backend Liveness
- **Endpoint:** `GET /api/health` (`HealthController`)
- **Auth:** Public
- **Response (`200 OK`):**
  ```json
  {"status":"UP","service":"backend"}
  ```

### 2.2 PostgreSQL Readiness
- **Endpoint:** `GET /api/health/database` (`DatabaseHealthController`)
- **Auth:** Public
- **Behavior:** Executes `SELECT 1` via `JdbcTemplate`.
- **Responses:**
  - `200 OK`: `{"status":"UP","service":"database"}`
  - `503 Service Unavailable`: `{"status":"DOWN","service":"database"}` (no credentials or SQL details exposed)

### 2.3 Python Forecasting Liveness
- **Endpoint:** `GET http://127.0.0.1:8000/health` (`forecasting/app/main.py`)
- **Auth:** Local loopback service (interactive docs at `/docs`, OpenAPI at `/openapi.json`)
- **Response (`200 OK`):**
  ```json
  {"status":"UP","service":"forecasting"}
  ```

---

## 3. Authentication & Session Endpoints (`AuthController`)

### 3.1 Register (`SME_OWNER` Only)
- **Endpoint:** `POST /api/auth/register`
- **Auth:** Public (rate-limited by client IP, `30`/min)
- **Request (`RegisterRequest`):** `email` (required, normalized lowercase, `<= 255` chars), `fullName` (required, `<= 200` chars), `password` (required, `8..72` UTF-8 bytes), `role` (optional or `"SME_OWNER"`).
- **Rules:** Rejects `"BANK_ANALYST"` with `403 PRIVILEGED_ROLE_NOT_ALLOWED`; rejects reserved demo emails (`sme@finsight.local`, `analyst@bankpilot.local`) with `403 RESERVED_DEMO_EMAIL`; duplicate email returns `409 EMAIL_ALREADY_EXISTS`. New accounts start with zero assigned SMEs.
- **Response (`201 Created` `AuthResponse`):**
  ```json
  {
    "token": "<opaque-bearer-token>",
    "expiresAt": "2026-12-20T12:00:00Z",
    "user": {
      "id": 1,
      "email": "owner@example.com",
      "fullName": "Acme Owner",
      "role": "SME_OWNER"
    }
  }
  ```

### 3.2 Login
- **Endpoint:** `POST /api/auth/login`
- **Auth:** Public (rate-limited by client IP `30`/min and failed attempts per `(clientIp, email)` `10`/min)
- **Request (`LoginRequest`):** `email`, `password`. Reserved demo emails are rejected (`401 UNAUTHORIZED`).
- **Response (`200 OK` `AuthResponse`):** `{ "token", "expiresAt", "user": { "id", "email", "fullName", "role" } }`.

### 3.3 Demo Sign-In (Disabled by Default)
- **Endpoint:** `POST /api/auth/demo`
- **Auth:** Public when `auth.demo-enabled=true`; otherwise `403 DEMO_AUTH_DISABLED`.
- **Request (`DemoLoginRequest`):** `role` (`"SME_OWNER"` or `"BANK_ANALYST"`).
- **Behavior:** Issues short-lived session (default `30` min) scoped strictly to `is_synthetic = TRUE` SMEs with read-only access and `DETERMINISTIC_COPILOT` mode. Returns `200 OK` (`AuthResponse`) or `409 DEMO_ACCOUNT_ROLE_MISMATCH`.

### 3.4 Current User Profile
- **Endpoint:** `GET /api/auth/me`
- **Auth:** Bearer token required
- **Response (`200 OK` `MeResponse`):** `{ "user": { "id", "email", "fullName", "role" } }`.

### 3.5 Logout
- **Endpoint:** `POST /api/auth/logout`
- **Auth:** Bearer token required (`Authorization` header)
- **Response (`204 No Content`):** Deletes active `auth_sessions` row by SHA-256 `token_hash`.

---

## 4. SME Management & Audited Opening Cash (`SmeManagementController` + `FinancialApiController`)

### 4.1 List Accessible SMEs
- **Endpoint:** `GET /api/smes`
- **Auth:** Authenticated (`SME_OWNER` sees `OWNER` rows; `BANK_ANALYST` sees `ASSIGNED_ANALYST` rows; demo sessions see `is_synthetic = TRUE` only)
- **Query Params:** `includeArchived` (boolean, optional, default `false`)
- **Response (`200 OK` `List<SmeSummary>`):**
  ```json
  [
    {
      "id": 1,
      "name": "Acme Bakery LLC",
      "currency": "USD",
      "createdAt": "2026-10-18T12:00:00Z",
      "isSynthetic": false,
      "archivedAt": null,
      "openingCashDate": "2026-01-01",
      "openingCashAmount": "5000.00",
      "openingCashUpdatedAt": "2026-10-18T12:00:00Z"
    }
  ]
  ```

### 4.2 Create Real SME
- **Endpoint:** `POST /api/smes`
- **Auth:** Non-demo `SME_OWNER` (`403` for `BANK_ANALYST` or demo session)
- **Request (`CreateSmeRequest`):** `name` (required, `<= 200`), `currency` (required `USD|EUR|GBP|TRY`), optional `openingCashDate` (`YYYY-MM-DD`), optional `openingCashAmount` (2-decimal string; must be paired with `openingCashDate`), optional `openingBalanceNote` (`<= 500`).
- **Behavior:** Inserts real SME (`isSynthetic: false`), assigns creator as `OWNER` in `user_smes`, and records initial `sme_opening_balance_audit` row if opening cash is supplied.
- **Response (`201 Created` `SmeSummary`):** Created `SmeSummary`.

### 4.3 Get SME Detail
- **Endpoint:** `GET /api/smes/{smeId}`
- **Auth:** Assigned `OWNER` or `ASSIGNED_ANALYST` (`requireSmeReadAccess`)
- **Response (`200 OK` `SmeSummary`):** Single `SmeSummary`.

### 4.4 Update SME Metadata
- **Endpoint:** `PATCH /api/smes/{smeId}`
- **Auth:** Non-demo `SME_OWNER` with `OWNER` access (`requireSmeWriteAccess`)
- **Request (`UpdateSmeRequest`):** `name` (optional), `currency` (optional).
- **Rules:** Rejects synthetic or archived SMEs (`409 CONFLICT`). Changing `currency` returns `409 CONFLICT` once any `invoices`, `financial_transactions`, `scenarios`, or `sme_opening_balance_audit` rows exist.
- **Response (`200 OK` `SmeSummary`):** Updated `SmeSummary`.

### 4.5 Archive SME
- **Endpoint:** `POST /api/smes/{smeId}/archive`
- **Auth:** Non-demo `SME_OWNER` with `OWNER` access
- **Rules:** Non-destructively sets `archived_at`; rejects synthetic or already-archived SMEs (`409 CONFLICT`).
- **Response (`200 OK` `SmeSummary`):** Updated `SmeSummary`.

### 4.6 Set / Update Opening Balance
- **Endpoint:** `PUT /api/smes/{smeId}/opening-balance`
- **Auth:** Non-demo `SME_OWNER` with `OWNER` access
- **Request (`UpdateOpeningBalanceRequest`):** `openingDate` (required `YYYY-MM-DD`), `openingAmount` (required 2-decimal string), `currency` (optional; must match SME currency), `note` (optional, `<= 500`).
- **Behavior:** Locks `smes` `FOR UPDATE`, updates `opening_cash_*`, and appends an immutable `sme_opening_balance_audit` entry.
- **Response (`200 OK` `SmeSummary`):** Updated `SmeSummary`.

### 4.7 List Opening Balance Audit Log
- **Endpoint:** `GET /api/smes/{smeId}/opening-balance/audit`
- **Auth:** Assigned `OWNER` or `ASSIGNED_ANALYST`
- **Response (`200 OK` `List<OpeningBalanceAuditEntry>`):** Newest-first (`ORDER BY id DESC`):
  `id`, `smeId`, `currency`, `previousDate`, `previousAmount`, `newDate`, `newAmount`, `changedByUserId`, `note`, `createdAt`.

---

## 5. Deterministic Financial Reporting Endpoints (`FinancialApiController`)

### 5.1 Daily Cash Flow
- **Endpoint:** `GET /api/smes/{smeId}/cash-flow`
- **Auth:** `requireSmeReadAccess`
- **Required Query Params:** `openingDate` (`YYYY-MM-DD`), `openingAmount` (exact 2-decimal string), `currency` (must match SME currency), `endDate` (`YYYY-MM-DD`, `>= openingDate`, inclusive length `<= financial.max-report-days`).
- **Response (`200 OK` `CashFlowResponse`):**
  - `smeId`, `opening` (`date`, `currency`, `amount`), `endDate`, `warningThreshold`
  - `days`: array of `{ date, openingBalance, inflow, outflow, netMovement, closingBalance }`
  - `warnings`: array of `{ date, kind ("BELOW_CONFIGURED_BUFFER" | "POTENTIAL_CASH_SHORTFALL"), closingBalance, threshold, gapToThreshold }`

### 5.2 Invoice Summary
- **Endpoint:** `GET /api/smes/{smeId}/invoices/summary`
- **Auth:** `requireSmeReadAccess`
- **Required Query Param:** `asOfDate` (`YYYY-MM-DD`)
- **Response (`200 OK` `InvoiceSummaryResponse`):**
  - `smeId`, `currency`, `asOfDate`
  - `buckets`: 6 buckets (`{INFLOW, OUTFLOW} × {UNPAID, PARTIALLY_PAID, PAID}`) with `{ direction, status, count, faceAmount, paidToDate, outstanding, overdueCount, overdueOutstanding }`
  - `invoices`: array of `{ id, reference, direction, dueDate, recordedStatus, effectiveStatus, statusMismatch, faceAmount, paidToDate, outstanding, overpayment, overdue }`

### 5.3 AR/AP 5-Bucket Aging
- **Endpoint:** `GET /api/smes/{smeId}/aging`
- **Auth:** `requireSmeReadAccess`
- **Required Query Param:** `asOfDate` (`YYYY-MM-DD`)
- **Response (`200 OK` `AgingReportResponse`):**
  - `smeId`, `currency`, `asOfDate`
  - `receivables`, `payables`: each a `DirectionAgingView` (`direction`, `openCount`, `totalOutstanding`, `overdueCount`, `overdueOutstanding`, `buckets`), where `buckets` contains `{ bucket ("NOT_YET_DUE" | "DAYS_1_30" | "DAYS_31_60" | "DAYS_61_90" | "OVER_90"), label, count, outstanding }`.

### 5.4 Consolidated Financial Summary
- **Endpoint:** `GET /api/smes/{smeId}/summary`
- **Auth:** `requireSmeReadAccess`
- **Query Params:** `asOfDate` (required `YYYY-MM-DD`); optional `openingDate`, `openingAmount`, `currency` (if any is supplied, all 3 are required; if omitted, uses persisted `smes.opening_cash_*` when `openingCashDate <= asOfDate`).
- **Response (`200 OK` `FinancialSummaryResponse`):**
  `smeId`, `name`, `currency`, `isSynthetic`, `archivedAt`, `asOfDate`, `cashFlowAvailable`, `opening`, `closingBalance`, `totalInflows`, `totalOutflows`, `netCashMovement`, `liquidityWarningCount`, `receivablesOutstanding`, `receivablesOverdue`, `openReceivablesCount`, `payablesOutstanding`, `payablesOverdue`, `openPayablesCount`, `activeTransactionCount`, `receivablesAging`, `payablesAging`. When `cashFlowAvailable` is `false`, `opening`, `closingBalance`, `totalInflows`, `totalOutflows`, and `netCashMovement` are `null` and `liquidityWarningCount` is `0`.

---

## 6. Invoices, Payments & Ledger Transactions (`InvoiceManagementController` & `TransactionManagementController`)

All write routes require a non-demo `SME_OWNER` with `OWNER` access on a non-synthetic, non-archived SME (`403` for `BANK_ANALYST`/demo/non-owner; `409` on archived SMEs).

### 6.1 Create Invoice
- **Endpoint:** `POST /api/smes/{smeId}/invoices`
- **Request (`CreateInvoiceRequest`):** `reference` (required, `<= 100`, unique per SME), `direction` (`INFLOW | OUTFLOW`), `counterparty` (optional, `<= 200`), `issueDate` (required `YYYY-MM-DD`), `dueDate` (required `>= issueDate`), `currency` (optional; must match SME), `subtotal` / `taxAmount` / `amount` (`taxAmount` defaults to `0.00`; either `subtotal` or `amount` required; `subtotal + taxAmount = amount > 0`), `notes` (optional, `<= 1000`).
- **Response (`201 Created` `InvoiceRecordView`):**
  `id`, `smeId`, `reference`, `direction`, `counterparty`, `issueDate`, `dueDate`, `currency`, `subtotal`, `taxAmount`, `totalAmount`, `paidToDate`, `outstanding`, `recordedStatus`, `effectiveStatus`, `overdue`, `notes`, `cancelledAt`, `createdAt`, `updatedAt`.

### 6.2 List Invoices (Paginated)
- **Endpoint:** `GET /api/smes/{smeId}/invoices`
- **Auth:** `requireSmeReadAccess`
- **Query Params:** `direction` (`INFLOW | OUTFLOW`), `status` (`UNPAID | PARTIALLY_PAID | PAID | CANCELLED`), `overdueOnly` (boolean, default `false`; requires `asOfDate` when `true`), `asOfDate` (`YYYY-MM-DD`), `search` (matches `reference` or `counterparty` case-insensitively), `page` (default `0`, `>= 0`), `size` (default `25`, `1..100`).
- **Response (`200 OK` `PagedInvoicesResponse`):**
  `smeId`, `currency`, `asOfDate`, `page`, `size`, `totalElements`, `totalPages`, `items` (`List<InvoiceRecordView>`).

### 6.3 Get Invoice Detail
- **Endpoint:** `GET /api/smes/{smeId}/invoices/{invoiceId}`
- **Auth:** `requireSmeReadAccess`
- **Query Params:** `asOfDate` (optional `YYYY-MM-DD`)
- **Response (`200 OK` `InvoiceDetailResponse`):** `{ "invoice": InvoiceRecordView, "payments": List<TransactionView> }` (`404` if missing or belongs to another SME).

### 6.4 Update Invoice
- **Endpoint:** `PATCH /api/smes/{smeId}/invoices/{invoiceId}`
- **Request (`UpdateInvoiceRequest`):** `reference`, `counterparty`, `issueDate`, `dueDate`, `subtotal`, `taxAmount`, `amount`, `notes` (all optional).
- **Rules:** Rejects `CANCELLED` invoices and updates reducing `totalAmount < paidToDate` (`409 CONFLICT`). Recomputes `payment_status` atomically.
- **Response (`200 OK` `InvoiceRecordView`):** Updated invoice.

### 6.5 Cancel Invoice
- **Endpoint:** `POST /api/smes/{smeId}/invoices/{invoiceId}/cancel`
- **Rules:** Sets `payment_status = 'CANCELLED'` and `cancelled_at`. Rejects if already cancelled or if active (`voided_at IS NULL`) linked payments exist (`409 CONFLICT` — void payments first).
- **Response (`200 OK` `InvoiceRecordView`):** Updated invoice.

### 6.6 Record Invoice Payment
- **Endpoint:** `POST /api/smes/{smeId}/invoices/{invoiceId}/payments`
- **Request (`RecordPaymentRequest`):** `bookedDate` (required `YYYY-MM-DD`), `amount` (required positive 2-decimal string), `currency` (optional; must match invoice), `description` (optional, `<= 500`), `idempotencyKey` (optional, `<= 128`).
- **Concurrency & Rules:** Locks invoice row `FOR UPDATE`, rejects cancelled/fully-paid invoices, overpayment (`amount > outstanding`), and duplicate `idempotencyKey` (`409 CONFLICT`), inserts a linked `financial_transactions` row (`CUSTOMER_RECEIPT` or `SUPPLIER_PAYMENT`), and updates `invoices.payment_status`.
- **Response (`201 Created` `InvoicePaymentResponse`):** `{ "payment": TransactionView, "invoice": InvoiceRecordView }`.

### 6.7 List Transactions
- **Endpoint:** `GET /api/smes/{smeId}/transactions` (`FinancialApiController`)
- **Auth:** `requireSmeReadAccess`
- **Query Params:** `from`, `to` (`to >= from` when both set), `direction` (`INFLOW | OUTFLOW`), `transactionType`, `includeVoided` (default `false`), `page`, `size` (`page` and `size` must be provided together when paginating; `page >= 0`, `1 <= size <= 200`).
- **Response (`200 OK` `TransactionsResponse`):**
  `smeId`, `currency`, `from`, `to`, `transactions` (array of `{ id, invoiceId, bookedDate, currency, direction, transactionType, amount, description, voidedAt, voidReason }`), `page`, `size`, `totalCount`, `totalPages`.

### 6.8 Create Standalone Transaction
- **Endpoint:** `POST /api/smes/{smeId}/transactions` (`TransactionManagementController`)
- **Request (`CreateTransactionRequest`):** `bookedDate` (required), `direction` (`INFLOW | OUTFLOW`), `transactionType` (`CUSTOMER_RECEIPT` / `FINANCING_RECEIPT` / `OTHER` for `INFLOW`; `SUPPLIER_PAYMENT` / `PAYROLL` / `TAX` / `FINANCING_REPAYMENT` / `OTHER` for `OUTFLOW`), `amount` (required positive 2-decimal string), `currency` (optional), `description` (optional, `<= 500`), `idempotencyKey` (optional, `<= 128`; `409 CONFLICT` on duplicate).
- **Response (`201 Created` `TransactionView`):** Created transaction.

### 6.9 Update Standalone Transaction
- **Endpoint:** `PATCH /api/smes/{smeId}/transactions/{transactionId}`
- **Request (`UpdateTransactionRequest`):** Optional `bookedDate`, `transactionType`, `amount`, `description`.
- **Rules:** Rejects voided transactions or invoice-linked payment transactions (`409 CONFLICT`).
- **Response (`200 OK` `TransactionView`):** Updated transaction.

### 6.10 Void Transaction
- **Endpoint:** `POST /api/smes/{smeId}/transactions/{transactionId}/void`
- **Request (`VoidTransactionRequest`, optional body):** `reason` (optional, `<= 500`).
- **Rules:** Acquires `smes FOR SHARE` → `invoices FOR UPDATE` (if linked) → `financial_transactions FOR UPDATE`. Rejects already-voided transactions (`409 CONFLICT`). Sets `voided_at` and recalculates linked invoice `payment_status` unless `CANCELLED`.
- **Response (`200 OK` `TransactionView`):** Voided transaction.

---

## 7. Scenario Management & Simulation (`ScenarioController`)

### 7.1 List Scenarios
- **Endpoint:** `GET /api/smes/{smeId}/scenarios`
- **Auth:** `requireSmeReadAccess`
- **Response (`200 OK` `List<ScenarioResponse>`):** Each item has `id`, `smeId`, `name`, `kind` (`BASELINE | LATE_PAYMENT | NEW_CONTRACT`), `createdAt`, `inputs` (`[{ id, invoiceId, delayDays, amount, expectedDate }]`).

### 7.2 Create Scenario
- **Endpoint:** `POST /api/smes/{smeId}/scenarios`
- **Auth:** Non-demo `SME_OWNER` with real `OWNER` access (`requireScenarioWriteAccess`; `403` for `BANK_ANALYST`, demo sessions, or synthetic/unassigned SMEs)
- **Request (`CreateScenarioRequest`):** `name` (`<= 200`), `kind`, `inputs` (max `50` entries):
  - `BASELINE`: empty list (or omitted)
  - `LATE_PAYMENT`: nonempty list of `{ invoiceId (> 0, owned by smeId, unique), delayDays (1..3650), amount: null, expectedDate: null }`
  - `NEW_CONTRACT`: nonempty list of `{ invoiceId: null, delayDays: null, amount (positive 2-decimal), expectedDate (YYYY-MM-DD) }`
- **Response (`201 Created` `ScenarioResponse`):** Created scenario.

### 7.3 Delete Scenario
- **Endpoint:** `DELETE /api/smes/{smeId}/scenarios/{scenarioId}`
- **Auth:** `requireScenarioWriteAccess`
- **Response (`204 No Content`):** Deletes `scenario_inputs` and `scenarios` (`404 NOT_FOUND` if missing for `smeId`).

### 7.4 Simulate Scenario
- **Endpoint:** `POST /api/smes/{smeId}/scenarios/{scenarioId}/simulate`
- **Auth:** `requireSmeReadAccess` (runs in `REPEATABLE_READ` read-only transaction; never mutates ledger/invoices)
- **Request (`SimulateScenarioRequest`):** `openingDate`, `openingAmount`, `currency`, `endDate`.
- **Response (`200 OK` `ScenarioSimulationResponse`):**
  `smeId`, `scenario`, `opening` (`date`, `currency`, `amount`), `endDate`, `warningThreshold`, `baselineMinClosingBalance` (`date`, `amount`), `scenarioMinClosingBalance` (`date`, `amount`), `minClosingBalanceDelta`, `days` (`[{ date, baselineInflow, baselineOutflow, baselineClosingBalance, scenarioInflow, scenarioOutflow, scenarioClosingBalance, closingBalanceDelta }]`), `baselineWarnings`, `scenarioWarnings`, `notes`, `disclaimer`.

---

## 8. Cash-Flow Forecasting Endpoints (`ForecastController` & Python `/forecast`)

### 8.1 Java Forecast Bridge
- **Endpoint:** `GET /api/smes/{smeId}/forecast`
- **Auth:** `requireSmeReadAccess` + per-user rate limit (`30`/min)
- **Query Params:**
  - `endDate` (required `YYYY-MM-DD`)
  - `openingDate`, `openingAmount`, `currency`: optional when SME has persisted `opening_cash_*` (all 3 must be provided together if any is supplied)
  - `horizons`: optional comma-separated unique integers in `1..365`, max `10` entries (default `"7,30"`)
  - `model`: optional (`drift_calendar | ridge_lag_calendar | naive | gbdt_direct | invoice_aware_ml | ensemble_ml`; API default `"drift_calendar"`, UI default `"ensemble_ml"`)
- **Behavior:** For `invoice_aware_ml` and `ensemble_ml`, reconstructs point-in-time open invoices as of `endDate` (`issue_date <= endDate`, `booked_date <= endDate`, non-cancelled, `outstanding > 0`) and sends `open_invoices` to Python `POST /forecast`.
- **Response (`200 OK` `SmeForecastResponse`):**
  `smeId`, `openingDate`, `openingAmount`, `endDate`, `currency`, `originDate`, `historyStartDate`, `historyDays`, `model` (`name`, `version`, `description`, `intervalMethod`, `minHistoryDays`, `residualWindowMax`, `usesOpenInvoices`, `openInvoiceCount`, `activeMembers`, `ensembleWeights`), `forecasts` (`[{ horizonDays, targetDate, predictedClosingBalance, interval80: { lower, upper }, interval95: { lower, upper }, residualCount }]`), `disclaimer`.

### 8.2 Forecast Readiness Diagnostic
- **Endpoint:** `GET /api/smes/{smeId}/forecast/readiness`
- **Auth:** `requireSmeReadAccess` + per-user rate limit (`30`/min)
- **Query Params:** `endDate` (required), optional `openingDate` (falls back to persisted `opening_cash_date`, else first active transaction date up to `endDate`), optional `horizons`, optional `model`.
- **Response (`200 OK` `ForecastReadinessResponse`):**
  `smeId`, `currency`, `model`, `requestedHorizons`, `availableHistoryDays`, `recordedTransactionCount`, `minimumHistoryDaysRequired`, `ready`, `maxSupportedHorizon`, `recommendedModel`, `guidance`.

### 8.3 Python FastAPI Forecasting Service
- **Endpoint:** `POST http://127.0.0.1:8000/forecast` (`forecasting/app/main.py`)
- **Request (`ForecastRequest`):** `currency` (3-letter ISO), `history` (`[{ date, closing_balance }]` consecutive daily observations, no gaps/duplicates), `horizons` (list of unique ints `1..365`, default `[7, 30]`), `model` (default `"drift_calendar"`), `open_invoices` (optional list of `{ direction ("INFLOW"|"OUTFLOW"), due_date, outstanding (> "0.00") }`; required non-null list for `invoice_aware_ml`).
- **Minimum Consecutive History Requirements (`maxH = max(horizons)`):**
  - `naive` (`CM1`): `maxH + 20`
  - `drift_calendar` / `ridge_lag_calendar` (`CM1`): `maxH + 79`
  - `gbdt_direct` / `invoice_aware_ml` / `ensemble_ml` (`CM2`): `max(90, 58 + maxH) + maxH + 19`
- **Response (`200 OK` `ForecastResponse`):** Snake-case equivalents (`currency`, `origin_date`, `history_start_date`, `history_days`, `model` with `interval_method`, `min_history_days`, `residual_window_max`, `uses_open_invoices`, `open_invoice_count`, `active_members`, `ensemble_weights`, `forecasts` with `horizon_days`, `target_date`, `predicted_closing_balance`, `interval_80`, `interval_95`, `residual_count`, and `disclaimer`).
- **Validation Errors (`422`):** Missing/non-ascending/duplicate dates, fractional minor units, missing `open_invoices` for `invoice_aware_ml`, invalid `horizons`/`model`, or insufficient history.

---

## 9. BankPilot AI Analyst Copilot (`BankPilotCopilotController`)

- **Endpoint:** `POST /api/smes/{smeId}/bankpilot/chat`
- **Auth:** `@PreAuthorize("hasRole('BANK_ANALYST')")` + `SmeAuthorizationService.requireBankPilotAccess` (`ASSIGNED_ANALYST` on `smeId`) + per-user rate limit (`20`/min).
- **Request (`CopilotChatRequest`):**
  ```json
  {
    "openingDate": "2024-01-01",
    "openingAmount": "5000.00",
    "currency": "USD",
    "endDate": "2025-12-31",
    "model": "ensemble_ml",
    "messages": [
      { "role": "user", "content": "Summarize overdue invoices and liquidity risks." }
    ]
  }
  ```
  - `model`: optional (defaults to `"ensemble_ml"`).
  - `messages`: `1..10` entries; **only `"user"` role is allowed** (`"assistant"`, `"model"`, `"system"` return `400 BAD_REQUEST`); each content non-blank `<= 2000` chars, total `<= 8000` chars; `INSTRUCTION_OVERRIDE_PATTERNS` rejected (`400 BAD_REQUEST`).
- **Response (`200 OK` `CopilotChatResponse`):**
  - `smeId`, `smeName`, `currency`, `reply`, `recommendedNextSteps` (`List<String>`), `engineMode` (`"GEMINI_AI"` | `"DETERMINISTIC_COPILOT"`), `advisoryNotice`
  - `citedEvidence` (`CitedEvidence`):
    `openingDate`, `openingAmount`, `endDate`, `endingCash`, `minCash`, `minCashDate`, `liquidityWarningCount`, `overdueReceivablesCount`, `overdueReceivablesAmount`, `overduePayablesCount`, `overduePayablesAmount`, `statusMismatchCount`, `topOverdueInvoices` (`[{ reference, direction, dueDate, outstanding }]`, max 5), `forecastModel`, `forecast7d`, `forecast30d`, `forecast30dLower95`.
- **Governance & Grounding Boundaries:**
  - Strictly decision-support only: never generates credit scores, risk grades, default probabilities, creditworthiness assessments, or loan approval/rejection recommendations (`PROHIBITED_OUTPUT_PATTERNS`).
  - Demo sessions (`isDemoEmail`), missing `GEMINI_API_KEY`, prompts triggering prohibited patterns, Gemini transport/parse failures, or AI drafts that fail prohibited-phrase or `isGroundedInEvidence` checks transparently use `DETERMINISTIC_COPILOT`.

## Related Documentation

- [System Architecture](architecture.md)
- [Database Schema](database-schema.md)
- [Financial Calculation Engine](financial-engine.md)
- [Security Architecture](security-architecture.md)
