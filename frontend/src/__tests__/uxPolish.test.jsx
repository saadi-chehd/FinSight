import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { CashFlowForecastView } from '../components/CashFlowForecastView';
import {
  canViewTechnicalDiagnostics,
  getMaxSupportedHorizon,
  isDemoUser,
  minRequiredHistoryDays,
} from '../utils/forecastLimits';

const SAMPLE_SME = {
  id: 1,
  name: 'Artisan Bakery LLC',
  currency: 'USD',
  createdAt: '2026-01-01T00:00:00Z',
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
    warningThreshold: '500.00',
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
      description: 'Weighted Ensemble ML combining drift_calendar, gbdt_direct, and invoice_aware_ml',
      intervalMethod: 'split_conformal_past_rolling_residuals',
      minHistoryDays: 139,
      usesOpenInvoices: true,
      openInvoiceCount: 3,
      activeMembers: ['drift_calendar', 'gbdt_direct', 'invoice_aware_ml'],
      ensembleWeights: {
        7: { drift_calendar: 0.3, gbdt_direct: 0.2, invoice_aware_ml: 0.5 },
        30: { drift_calendar: 0.25, gbdt_direct: 0.15, invoice_aware_ml: 0.6 },
      },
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
    disclaimer: 'Conditional mathematical estimates; outputs are not solvency proofs.',
  };
}

function createFetchMock() {
  return vi.fn(async (url) => {
    const path = String(url);
    if (path.includes('/cash-flow')) {
      return { ok: true, status: 200, text: async () => JSON.stringify(makeCashFlowPayload()) };
    }
    if (path.includes('/transactions')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ smeId: 1, transactions: [] }),
      };
    }
    if (path.includes('/forecast')) {
      return { ok: true, status: 200, text: async () => JSON.stringify(makeForecastPayload()) };
    }
    return { ok: true, status: 200, text: async () => JSON.stringify({}) };
  });
}

describe('UX Polish, Role-Gated Forecast Diagnostics & Horizon Limits', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('computes ground-truth max supported horizons accurately across all 6 models', () => {
    // Null / invalid historyDays
    expect(getMaxSupportedHorizon('ensemble_ml', null)).toBeNull();
    expect(getMaxSupportedHorizon('ensemble_ml', 0)).toBeNull();

    // ML models (gbdt_direct, invoice_aware_ml, ensemble_ml)
    expect(getMaxSupportedHorizon('ensemble_ml', 731)).toBe(327);
    expect(getMaxSupportedHorizon('ensemble_ml', 732)).toBe(327);
    expect(getMaxSupportedHorizon('ensemble_ml', 733)).toBe(328);
    expect(getMaxSupportedHorizon('ensemble_ml', 109)).toBe(0);
    expect(getMaxSupportedHorizon('ensemble_ml', 110)).toBe(1);
    expect(getMaxSupportedHorizon('ensemble_ml', 142)).toBe(32);
    expect(getMaxSupportedHorizon('ensemble_ml', 143)).toBe(33);
    expect(getMaxSupportedHorizon('gbdt_direct', 731)).toBe(327);
    expect(getMaxSupportedHorizon('invoice_aware_ml', 731)).toBe(327);

    // CM1 models (naive, drift_calendar, ridge_lag_calendar)
    expect(getMaxSupportedHorizon('naive', 731)).toBe(365);
    expect(getMaxSupportedHorizon('naive', 50)).toBe(30);
    expect(getMaxSupportedHorizon('naive', 20)).toBe(0);
    expect(getMaxSupportedHorizon('drift_calendar', 731)).toBe(365);
    expect(getMaxSupportedHorizon('drift_calendar', 120)).toBe(41);
    expect(getMaxSupportedHorizon('drift_calendar', 79)).toBe(0);
    expect(getMaxSupportedHorizon('ridge_lag_calendar', 731)).toBe(365);
    expect(getMaxSupportedHorizon('ridge_lag_calendar', 120)).toBe(41);

    // minRequiredHistoryDays spot checks
    expect(minRequiredHistoryDays('naive', 1)).toBe(21);
    expect(minRequiredHistoryDays('drift_calendar', 1)).toBe(80);
    expect(minRequiredHistoryDays('ridge_lag_calendar', 30)).toBe(109);
    expect(minRequiredHistoryDays('ensemble_ml', 1)).toBe(110);
    expect(minRequiredHistoryDays('ensemble_ml', 32)).toBe(141);
    expect(minRequiredHistoryDays('ensemble_ml', 33)).toBe(143);
    expect(minRequiredHistoryDays('ensemble_ml', 327)).toBe(731);

    // Role / demo helper checks
    expect(isDemoUser({ email: 'SME@finsight.local', role: 'SME_OWNER' })).toBe(true);
    expect(isDemoUser({ email: 'analyst@bankpilot.local', role: 'BANK_ANALYST' })).toBe(true);
    expect(isDemoUser({ email: 'owner@bakery.com', role: 'SME_OWNER' })).toBe(false);
    expect(canViewTechnicalDiagnostics(null)).toBe(false);
    expect(canViewTechnicalDiagnostics(undefined)).toBe(false);
    expect(canViewTechnicalDiagnostics({ email: 'owner@bakery.com', role: 'SME_OWNER' })).toBe(false);
    expect(canViewTechnicalDiagnostics({ email: 'sme@finsight.local', role: 'SME_OWNER' })).toBe(true);
    expect(canViewTechnicalDiagnostics({ email: 'banker@bank.com', role: 'BANK_ANALYST' })).toBe(true);
  });

  it('hides technical ML diagnostics and shows plain-language outlook for real registered SME_OWNER', async () => {
    vi.stubGlobal('fetch', createFetchMock());

    render(
      <CashFlowForecastView
        sme={SAMPLE_SME}
        params={SAMPLE_PARAMS}
        user={{ email: 'owner@bakery.com', role: 'SME_OWNER' }}
      />,
    );

    expect(await screen.findAllByText(/Likely range \(80%\):/i)).toHaveLength(2);
    expect(screen.getByText('Cash-Flow Outlook')).toBeInTheDocument();
    expect(screen.getAllByText(/Conservative range \(95%\):/i)).toHaveLength(2);
    expect(screen.getByText('Conditional Forecast Notice')).toBeInTheDocument();
    expect(
      screen.getByText('Conditional mathematical estimates; outputs are not solvency proofs.'),
    ).toBeInTheDocument();

    const tablist = screen.getByRole('tablist', { name: /Cash Flow Sections/i });
    const chartTab = within(tablist).getByRole('tab', { name: 'Detailed Chart' });
    expect(chartTab).toBeInTheDocument();

    // Technical diagnostics must NOT be shown on Summary
    expect(screen.queryByLabelText(/Forecasting Model/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Version: CM2/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Ensemble Horizon Weights')).not.toBeInTheDocument();
    expect(screen.queryByText(/split_conformal_past_rolling_residuals/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/gbdt_direct/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Active Members/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Residual count/i)).not.toBeInTheDocument();

    // Detailed Chart tab also avoids conformal/residual jargon for real SME owners
    fireEvent.click(chartTab);
    expect(screen.getByText('Likely Range (80%)')).toBeInTheDocument();
    expect(screen.getByText('Conservative Range (95%)')).toBeInTheDocument();
    expect(screen.queryByText(/Conformal Band/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Residuals:/i)).not.toBeInTheDocument();
  });

  it('shows Demo / Technical Diagnostics badge, model selector, CM2 metadata, and ensemble weights for demo SME user', async () => {
    vi.stubGlobal('fetch', createFetchMock());

    render(
      <CashFlowForecastView
        sme={SAMPLE_SME}
        params={SAMPLE_PARAMS}
        user={{ email: 'sme@finsight.local', role: 'SME_OWNER' }}
      />,
    );

    expect(await screen.findByText('Version: CM2')).toBeInTheDocument();
    expect(screen.getByText('Demo / Technical Diagnostics')).toBeInTheDocument();
    expect(screen.getByLabelText(/Forecasting Model/i)).toBeInTheDocument();
    expect(screen.getByLabelText('Ensemble Horizon Weights')).toBeInTheDocument();
  });

  it('renders dynamic horizon label (1–327) and blocks out-of-range horizon (328) client-side without calling /forecast', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CashFlowForecastView
        sme={SAMPLE_SME}
        params={SAMPLE_PARAMS}
        user={{ email: 'owner@bakery.com', role: 'SME_OWNER' }}
      />,
    );

    // Wait for initial forecast (historyDays: 731) so dynamic label updates to 1–327
    const input = await screen.findByLabelText(/Horizons \(1–327 days · 7–90d recommended\)/i);
    expect(input).toBeInTheDocument();

    const forecastCallsBefore = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/forecast'),
    ).length;

    fireEvent.change(input, { target: { value: '328' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply Horizons/i }));

    const errorEl = await screen.findByText(/maximum reliable horizon for this model is 327 days/i);
    expect(errorEl).toHaveTextContent('731');
    expect(errorEl).toHaveTextContent('327');

    const forecastCallsAfter = fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/forecast'),
    ).length;
    expect(forecastCallsAfter).toBe(forecastCallsBefore);
  });

  it('blocks switching from drift_calendar (350d committed) to ensemble_ml on 731d history without calling /forecast', async () => {
    const fetchMock = createFetchMock();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <CashFlowForecastView
        sme={SAMPLE_SME}
        params={SAMPLE_PARAMS}
        user={{ email: 'sme@finsight.local', role: 'SME_OWNER' }}
      />,
    );

    const modelSelect = await screen.findByLabelText(/Forecasting Model/i);
    await screen.findByLabelText(/Horizons \(1–327 days · 7–90d recommended\)/i);

    fireEvent.change(modelSelect, { target: { value: 'drift_calendar' } });
    const horizonInput = await screen.findByLabelText(/Horizons \(1–365 days · 7–90d recommended\)/i);

    fireEvent.change(horizonInput, { target: { value: '350' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply Horizons/i }));

    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          String(url).includes('/forecast') &&
          String(url).includes('model=drift_calendar') &&
          String(url).includes('horizons=350'),
      ),
    ).toBe(true);

    // Switch back to ensemble_ml while 350 is still committed -> blocked client-side
    fireEvent.change(modelSelect, { target: { value: 'ensemble_ml' } });

    const errorEl = await screen.findByText(/maximum reliable horizon for this model is 327 days/i);
    expect(errorEl).toBeInTheDocument();
    expect(
      fetchMock.mock.calls.some(
        ([url]) =>
          String(url).includes('/forecast') &&
          String(url).includes('model=ensemble_ml') &&
          String(url).includes('horizons=350'),
      ),
    ).toBe(false);
  });
});
