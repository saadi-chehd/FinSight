package com.finsight.bankpilot;

import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.AuthService;
import com.finsight.auth.RateLimitService;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.bankpilot.BankPilotCopilotModels.CopilotChatRequest;
import com.finsight.bankpilot.BankPilotCopilotModels.CopilotChatResponse;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Role- and tenant-protected HTTP endpoint for the grounded BankPilot AI analyst copilot. */
@RestController
@RequestMapping("/api/smes")
public class BankPilotCopilotController {
    private final BankPilotCopilotService copilotService;
    private final SmeAuthorizationService authorizationService;
    private final RateLimitService rateLimitService;

    public BankPilotCopilotController(
        BankPilotCopilotService copilotService,
        SmeAuthorizationService authorizationService,
        RateLimitService rateLimitService
    ) {
        this.copilotService = copilotService;
        this.authorizationService = authorizationService;
        this.rateLimitService = rateLimitService;
    }

    @PostMapping("/{smeId}/bankpilot/chat")
    @PreAuthorize("hasRole('BANK_ANALYST')")
    public CopilotChatResponse chat(
        @PathVariable long smeId,
        @RequestBody CopilotChatRequest request
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        authorizationService.requireBankPilotAccess(user, smeId);
        rateLimitService.checkCopilotRateLimit(user.id());
        return copilotService.chat(smeId, request, AuthService.isDemoEmail(user.email()));
    }
}
