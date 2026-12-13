CREATE TABLE user_smes (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id BIGINT NOT NULL REFERENCES app_users (id) ON DELETE CASCADE,
    sme_id BIGINT NOT NULL REFERENCES smes (id) ON DELETE CASCADE,
    relationship_role VARCHAR(30) NOT NULL CHECK (relationship_role IN ('OWNER', 'ASSIGNED_ANALYST')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (user_id, sme_id)
);

CREATE INDEX user_smes_user_idx ON user_smes (user_id);
CREATE INDEX user_smes_sme_idx ON user_smes (sme_id);
