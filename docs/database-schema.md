# FinSight Database Schema

## 1. Migration Overview

PostgreSQL `18` schemas are initialized and evolved solely by Flyway (`classpath:db/migration`, packaged from `database/migrations/`). Versioned migrations `V1` through `V6` run once in strict order, followed by repeatable metadata migration `R__schema_comments.sql`:

| Migration | Scope |
| --- | --- |
| `V1__financial_records.sql` | Core `smes`, `invoices`, and `financial_transactions` tables with composite currency/direction foreign keys |
| `V2__scenario_inputs.sql` | `scenarios` and typed `scenario_inputs` (`LATE_PAYMENT`, `NEW_CONTRACT`) |
| `V3__users_and_auth.sql` | `app_users` and `auth_sessions` (SHA-256 token hashes) |
| `V4__user_smes_and_security.sql` | Multi-tenant `user_smes` assignment table (`OWNER`, `ASSIGNED_ANALYST`) |
| `V5__immutable_synthetic_sme_marker.sql` | `smes.is_synthetic` column, backfill for `SYNTHETIC FS1-%`, partial index, and immutability trigger |
| `V6__phase2_financial_management.sql` | SME soft-archiving & persisted opening cash, `sme_opening_balance_audit`, extended invoice fields, transaction voiding, and idempotency keys |
| `R__schema_comments.sql` | Repeatable PostgreSQL `COMMENT ON TABLE` / `COMMENT ON COLUMN` metadata |

All primary keys use `BIGINT GENERATED ALWAYS AS IDENTITY`. Financial and scenario foreign keys restrict deletion by default; `auth_sessions`, `user_smes`, and `sme_opening_balance_audit.sme_id` cascade on parent deletion (`sme_opening_balance_audit.changed_by_user_id` uses `ON DELETE SET NULL`). Both `finsight` and `finsight_test` databases run in `UTC`.

## 2. Entity-Relationship Diagram

```mermaid
erDiagram
    smes ||--o{ sme_opening_balance_audit : "logs opening cash changes"
    smes ||--o{ user_smes : "grants access to"
    app_users ||--o{ user_smes : "assigned via"
    app_users ||--o{ auth_sessions : "owns sessions"
    app_users o|--o{ sme_opening_balance_audit : "changed_by_user_id"
    smes ||--o{ invoices : "owns (id, currency)"
    smes ||--o{ financial_transactions : "owns (id, currency)"
    invoices o|--o{ financial_transactions : "settled by (id, sme_id, currency, direction)"
    smes ||--o{ scenarios : "owns"
    scenarios ||--o{ scenario_inputs : "contains (id, sme_id, kind)"
    smes ||--o{ scenario_inputs : "scopes currency"
    invoices o|--o{ scenario_inputs : "delayed in LATE_PAYMENT"

    smes {
        bigint id PK
        varchar name
        varchar currency
        boolean is_synthetic
        timestamptz archived_at
        date opening_cash_date
        numeric opening_cash_amount
        timestamptz opening_cash_updated_at
        timestamptz created_at
    }

    sme_opening_balance_audit {
        bigint id PK
        bigint sme_id FK
        varchar currency
        date previous_date
        numeric previous_amount
        date new_date
        numeric new_amount
        bigint changed_by_user_id FK
        varchar note
        timestamptz created_at
    }

    app_users {
        bigint id PK
        varchar email UK
        varchar full_name
        varchar password_hash
        varchar role
        timestamptz created_at
    }

    auth_sessions {
        bigint id PK
        varchar token_hash UK
        bigint user_id FK
        timestamptz expires_at
        timestamptz created_at
    }

    user_smes {
        bigint id PK
        bigint user_id FK
        bigint sme_id FK
        varchar relationship_role
        timestamptz created_at
    }

    invoices {
        bigint id PK
        bigint sme_id FK
        varchar currency
        varchar reference
        varchar direction
        varchar counterparty
        numeric subtotal
        numeric tax_amount
        numeric amount
        date issue_date
        date due_date
        varchar payment_status
        varchar notes
        timestamptz cancelled_at
        timestamptz created_at
        timestamptz updated_at
    }

    financial_transactions {
        bigint id PK
        bigint sme_id FK
        varchar currency
        bigint invoice_id FK
        date booked_date
        varchar direction
        varchar transaction_type
        numeric amount
        varchar description
        timestamptz voided_at
        varchar void_reason
        varchar idempotency_key
        timestamptz created_at
        timestamptz updated_at
    }

    scenarios {
        bigint id PK
        bigint sme_id FK
        varchar name
        varchar kind
        timestamptz created_at
    }

    scenario_inputs {
        bigint id PK
        bigint scenario_id FK
        bigint sme_id FK
        varchar currency
        varchar kind
        bigint invoice_id FK
        integer delay_days
        numeric amount
        date expected_date
        timestamptz created_at
    }
```

## 3. Tables, Constraints, Indexes & Triggers

### 3.1 `smes`

Company identity, reporting currency, immutable synthetic marker, soft-archive flag, and latest persisted opening cash configuration.

| Column | Type & Nullability | Default / Constraints | Migration |
| --- | --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` | `V1` |
| `name` | `VARCHAR(200) NOT NULL` | `CHECK (btrim(name) <> '')` | `V1` |
| `currency` | `VARCHAR(3) NOT NULL` | `CHECK (currency IN ('USD', 'EUR', 'GBP', 'TRY'))` | `V1` |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` | `V1` |
| `is_synthetic` | `BOOLEAN NOT NULL` | `DEFAULT FALSE` (backfilled `TRUE` where `name LIKE 'SYNTHETIC FS1-%'`) | `V5` |
| `archived_at` | `TIMESTAMPTZ` | Nullable; non-null when soft-archived | `V6` |
| `opening_cash_date` | `DATE` | `CHECK (opening_cash_date IS NULL OR isfinite(opening_cash_date))` | `V6` |
| `opening_cash_amount` | `NUMERIC(19,2)` | `CHECK (opening_cash_amount IS NULL OR opening_cash_amount <> 'NaN'::numeric)` | `V6` |
| `opening_cash_updated_at` | `TIMESTAMPTZ` | Nullable | `V6` |

- **Table Constraints:**
  - `UNIQUE (id, currency)` (`V1`) — referenced by child composite foreign keys to enforce single-currency agreement per SME.
  - `smes_opening_cash_pair_chk`: `CHECK ((opening_cash_date IS NULL) = (opening_cash_amount IS NULL))` (`V6`) — prevents partial opening cash state.
- **Indexes:**
  - `smes_is_synthetic_idx` on `smes (is_synthetic) WHERE is_synthetic = TRUE` (`V5`).
  - `smes_active_idx` on `smes (id) WHERE archived_at IS NULL` (`V6`).
- **Triggers (`V5`):**
  - Function `prevent_smes_is_synthetic_mutation()` raises an exception if `NEW.is_synthetic IS DISTINCT FROM OLD.is_synthetic`.
  - Trigger `smes_immutable_is_synthetic_trg` (`BEFORE UPDATE ON smes FOR EACH ROW`) enforces immutability of `is_synthetic` after row creation.

### 3.2 `sme_opening_balance_audit`

Immutable audit log of opening cash configurations and revisions (`V6`).

| Column | Type & Nullability | Default / Constraints |
| --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` |
| `sme_id` | `BIGINT NOT NULL` | `REFERENCES smes (id) ON DELETE CASCADE` |
| `currency` | `VARCHAR(3) NOT NULL` | `CHECK (currency IN ('USD', 'EUR', 'GBP', 'TRY'))` |
| `previous_date` | `DATE` | `CHECK (previous_date IS NULL OR isfinite(previous_date))` |
| `previous_amount` | `NUMERIC(19,2)` | `CHECK (previous_amount IS NULL OR previous_amount <> 'NaN'::numeric)` |
| `new_date` | `DATE NOT NULL` | `CHECK (isfinite(new_date))` |
| `new_amount` | `NUMERIC(19,2) NOT NULL` | `CHECK (new_amount <> 'NaN'::numeric)` |
| `changed_by_user_id` | `BIGINT` | `REFERENCES app_users (id) ON DELETE SET NULL` |
| `note` | `VARCHAR(500)` | Nullable |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` (service writes `clock_timestamp()`) |

- **Table Constraints:** `CHECK ((previous_date IS NULL) = (previous_amount IS NULL))`.
- **Indexes:** `sme_opening_balance_audit_sme_idx` on `sme_opening_balance_audit (sme_id, created_at DESC, id DESC)`.

### 3.3 `app_users`

Registered user accounts and locally provisioned analyst identities (`V3`).

| Column | Type & Nullability | Default / Constraints |
| --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` |
| `email` | `VARCHAR(255) NOT NULL` | `UNIQUE`, `CHECK (btrim(email) <> '')` (normalized lowercase in application layer) |
| `full_name` | `VARCHAR(200) NOT NULL` | `CHECK (btrim(full_name) <> '')` |
| `password_hash` | `VARCHAR(255) NOT NULL` | `CHECK (btrim(password_hash) <> '')` (BCrypt cost 10; never plaintext) |
| `role` | `VARCHAR(20) NOT NULL` | `CHECK (role IN ('SME_OWNER', 'BANK_ANALYST'))` |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` |

### 3.4 `auth_sessions`

Opaque Bearer session registry storing SHA-256 token digests (`V3`).

| Column | Type & Nullability | Default / Constraints |
| --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` |
| `token_hash` | `VARCHAR(64) NOT NULL` | `UNIQUE`, `CHECK (length(token_hash) = 64)` |
| `user_id` | `BIGINT NOT NULL` | `REFERENCES app_users (id) ON DELETE CASCADE` |
| `expires_at` | `TIMESTAMPTZ NOT NULL` | Required expiration timestamp |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` |

- **Indexes:**
  - `auth_sessions_user_idx` on `auth_sessions (user_id)`.
  - `auth_sessions_expires_idx` on `auth_sessions (expires_at)`.

### 3.5 `user_smes`

Explicit multi-tenant authorization mapping between `app_users` and `smes` (`V4`).

| Column | Type & Nullability | Default / Constraints |
| --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` |
| `user_id` | `BIGINT NOT NULL` | `REFERENCES app_users (id) ON DELETE CASCADE` |
| `sme_id` | `BIGINT NOT NULL` | `REFERENCES smes (id) ON DELETE CASCADE` |
| `relationship_role` | `VARCHAR(30) NOT NULL` | `CHECK (relationship_role IN ('OWNER', 'ASSIGNED_ANALYST'))` |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` |

- **Table Constraints:** `UNIQUE (user_id, sme_id)`.
- **Indexes:** `user_smes_user_idx` on `user_smes (user_id)`, `user_smes_sme_idx` on `user_smes (sme_id)`.

### 3.6 `invoices`

Receivables (`INFLOW`) and payables (`OUTFLOW`) obligations with extended metadata and non-destructive cancellation (`V1`, `V6`).

| Column | Type & Nullability | Default / Constraints | Migration |
| --- | --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` | `V1` |
| `sme_id` | `BIGINT NOT NULL` | Part of composite FK to `smes` | `V1` |
| `currency` | `VARCHAR(3) NOT NULL` | Part of composite FK to `smes` | `V1` |
| `reference` | `VARCHAR(100) NOT NULL` | `CHECK (btrim(reference) <> '')` | `V1` |
| `direction` | `VARCHAR(7) NOT NULL` | `CHECK (direction IN ('INFLOW', 'OUTFLOW'))` | `V1` |
| `amount` | `NUMERIC(19,2) NOT NULL` | `CHECK (amount > 0 AND amount <> 'NaN'::numeric)` | `V1` |
| `issue_date` | `DATE NOT NULL` | `CHECK (isfinite(issue_date))` | `V1` |
| `due_date` | `DATE NOT NULL` | `CHECK (isfinite(due_date) AND due_date >= issue_date)` | `V1` |
| `payment_status` | `VARCHAR(20) NOT NULL` | `DEFAULT 'UNPAID'`, `CHECK (payment_status IN ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'CANCELLED'))` | `V1` |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` | `V1` |
| `counterparty` | `VARCHAR(200)` | Nullable | `V6` |
| `subtotal` | `NUMERIC(19,2)` | `CHECK (subtotal IS NULL OR (subtotal >= 0 AND subtotal <> 'NaN'::numeric))` | `V6` |
| `tax_amount` | `NUMERIC(19,2) NOT NULL` | `DEFAULT 0.00`, `CHECK (tax_amount >= 0 AND tax_amount <> 'NaN'::numeric)` | `V6` |
| `notes` | `VARCHAR(1000)` | Nullable | `V6` |
| `cancelled_at` | `TIMESTAMPTZ` | Nullable | `V6` |
| `updated_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` | `V6` |

- **Table Constraints:**
  - `FOREIGN KEY (sme_id, currency) REFERENCES smes (id, currency)` (`V1`).
  - `UNIQUE (sme_id, reference)` (`V1`) — case-sensitive per-SME unique invoice reference.
  - `UNIQUE (id, sme_id, currency)` (`V1`) — referenced by `scenario_inputs`.
  - `UNIQUE (id, sme_id, currency, direction)` (`V1`) — referenced by `financial_transactions` so linked payments match SME, currency, and direction.
  - `invoices_subtotal_tax_total_chk`: `CHECK (subtotal IS NULL OR subtotal + tax_amount = amount)` (`V6`).
- **Indexes:**
  - `invoices_sme_status_due_idx` on `invoices (sme_id, payment_status, due_date)` (`V1`).

### 3.7 `financial_transactions`

Actual cash inflows and outflows (standalone or linked to an invoice), with non-destructive voiding and idempotency (`V1`, `V6`).

| Column | Type & Nullability | Default / Constraints | Migration |
| --- | --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` | `V1` |
| `sme_id` | `BIGINT NOT NULL` | Part of composite FKs | `V1` |
| `currency` | `VARCHAR(3) NOT NULL` | Part of composite FKs | `V1` |
| `invoice_id` | `BIGINT` | Nullable; optional link to `invoices` | `V1` |
| `booked_date` | `DATE NOT NULL` | `CHECK (isfinite(booked_date))` | `V1` |
| `direction` | `VARCHAR(7) NOT NULL` | `CHECK (direction IN ('INFLOW', 'OUTFLOW'))` | `V1` |
| `transaction_type` | `VARCHAR(30) NOT NULL` | `CHECK (transaction_type IN ('CUSTOMER_RECEIPT', 'SUPPLIER_PAYMENT', 'PAYROLL', 'TAX', 'FINANCING_RECEIPT', 'FINANCING_REPAYMENT', 'OTHER'))` | `V1` |
| `amount` | `NUMERIC(19,2) NOT NULL` | `CHECK (amount > 0 AND amount <> 'NaN'::numeric)` | `V1` |
| `description` | `VARCHAR(500)` | Nullable | `V1` |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` | `V1` |
| `voided_at` | `TIMESTAMPTZ` | Nullable; excluded from active ledger sums when non-null | `V6` |
| `void_reason` | `VARCHAR(500)` | Nullable | `V6` |
| `idempotency_key` | `VARCHAR(128)` | `CHECK (idempotency_key IS NULL OR btrim(idempotency_key) <> '')` | `V6` |
| `updated_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` | `V6` |

- **Table Constraints:**
  - `FOREIGN KEY (sme_id, currency) REFERENCES smes (id, currency)` (`V1`).
  - `FOREIGN KEY (invoice_id, sme_id, currency, direction) REFERENCES invoices (id, sme_id, currency, direction)` (`V1`).
  - Direction/type consistency `CHECK`: `transaction_type = 'OTHER'` OR (`direction = 'INFLOW'` AND `transaction_type IN ('CUSTOMER_RECEIPT', 'FINANCING_RECEIPT')`) OR (`direction = 'OUTFLOW'` AND `transaction_type IN ('SUPPLIER_PAYMENT', 'PAYROLL', 'TAX', 'FINANCING_REPAYMENT')`).
- **Indexes:**
  - `transactions_sme_date_idx` on `financial_transactions (sme_id, booked_date)` (`V1`).
  - `transactions_invoice_idx` on `financial_transactions (invoice_id) WHERE invoice_id IS NOT NULL` (`V1`).
  - `transactions_sme_idempotency_uidx` `UNIQUE` on `financial_transactions (sme_id, idempotency_key) WHERE idempotency_key IS NOT NULL` (`V6`).
  - `transactions_sme_active_date_idx` on `financial_transactions (sme_id, booked_date, id) WHERE voided_at IS NULL` (`V6`).

### 3.8 `scenarios`

Named what-if scenario headers isolated from actual financial records (`V2`).

| Column | Type & Nullability | Default / Constraints |
| --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` |
| `sme_id` | `BIGINT NOT NULL` | `REFERENCES smes (id)` |
| `name` | `VARCHAR(200) NOT NULL` | `CHECK (btrim(name) <> '')` |
| `kind` | `VARCHAR(20) NOT NULL` | `CHECK (kind IN ('BASELINE', 'LATE_PAYMENT', 'NEW_CONTRACT'))` |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` |

- **Table Constraints:** `UNIQUE (id, sme_id, kind)` (enforces kind and SME agreement on `scenario_inputs`).
- **Indexes:** `scenarios_sme_idx` on `scenarios (sme_id)`.

### 3.9 `scenario_inputs`

Typed assumptions belonging to a `LATE_PAYMENT` or `NEW_CONTRACT` scenario (`V2`).

| Column | Type & Nullability | Default / Constraints |
| --- | --- | --- |
| `id` | `BIGINT GENERATED ALWAYS AS IDENTITY` | `PRIMARY KEY` |
| `scenario_id` | `BIGINT NOT NULL` | Part of composite FK to `scenarios` |
| `sme_id` | `BIGINT NOT NULL` | Part of composite FKs |
| `currency` | `VARCHAR(3) NOT NULL` | Part of composite FKs |
| `kind` | `VARCHAR(20) NOT NULL` | `CHECK (kind IN ('LATE_PAYMENT', 'NEW_CONTRACT'))` |
| `invoice_id` | `BIGINT` | Nullable; required for `LATE_PAYMENT` |
| `delay_days` | `INTEGER` | Nullable; `1..3650` for `LATE_PAYMENT` |
| `amount` | `NUMERIC(19,2)` | Nullable; positive non-NaN for `NEW_CONTRACT` |
| `expected_date` | `DATE` | Nullable; finite date for `NEW_CONTRACT` |
| `created_at` | `TIMESTAMPTZ NOT NULL` | `DEFAULT CURRENT_TIMESTAMP` |

- **Table Constraints:**
  - `FOREIGN KEY (scenario_id, sme_id, kind) REFERENCES scenarios (id, sme_id, kind)` — guarantees `BASELINE` scenarios cannot hold input rows.
  - `FOREIGN KEY (sme_id, currency) REFERENCES smes (id, currency)`.
  - `FOREIGN KEY (invoice_id, sme_id, currency) REFERENCES invoices (id, sme_id, currency)`.
  - Shape `CHECK`:
    - `LATE_PAYMENT`: `invoice_id IS NOT NULL AND delay_days BETWEEN 1 AND 3650 AND amount IS NULL AND expected_date IS NULL`.
    - `NEW_CONTRACT`: `invoice_id IS NULL AND delay_days IS NULL AND amount > 0 AND amount <> 'NaN'::numeric AND expected_date IS NOT NULL AND isfinite(expected_date)`.
- **Indexes:**
  - `scenario_inputs_scenario_idx` on `scenario_inputs (scenario_id)`.
  - `scenario_inputs_sme_idx` on `scenario_inputs (sme_id)`.
  - `scenario_inputs_invoice_idx` on `scenario_inputs (invoice_id) WHERE invoice_id IS NOT NULL`.

## 4. Monetary & Date Precision Rules

- **Currencies:** Restricted to `USD`, `EUR`, `GBP`, and `TRY` (two decimal places each). Composite `(sme_id, currency)` foreign keys guarantee every child invoice, transaction, and scenario input matches its parent SME currency; no FX conversion exists.
- **Numeric Precision:** Monetary columns use `NUMERIC(19,2)`. Because PostgreSQL silently rounds excess fractional digits upon `NUMERIC(19,2)` assignment, Java repositories validate exact 2-decimal scale with `RoundingMode.UNNECESSARY` (`MoneyCodec` / `Money` / `FinancialRecordRepository`) before issuing SQL writes.
- **Calendar Dates vs. Timestamps:** Business dates (`booked_date`, `issue_date`, `due_date`, `expected_date`, `opening_cash_date`, `previous_date`, `new_date`) use timezone-less PostgreSQL `DATE` with `isfinite(...)` checks. Audit timestamps (`created_at`, `updated_at`, `archived_at`, `cancelled_at`, `voided_at`, `expires_at`, `opening_cash_updated_at`) use `TIMESTAMPTZ` in `UTC`.

## Related Documentation

- [System Architecture](architecture.md)
- [Financial Calculation Engine](financial-engine.md)
- [API Contract](api-contract.md)
- [Local PostgreSQL Setup](database.md)
