ALTER TABLE smes
    ADD COLUMN is_synthetic BOOLEAN NOT NULL DEFAULT FALSE;

UPDATE smes
SET is_synthetic = TRUE
WHERE name LIKE 'SYNTHETIC FS1-%';

CREATE INDEX smes_is_synthetic_idx ON smes (is_synthetic) WHERE is_synthetic = TRUE;

CREATE OR REPLACE FUNCTION prevent_smes_is_synthetic_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
    IF NEW.is_synthetic IS DISTINCT FROM OLD.is_synthetic THEN
        RAISE EXCEPTION 'smes.is_synthetic is immutable after creation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER smes_immutable_is_synthetic_trg
    BEFORE UPDATE ON smes
    FOR EACH ROW
    EXECUTE FUNCTION prevent_smes_is_synthetic_mutation();
