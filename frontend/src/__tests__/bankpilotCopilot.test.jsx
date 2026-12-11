import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { BankPilotView } from '../components/BankPilotView';
import { BANKPILOT_COPILOT_ADVISORY_NOTICE, clearAuthToken, setAuthToken } from '../api/finsightApi';

const SAMPLE_SMES = [
  {
    id: 1,
    name: 'SYNTHETIC FS1-20261018-A Fictional Retail',
    currency: 'USD',
    createdAt: '2026-10-18T12:00:00Z',
  },
  {
    id: 2,
    name: 'Acme Bakery LLC',
    currency: 'USD',
    createdAt: '2026-10-18T12:00:00Z',
  },
];

const PROHIBITED_COPILOT_PATTERNS = [
  /credit score/i,
  /risk grade/i,
  /default probability/i,
  /loan approval/i,
  /creditworthiness/i,
  /auto[-\s]?approve/i,
];

function createCopilotResponse({
  reply,
  engineMode = 'GEMINI_AI',
  forecast7d = '98172.44',
  forecast30d = '101404.40',
  forecast30dLower95 = '94200.00',
  recommendedNextSteps = [
    'Follow up on overdue receivable INV-001 ($1,250.00, due 2024-02-15).',
    'Verify minimum cash dip ($4,140.34 on 2024-01-29) against bank statements.',
  ],
} = {}) {
  return {
    smeId: 1,
    smeName: 'SYNTHETIC FS1-20261018-A Fictional Retail',
    currency: 'USD',
    reply:
      reply ||
      'Ending cash is $96,934.82 with a window minimum of $4,140.34 on 2024-01-29 and 77 overdue receivables totaling $58,055.32.',
    recommendedNextSteps,
    citedEvidence: {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      endDate: '2025-12-31',
      endingCash: '96934.82',
      minCash: '4140.34',
      minCashDate: '2024-01-29',
      liquidityWarningCount: 0,
      overdueReceivablesCount: 77,
      overdueReceivablesAmount: '58055.32',
      overduePayablesCount: 27,
      overduePayablesAmount: '8638.59',
      statusMismatchCount: 0,
      topOverdueInvoices: [
        {
          reference: 'INV-001',
          direction: 'INFLOW',
          dueDate: '2024-02-15',
          outstanding: '1250.00',
        },
      ],
      forecastModel: 'ensemble_ml',
      forecast7d,
      forecast30d,
      forecast30dLower95,
    },
    engineMode,
    advisoryNotice: BANKPILOT_COPILOT_ADVISORY_NOTICE,
  };
}

describe('BankPilot AI Analyst Copilot', () => {
  afterEach(() => {
    cleanup();
    clearAuthToken();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('disables composer and quick prompts until explicit opening inputs are confirmed', () => {
    render(<BankPilotView smes={SAMPLE_SMES} smesLoading={false} smesError={null} />);

    const table = screen.getByRole('table');
    const openDossierBtns = within(table).getAllByRole('button', { name: /Open Dossier/i });
    fireEvent.click(openDossierBtns[0]);

    const dossier = screen.getByRole('region', { name: /Human-Governed Review Dossier/i });
    expect(within(dossier).getByText('AI Analyst Copilot')).toBeInTheDocument();
    expect(within(dossier).getByText(BANKPILOT_COPILOT_ADVISORY_NOTICE)).toBeInTheDocument();
    expect(
      within(dossier).getByText(/Confirm explicit opening date, opening amount, and cutoff date/i),
    ).toBeInTheDocument();

    const input = within(dossier).getByLabelText(/Ask BankPilot AI Analyst Copilot/i);
    expect(input).toBeDisabled();
    expect(within(dossier).getByRole('button', { name: /Send/i })).toBeDisabled();
    expect(
      within(dossier).getByRole('button', { name: /What should I check next for this SME\?/i }),
    ).toBeDisabled();
    expect(within(dossier).getAllByRole('checkbox')).toHaveLength(5);
  });

  it('sends quick prompt and multi-turn follow-up to POST /api/smes/1/bankpilot/chat, renders cited evidence, and preserves 5 checkboxes + zero prohibited text', async () => {
    setAuthToken('analyst-jwt');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () =>
          JSON.stringify(
            createCopilotResponse({
              engineMode: 'GEMINI_AI',
            }),
          ),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        statusText: 'OK',
        text: async () =>
          JSON.stringify(
            createCopilotResponse({
              reply: 'Follow-up confirmed: forecast service unavailable, rely on ledger AR/AP.',
              engineMode: 'DETERMINISTIC_COPILOT',
              forecast7d: null,
              forecast30d: null,
              forecast30dLower95: null,
            }),
          ),
      });
    vi.stubGlobal('fetch', fetchMock);

    render(<BankPilotView smes={SAMPLE_SMES} smesLoading={false} smesError={null} />);

    // Populate FS1 presets so SME 1 has valid opening params
    fireEvent.click(
      screen.getByRole('button', { name: /Populate FS1 Synthetic Presets \(Demo Only\)/i }),
    );

    const table = screen.getByRole('table');
    const openDossierBtns = within(table).getAllByRole('button', { name: /Open Dossier/i });
    fireEvent.click(openDossierBtns[0]);

    const dossier = screen.getByRole('region', { name: /Human-Governed Review Dossier/i });
    const quickBtn = within(dossier).getByRole('button', {
      name: /What should I check next for this SME\?/i,
    });
    expect(quickBtn).not.toBeDisabled();
    fireEvent.click(quickBtn);

    expect(
      await within(dossier).findByText(/Ending cash is \$96,934\.82/i),
    ).toBeInTheDocument();

    // Verify first POST request payload & auth
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [firstUrl, firstInit] = fetchMock.mock.calls[0];
    expect(firstUrl).toBe('/api/smes/1/bankpilot/chat');
    expect(firstInit.method).toBe('POST');
    expect(firstInit.headers.Authorization).toBe('Bearer analyst-jwt');
    expect(JSON.parse(firstInit.body)).toEqual({
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2025-12-31',
      model: 'ensemble_ml',
      messages: [{ role: 'user', content: 'What should I check next for this SME?' }],
    });

    // Verify Gemini AI badge, recommended next steps (without checkboxes), and cited evidence
    expect(within(dossier).getAllByText('Gemini AI').length).toBeGreaterThanOrEqual(1);
    expect(
      within(dossier).getByText(/Follow up on overdue receivable INV-001/i),
    ).toBeInTheDocument();
    expect(within(dossier).getByText('$96,934.82')).toBeInTheDocument();
    expect(within(dossier).getByText(/\$4,140\.34 · 2024-01-29/)).toBeInTheDocument();
    expect(within(dossier).getByText('$98,172.44')).toBeInTheDocument();
    expect(within(dossier).getByText(/\$101,404\.40 \(95% L: \$94,200\.00\)/)).toBeInTheDocument();
    expect(within(dossier).getByText(/INV-001 \(INFLOW|INV-001 \(AR/)).toBeInTheDocument();

    // Send custom follow-up question
    const input = within(dossier).getByLabelText(/Ask BankPilot AI Analyst Copilot/i);
    fireEvent.change(input, { target: { value: 'What if forecast is unavailable?' } });
    fireEvent.click(within(dossier).getByRole('button', { name: /Send/i }));

    expect(
      await within(dossier).findByText(/Follow-up confirmed: forecast service unavailable/i),
    ).toBeInTheDocument();

    // Verify multi-turn conversation payload includes turn 1 + turn 2
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(secondBody.messages).toEqual([
      { role: 'user', content: 'What should I check next for this SME?' },
      {
        role: 'assistant',
        content:
          'Ending cash is $96,934.82 with a window minimum of $4,140.34 on 2024-01-29 and 77 overdue receivables totaling $58,055.32.',
      },
      { role: 'user', content: 'What if forecast is unavailable?' },
    ]);

    // Verify Deterministic Copilot badge and Unavailable forecast rendering
    expect(within(dossier).getAllByText('Deterministic Copilot').length).toBeGreaterThanOrEqual(1);
    expect(within(dossier).getAllByText('Unavailable').length).toBeGreaterThanOrEqual(2);

    // Verify per-SME isolation: switching to SME 2 has empty conversation & disabled input (no presets for SME 2)
    fireEvent.click(openDossierBtns[1]);
    const dossier2 = screen.getByRole('region', { name: /Human-Governed Review Dossier/i });
    expect(within(dossier2).queryByText(/Ending cash is \$96,934\.82/i)).not.toBeInTheDocument();
    expect(
      within(dossier2).getByLabelText(/Ask BankPilot AI Analyst Copilot/i),
    ).toBeDisabled();

    // Switch back to SME 1 -> conversation preserved, checkbox count is 5, zero prohibited phrases
    fireEvent.click(openDossierBtns[0]);
    const dossier1Again = screen.getByRole('region', { name: /Human-Governed Review Dossier/i });
    expect(within(dossier1Again).getByText(/Ending cash is \$96,934\.82/i)).toBeInTheDocument();
    expect(within(dossier1Again).getAllByRole('checkbox')).toHaveLength(5);

    const dossierText = dossier1Again.textContent || '';
    for (const pattern of PROHIBITED_COPILOT_PATTERNS) {
      expect(dossierText).not.toMatch(pattern);
    }
  });

  it('displays inline ApiErrorAlert gracefully when the copilot endpoint fails', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 503,
      statusText: 'Service Unavailable',
      text: async () =>
        JSON.stringify({
          status: 503,
          error: 'SERVICE_UNAVAILABLE',
          message: 'Backend copilot temporarily unreachable',
          path: '/api/smes/1/bankpilot/chat',
        }),
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<BankPilotView smes={SAMPLE_SMES} smesLoading={false} smesError={null} />);

    fireEvent.click(
      screen.getByRole('button', { name: /Populate FS1 Synthetic Presets \(Demo Only\)/i }),
    );
    const table = screen.getByRole('table');
    fireEvent.click(within(table).getAllByRole('button', { name: /Open Dossier/i })[0]);

    const dossier = screen.getByRole('region', { name: /Human-Governed Review Dossier/i });
    const input = within(dossier).getByLabelText(/Ask BankPilot AI Analyst Copilot/i);
    fireEvent.change(input, { target: { value: 'Inspect liquidity warnings' } });
    fireEvent.click(within(dossier).getByRole('button', { name: /Send/i }));

    expect(await within(dossier).findByText(/Copilot Request Failed/i)).toBeInTheDocument();
    expect(
      within(dossier).getByText(/Backend copilot temporarily unreachable/i),
    ).toBeInTheDocument();
    // Input preserves unsent text on error so analyst can retry
    expect(input.value).toBe('Inspect liquidity warnings');
  });
});
