import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { CashFlowForecastView } from '../components/CashFlowForecastView';
import { InvoicesLedgerView } from '../components/InvoicesLedgerView';
import { ScenarioSimulatorView } from '../components/ScenarioSimulatorView';
import { BankPilotView } from '../components/BankPilotView';
import { BANKPILOT_GOVERNANCE_STATEMENT, CASH_FLOW_DISCLAIMER } from '../api/finsightApi';

const SAMPLE_SME = {
  id: 1,
  name: 'SYNTHETIC FS1-20261018-A Alpha Services',
  currency: 'USD',
  createdAt: '2026-10-18T12:00:00Z',
};

const SAMPLE_PARAMS = {
  openingDate: '2024-01-01',
  openingAmount: '5000.00',
  currency: 'USD',
  endDate: '2025-12-31',
};

function makeCashFlowPayload() {
  return {
    smeId: 1,
    opening: { date: '2024-01-01', currency: 'USD', amount: '5000.00' },
    endDate: '2025-12-31',
    warningThreshold: '1000.00',
    days: [
      {
        date: '2024-01-01',
        openingBalance: '5000.00',
        inflow: '500.00',
        outflow: '100.00',
        netMovement: '400.00',
        closingBalance: '5400.00',
      },
      {
        date: '2025-12-31',
        openingBalance: '5400.00',
        inflow: '200.00',
        outflow: '50.00',
        netMovement: '150.00',
        closingBalance: '5550.00',
      },
    ],
    warnings: [],
  };
}

function makeForecastPayload() {
  return {
    smeId: 1,
    openingDate: '2024-01-01',
    openingAmount: '5000.00',
    endDate: '2025-12-31',
    currency: 'USD',
    originDate: '2025-12-31',
    historyStartDate: '2024-01-01',
    historyDays: 731,
    model: {
      name: 'ensemble_ml',
      version: 'CM2',
      description: 'Weighted Ensemble ML',
      intervalMethod: 'split_conformal_past_rolling_residuals',
      minHistoryDays: 139,
      usesOpenInvoices: true,
      openInvoiceCount: 3,
      activeMembers: ['drift_calendar', 'gbdt_direct', 'invoice_aware_ml'],
    },
    forecasts: [
      {
        horizonDays: 7,
        targetDate: '2026-01-07',
        predictedClosingBalance: '5700.00',
        interval80: { lower: '5400.00', upper: '6000.00' },
        interval95: { lower: '5100.00', upper: '6300.00' },
        residualCount: 180,
      },
      {
        horizonDays: 30,
        targetDate: '2026-01-30',
        predictedClosingBalance: '6100.00',
        interval80: { lower: '5500.00', upper: '6700.00' },
        interval95: { lower: '5000.00', upper: '7200.00' },
        residualCount: 180,
      },
    ],
    disclaimer: 'Conditional mathematical estimates.',
  };
}

function makeTransactionsPayload() {
  return {
    smeId: 1,
    from: '2024-01-01',
    to: '2025-12-31',
    transactions: [
      {
        id: 11,
        bookedDate: '2024-01-01',
        direction: 'INFLOW',
        transactionType: 'CUSTOMER_RECEIPT',
        invoiceId: 101,
        currency: 'USD',
        amount: '500.00',
        description: 'Client Retainer',
      },
      {
        id: 12,
        bookedDate: '2024-01-02',
        direction: 'OUTFLOW',
        transactionType: 'PAYROLL',
        invoiceId: null,
        currency: 'USD',
        amount: '100.00',
        description: 'Weekly Payroll',
      },
    ],
  };
}

function makeInvoiceSummaryPayload() {
  return {
    smeId: 1,
    currency: 'USD',
    asOfDate: '2025-12-31',
    buckets: [
      {
        direction: 'INFLOW',
        status: 'UNPAID',
        count: 1,
        faceAmount: '450.00',
        paidToDate: '0.00',
        outstanding: '450.00',
        overdueCount: 0,
        overdueOutstanding: '0.00',
      },
    ],
    invoices: [
      {
        id: 101,
        reference: 'INV-101',
        direction: 'INFLOW',
        dueDate: '2026-01-15',
        recordedStatus: 'UNPAID',
        effectiveStatus: 'UNPAID',
        statusMismatch: false,
        overdue: false,
        faceAmount: '450.00',
        paidToDate: '0.00',
        outstanding: '450.00',
        overpayment: '0.00',
      },
    ],
  };
}

function createFetchMock({ scenarios = [] } = {}) {
  let scenarioStore = [...scenarios];
  let nextScenarioId = 50;

  return vi.fn(async (url, options = {}) => {
    const path = String(url);
    const method = String(options.method || 'GET').toUpperCase();

    if (path.includes('/cash-flow')) {
      return { ok: true, status: 200, text: async () => JSON.stringify(makeCashFlowPayload()) };
    }
    if (path.includes('/forecast')) {
      return { ok: true, status: 200, text: async () => JSON.stringify(makeForecastPayload()) };
    }
    if (path.includes('/transactions')) {
      return { ok: true, status: 200, text: async () => JSON.stringify(makeTransactionsPayload()) };
    }
    if (path.includes('/invoices/summary')) {
      return { ok: true, status: 200, text: async () => JSON.stringify(makeInvoiceSummaryPayload()) };
    }
    if (path.includes('/scenarios') && method === 'POST') {
      const body = JSON.parse(options.body || '{}');
      const created = { id: nextScenarioId++, name: body.name, kind: body.kind, inputs: body.inputs || [] };
      scenarioStore = [...scenarioStore, created];
      return { ok: true, status: 201, text: async () => JSON.stringify(created) };
    }
    if (path.includes('/scenarios') && method === 'GET') {
      return { ok: true, status: 200, text: async () => JSON.stringify(scenarioStore) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({}) };
  });
}

describe('Dashboard Progressive Disclosure & Simplification', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('switches segmented sub-tabs in CashFlowForecastView cleanly', async () => {
    vi.stubGlobal('fetch', createFetchMock());

    render(
      <CashFlowForecastView
        sme={SAMPLE_SME}
        params={SAMPLE_PARAMS}
        user={{ email: 'analyst@bankpilot.local', role: 'BANK_ANALYST' }}
      />,
    );

    const tablist = screen.getByRole('tablist', { name: /Cash Flow Sections/i });
    const summaryTab = within(tablist).getByRole('tab', { name: /Summary & Forecast/i });
    const chartsTab = within(tablist).getByRole('tab', { name: /Detailed Chart & Models/i });
    const ledgerTab = within(tablist).getByRole('tab', { name: /Daily Ledger Table/i });

    // Default tab is Summary & Forecast
    expect(summaryTab).toHaveAttribute('aria-selected', 'true');
    expect(chartsTab).toHaveAttribute('aria-selected', 'false');
    expect(ledgerTab).toHaveAttribute('aria-selected', 'false');

    expect(
      await screen.findByRole('region', { name: /Closing Balance and Quick Actions/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Version: CM2')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Cash-Flow Summary Metrics/i })).not.toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /Daily Cash-Flow Roll-Forward Table/i }),
    ).not.toBeInTheDocument();

    // Switch to Detailed Chart & Models
    fireEvent.click(chartsTab);
    expect(chartsTab).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('region', { name: /Cash-Flow Summary Metrics/i })).toBeInTheDocument();
    expect(
      screen.getByText(/Daily Closing Cash Balance & Conditional Forecast Fan/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /Closing Balance and Quick Actions/i }),
    ).not.toBeInTheDocument();

    // Switch to Daily Ledger Table
    fireEvent.click(ledgerTab);
    expect(ledgerTab).toHaveAttribute('aria-selected', 'true');
    expect(
      screen.getByRole('region', { name: /Daily Cash-Flow Roll-Forward Table/i }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Download Ledger CSV/i })).toBeInTheDocument();
  });

  it('switches segmented sub-tabs in InvoicesLedgerView between Invoice Summary and Transactions Ledger', async () => {
    vi.stubGlobal('fetch', createFetchMock());

    render(
      <InvoicesLedgerView
        sme={SAMPLE_SME}
        defaultAsOfDate="2025-12-31"
        defaultFrom="2024-01-01"
        defaultTo="2025-12-31"
      />,
    );

    const tablist = screen.getByRole('tablist', { name: /Invoices and Ledger Sections/i });
    const summaryTab = within(tablist).getByRole('tab', { name: /Invoice Summary/i });
    const ledgerTab = within(tablist).getByRole('tab', { name: /Transactions Ledger/i });

    expect(summaryTab).toHaveAttribute('aria-selected', 'true');
    expect(
      await screen.findByRole('region', { name: /Invoice Settlement and Overdue Aging/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText('INV-101')).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /Recorded Transactions Ledger/i }),
    ).not.toBeInTheDocument();

    fireEvent.click(ledgerTab);
    expect(ledgerTab).toHaveAttribute('aria-selected', 'true');
    expect(
      screen.getByRole('region', { name: /Recorded Transactions Ledger/i }),
    ).toBeInTheDocument();
    expect(await screen.findByText('Client Retainer')).toBeInTheDocument();
    expect(
      screen.queryByRole('region', { name: /Invoice Settlement and Overdue Aging/i }),
    ).not.toBeInTheDocument();
  });

  it('defaults ScenarioSimulatorView to Create when empty, switches to Saved & Simulate when saved scenarios exist or after creating one', async () => {
    // 1) Empty scenarios -> defaults to Create New Scenario
    vi.stubGlobal('fetch', createFetchMock({ scenarios: [] }));

    const { unmount } = render(<ScenarioSimulatorView sme={SAMPLE_SME} params={SAMPLE_PARAMS} />);

    const tablistEmpty = screen.getByRole('tablist', { name: /Scenario Workflows/i });
    const createTabEmpty = within(tablistEmpty).getByRole('tab', { name: /Create New Scenario/i });
    const simulateTabEmpty = within(tablistEmpty).getByRole('tab', { name: /Saved & Simulate/i });

    expect(createTabEmpty).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('region', { name: /Create Scenario/i })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: /Saved Scenarios/i })).not.toBeInTheDocument();

    // Create a BASELINE scenario -> switches automatically to Saved & Simulate
    fireEvent.change(screen.getByLabelText(/Scenario Name/i), {
      target: { value: 'Baseline Check' },
    });
    fireEvent.change(screen.getByLabelText(/Scenario Kind/i), {
      target: { value: 'BASELINE' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save Scenario/i }));

    await waitFor(() => {
      expect(simulateTabEmpty).toHaveAttribute('aria-selected', 'true');
    });
    expect(await screen.findByRole('region', { name: /Saved Scenarios/i })).toBeInTheDocument();
    expect(screen.getByText('Baseline Check')).toBeInTheDocument();

    unmount();

    // 2) Pre-existing scenarios -> automatically switches to Saved & Simulate on load
    vi.stubGlobal(
      'fetch',
      createFetchMock({
        scenarios: [{ id: 7, name: 'Delayed AR 14d', kind: 'BASELINE', inputs: [] }],
      }),
    );

    render(<ScenarioSimulatorView sme={SAMPLE_SME} params={SAMPLE_PARAMS} />);
    const tablistLoaded = screen.getByRole('tablist', { name: /Scenario Workflows/i });
    const simulateTabLoaded = within(tablistLoaded).getByRole('tab', { name: /Saved & Simulate/i });
    const createTabLoaded = within(tablistLoaded).getByRole('tab', { name: /Create New Scenario/i });

    await waitFor(() => {
      expect(simulateTabLoaded).toHaveAttribute('aria-selected', 'true');
    });
    expect(screen.getByText('Delayed AR 14d')).toBeInTheDocument();

    fireEvent.click(createTabLoaded);
    expect(createTabLoaded).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('region', { name: /Create Scenario/i })).toBeInTheDocument();
  });

  it('keeps BankPilotView governance boundary & open collapsible dossier disclosures by default and supports toggling', async () => {
    vi.stubGlobal('fetch', createFetchMock());

    render(<BankPilotView smes={[SAMPLE_SME]} smesLoading={false} smesError={null} />);

    expect(screen.getByText(/Human-Governed Financial Review Boundary/i)).toBeInTheDocument();
    expect(screen.getByText(BANKPILOT_GOVERNANCE_STATEMENT)).toBeInTheDocument();

    const table = screen.getByRole('table');
    fireEvent.click(
      screen.getByRole('button', { name: /Populate FS1 Synthetic Presets \(Demo Only\)/i }),
    );
    fireEvent.click(within(table).getByRole('button', { name: /^Analyze$/i }));
    await within(table).findByText('$5,550.00');

    fireEvent.click(within(table).getByRole('button', { name: /Open Dossier/i }));
    const dossier = screen.getByRole('region', { name: /Human-Governed Review Dossier/i });

    const provenanceSummary = within(dossier).getByText('Provenance & Disclaimers');
    const checklistSummary = within(dossier).getByText('Analyst Review Checklist & Notes');
    const provenanceDetails = provenanceSummary.closest('details');
    const checklistDetails = checklistSummary.closest('details');

    expect(provenanceDetails).toHaveClass('dossier-disclosure');
    expect(checklistDetails).toHaveClass('dossier-disclosure');
    expect(provenanceDetails).toHaveAttribute('open');
    expect(checklistDetails).toHaveAttribute('open');

    expect(within(dossier).getByText(CASH_FLOW_DISCLAIMER)).toBeInTheDocument();
    expect(within(dossier).getAllByRole('checkbox')).toHaveLength(5);

    // Toggle collapsible disclosure closed and back open
    fireEvent.click(provenanceSummary);
    expect(provenanceDetails).not.toHaveAttribute('open');
    fireEvent.click(provenanceSummary);
    expect(provenanceDetails).toHaveAttribute('open');
  });
});
