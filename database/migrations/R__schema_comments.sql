-- Repeatable metadata only: reruns when its checksum changes; inserts no data.
COMMENT ON TABLE smes IS 'SME identity with one supported two-decimal reporting currency.';
COMMENT ON TABLE invoices IS 'Receivables (INFLOW) or payables (OUTFLOW); status is recorded, not calculated.';
COMMENT ON TABLE financial_transactions IS 'Actual cash movements; positive amounts with explicit direction. No forecast values.';
COMMENT ON TABLE scenarios IS 'Named assumptions, separate from actual financial records.';
COMMENT ON TABLE scenario_inputs IS 'Typed late-payment or new-contract assumptions; no simulation is performed.';
COMMENT ON COLUMN invoices.amount IS 'Positive face value in invoice currency, NUMERIC(19,2).';
COMMENT ON COLUMN financial_transactions.amount IS 'Positive magnitude; direction determines inflow/outflow. Java rejects fractional minor units.';
COMMENT ON COLUMN scenario_inputs.amount IS 'Proposed new-contract receipt magnitude, not actual cash or a prediction.';
COMMENT ON TABLE app_users IS 'Registered platform accounts with role-scoped access (SME_OWNER or BANK_ANALYST).';
COMMENT ON TABLE auth_sessions IS 'Active opaque bearer-token sessions stored as SHA-256 hex hashes with expiration.';
COMMENT ON COLUMN app_users.password_hash IS 'BCrypt password hash; plaintext passwords are never stored.';
COMMENT ON COLUMN auth_sessions.token_hash IS 'Lowercase 64-character SHA-256 hex digest of the bearer session token.';
COMMENT ON TABLE user_smes IS 'Explicit multi-tenant access assignments linking app_users to authorized SMEs.';
COMMENT ON COLUMN user_smes.relationship_role IS 'Authorized tenant relationship: OWNER (SME_OWNER) or ASSIGNED_ANALYST (BANK_ANALYST).';
