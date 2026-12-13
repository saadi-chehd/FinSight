package com.finsight.forecast;

import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.RateLimitService;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.forecast.ForecastModels.SmeForecastResponse;
import java.time.LocalDate;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Tenant-authorized HTTP endpoint bridging SME historical daily cash flow to the Python forecasting service. */
@RestController
public class ForecastController {
    private final ForecastService forecastService;
    private final SmeAuthorizationService authorizationService;
    private final RateLimitService rateLimitService;

    public ForecastController(
        ForecastService forecastService,
        SmeAuthorizationService authorizationService,
        RateLimitService rateLimitService
    ) {
        this.forecastService = forecastService;
        this.authorizationService = authorizationService;
        this.rateLimitService = rateLimitService;
    }

    @GetMapping("/api/smes/{smeId}/forecast")
    public SmeForecastResponse forecast(
            @PathVariable long smeId,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate openingDate,
            @RequestParam String openingAmount,
            @RequestParam String currency,
            @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate endDate,
            @RequestParam(required = false) String horizons,
            @RequestParam(required = false) String model) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        authorizationService.requireSmeReadAccess(user, smeId);
        rateLimitService.checkForecastRateLimit(user.id());
        return forecastService.forecast(smeId, openingDate, openingAmount, currency, endDate, horizons, model);
    }
}
