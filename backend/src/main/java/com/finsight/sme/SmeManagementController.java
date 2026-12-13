package com.finsight.sme;

import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.sme.SmeManagementModels.CreateSmeRequest;
import com.finsight.sme.SmeManagementModels.OpeningBalanceAuditEntry;
import com.finsight.sme.SmeManagementModels.UpdateOpeningBalanceRequest;
import com.finsight.sme.SmeManagementModels.UpdateSmeRequest;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Thin tenant-authorized controller for real SME creation, retrieval, updates, archiving, and opening balance. */
@RestController
@RequestMapping("/api/smes")
public class SmeManagementController {
    private final SmeManagementService service;
    private final SmeAuthorizationService authorizationService;

    public SmeManagementController(
        SmeManagementService service,
        SmeAuthorizationService authorizationService
    ) {
        this.service = service;
        this.authorizationService = authorizationService;
    }

    @PostMapping
    public ResponseEntity<SmeSummary> createSme(@RequestBody CreateSmeRequest request) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return ResponseEntity.status(HttpStatus.CREATED).body(service.createSme(user, request));
    }

    @GetMapping("/{smeId}")
    public SmeSummary getSme(@PathVariable long smeId) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.getSme(user, smeId);
    }

    @PatchMapping("/{smeId}")
    public SmeSummary updateSme(@PathVariable long smeId, @RequestBody UpdateSmeRequest request) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.updateSme(user, smeId, request);
    }

    @PostMapping("/{smeId}/archive")
    public SmeSummary archiveSme(@PathVariable long smeId) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.archiveSme(user, smeId);
    }

    @PutMapping("/{smeId}/opening-balance")
    public SmeSummary updateOpeningBalance(
        @PathVariable long smeId,
        @RequestBody UpdateOpeningBalanceRequest request
    ) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.updateOpeningBalance(user, smeId, request);
    }

    @GetMapping("/{smeId}/opening-balance/audit")
    public List<OpeningBalanceAuditEntry> openingBalanceAudit(@PathVariable long smeId) {
        UserProfile user = authorizationService.requireAuthenticatedUser();
        return service.getOpeningBalanceAudit(user, smeId);
    }
}
