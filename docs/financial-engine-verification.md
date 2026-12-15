# Financial engine verification — 18 October 2026

Historical engine milestone record. Later synthetic-data tests and loaded-data counts are recorded in [synthetic-data-verification.md](synthetic-data-verification.md).

## Outcome

Implemented deterministic daily cash-flow roll-forward, invoice settlement/overdue summaries, and a configurable daily liquidity warning rule inside the existing Java backend. No schema or Flyway SQL changes, dependency additions, financial HTTP routes, deployed services, forecasts, dashboards, application datasets, commits, or remotes were introduced.

Opening cash is an explicit required dated Java input, not a stored balance or assumed zero. Calculation rules and limitations are in [financial-engine.md](financial-engine.md).

## Exact backend test results

Baseline before implementation: **21 tests; 0 failures, 0 errors, 0 skipped; BUILD SUCCESS**.

Final full offline Maven verify: **53 tests; 0 failures, 0 errors, 0 skipped; BUILD SUCCESS**.

| Test class | Tests | Failures | Errors | Skipped |
| --- | ---: | ---: | ---: | ---: |
| `FinSightApplicationTests` | 1 | 0 | 0 | 0 |
| `FinancialDatabaseTests` | 18 | 0 | 0 | 0 |
| `MigrationTests` | 2 | 0 | 0 | 0 |
| `FinancialCalculatorTests` | 25 | 0 | 0 | 0 |
| `FinancialEngineIntegrationTests` | 7 | 0 | 0 | 0 |
| Total | 53 | 0 | 0 | 0 |

The new pure tests cover exact decimals, daily inflow/outflow/net/closing, inclusive dates, empty days, leap day, negative opening/closing, strict buffer equality, liquidity warning kinds, required/invalid inputs, duplicate IDs, monetary overflow, invoice partial/complete/excess payments, due-date and payment cutoffs, cancelled/future invoices, separate receivable/payable buckets, status discrepancies, and invalid configuration.

The seven new PostgreSQL tests exercise the injected read-only report service using actual JDBC records: SME isolation, date filtering, multiple movements, empty days, negative closing, configured buffer 10.00, linked partial payments through an explicit date, stored status preservation, invoice exclusion from cash flow, due-date boundaries, overpayments/cancellation, invalid inputs, and overflow without extra writes. They use the existing guarded test database and remove their fixtures.

## Commands executed

From the repository root, with local PostgreSQL already running:

```sh
/opt/homebrew/opt/postgresql@18/bin/pg_isready -h 127.0.0.1 -p 5432
set -a
source .env
set +a
MAVEN_USER_HOME="$PWD/.cache/maven" ./backend/mvnw -o -B -ntp -f backend/pom.xml -Dmaven.repo.local="$PWD/.cache/m2" verify > .cache/financial-baseline.log 2>&1
MAVEN_USER_HOME="$PWD/.cache/maven" ./backend/mvnw -o -B -ntp -f backend/pom.xml -Dmaven.repo.local="$PWD/.cache/m2" verify > .cache/financial-engine-build.log 2>&1
python3 scripts/smoke_check.py
```

Read-only post-test inspection:

```sh
PGPASSWORD="$DB_PASSWORD" /opt/homebrew/opt/postgresql@18/bin/psql -X -w -h 127.0.0.1 -U "$DB_USER" -d finsight -Atc 'SELECT (SELECT count(*) FROM smes), (SELECT count(*) FROM invoices), (SELECT count(*) FROM financial_transactions), (SELECT count(*) FROM scenarios), (SELECT count(*) FROM scenario_inputs), (SELECT count(*) FROM flyway_schema_history WHERE success);'
PGPASSWORD="$TEST_DB_PASSWORD" /opt/homebrew/opt/postgresql@18/bin/psql -X -w -h 127.0.0.1 -U "$TEST_DB_USER" -d finsight_test -Atc 'SELECT (SELECT count(*) FROM smes), (SELECT count(*) FROM invoices), (SELECT count(*) FROM financial_transactions), (SELECT count(*) FROM scenarios), (SELECT count(*) FROM scenario_inputs), (SELECT count(*) FROM flyway_schema_history WHERE success);'
```

Both databases returned `0|0|0|0|0|3`: no rows in the five business tables and the same three successful migrations. No generated application dataset or development fixture was inserted.

## Preservation and startup verification

- PostgreSQL readiness: accepting local connections.
- Existing 21 context/persistence/migration tests passed unchanged.
- Saved SHA-256 hashes of every existing migration matched after implementation; no new migration file exists.
- Packaged Java startup and all five smoke checks passed: Java liveness, database readiness, Python liveness, Vite → Java proxy, and frontend HTML. The smoke helper stopped its application processes afterward.
- Credentials remain in ignored root `.env`, without overwriting it. New optional warning/report-length settings use documented defaults and appear in `.env.example`.
- No system software was installed or upgraded for this milestone. PostgreSQL remains manually running, with no login-service change.

No build or test failures occurred in the final implementation run. The offline build emitted no Maven warning/error lines. Expected validation exceptions and invalid-data rejections are passing test outcomes, not unresolved failures.

## Limits

The engine is an internal Java interface, not a financial REST API or dashboard. Browser visual rendering, simultaneous-writer concurrency behavior, performance/load, persistent opening-balance evidence, historical cancellation/reversal reconstruction, and real-company reconciliation are unverified or out of scope. PostgreSQL snapshot isolation is configured, but no concurrent-writer stress test was performed. No model performance, predictive accuracy, insolvency/default determination, or lending outcome is claimed.

Calculation results are conditional on caller-supplied opening cash, current recorded transactions/links, explicit dates, and the configured threshold. An overdue invoice or negative modeled cash balance is review evidence, not proof of insolvency or loan default.

---

## Phase 3 Financial Engine Validation

Phase 3 audited the Java deterministic financial engine and Phase 2 ledger/SME services (`FinancialCalculator`, `FinancialReportService`, `FinancialReadRepository`, `InvoiceManagementService`, `InvoiceManagementRepository`, `TransactionManagementService`, `TransactionManagementRepository`, `SmeManagementService`, `SmeManagementRepository`) and added dedicated unit and PostgreSQL integration validation tests covering precision, ledger lifecycle & aging, void exclusion, point-in-time historical reporting, multi-threaded concurrency, and cross-endpoint reconciliation.

### Bugs & Consistency Gaps Identified and Fixed

1. **Concurrent opening-balance audit ordering inversion (`backend/src/main/java/com/finsight/sme/SmeManagementRepository.java:125-184`)**:
   - *Root cause*: `insertOpeningBalanceAudit` relied on PostgreSQL `CURRENT_TIMESTAMP` (transaction-start time, evaluated *before* acquiring the `smes FOR UPDATE` row lock) while `listOpeningBalanceAudit` sorted `ORDER BY created_at DESC, id DESC`. Under concurrent `PUT /api/smes/{smeId}/opening-balance` requests, a transaction that started earlier but acquired the row lock second recorded an earlier `created_at`, inverting the audit chain and reporting a superseded amount as newest.
   - *Fix*: Record `clock_timestamp()` under the `FOR UPDATE` lock in `updateOpeningBalance` and `insertOpeningBalanceAudit`, and order `listOpeningBalanceAudit` by `ORDER BY id DESC` (strict lock-serialized identity order). Zero schema or migration changes required.
2. **Multi-query read snapshot isolation in invoice reads (`backend/src/main/java/com/finsight/ledger/InvoiceManagementService.java:101-133`)**:
   - *Root cause*: `listInvoices` (count + paged select) and `getInvoice` (invoice totals + linked payments list) ran under default `READ COMMITTED` instead of `REPEATABLE_READ`, allowing a concurrent payment commit between the two queries to produce inconsistent `paidToDate` vs. `payments` or `totalElements` vs. `items`.
   - *Fix*: Upgraded both read-only transactions to `@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)` to match `FinancialReportService` and `FinancialApiRepository`.
3. **Null opening date guard in `summarySnapshot` (`backend/src/main/java/com/finsight/financial/FinancialReportService.java:61-65`)**:
   - *Root cause*: Passing a non-null `OpeningCash` with `date == null` into `FinancialReportService.summarySnapshot` threw `NullPointerException` in `ChronoUnit.DAYS.between(...)` instead of `IllegalArgumentException` (unlike `dailyCashFlow`).
   - *Fix*: Added explicit `if (optionalOpening.date() == null)` validation throwing `IllegalArgumentException("Opening date is required")`.

### Verified Cases & Automated Test Mapping

| Validation area | Verified invariants & edge cases | Automated tests |
| --- | --- | --- |
| **1. Opening Balance Roll-Forward Precision** | Exact 2-decimal `BigDecimal` / `NUMERIC(19,2)` roll-forwards over 366-day leap-year and multi-day/multi-transaction windows using sub-dollar cent amounts (`0.10`, `0.20`, `0.07`, `19.99`, `33.33`, `66.67`) that drift under binary floats; exact `opening[d] == closing[d-1]` chain, telescoping `opening + sum(in) - sum(out) == closing`, empty-day carry, buffer/shortfall thresholds, and `summarySnapshot` null-date rejection. | `FinancialCalculatorTests.multiYearMultiTransactionRollForwardPreservesExactTwoDecimalPrecisionWithoutDrift`, `FinancialEngineValidationIntegrationTests.multiDayMultiTransactionPostgresRollForwardHasZeroRoundingDriftAndExactWarnings`, `FinancialCalculatorTests` (core precision suite), `FinancialEngineIntegrationTests` |
| **2. Ledger Operations & Aging** | Standalone income/expense recording & editing; rejection of direct edits to invoice-linked payments (`409`); partial and full AR/AP payments; overpayment guards (`+0.01` over remaining -> `409`, post-settlement payment -> `409`); invoice amount update status transitions (`PAID` -> `PARTIALLY_PAID` -> `PAID`, reduction below paid -> `409`); exact calendar due-date overdue boundary (`dueDate` vs `dueDate + 1`); all **6 invoice summary buckets** (`INFLOW`/`OUTFLOW` × `UNPAID`/`PARTIALLY_PAID`/`PAID`) reconciled identically against all **5 AR/AP aging buckets** (`NOT_YET_DUE`, `DAYS_1_30`, `DAYS_31_60`, `DAYS_61_90`, `OVER_90`) at exact boundary days (`0, 1, 30, 31, 60, 61, 90, 91`). | `FinancialCalculatorTests.agingReportReconcilesWithSixBucketInvoiceSummaryAtAllBoundaryEdges`, `FinancialCalculatorTests.computesDeterministicArApAgingBucketsAtExactBoundaryDays`, `FinancialEngineValidationIntegrationTests.ledgerOperationsStatusTransitionsOverpaymentGuardsSixSummaryBucketsAndFiveAgingBuckets`, `Phase2FinancialManagementIntegrationTests.invoicesPaymentsOverpaymentIdempotencyCancellationAndCashReconciliationWorkEndToEnd` |
| **3. Voided Transaction Exclusion** | Voiding standalone transactions and linked invoice payments preserves audit records (`includeVoided=true`), rejects double-void and post-void edits (`409`), restores invoice status/outstanding atomically, and strictly excludes voided rows from `/cash-flow`, `/invoices/summary`, `/aging`, `/summary`, default `/transactions`, `/forecast/readiness` (`recordedTransactionCount`), and `/forecast` (`ensemble_ml` `history` & `openInvoices` payloads). | `FinancialEngineValidationIntegrationTests.voidedTransactionsAreStrictlyExcludedFromCashFlowInvoiceTotalsAgingReadinessAndForecasts`, `Phase2FinancialManagementIntegrationTests.invoicesPaymentsOverpaymentIdempotencyCancellationAndCashReconciliationWorkEndToEnd` |
| **4. Point-in-Time Historical Reporting** | Historical `asOfDate`/`endDate` cutoff strictly excludes future-issued invoices, post-cutoff invoice settlements, and post-cutoff standalone transactions across `/cash-flow`, `/invoices/summary`, `/aging`, `/summary`, `/invoices`, `/invoices/{id}`, and `/forecast` (`ensemble_ml` `history` and `openInvoices`), while advancing cutoff cleanly reflects later ledger entries without mutating historical views. | `FinancialEngineValidationIntegrationTests.pointInTimeHistoricalReportingHasZeroFutureLeakageAcrossAllEndpoints`, `Phase2FinancialManagementIntegrationTests.historicalInvoiceListAndDetailMatchSummaryAndAgingAtAsOfDate`, `FinancialEngineIntegrationTests.invoiceSummariesUseLinkedPaymentsAndDoNotMutateStoredStatus` |
| **5. Concurrency Consistency** | Multi-threaded PostgreSQL contention (`ExecutorService` + `CountDownLatch`) verifying: (a) 8 concurrent partial payments (`300.00` vs `1000.00` invoice -> exactly 3×`201`, 5×`409`) and 4 concurrent final-settlement races (`100.00` -> exactly 1×`201`, 3×`409`) with zero overpayments or double-settlements via `SELECT ... FOR UPDATE`; (b) 6 concurrent duplicate-`idempotencyKey` payments (1×`201`, 5×`409`); (c) 12 concurrent mixed standalone inflows/outflows reconciling to exact closing balance; (d) concurrent double-void, payment vs. invoice-total reduction, void vs. invoice cancellation, and archive vs. invoice creation with zero deadlocks and intact DB invariants; (e) 5 concurrent opening-balance updates forming a strictly ordered, unbroken audit chain matching persisted `smes.opening_cash_amount`. | `FinancialEngineValidationIntegrationTests.highContentionConcurrentPaymentsPreventOverpaymentAndDoubleSettlement`, `FinancialEngineValidationIntegrationTests.concurrentDuplicateIdempotencyKeysAndConcurrentMixedLedgerWritesMaintainExactBalances`, `FinancialEngineValidationIntegrationTests.concurrentVoidUpdateCancelAndOpeningBalanceRacesPreserveDbInvariantsWithoutDeadlock`, `Phase2FinancialManagementIntegrationTests.concurrentInvoicePaymentsCannotOverpayDueToRowLocking`, `Phase2FinancialManagementIntegrationTests.archiveSmeSerializesWithConcurrentInvoiceCreationWithoutDeadlockOrPostArchiveWrite` |
| **6. Cross-Endpoint Ledger Consistency** | Exact `BigDecimal` reconciliation proving `/cash-flow`, `/invoices/summary`, `/aging`, `/summary`, `/transactions`, and `/forecast` (`ensemble_ml` `history` and `openInvoices`) agree to the cent on inflows, outflows, closing balances, invoice paid totals, open/overdue receivables & payables, and open-invoice schedules for both a **real user-created SME** (with voided, cancelled, partial, and post-cutoff records) and a **synthetic FS1 SME** loaded via `SyntheticDataLoader` at both mid-horizon (`start + 365d`) and end cutoffs. | `FinancialEngineValidationIntegrationTests.crossEndpointLedgerConsistencyHoldsForRealUserCreatedSme`, `FinancialEngineValidationIntegrationTests.crossEndpointLedgerConsistencyHoldsForSyntheticFs1SmeAtHistoricalAndEndCutoffs` |

### Phase 3 Backend Test Results

Command executed against local PostgreSQL 18.7 (`finsight_test` via `TEST_DB_URL` / `TEST_DB_USER` / `TEST_DB_PASSWORD`):

```sh
./backend/mvnw -f backend/pom.xml test -Dtest=FinancialCalculatorTests,FinancialEngineIntegrationTests,FinancialApiIntegrationTests,Phase2FinancialManagementIntegrationTests,FinancialEngineValidationIntegrationTests
```

| Test class | Tests | Failures | Errors | Skipped |
| --- | ---: | ---: | ---: | ---: |
| `FinancialCalculatorTests` | 28 | 0 | 0 | 0 |
| `FinancialEngineIntegrationTests` | 7 | 0 | 0 | 0 |
| `FinancialApiIntegrationTests` | 5 | 0 | 0 | 0 |
| `Phase2FinancialManagementIntegrationTests` | 8 | 0 | 0 | 0 |
| `FinancialEngineValidationIntegrationTests` | 9 | 0 | 0 | 0 |
| **Total** | **57** | **0** | **0** | **0** |

### Remaining Scope Boundaries

- Point-in-time `asOfDate` reports remain date-cutoff views of the current ledger: `invoices` has `cancelled_at` but no historical status-transition log, so an invoice cancelled today is treated as cancelled on historical cutoffs as well (see [financial-engine.md](financial-engine.md)).
- External bank-statement reconciliation, multi-currency FX conversion, and automated lending/credit decisions remain explicitly out of scope.
