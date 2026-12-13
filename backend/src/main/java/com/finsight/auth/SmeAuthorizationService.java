package com.finsight.auth;

import com.finsight.api.FinancialApiModels.SmeSummary;
import com.finsight.auth.AuthModels.UserProfile;
import java.util.List;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;

/** Centralized tenant ownership and role-based authorization checks for SME resources. */
@Service("smeAuth")
public class SmeAuthorizationService {
    private static final Logger log = LoggerFactory.getLogger(SmeAuthorizationService.class);

    private final UserSmeRepository userSmeRepository;

    public SmeAuthorizationService(UserSmeRepository userSmeRepository) {
        this.userSmeRepository = userSmeRepository;
    }

    public UserProfile requireAuthenticatedUser() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication == null || !authentication.isAuthenticated()
            || !(authentication.getPrincipal() instanceof UserProfile user)) {
            throw new AuthException(HttpStatus.UNAUTHORIZED, "UNAUTHORIZED", "Authentication required");
        }
        return user;
    }

    public String relationshipRoleFor(UserProfile user) {
        if ("SME_OWNER".equals(user.role())) {
            return UserSmeRepository.ROLE_OWNER;
        }
        if ("BANK_ANALYST".equals(user.role())) {
            return UserSmeRepository.ROLE_ASSIGNED_ANALYST;
        }
        throw new AccessDeniedException("Unsupported account role");
    }

    public List<SmeSummary> findAccessibleSmes(UserProfile user) {
        return findAccessibleSmes(user, false);
    }

    public List<SmeSummary> findAccessibleSmes(UserProfile user, boolean includeArchived) {
        String requiredRelationship = relationshipRoleFor(user);
        if (AuthService.isDemoEmail(user.email())) {
            return userSmeRepository.findAccessibleSyntheticSmes(user.id(), requiredRelationship, includeArchived);
        }
        return userSmeRepository.findAccessibleSmes(user.id(), requiredRelationship, includeArchived);
    }

    public void requireSmeCreationAccess(UserProfile user) {
        if (!"SME_OWNER".equals(user.role())) {
            log.warn("Denied SME creation to non-owner userId={} role={}", user.id(), user.role());
            throw new AccessDeniedException("Only registered SME owners may create SMEs");
        }
        if (AuthService.isDemoEmail(user.email())) {
            log.warn("Denied SME creation for read-only demo session userId={}", user.id());
            throw new AccessDeniedException("Demo sessions are read-only and cannot create SMEs");
        }
    }

    public void requireSmeWriteAccess(UserProfile user, long smeId) {
        validatePositiveSmeId(smeId);
        if (!"SME_OWNER".equals(user.role())) {
            log.warn("Denied SME write access to non-owner userId={} role={} smeId={}", user.id(), user.role(), smeId);
            throw new AccessDeniedException("Only owning SME owners may modify SME financial records");
        }
        if (AuthService.isDemoEmail(user.email())) {
            log.warn("Denied SME write access for read-only demo session userId={} smeId={}", user.id(), smeId);
            throw new AccessDeniedException("Demo sessions are read-only and cannot modify SME records");
        }
        if (!userSmeRepository.hasRealOwnerAccess(user.id(), smeId)) {
            log.warn("Denied SME write access userId={} smeId={}", user.id(), smeId);
            throw new AccessDeniedException("You do not have write access to this SME");
        }
    }

    public void requireSmeReadAccess(UserProfile user, long smeId) {
        validatePositiveSmeId(smeId);
        String requiredRelationship = relationshipRoleFor(user);
        boolean allowed = AuthService.isDemoEmail(user.email())
            ? userSmeRepository.hasSyntheticAccess(user.id(), smeId, requiredRelationship)
            : userSmeRepository.hasAccess(user.id(), smeId, requiredRelationship);
        if (!allowed) {
            log.warn("Denied SME read access userId={} role={} smeId={}", user.id(), user.role(), smeId);
            throw new AccessDeniedException("You do not have access to this SME");
        }
    }

    public void requireScenarioWriteAccess(UserProfile user, long smeId) {
        validatePositiveSmeId(smeId);
        if (!"SME_OWNER".equals(user.role())) {
            log.warn("Denied scenario mutation to non-owner userId={} role={} smeId={}", user.id(), user.role(), smeId);
            throw new AccessDeniedException("Only assigned SME owners may modify scenarios");
        }
        if (AuthService.isDemoEmail(user.email())) {
            log.warn("Denied scenario mutation for read-only demo session userId={} smeId={}", user.id(), smeId);
            throw new AccessDeniedException("Demo sessions are read-only and cannot modify scenarios");
        }
        if (!userSmeRepository.hasAccess(user.id(), smeId, UserSmeRepository.ROLE_OWNER)) {
            log.warn("Denied cross-tenant scenario mutation userId={} smeId={}", user.id(), smeId);
            throw new AccessDeniedException("You do not have access to this SME");
        }
    }

    public void requireBankPilotAccess(UserProfile user, long smeId) {
        validatePositiveSmeId(smeId);
        if (!"BANK_ANALYST".equals(user.role())) {
            log.warn("Denied BankPilot access to non-analyst userId={} role={} smeId={}", user.id(), user.role(), smeId);
            throw new AccessDeniedException("BankPilot access is restricted to authorized BANK_ANALYST accounts");
        }
        boolean allowed = AuthService.isDemoEmail(user.email())
            ? userSmeRepository.hasSyntheticAccess(user.id(), smeId, UserSmeRepository.ROLE_ASSIGNED_ANALYST)
            : userSmeRepository.hasAccess(user.id(), smeId, UserSmeRepository.ROLE_ASSIGNED_ANALYST);
        if (!allowed) {
            log.warn("Denied BankPilot access to unassigned SME userId={} smeId={}", user.id(), smeId);
            throw new AccessDeniedException("You do not have access to this SME");
        }
    }

    private static void validatePositiveSmeId(long smeId) {
        if (smeId <= 0) {
            throw new IllegalArgumentException("SME ID must be positive");
        }
    }
}
