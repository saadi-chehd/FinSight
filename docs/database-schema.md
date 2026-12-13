# Financial database design

## Tables and relationships

| Table | Stored information | Relationships |
| --- | --- | --- |
| `smes` | Generated ID, non-blank name, one supported reporting currency, immutable `is_synthetic` marker, `archived_at`, persisted `opening_cash_date`/`opening_cash_amount`/`opening_cash_updated_at`, creation instant | Parent of all company records |
| `sme_opening_balance_audit` | Immutable log of opening balance configurations and revisions (`previous_date`/`amount`, `new_date`/`amount`, `changed_by_user_id`, `note`, `created_at`) | Belongs to one `smes` row; `changed_by_user_id` references `app_users(id)` |
| `invoices` | SME/currency, scoped reference, receivable/payable direction, optional `counterparty`, `subtotal`, `tax_amount` (`DEFAULT 0.00`), positive face `amount` (`subtotal + tax_amount = amount`), issue/due dates, `payment_status`, `notes`, `cancelled_at`, `updated_at` | Belongs to one SME; may have multiple linked cash transactions |
| `financial_transactions` | SME/currency, actual booked date, direction, transaction type, positive amount, optional description and invoice, `voided_at`, `void_reason`, optional `idempotency_key` | Belongs to one SME; optional link to an invoice of the same SME/currency/direction |
| `scenarios` | SME, name, kind, creation instant | Belongs to one SME; parent of typed inputs |
| `scenario_inputs` | Scenario/SME/currency/kind plus a delayed-invoice reference and delay, or a proposed contract receipt and expected date | Matches scenario SME/kind and SME currency; optional invoice must match SME/currency |
| `app_users` | Normalized unique email, full name, BCrypt password hash, role (`SME_OWNER` \| `BANK_ANALYST`), creation instant | User accounts; linked to SMEs via `user_smes` |
| `auth_sessions` | 64-char SHA-256 `token_hash`, `user_id` FK (`ON DELETE CASCADE`), `expires_at`, creation instant | Active opaque Bearer sessions (no plaintext tokens stored) |
| `user_smes` | `user_id` FK (`ON DELETE CASCADE`), `sme_id` FK (`ON DELETE CASCADE`), `relationship_role` (`OWNER` \| `ASSIGNED_ANALYST`), `UNIQUE (user_id, sme_id)` | Explicit multi-tenant SME ownership and analyst assignments |

All IDs use `BIGINT GENERATED ALWAYS AS IDENTITY`. Financial and scenario foreign keys restrict deletion by default; authentication sessions and `user_smes` assignments cascade on user/SME deletion. Names are not unique company identifiers; application-layer tenant authorization is enforced via `user_smes` and `SmeAuthorizationService` (see [security-architecture.md](security-architecture.md)).

- Migration `V5__immutable_synthetic_sme_marker.sql` adds immutable `smes.is_synthetic BOOLEAN NOT NULL DEFAULT FALSE` (backfilled `TRUE` only for pre-existing `SYNTHETIC FS1-%` fixtures and guarded against updates by trigger `smes_immutable_is_synthetic_trg`).
- Migration `V6__phase2_financial_management.sql` adds soft archiving (`smes.archived_at`) and persisted audited opening cash (`smes.opening_cash_*` + `sme_opening_balance_audit`), extended invoice metadata (`counterparty`, `subtotal`, `tax_amount`, `notes`, `cancelled_at`, `updated_at`), non-destructive transaction voiding (`voided_at`, `void_reason`, `updated_at`), and per-SME payment/transaction deduplication (`idempotency_key` + partial unique index `transactions_sme_idempotency_uidx`).

## Currency and money

This prototype supports **USD, EUR, GBP, TRY**, all with two decimal minor units. Each SME has one currency; child records repeat it with composite foreign keys to enforce agreement. No conversion, mixed-currency consolidation, or FX rate table exists.

Amounts use PostgreSQL `NUMERIC(19,2)` and Java `BigDecimal`. Maximum positive value is `99999999999999999.99`. Financial records use positive magnitudes; zero, negative, NaN, and infinite amounts are rejected. Direction is explicit:

- `INFLOW`: money entering the SME; an invoice with this direction is a receivable.
- `OUTFLOW`: money leaving the SME; an invoice with this direction is a payable.

The transaction repository validates positive amounts, exact whole minor units using `RoundingMode.UNNECESSARY`, and precision before insertion. PostgreSQL itself rounds excess fractional digits when assigning to `NUMERIC(19,2)`; direct SQL clients must validate scale themselves. No financial invoice/scenario write API exists yet; future Java write boundaries must apply the same validation before writing their monetary fields. Do not describe NUMERIC alone as rejecting all excess decimal places.

Transaction types are `CUSTOMER_RECEIPT`, `SUPPLIER_PAYMENT`, `PAYROLL`, `TAX`, `FINANCING_RECEIPT`, `FINANCING_REPAYMENT`, and `OTHER`. Named receipt types require INFLOW; named payment/repayment types require OUTFLOW; OTHER permits either. These are movement classifications, not accounting calculations or automatic categorizations. Refunds and other movements can use OTHER with the explicit direction until a later schema adds types.

## Dates and status

Financial dates use `DATE` / `LocalDate`, without a timezone: `booked_date`, invoice `issue_date`/`due_date`, and scenario `expected_date`. Infinite dates are rejected. Invoice due date cannot precede issue date. Backdated/future dates remain valid because business date policies are outside this milestone.

`created_at` uses `TIMESTAMPTZ`, defaults to the insertion instant, and is read as an offset-aware value. Both databases default to UTC. Calendar dates must not be shifted by UTC conversion.

Payment status is one of `UNPAID`, `PARTIALLY_PAID`, `PAID`, `CANCELLED`. In Phase 2, `InvoiceManagementService` and `TransactionManagementService` update `invoices.payment_status` transactionally whenever linked payments are recorded (using row-level `SELECT ... FOR UPDATE` locking on the target invoice to prevent concurrent overpayment) or voided, while `FinancialCalculator` still derives effective status independently as of an explicit cutoff date. Overdue depends on an explicit as-of date and is never stored. Several non-voided transactions may reference one invoice (`voided_at IS NULL`); cancelled invoices cannot be mutated (`409`), and cancellation is rejected (`409`) while active linked payments exist (void payments first). A transaction can reference at most one invoice.

## Scenario assumptions

Scenario kinds are `BASELINE`, `LATE_PAYMENT`, `NEW_CONTRACT`.

- Baseline scenarios have no input rows: input kinds deliberately exclude BASELINE, and a composite FK enforces kind agreement.
- Late-payment inputs require an invoice ID and a positive delay of 1–3650 days (an explicit prototype bound); monetary amount and expected date must be null. Either a receivable or payable may be delayed; execution is deferred.
- New-contract inputs require a positive amount and finite expected receipt date; invoice and delay fields must be null. Each row represents one proposed receipt event, rather than legal contract lifecycle management.

Scenario inputs do not update invoices or create actual transactions. There is no scenario execution or generated forecast. Opening cash is supplied to the Java engine as a dated input, and cash-flow calculations run in Java without storing results or changing this schema.

## Constraints and indexes

Primary/unique indexes cover identities, SME+currency keys, same-SME invoice links, and scoped invoice references. References are case-sensitive and unique within an SME. Required strings cannot be empty or consist only of spaces.

Additional indexes support `(sme_id, booked_date)` transaction queries, `(sme_id, payment_status, due_date)` invoice queries, SME scenario queries, and scenario/input/invoice foreign-key lookups. Optional invoice-link indexes are partial (`IS NOT NULL`). Constraints reject unsupported enums, missing required fields, inconsistent type/direction, invalid input shapes, and mismatched ownership/currency.

No performance claims have been measured. Query plans should be revisited when real usage and properly sourced data exist.
