package com.finsight.sme;

import com.finsight.api.ConflictException;
import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.api.FinancialApiRepository;
import com.finsight.api.MoneyCodec;
import com.finsight.auth.AuthModels.UserProfile;
import com.finsight.auth.SmeAuthorizationService;
import com.finsight.auth.UserSmeRepository;
import com.finsight.sme.SmeManagementModels.CreateSmeRequest;
import com.finsight.sme.SmeManagementModels.OpeningBalanceAuditEntry;
import com.finsight.sme.SmeManagementModels.UpdateOpeningBalanceRequest;
import com.finsight.sme.SmeManagementModels.UpdateSmeRequest;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Service layer enforcing authorization, immutability, and audit rules for real SME management. */
@Service
public class SmeManagementService {
    private static final int MAX_SME_NAME_LENGTH = 200;
    private static final int MAX_AUDIT_NOTE_LENGTH = 500;

    private final SmeManagementRepository repository;
    private final FinancialApiRepository financialApiRepository;
    private final UserSmeRepository userSmeRepository;
    private final SmeAuthorizationService authorizationService;

    public SmeManagementService(
        SmeManagementRepository repository,
        FinancialApiRepository financialApiRepository,
        UserSmeRepository userSmeRepository,
        SmeAuthorizationService authorizationService
    ) {
        this.repository = repository;
        this.financialApiRepository = financialApiRepository;
        this.userSmeRepository = userSmeRepository;
        this.authorizationService = authorizationService;
    }

    @Transactional
    public SmeSummary createSme(UserProfile user, CreateSmeRequest request) {
        authorizationService.requireSmeCreationAccess(user);
        if (request == null) {
            throw new IllegalArgumentException("SME payload is required");
        }
        String name = normalizeName(request.name());
        String currency = MoneyCodec.currency(request.currency());

        boolean hasDate = request.openingCashDate() != null;
        boolean hasAmount = request.openingCashAmount() != null && !request.openingCashAmount().isBlank();
        if (hasDate != hasAmount) {
            throw new IllegalArgumentException("Opening cash date and amount must both be provided together");
        }

        LocalDate openingDate = request.openingCashDate();
        BigDecimal openingAmount = hasAmount ? MoneyCodec.parseExact(request.openingCashAmount()) : null;
        String note = normalizeOptionalNote(request.openingBalanceNote());

        SmeSummary created = repository.createRealSme(name, currency, openingDate, openingAmount);
        userSmeRepository.assignSme(user.id(), created.id(), UserSmeRepository.ROLE_OWNER);

        if (openingDate != null && openingAmount != null) {
            repository.insertOpeningBalanceAudit(
                created.id(),
                currency,
                null,
                null,
                openingDate,
                openingAmount,
                user.id(),
                note != null ? note : "Initial SME opening cash balance"
            );
        }

        return created;
    }

    @Transactional(readOnly = true)
    public SmeSummary getSme(UserProfile user, long smeId) {
        authorizationService.requireSmeReadAccess(user, smeId);
        return financialApiRepository.findSme(smeId);
    }

    @Transactional
    public SmeSummary updateSme(UserProfile user, long smeId, UpdateSmeRequest request) {
        authorizationService.requireSmeWriteAccess(user, smeId);
        if (request == null) {
            throw new IllegalArgumentException("Update payload is required");
        }
        SmeSummary existing = repository.findSmeForUpdate(smeId);
        if (existing.isSynthetic()) {
            throw new ConflictException("Synthetic demo SMEs cannot be modified");
        }
        if (existing.archivedAt() != null) {
            throw new ConflictException("Archived SME cannot be modified");
        }

        String nextName = request.name() == null ? existing.name() : normalizeName(request.name());
        String nextCurrency = request.currency() == null || request.currency().isBlank()
            ? existing.currency()
            : MoneyCodec.currency(request.currency());

        if (!existing.currency().equals(nextCurrency) && repository.hasFinancialRecords(smeId)) {
            throw new ConflictException("SME currency cannot be changed after financial records or opening balance exist");
        }

        return repository.updateSme(smeId, nextName, nextCurrency);
    }

    @Transactional
    public SmeSummary archiveSme(UserProfile user, long smeId) {
        authorizationService.requireSmeWriteAccess(user, smeId);
        SmeSummary existing = repository.findSmeForUpdate(smeId);
        if (existing.isSynthetic()) {
            throw new ConflictException("Synthetic demo SMEs cannot be archived");
        }
        if (existing.archivedAt() != null) {
            throw new ConflictException("SME is already archived");
        }
        return repository.archiveSme(smeId);
    }

    @Transactional
    public SmeSummary updateOpeningBalance(UserProfile user, long smeId, UpdateOpeningBalanceRequest request) {
        authorizationService.requireSmeWriteAccess(user, smeId);
        if (request == null) {
            throw new IllegalArgumentException("Opening balance payload is required");
        }
        SmeSummary existing = repository.findSmeForUpdate(smeId);
        if (existing.isSynthetic()) {
            throw new ConflictException("Synthetic demo SMEs cannot be modified");
        }
        if (existing.archivedAt() != null) {
            throw new ConflictException("Cannot update opening balance for an archived SME");
        }
        if (request.openingDate() == null) {
            throw new IllegalArgumentException("Opening date is required");
        }
        BigDecimal nextAmount = MoneyCodec.parseExact(request.openingAmount());
        if (request.currency() != null && !request.currency().isBlank()) {
            String suppliedCurrency = MoneyCodec.currency(request.currency());
            if (!existing.currency().equals(suppliedCurrency)) {
                throw new IllegalArgumentException("Opening balance currency must match SME currency");
            }
        }
        String note = normalizeOptionalNote(request.note());
        BigDecimal previousAmount = existing.openingCashAmount() == null
            ? null
            : MoneyCodec.parseExact(existing.openingCashAmount());

        SmeSummary updated = repository.updateOpeningBalance(smeId, request.openingDate(), nextAmount);
        repository.insertOpeningBalanceAudit(
            smeId,
            existing.currency(),
            existing.openingCashDate(),
            previousAmount,
            request.openingDate(),
            nextAmount,
            user.id(),
            note != null ? note : "Opening balance updated"
        );
        return updated;
    }

    @Transactional(readOnly = true)
    public List<OpeningBalanceAuditEntry> getOpeningBalanceAudit(UserProfile user, long smeId) {
        authorizationService.requireSmeReadAccess(user, smeId);
        return repository.listOpeningBalanceAudit(smeId);
    }

    private static String normalizeName(String raw) {
        if (raw == null || raw.isBlank()) {
            throw new IllegalArgumentException("SME name is required");
        }
        String trimmed = raw.trim();
        if (trimmed.length() > MAX_SME_NAME_LENGTH) {
            throw new IllegalArgumentException("SME name must be at most " + MAX_SME_NAME_LENGTH + " characters");
        }
        return trimmed;
    }

    private static String normalizeOptionalNote(String raw) {
        if (raw == null || raw.isBlank()) {
            return null;
        }
        String trimmed = raw.trim();
        if (trimmed.length() > MAX_AUDIT_NOTE_LENGTH) {
            throw new IllegalArgumentException("Opening balance note must be at most " + MAX_AUDIT_NOTE_LENGTH + " characters");
        }
        return trimmed;
    }
}
