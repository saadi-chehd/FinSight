package com.finsight.auth;

import com.finsight.auth.AuthModels.AuthResponse;
import com.finsight.auth.AuthModels.DemoLoginRequest;
import com.finsight.auth.AuthModels.LoginRequest;
import com.finsight.auth.AuthModels.MeResponse;
import com.finsight.auth.AuthModels.RegisterRequest;
import com.finsight.auth.AuthModels.UserProfile;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** REST endpoints for user registration, sign-in, demo access, session lookup, and logout. */
@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final AuthService authService;

    public AuthController(AuthService authService) {
        this.authService = authService;
    }

    @PostMapping("/register")
    public ResponseEntity<AuthResponse> register(@RequestBody RegisterRequest request) {
        return ResponseEntity.status(HttpStatus.CREATED).body(authService.register(request));
    }

    @PostMapping("/login")
    public AuthResponse login(@RequestBody LoginRequest request) {
        return authService.login(request);
    }

    @PostMapping("/demo")
    public AuthResponse demoLogin(@RequestBody DemoLoginRequest request) {
        return authService.demoLogin(request);
    }

    @GetMapping("/me")
    public MeResponse me(@RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization) {
        UserProfile user = authService.authenticateBearerHeader(authorization);
        return new MeResponse(user);
    }

    @PostMapping("/logout")
    public ResponseEntity<Void> logout(
        @RequestHeader(value = HttpHeaders.AUTHORIZATION, required = false) String authorization
    ) {
        authService.logout(authorization);
        return ResponseEntity.noContent().build();
    }
}
