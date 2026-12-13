package com.finsight.auth;

import com.finsight.auth.AuthModels.AuthResponse;
import com.finsight.auth.AuthModels.DemoLoginRequest;
import com.finsight.auth.AuthModels.LoginRequest;
import com.finsight.auth.AuthModels.MeResponse;
import com.finsight.auth.AuthModels.RegisterRequest;
import com.finsight.auth.AuthModels.UserProfile;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** REST endpoints for user registration, sign-in, optional demo access, session lookup, and logout. */
@RestController
@RequestMapping("/api/auth")
public class AuthController {
    private final AuthService authService;
    private final SmeAuthorizationService authorizationService;
    private final RateLimitService rateLimitService;

    public AuthController(
        AuthService authService,
        SmeAuthorizationService authorizationService,
        RateLimitService rateLimitService
    ) {
        this.authService = authService;
        this.authorizationService = authorizationService;
        this.rateLimitService = rateLimitService;
    }

    @PostMapping("/register")
    public ResponseEntity<AuthResponse> register(
        @RequestBody RegisterRequest request,
        HttpServletRequest servletRequest
    ) {
        rateLimitService.checkAuthRateLimit(servletRequest.getRemoteAddr());
        return ResponseEntity.status(HttpStatus.CREATED).body(authService.register(request));
    }

    @PostMapping("/login")
    public AuthResponse login(@RequestBody LoginRequest request, HttpServletRequest servletRequest) {
        String clientIp = servletRequest.getRemoteAddr();
        rateLimitService.checkAuthRateLimit(clientIp);
        return authService.login(request, clientIp);
    }

    @PostMapping("/demo")
    public AuthResponse demoLogin(@RequestBody DemoLoginRequest request, HttpServletRequest servletRequest) {
        rateLimitService.checkAuthRateLimit(servletRequest.getRemoteAddr());
        return authService.demoLogin(request);
    }

    @GetMapping("/me")
    public MeResponse me() {
        UserProfile user = authorizationService.requireAuthenticatedUser();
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
