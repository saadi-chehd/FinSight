package com.finsight.auth;

/** Thrown when an incoming HTTP JSON request body exceeds the configured byte cap. */
public class PayloadTooLargeException extends RuntimeException {
    public PayloadTooLargeException(String message) {
        super(message);
    }
}
