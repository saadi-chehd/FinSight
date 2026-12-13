package com.finsight;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.UUID;
import javax.sql.DataSource;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import static org.junit.jupiter.api.Assertions.*;

class MigrationTests extends PostgresTestSupport {
    @Autowired DataSource dataSource;
    @Autowired JdbcTemplate jdbc;
    @Autowired Flyway applicationFlyway;

    @Test
    void applicationMigrationsAreValidAndRerunIsNoOp() {
        applicationFlyway.validate();
        assertEquals(0, applicationFlyway.migrate().migrationsExecuted);
        assertEquals(7, jdbc.queryForObject("SELECT count(DISTINCT script) FROM flyway_schema_history WHERE success", Integer.class));
    }

    @Test
    void freshSchemaRepeatableChangeAndVersionedChecksumAreVerified(@TempDir Path dir) throws Exception {
        String schema = "migration_test_" + UUID.randomUUID().toString().replace("-", "");
        var resources = new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/*.sql");
        assertEquals(7, resources.length);
        for (var resource : resources) {
            try (var stream = resource.getInputStream()) { Files.copy(stream, dir.resolve(resource.getFilename())); }
        }
        Flyway isolated = Flyway.configure().dataSource(dataSource).defaultSchema(schema).schemas(schema)
            .locations("filesystem:" + dir).cleanDisabled(true).load();
        try {
            assertEquals(7, isolated.migrate().migrationsExecuted);
            assertEquals(9, jdbc.queryForObject("SELECT count(*) FROM information_schema.tables WHERE table_schema=? AND table_name IN ('smes','invoices','financial_transactions','scenarios','scenario_inputs','app_users','auth_sessions','user_smes','sme_opening_balance_audit')", Integer.class, schema));
            assertEquals(0, isolated.migrate().migrationsExecuted);
            Path repeatable = dir.resolve("R__schema_comments.sql");
            Files.writeString(repeatable, Files.readString(repeatable) + "\nCOMMENT ON TABLE smes IS 'Repeatable test metadata';\n");
            assertEquals(1, isolated.migrate().migrationsExecuted);
            assertEquals("Repeatable test metadata", jdbc.queryForObject("SELECT obj_description(?::regclass)", String.class, schema + ".smes"));
            Path versioned = dir.resolve("V1__financial_records.sql");
            Files.writeString(versioned, Files.readString(versioned) + "\n-- changed checksum in disposable test copy\n");
            assertFalse(isolated.validateWithResult().validationSuccessful);
        } finally {
            // Only this test-created schema, in the guarded test database, is removed.
            jdbc.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
        }
    }

    @Test
    void v5BackfillsExistingSyntheticSmesDefaultsRealSmesAndEnforcesImmutability(@TempDir Path dir) throws Exception {
        String schema = "migration_v5_" + UUID.randomUUID().toString().replace("-", "");
        var resources = new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/*.sql");
        for (var resource : resources) {
            String filename = resource.getFilename();
            if (filename != null && (filename.startsWith("V1__") || filename.startsWith("V2__")
                    || filename.startsWith("V3__") || filename.startsWith("V4__"))) {
                try (var stream = resource.getInputStream()) { Files.copy(stream, dir.resolve(filename)); }
            }
        }
        try {
            Flyway toV4 = Flyway.configure().dataSource(dataSource).defaultSchema(schema).schemas(schema)
                .locations("filesystem:" + dir).cleanDisabled(true).load();
            toV4.migrate();

            long preDemoId = jdbc.queryForObject(
                "INSERT INTO " + schema + ".smes(name, currency) VALUES ('SYNTHETIC FS1-20261018-A Pre-V5 Demo', 'USD') RETURNING id",
                Long.class
            );
            long preRealId = jdbc.queryForObject(
                "INSERT INTO " + schema + ".smes(name, currency) VALUES ('Pre-V5 Real Bakery LLC', 'USD') RETURNING id",
                Long.class
            );

            for (var resource : resources) {
                String filename = resource.getFilename();
                if (filename != null && filename.startsWith("V5__")) {
                    try (var stream = resource.getInputStream()) { Files.copy(stream, dir.resolve(filename)); }
                }
            }

            Flyway toLatest = Flyway.configure().dataSource(dataSource).defaultSchema(schema).schemas(schema)
                .locations("filesystem:" + dir).cleanDisabled(true).load();
            toLatest.migrate();

            assertEquals(Boolean.TRUE, jdbc.queryForObject(
                "SELECT is_synthetic FROM " + schema + ".smes WHERE id = ?", Boolean.class, preDemoId));
            assertEquals(Boolean.FALSE, jdbc.queryForObject(
                "SELECT is_synthetic FROM " + schema + ".smes WHERE id = ?", Boolean.class, preRealId));

            // New real SMEs default to FALSE even if given a spoofed synthetic-style name prefix
            long postImposterId = jdbc.queryForObject(
                "INSERT INTO " + schema + ".smes(name, currency) VALUES ('SYNTHETIC FS1-Imposter Real Co', 'USD') RETURNING id",
                Long.class
            );
            assertEquals(Boolean.FALSE, jdbc.queryForObject(
                "SELECT is_synthetic FROM " + schema + ".smes WHERE id = ?", Boolean.class, postImposterId));

            // Immutability trigger rejects flipping is_synthetic in either direction
            assertThrows(DataAccessException.class, () -> jdbc.update(
                "UPDATE " + schema + ".smes SET is_synthetic = TRUE WHERE id = ?", postImposterId));
            assertThrows(DataAccessException.class, () -> jdbc.update(
                "UPDATE " + schema + ".smes SET is_synthetic = FALSE WHERE id = ?", preDemoId));
        } finally {
            jdbc.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
        }
    }

    @Test
    void v6AddsPhase2ColumnsAuditTableAndConsistencyConstraints(@TempDir Path dir) throws Exception {
        String schema = "migration_v6_" + UUID.randomUUID().toString().replace("-", "");
        var resources = new PathMatchingResourcePatternResolver().getResources("classpath:db/migration/*.sql");
        for (var resource : resources) {
            try (var stream = resource.getInputStream()) { Files.copy(stream, dir.resolve(resource.getFilename())); }
        }
        try {
            Flyway isolated = Flyway.configure().dataSource(dataSource).defaultSchema(schema).schemas(schema)
                .locations("filesystem:" + dir).cleanDisabled(true).load();
            isolated.migrate();

            long smeId = jdbc.queryForObject(
                "INSERT INTO " + schema + ".smes(name, currency, opening_cash_date, opening_cash_amount) VALUES ('Real Phase2 SME', 'USD', DATE '2026-01-01', 1000.00) RETURNING id",
                Long.class
            );
            assertEquals(Boolean.FALSE, jdbc.queryForObject(
                "SELECT is_synthetic FROM " + schema + ".smes WHERE id = ?", Boolean.class, smeId));

            // opening_cash_date and opening_cash_amount must both be null or both be non-null
            assertThrows(DataAccessException.class, () -> jdbc.update(
                "INSERT INTO " + schema + ".smes(name, currency, opening_cash_date) VALUES ('Bad Opening SME', 'USD', DATE '2026-01-01')"));

            // Invoice subtotal + tax_amount = amount constraint
            assertThrows(DataAccessException.class, () -> jdbc.update(
                "INSERT INTO " + schema + ".invoices(sme_id, currency, reference, direction, subtotal, tax_amount, amount, issue_date, due_date) "
                    + "VALUES (?, 'USD', 'INV-BAD-TAX', 'INFLOW', 100.00, 10.00, 105.00, DATE '2026-01-01', DATE '2026-01-15')",
                smeId));

            // Duplicate idempotency_key within same SME rejected
            jdbc.update(
                "INSERT INTO " + schema + ".financial_transactions(sme_id, currency, booked_date, direction, transaction_type, amount, idempotency_key) "
                    + "VALUES (?, 'USD', DATE '2026-01-02', 'INFLOW', 'CUSTOMER_RECEIPT', 50.00, 'idem-1')",
                smeId);
            assertThrows(DataAccessException.class, () -> jdbc.update(
                "INSERT INTO " + schema + ".financial_transactions(sme_id, currency, booked_date, direction, transaction_type, amount, idempotency_key) "
                    + "VALUES (?, 'USD', DATE '2026-01-02', 'INFLOW', 'CUSTOMER_RECEIPT', 50.00, 'idem-1')",
                smeId));
        } finally {
            jdbc.execute("DROP SCHEMA IF EXISTS " + schema + " CASCADE");
        }
    }
}
