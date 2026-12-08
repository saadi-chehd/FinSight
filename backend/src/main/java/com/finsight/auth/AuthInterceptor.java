package com.finsight.auth;

import com.finsight.api.ApiError;
import com.finsight.auth.AuthModels.UserProfile;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.nio.charset.StandardCharsets;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import tools.jackson.databind.ObjectMapper;

/** Guards protected SME endpoints with Bearer token verification when auth.require-api-auth=true. */
@Component
public class AuthInterceptor implements HandlerInterceptor {
    public static final String AUTHENTICATED_USER_ATTRIBUTE = "authenticatedUser";

    private final AuthService authService;
    private final ObjectMapper objectMapper;
    private final boolean requireApiAuth;

    public AuthInterceptor(
        AuthService authService,
        ObjectMapper objectMapper,
        @Value("${auth.require-api-auth:true}") boolean requireApiAuth
    ) {
        this.authService = authService;
        this.objectMapper = objectMapper;
        this.requireApiAuth = requireApiAuth;
    }

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler) throws Exception {
        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return true;
        }
        if (!requireApiAuth) {
            return true;
        }

        try {
            UserProfile user = authService.authenticateBearerHeader(request.getHeader(HttpHeaders.AUTHORIZATION));
            request.setAttribute(AUTHENTICATED_USER_ATTRIBUTE, user);
            return true;
        } catch (AuthException ex) {
            response.setStatus(ex.status().value());
            response.setContentType(MediaType.APPLICATION_JSON_VALUE);
            response.setCharacterEncoding(StandardCharsets.UTF_8.name());
            ApiError errorBody = new ApiError(
                ex.status().value(),
                ex.error(),
                ex.getMessage(),
                request.getRequestURI()
            );
            objectMapper.writeValue(response.getWriter(), errorBody);
            return false;
        }
    }
}
