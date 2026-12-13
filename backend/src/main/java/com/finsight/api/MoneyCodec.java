package com.finsight.api;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Set;
import java.util.regex.Pattern;

/** Shared exact-scale monetary validation and string formatting helpers. */
public final class MoneyCodec {
    public static final BigDecimal ZERO = new BigDecimal("0.00");
    public static final BigDecimal MAX = new BigDecimal("99999999999999999.99");
    public static final Set<String> SUPPORTED_CURRENCIES = Set.of("USD", "EUR", "GBP", "TRY");
    private static final int MAX_INPUT_LENGTH = 32;
    private static final int MAX_DECIMAL_SCALE = 18;
    // Linear-time non-backtracking plain decimal grammar (rejects scientific notation, NaN, Infinity, >2 decimals).
    private static final Pattern PLAIN_DECIMAL_PATTERN =
        Pattern.compile("^[+-]?(?:\\d+(?:\\.\\d{1,2})?|\\.\\d{1,2})$");

    private MoneyCodec() { }

    public static BigDecimal exact(BigDecimal amount) {
        if (amount == null) {
            throw new IllegalArgumentException("Money is required");
        }
        if (amount.scale() < -MAX_DECIMAL_SCALE || amount.scale() > MAX_DECIMAL_SCALE) {
            throw new IllegalArgumentException("Money exceeds NUMERIC(19,2) precision bounds");
        }
        if (amount.abs().compareTo(MAX) > 0) {
            throw new IllegalArgumentException("Money exceeds NUMERIC(19,2) range");
        }
        try {
            return amount.setScale(2, RoundingMode.UNNECESSARY);
        } catch (ArithmeticException e) {
            throw new IllegalArgumentException("Money must use whole minor units", e);
        }
    }

    public static BigDecimal positive(BigDecimal amount) {
        BigDecimal value = exact(amount);
        if (value.signum() <= 0) {
            throw new IllegalArgumentException("Amount must be positive");
        }
        return value;
    }

    public static BigDecimal parseExact(String text) {
        if (text == null || text.isBlank()) {
            throw new IllegalArgumentException("Money value is required");
        }
        String trimmed = text.trim();
        if (trimmed.length() > MAX_INPUT_LENGTH || !PLAIN_DECIMAL_PATTERN.matcher(trimmed).matches()) {
            throw new IllegalArgumentException("Invalid monetary amount");
        }
        try {
            return exact(new BigDecimal(trimmed));
        } catch (NumberFormatException e) {
            throw new IllegalArgumentException("Invalid monetary amount", e);
        }
    }

    public static BigDecimal parsePositive(String text) {
        BigDecimal value = parseExact(text);
        if (value.signum() <= 0) {
            throw new IllegalArgumentException("Amount must be positive");
        }
        return value;
    }

    public static BigDecimal parseNonNegative(String text) {
        BigDecimal value = parseExact(text);
        if (value.signum() < 0) {
            throw new IllegalArgumentException("Amount must not be negative");
        }
        return value;
    }

    public static String currency(String currency) {
        if (currency == null || !SUPPORTED_CURRENCIES.contains(currency.trim())) {
            throw new IllegalArgumentException("Unsupported currency");
        }
        return currency.trim();
    }

    public static String format(BigDecimal amount) {
        return exact(amount).toPlainString();
    }
}
