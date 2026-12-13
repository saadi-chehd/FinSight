package com.finsight.sme;

import java.time.LocalDate;
import java.time.OffsetDateTime;

/** Request and response DTOs for real SME lifecycle and audited opening balance management. */
public final class SmeManagementModels {
    private SmeManagementModels() { }

    public record CreateSmeRequest(
        String name,
        String currency,
        LocalDate openingCashDate,
        String openingCashAmount,
        String openingBalanceNote
    ) { }

    public record UpdateSmeRequest(
        String name,
        String currency
    ) { }

    public record UpdateOpeningBalanceRequest(
        LocalDate openingDate,
        String openingAmount,
        String currency,
        String note
    ) { }

    public record OpeningBalanceAuditEntry(
        long id,
        long smeId,
        String currency,
        LocalDate previousDate,
        String previousAmount,
        LocalDate newDate,
        String newAmount,
        Long changedByUserId,
        String note,
        OffsetDateTime createdAt
    ) { }
}
