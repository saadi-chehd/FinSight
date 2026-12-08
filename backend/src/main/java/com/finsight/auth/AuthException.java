package com.finsight.auth;

import org.springframework.http.HttpStatus;

/** Exception raised for authentication, authorization, and account conflict errors. */
public class AuthException extends RuntimeException {
    private final HttpStatus status;
    private final String error;

    public AuthException(HttpStatus status, String error, String message) {
        super(message);
        this.status = status;
        this.error = error;
    }

    public HttpStatus status() {
        return status;
    }

    public String error() {
        return error;
    }
}
