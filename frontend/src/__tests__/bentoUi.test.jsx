import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../App';
import { clearAuthToken, setAuthToken } from '../api/finsightApi';

const SAMPLE_SMES = [
  {
    id: 1,
    name: 'SYNTHETIC FS1-20261018-A Alpha Services',
    currency: 'USD',
    createdAt: '2026-10-18T12:00:00Z',
  },
];

const SAMPLE_TRANSACTIONS = [
  {
    id: 101,
    bookedDate: '2024-05-12',
    amount: '6250.00',
    direction: 'INFLOW',
    transactionType: 'CUSTOMER_RECEIPT',
    description: 'Acme Retainer Receipt',
    currency: 'USD',
  },
  {
    id: 102,
    bookedDate: '2024-05-11',
    amount: '1200.00',
    direction: 'OUTFLOW',
    transactionType: 'PAYROLL',
    description: 'Biweekly Payroll Run',
    currency: 'USD',
  },
  {
    id: 103,
    bookedDate: '2024-05-10',
    amount: '600.00',
    direction: 'OUTFLOW',
    transactionType: 'SOFTWARE',
    description: 'Cloud Hosting Plan',
    currency: 'USD',
  },
  {
    id: 104,
    bookedDate: '2024-05-09',
    amount: '200.00',
    direction: 'OUTFLOW',
    transactionType: 'UTILITIES',
    description: 'Office Electric',
    currency: 'USD',
  },
];

function createBentoFetchMock({ transactions = SAMPLE_TRANSACTIONS } = {}) {
  return vi.fn(async (url) => {
    const path = String(url);
    if (path === '/api/auth/me') {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            user: {
              id: 1,
              email: 'owner@finsight.test',
              fullName: 'Test SME Owner',
              role: 'SME_OWNER',
            },
          }),
      };
    }
    if (path === '/api/health') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ status: 'UP', service: 'backend' }),
      };
    }
    if (path === '/api/health/database') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ status: 'UP', service: 'database' }),
      };
    }
    if (path === '/api/smes') {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify(SAMPLE_SMES),
      };
    }
    if (path.includes('/cash-flow')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            smeId: 1,
            opening: { date: '2024-01-01', currency: 'USD', amount: '5000.00' },
            endDate: '2025-12-31',
            warningThreshold: '0.00',
            days: [
              {
                date: '2024-01-01',
                openingBalance: '5000.00',
                inflow: '6250.00',
                outflow: '1200.00',
                netMovement: '5050.00',
                closingBalance: '10050.00',
              },
              {
                date: '2025-12-31',
                openingBalance: '10050.00',
                inflow: '87684.82',
                outflow: '800.00',
                netMovement: '86884.82',
                closingBalance: '96934.82',
              },
            ],
            warnings: [],
          }),
      };
    }
    if (path.includes('/transactions')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            smeId: 1,
            from: '2024-01-01',
            to: '2025-12-31',
            transactions,
          }),
      };
    }
    if (path.includes('/invoices/summary')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            smeId: 1,
            currency: 'USD',
            asOfDate: '2025-12-31',
            buckets: [],
            invoices: [],
          }),
      };
    }
    if (path.includes('/scenarios')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify([]),
      };
    }
    if (path.includes('/forecast')) {
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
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
              openInvoiceCount: 2,
              activeMembers: ['drift_calendar', 'gbdt_direct', 'invoice_aware_ml'],
            },
            forecasts: [
              {
                horizonDays: 7,
                targetDate: '2026-01-07',
                predictedClosingBalance: '97500.00',
                interval80: { lower: '95000.00', upper: '100000.00' },
                interval95: { lower: '93000.00', upper: '102000.00' },
                residualCount: 180,
              },
            ],
            disclaimer: 'Conditional mathematical estimates.',
          }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({}),
    };
  });
}

async function renderAppAndApplyFs1Preset() {
  setAuthToken('test-token');
  render(<App />);
  const smeSelect = await screen.findByLabelText(/Selected SME/i);
  await waitFor(() => {
    expect(smeSelect.value).toBe('1');
  });

  const presetBtn = screen.getByRole('button', { name: /Load FS1 Synthetic Preset/i });
  fireEvent.click(presetBtn);

  return screen.findByLabelText('Closing Balance $96,934.82');
}

describe('Dark Glass Bento UI', () => {
  afterEach(() => {
    cleanup();
    clearAuthToken();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('renders split-cents hero Closing Balance, 4 Bento quick action tiles, and active SME gradient card after applying FS1 preset', async () => {
    const fetchMock = createBentoFetchMock();
    vi.stubGlobal('fetch', fetchMock);

    const heroAmountWrap = await renderAppAndApplyFs1Preset();
    expect(within(heroAmountWrap).getByText('$96,934')).toHaveClass('hero-amount');
    expect(within(heroAmountWrap).getByText('.82')).toHaveClass('hero-cents');
    expect(screen.getByText(/\+\$91,934\.82 vs opening/i)).toHaveClass('delta-pill', 'positive');
    expect(
      screen.getByRole('img', { name: /Closing balance trajectory sparkline/i }),
    ).toBeInTheDocument();

    const quickActions = screen.getByRole('region', { name: 'Quick Actions' });
    expect(within(quickActions).getByRole('button', { name: /^FS1 Preset$/i })).toBeInTheDocument();
    expect(
      within(quickActions).getByRole('button', { name: /^Refresh Forecast$/i }),
    ).toBeInTheDocument();
    expect(
      within(quickActions).getByRole('button', { name: /^Open Scenarios$/i }),
    ).toBeInTheDocument();
    expect(within(quickActions).getByRole('button', { name: /^Export CSV$/i })).toBeInTheDocument();

    const smeCard = screen.getByLabelText('Active SME Context');
    expect(smeCard).toHaveClass('sme-gradient-card');
    expect(
      within(smeCard).getByText('SYNTHETIC FS1-20261018-A Alpha Services'),
    ).toBeInTheDocument();
    expect(within(smeCard).getByText('#1')).toBeInTheDocument();
    expect(within(smeCard).getByText('USD')).toBeInTheDocument();
    expect(within(smeCard).getByText('SYNTHETIC')).toBeInTheDocument();
    expect(within(smeCard).getByText('$5,000.00')).toBeInTheDocument();
    expect(within(smeCard).getByText('2024-01-01 → 2025-12-31')).toBeInTheDocument();
  });

  it('renders Outflow Category Mix donut chart and Recent Transactions, and navigates via See all and Open Scenarios', async () => {
    const fetchMock = createBentoFetchMock({ transactions: SAMPLE_TRANSACTIONS });
    vi.stubGlobal('fetch', fetchMock);

    await renderAppAndApplyFs1Preset();

    // Outflow Category Mix donut chart and legend
    const midRow = screen.getByRole('region', { name: 'Outflow Mix and Recent Transactions' });
    expect(
      await within(midRow).findByRole('img', { name: /Outflow Category Mix Donut Chart/i }),
    ).toBeInTheDocument();
    expect(within(midRow).getByText('$2,000.00')).toBeInTheDocument();
    expect(within(midRow).getByText('Total Outflows')).toBeInTheDocument();

    const legend = within(midRow).getByLabelText('Outflow category breakdown');
    expect(within(legend).getByText('PAYROLL')).toBeInTheDocument();
    expect(within(legend).getByText('60%')).toBeInTheDocument();
    expect(within(legend).getByText('SOFTWARE')).toBeInTheDocument();
    expect(within(legend).getByText('30%')).toBeInTheDocument();
    expect(within(legend).getByText('UTILITIES')).toBeInTheDocument();
    expect(within(legend).getByText('10%')).toBeInTheDocument();

    // Recent Recorded Transactions (mint inflow + white outflow)
    expect(within(midRow).getByText('Acme Retainer Receipt')).toBeInTheDocument();
    const inflowAmt = within(midRow).getByText('+$6,250.00');
    expect(inflowAmt).toHaveClass('tx-amount-inflow');

    expect(within(midRow).getByText('Biweekly Payroll Run')).toBeInTheDocument();
    const outflowAmt = within(midRow).getByText('-$1,200.00');
    expect(outflowAmt).toHaveClass('tx-amount-outflow');

    // Clicking "See all" navigates to Invoices & Ledger
    fireEvent.click(within(midRow).getByRole('button', { name: /^See all$/i }));
    const invoicesTab = screen.getByRole('tab', { name: /Invoices & Ledger/i });
    expect(invoicesTab).toHaveAttribute('aria-selected', 'true');
    expect(
      await screen.findByRole('region', { name: /Invoice Settlement and Overdue Aging/i }),
    ).toBeInTheDocument();

    // Return to Cash Flow & Forecast, then click "Open Scenarios" -> navigates to Scenario Simulator
    fireEvent.click(screen.getByRole('tab', { name: /Cash Flow & Forecast/i }));
    const openScenariosBtn = await screen.findByRole('button', { name: /^Open Scenarios$/i });
    fireEvent.click(openScenariosBtn);

    const scenariosTab = screen.getByRole('tab', { name: /Scenario Simulator/i });
    expect(scenariosTab).toHaveAttribute('aria-selected', 'true');
    expect(
      await screen.findByRole('region', { name: /Create Scenario/i }),
    ).toBeInTheDocument();
  });

  it('renders clean empty states without fabricating numbers when transactions array is empty', async () => {
    const fetchMock = createBentoFetchMock({ transactions: [] });
    vi.stubGlobal('fetch', fetchMock);

    await renderAppAndApplyFs1Preset();

    const midRow = screen.getByRole('region', { name: 'Outflow Mix and Recent Transactions' });
    expect(
      await within(midRow).findByText('No outflows recorded in this window'),
    ).toBeInTheDocument();
    expect(
      within(midRow).getByText('No recorded transactions in this window'),
    ).toBeInTheDocument();
    expect(
      within(midRow).queryByRole('img', { name: /Outflow Category Mix Donut Chart/i }),
    ).not.toBeInTheDocument();
    expect(within(midRow).queryByLabelText('Outflow category breakdown')).not.toBeInTheDocument();
    expect(within(midRow).queryByText('Total Outflows')).not.toBeInTheDocument();
  });
});
