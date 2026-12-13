# Database migrations

Authoritative Flyway SQL lives here and is packaged into `db/migration` by Maven.

- `V1__financial_records.sql`: SMEs, invoices, actual cash transactions, constraints/indexes.
- `V2__scenario_inputs.sql`: scenarios and typed assumptions, constraints/indexes.
- `V3__users_and_auth.sql`: `app_users` (BCrypt hashes + roles) and `auth_sessions` (SHA-256 token hashes).
- `V4__user_smes_and_security.sql`: `user_smes` multi-tenant ownership and analyst assignment join table.
- `V5__immutable_synthetic_sme_marker.sql`: immutable `smes.is_synthetic` column, backfill for existing synthetic demo SMEs, partial index, and update-protection trigger.
- `V6__phase2_financial_management.sql`: SME archiving and audited opening balance (`sme_opening_balance_audit`), extended invoice metadata (`counterparty`, `subtotal`, `tax_amount`, `notes`, `cancelled_at`), transaction voiding (`voided_at`, `void_reason`), and per-SME payment/transaction idempotency (`idempotency_key`).
- `R__schema_comments.sql`: repeatable table/column documentation; no data or calculations.

Boot applies pending migrations at startup. Never edit an applied versioned migration; add a new version. Repeatable scripts rerun when their checksums change. No clean, automatic baseline, or second initializer is configured. See `../../docs/database.md` and `../../docs/database-schema.md`.
