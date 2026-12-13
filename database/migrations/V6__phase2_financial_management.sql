-- Phase 2: Real SME management, audited opening cash balances, extended invoice metadata,
-- non-destructive invoice cancellation, transaction voiding, and payment idempotency.

ALTER TABLE smes
    ADD COLUMN archived_at TIMESTAMPTZ,
    ADD COLUMN opening_cash_date DATE CHECK (opening_cash_date IS NULL OR isfinite(opening_cash_date)),
    ADD COLUMN opening_cash_amount NUMERIC(19,2) CHECK (opening_cash_amount IS NULL OR opening_cash_amount <> 'NaN'::numeric),
    ADD COLUMN opening_cash_updated_at TIMESTAMPTZ,
    ADD CONSTRAINT smes_opening_cash_pair_chk CHECK ((opening_cash_date IS NULL) = (opening_cash_amount IS NULL));

CREATE INDEX smes_active_idx ON smes (id) WHERE archived_at IS NULL;

CREATE TABLE sme_opening_balance_audit (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    sme_id BIGINT NOT NULL REFERENCES smes (id) ON DELETE CASCADE,
    currency VARCHAR(3) NOT NULL CHECK (currency IN ('USD', 'EUR', 'GBP', 'TRY')),
    previous_date DATE CHECK (previous_date IS NULL OR isfinite(previous_date)),
    previous_amount NUMERIC(19,2) CHECK (previous_amount IS NULL OR previous_amount <> 'NaN'::numeric),
    new_date DATE NOT NULL CHECK (isfinite(new_date)),
    new_amount NUMERIC(19,2) NOT NULL CHECK (new_amount <> 'NaN'::numeric),
    changed_by_user_id BIGINT REFERENCES app_users (id) ON DELETE SET NULL,
    note VARCHAR(500),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK ((previous_date IS NULL) = (previous_amount IS NULL))
);

CREATE INDEX sme_opening_balance_audit_sme_idx
    ON sme_opening_balance_audit (sme_id, created_at DESC, id DESC);

ALTER TABLE invoices
    ADD COLUMN counterparty VARCHAR(200),
    ADD COLUMN subtotal NUMERIC(19,2) CHECK (subtotal IS NULL OR (subtotal >= 0 AND subtotal <> 'NaN'::numeric)),
    ADD COLUMN tax_amount NUMERIC(19,2) NOT NULL DEFAULT 0.00 CHECK (tax_amount >= 0 AND tax_amount <> 'NaN'::numeric),
    ADD COLUMN notes VARCHAR(1000),
    ADD COLUMN cancelled_at TIMESTAMPTZ,
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD CONSTRAINT invoices_subtotal_tax_total_chk CHECK (subtotal IS NULL OR subtotal + tax_amount = amount);

ALTER TABLE financial_transactions
    ADD COLUMN voided_at TIMESTAMPTZ,
    ADD COLUMN void_reason VARCHAR(500),
    ADD COLUMN idempotency_key VARCHAR(128) CHECK (idempotency_key IS NULL OR btrim(idempotency_key) <> ''),
    ADD COLUMN updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;

CREATE UNIQUE INDEX transactions_sme_idempotency_uidx
    ON financial_transactions (sme_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

CREATE INDEX transactions_sme_active_date_idx
    ON financial_transactions (sme_id, booked_date, id)
    WHERE voided_at IS NULL;
