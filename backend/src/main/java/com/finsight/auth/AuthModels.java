package com.finsight.auth;

import java.time.OffsetDateTime;

/** Request and response DTOs for authentication endpoints. */
public final class AuthModels {
    private AuthModels() { }

    public record UserProfile(long id, String email, String fullName, String role) { }

    public record AuthResponse(String token, OffsetDateTime expiresAt, UserProfile user) { }

    public record MeResponse(UserProfile user) { }

    public record RegisterRequest(String email, String fullName, String password, String role) { }

    public record LoginRequest(String email, String password) { }

    public record DemoLoginRequest(String role) { }
}
