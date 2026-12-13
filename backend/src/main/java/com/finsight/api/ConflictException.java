package com.finsight.api;

/** HTTP 409 business-state or duplicate-resource conflict exception. */
public class ConflictException extends RuntimeException {
    public ConflictException(String message) {
        super(message);
    }

    public ConflictException(String message, Throwable cause) {
        super(message, cause);
    }
}
