# Deterministic Financial Calculation Engine & Accounting Rules

## 1. Scope & Entry Points

FinSight's deterministic financial engine lives inside the Java backend (`com.finsight.financial`). `FinancialReportService` exposes four read-only entry points backed by `FinancialReadRepository` (JDBC) and `FinancialCalculator` (pure `BigDecimal` arithmetic with no database, wall-clock, or ML dependencies):

```java
CashFlowReport dailyCashFlow(long smeId, OpeningCash opening, LocalDate endDate);
InvoiceSummary invoiceSummary(long smeId, LocalDate asOfDate);
AgingReport agingReport(long smeId, LocalDate asOfDate);
SummarySnapshot summarySnapshot(long smeId, OpeningCash optionalOpening, LocalDate asOfDate);
```

All four methods execute inside `@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)` snapshots and require explicit calendar dates (`openingDate`, `endDate`, `asOfDate`). The engine never writes calculated outputs, mutates stored invoice statuses, calls Python, or converts unpaid invoices into assumed cash receipts.

## 2. Exact 2-Decimal Monetary Precision Across All Layers

Every layer enforces exact 2-decimal minor-unit arithmetic within the signed `NUMERIC(19,2)` bound (`99999999999999999.99`) and prohibits binary floating-point (`float`/`double`) representation for money:

| Layer | Representation | Validation & Rounding Rules | Source |
| --- | --- | --- | --- |
| **PostgreSQL** | `NUMERIC(19,2)` | Positive check (`> 0`) on `invoices.amount` and `financial_transactions.amount`; signed allowed on `opening_cash_amount`; `NaN` rejected | [V1](../database/migrations/V1__financial_records.sql), [V6](../database/migrations/V6__phase2_financial_management.sql) |
| **Java Backend** | `BigDecimal` (scale 2) | `MoneyCodec.parseExact` uses linear-time regex `^[+-]?(?:\d+(?:\.\d{1,2})?|\.\d{1,2})$` (max 32 chars; rejects scientific notation, `NaN`, `Infinity`, `>2` decimals); `Money.exact` / `MoneyCodec.exact` bound scale to `-18..18`, magnitude `<= 99999999999999999.99`, and call `setScale(2, RoundingMode.UNNECESSARY)` | [MoneyCodec.java](../backend/src/main/java/com/finsight/api/MoneyCodec.java), [Money.java](../backend/src/main/java/com/finsight/financial/Money.java) |
| **React Web & Expo Mobile** | `BigInt` minor units (`cents`) | `validateMoneyInput`, `parseMoneyToCents`, `formatCentsToRaw`, `sumMoneyStrings`, `subtractMoneyStrings`, `compareMoneyStrings`, `formatMoneyDisplay` enforce `MAX_MAGNITUDE_CENTS = 9999999999999999999n` (`99999999999999999.99`) and reject `>2` decimal places without `Number` rounding | [frontend money.js](../frontend/src/utils/money.js), [mobile money.js](../mobile/src/utils/money.js) |
| **Python ML Service** | `decimal.Decimal` (`prec=80`) | `money()` validates exact 2-decimal `CENT = Decimal("0.01")` (`value == value.quantize(CENT)`) and `abs(value) <= Decimal("99999999999999999.99")` on inputs; `quantize_money()` quantizes continuous model outputs with `ROUND_HALF_UP` | [baseline_data.py](../forecasting/experiments/baseline_data.py), [cash_flow_models.py](../forecasting/experiments/cash_flow_models.py) |

Supported reporting currencies are strictly `USD`, `EUR`, `GBP`, and `TRY`. Each SME has one reporting currency enforced by composite foreign keys; no FX conversion or cross-currency aggregation exists.

## 3. Accounting Assumptions & Ledger Lifecycle

### 3.1 Invoice Recognition vs. Cash Movement (No Double-Counting)

- Creating an invoice (`POST /api/smes/{smeId}/invoices`) records an obligation (`INFLOW` receivable or `OUTFLOW` payable) with `payment_status = 'UNPAID'` and produces **zero** cash inflow or outflow in daily cash-flow reports.
- Recording an invoice payment (`POST /api/smes/{smeId}/invoices/{invoiceId}/payments`) inserts one linked row into `financial_transactions` (`invoice_id = invoiceId`) with `transaction_type = 'CUSTOMER_RECEIPT'` (for `INFLOW`) or `'SUPPLIER_PAYMENT'` (for `OUTFLOW`).
- Because linked payments live directly in `financial_transactions`, daily cash flow counts them **once**, while invoice summaries reconcile them against `invoices.amount`.
- Unlinked standalone transactions (`invoice_id IS NULL`) affect daily cash balances but never settle an invoice.
- Stored `financial_transactions.amount` is always strictly positive (`> 0`); `direction` (`INFLOW` vs. `OUTFLOW`) determines addition vs. subtraction.

### 3.2 Explicit Opening Cash Policy & Audited Revisions

- `OpeningCash(date, currency, amount)` defines the SME's cash balance **immediately before all movements booked on `date`** (equivalently, the preceding calendar day's closing balance).
- `dailyCashFlow` requires an explicit `OpeningCash` (which may be zero or negative, matching the SME's currency); missing opening cash never silently defaults to zero.
- Real SMEs may persist an opening cash pair (`opening_cash_date`, `opening_cash_amount`) on `smes` during creation (`POST /api/smes`) or via `PUT /api/smes/{smeId}/opening-balance` (`SmeManagementService.updateOpeningBalance`).
- Every configuration or revision appends an immutable row to `sme_opening_balance_audit` recording `previous_date`, `previous_amount`, `new_date`, `new_amount`, `changed_by_user_id`, `note`, and `created_at` (`clock_timestamp()`).
- For `GET /api/smes/{smeId}/summary`, if explicit query parameters are omitted, `FinancialApiController` falls back to the SME's persisted opening cash only when `openingCashDate <= asOfDate`; otherwise `cashFlowAvailable` is `false` and cash-flow fields return `null`. For `GET /api/smes/{smeId}/forecast`, omitted opening parameters require a persisted SME opening cash configuration (`400 BAD_REQUEST` if absent).

### 3.3 Daily Cash-Flow Formulas & Configurable Liquidity Rule

For each inclusive calendar day `d` from `opening.date()` (`s`) through `endDate` (`e`):

```text
inflow[d]      = sum(amount for active INFLOW transactions booked on d)
outflow[d]     = sum(amount for active OUTFLOW transactions booked on d)
net[d]         = inflow[d] - outflow[d]
opening[s]     = supplied opening cash amount
closing[d]     = opening[d] + net[d]
opening[d + 1] = closing[d]
```

- Movements before `s` or after `e` are excluded. Empty days have `0.00` inflow/outflow/net and carry the balance unchanged.
- Inclusive window length is bounded by `financial.max-report-days` (`FINANCIAL_MAX_REPORT_DAYS`, default `3660` calendar days).
- Liquidity warnings are evaluated at daily close against `financial.liquidity-warning-threshold` (`LIQUIDITY_WARNING_THRESHOLD`, default `0.00`, nonnegative):
  - Triggered strictly when `closing[d] < threshold` (`closing[d] == threshold` does **not** warn).
  - `gapToThreshold = threshold - closing[d]`.
  - `kind = POTENTIAL_CASH_SHORTFALL` when `closing[d] < 0`; otherwise `BELOW_CONFIGURED_BUFFER`.
  - Warnings are deterministic buffer indicators, not insolvency proofs or credit determinations.

## 4. Gross AR/AP Reporting, Partial Payments & Aging

Receivables (`INFLOW`) and payables (`OUTFLOW`) are always reported separately (gross) and never silently netted.

### 4.1 Invoice Settlement & Partial/Full Payments

For every invoice with `issue_date <= asOfDate`:

```text
paidToDate      = sum(active linked transaction amounts with booked_date <= asOfDate)
overpayment     = max(paidToDate - faceAmount, 0.00)
outstanding     = 0.00                            if recordedStatus == CANCELLED
                  max(faceAmount - paidToDate, 0.00)  otherwise
effectiveStatus = CANCELLED                       if recordedStatus == CANCELLED
                  UNPAID                          if paidToDate == 0.00
                  PARTIALLY_PAID                  if 0.00 < paidToDate < faceAmount
                  PAID                            if paidToDate >= faceAmount
```

- `InvoiceManagementService.recordPayment` rejects new payments exceeding remaining `outstanding` (`409 CONFLICT`) and enforces optional per-SME `idempotencyKey` uniqueness (`transactions_sme_idempotency_uidx` → `409 CONFLICT`). If historical/imported data contains `paidToDate > faceAmount`, `FinancialCalculator` floors `outstanding` at `0.00` and reports `overpayment`.
- `InvoicePosition.statusMismatch` is `true` whenever `recordedStatus != effectiveStatus`, surfacing discrepancies for analyst review without mutating `invoices.payment_status`.
- **Six Invoice Summary Buckets:** `FinancialCalculator.invoiceSummary` emits 6 buckets across `{INFLOW, OUTFLOW} × {UNPAID, PARTIALLY_PAID, PAID}` (each with `count`, `faceAmount`, `paidToDate`, `outstanding`, `overdueCount`, `overdueOutstanding`). `CANCELLED` invoices appear in the `invoices` detail list (`outstanding = 0.00`, `effectiveStatus = CANCELLED`, `overdue = false`) and are excluded from the 6 summary buckets.

### 4.2 Overdue Boundary & 5-Bucket AR/AP Aging

- **Exact Overdue Boundary:** An invoice is overdue as of `asOfDate` if and only if:

  ```text
  isOverdue = (effectiveStatus != CANCELLED)
              AND (outstanding > 0.00)
              AND (dueDate < asOfDate)
  ```

  An invoice due on `asOfDate` (`dueDate == asOfDate`) is **not** overdue; it becomes overdue on `dueDate + 1 day`.
- **5-Bucket AR/AP Aging (`AgingBucketKind`):** `FinancialCalculator.agingReport` classifies every non-cancelled invoice with `issue_date <= asOfDate` and `outstanding > 0.00` using `daysPastDue = ChronoUnit.DAYS.between(dueDate, asOfDate)` into separate `receivables` (`INFLOW`) and `payables` (`OUTFLOW`) summaries:

| Bucket Enum | Label | Condition (`daysPastDue = asOfDate - dueDate`) |
| --- | --- | --- |
| `NOT_YET_DUE` | `"Not yet due"` | `daysPastDue <= 0` (`dueDate >= asOfDate`) |
| `DAYS_1_30` | `"1-30 days overdue"` | `1 <= daysPastDue <= 30` |
| `DAYS_31_60` | `"31-60 days overdue"` | `31 <= daysPastDue <= 60` |
| `DAYS_61_90` | `"61-90 days overdue"` | `61 <= daysPastDue <= 90` |
| `OVER_90` | `"More than 90 days overdue"` | `daysPastDue > 90` |

## 5. Voided Transactions, `asOfDate` Cutoff & Cancellation Limitation

- **Voided Transaction Exclusion:** Non-destructive voiding (`POST /api/smes/{smeId}/transactions/{transactionId}/void`) sets `voided_at` and `void_reason` without deleting rows. All active financial queries (`FinancialReadRepository.movements`, `invoicePayments`, `countActiveTransactionsUpTo`, `transactionSpanUpTo`, `InvoiceManagementRepository.sumActivePayments`, `findInvoice`, `listInvoicesPaged`, and `FinancialApiRepository.findTransactions` when `includeVoided=false`) filter `voided_at IS NULL`. Voiding an invoice-linked transaction atomically recalculates `invoices.payment_status` (`UNPAID` / `PARTIALLY_PAID` / `PAID`) unless the invoice is `CANCELLED`.
- **Cancellation Policy:** `InvoiceManagementService.cancelInvoice` sets `payment_status = 'CANCELLED'` and `cancelled_at` non-destructively, and rejects cancellation (`409 CONFLICT`) while any active (`voided_at IS NULL`) linked payment exists (owners must void payments first).
- **`asOfDate` Historical Cutoff & `cancelled_at` Limitation:**
  - `FinancialReadRepository.invoices(smeId, asOf)` filters `issue_date <= :asOf`, and `invoicePayments(smeId, asOf)` filters `t.voided_at IS NULL AND t.booked_date <= :asOf AND i.issue_date <= :asOf`. `InvoiceManagementRepository` applies the same `issue_date <= :asOfDate` and `booked_date <= :asOfDate` filters when `asOfDate` is supplied.
  - **Current limitation:** The schema stores only current `invoices.payment_status` and `invoices.cancelled_at` (no temporal status-history or void-history table). `FinancialCalculator` checks `recordedStatus == PaymentStatus.CANCELLED` without comparing `cancelled_at` against `asOfDate`. Consequently, reports represent a date-cutoff view of the **current** non-voided ledger: cancelling an invoice today also marks it `CANCELLED` when querying a past `asOfDate`, and voiding or backdating transactions alters past-date report outputs.

## 6. PostgreSQL Concurrency, Isolation & Lock Ordering

- **Read Isolation (`REPEATABLE_READ`):**
  - `FinancialReportService`, `ScenarioService.simulateScenario`, `InvoiceManagementService.listInvoices` / `getInvoice`, and `FinancialApiRepository.findSme` / `findTransactions` execute in `@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)` transactions so SME currency, invoice, and transaction reads share one consistent MVCC snapshot.
- **Global Write Lock Ordering (`smes` → `invoices` → `financial_transactions`):**
  - To prevent concurrent deadlocks and race conditions (such as concurrent invoice overpayment or mutating an archiving SME), write services acquire PostgreSQL row locks in a strict global hierarchy:
    1. **`smes` (`FOR UPDATE` or `FOR SHARE`):**
       - `SmeManagementService` (`updateSme`, `archiveSme`, `updateOpeningBalance`) locks `smes` with `SELECT ... FOR UPDATE` (`SmeManagementRepository.findSmeForUpdate`).
       - `InvoiceManagementService`, `TransactionManagementService`, and `ScenarioService` writes lock `smes` with `SELECT ... FOR SHARE` (`SmeManagementRepository.findSmeForShare`) to verify `is_synthetic = FALSE` and `archived_at IS NULL` while allowing concurrent operations on different invoices/transactions of the same SME.
    2. **`invoices` (`FOR UPDATE`):**
       - `InvoiceManagementService` (`updateInvoice`, `cancelInvoice`, `recordPayment`) locks the target `(id, sme_id)` row via `SELECT ... FOR UPDATE` (`InvoiceManagementRepository.lockInvoiceForUpdate`) before summing `voided_at IS NULL` payments and writing updates/payments.
    3. **`financial_transactions` (`FOR UPDATE`):**
       - `TransactionManagementService.updateTransaction` locks the target row via `SELECT ... FOR UPDATE` (`TransactionManagementRepository.lockTransactionForUpdate`).
       - `TransactionManagementService.voidTransaction` resolves `parentInvoiceId` first, acquires `invoices FOR UPDATE` (if linked) **before** `financial_transactions FOR UPDATE`, voids the row, and atomically recomputes `invoices.payment_status`.

## 7. Running Engine Tests

```sh
# Pure calculator unit tests (no database required)
MAVEN_USER_HOME="$PWD/.cache/maven" ./backend/mvnw -o -B -ntp -f backend/pom.xml -Dmaven.repo.local="$PWD/.cache/m2" -Dtest=FinancialCalculatorTests test

# Full backend verification suite against guarded finsight_test PostgreSQL
set -a && source .env && set +a
MAVEN_USER_HOME="$PWD/.cache/maven" ./backend/mvnw -o -B -ntp -f backend/pom.xml -Dmaven.repo.local="$PWD/.cache/m2" verify
```

## Related Documentation

- [System Architecture](architecture.md)
- [Database Schema](database-schema.md)
- [API Contract](api-contract.md)
- [Financial Engine Verification](financial-engine-verification.md)
