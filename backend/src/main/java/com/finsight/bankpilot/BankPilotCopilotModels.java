package com.finsight.bankpilot;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/** JSON request and response DTOs for the BankPilot AI analyst copilot endpoint. */
public final class BankPilotCopilotModels {
    private BankPilotCopilotModels() { }

    public record ChatMessage(String role, String content) { }

    public record CopilotChatRequest(
        LocalDate openingDate,
        String openingAmount,
        String currency,
        LocalDate endDate,
        String model,
        List<ChatMessage> messages
    ) {
        public CopilotChatRequest {
            messages = messages == null ? null : Collections.unmodifiableList(new ArrayList<>(messages));
        }
    }

    public record TopOverdueInvoice(
        String reference,
        String direction,
        LocalDate dueDate,
        String outstanding
    ) { }

    public record CitedEvidence(
        LocalDate openingDate,
        String openingAmount,
        LocalDate endDate,
        String endingCash,
        String minCash,
        LocalDate minCashDate,
        long liquidityWarningCount,
        long overdueReceivablesCount,
        String overdueReceivablesAmount,
        long overduePayablesCount,
        String overduePayablesAmount,
        long statusMismatchCount,
        List<TopOverdueInvoice> topOverdueInvoices,
        String forecastModel,
        String forecast7d,
        String forecast30d,
        String forecast30dLower95
    ) {
        public CitedEvidence {
            topOverdueInvoices = topOverdueInvoices == null ? List.of() : List.copyOf(topOverdueInvoices);
        }
    }

    public record CopilotChatResponse(
        long smeId,
        String smeName,
        String currency,
        String reply,
        List<String> recommendedNextSteps,
        CitedEvidence citedEvidence,
        String engineMode,
        String advisoryNotice
    ) {
        public CopilotChatResponse {
            recommendedNextSteps = recommendedNextSteps == null ? List.of() : List.copyOf(recommendedNextSteps);
        }
    }
}
