package com.finsight.bankpilot;

import com.finsight.bankpilot.BankPilotCopilotModels.CopilotChatRequest;
import com.finsight.bankpilot.BankPilotCopilotModels.CopilotChatResponse;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** HTTP endpoint for the grounded BankPilot AI analyst copilot. */
@RestController
@RequestMapping("/api/smes")
public class BankPilotCopilotController {
    private final BankPilotCopilotService copilotService;

    public BankPilotCopilotController(BankPilotCopilotService copilotService) {
        this.copilotService = copilotService;
    }

    @PostMapping("/{smeId}/bankpilot/chat")
    public CopilotChatResponse chat(
        @PathVariable long smeId,
        @RequestBody CopilotChatRequest request
    ) {
        return copilotService.chat(smeId, request);
    }
}
