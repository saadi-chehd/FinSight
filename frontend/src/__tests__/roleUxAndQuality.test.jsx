import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../App';
import { CashFlowForecastView } from '../components/CashFlowForecastView';
import { BankPilotView } from '../components/BankPilotView';
import { clearAuthToken, setAuthToken } from '../api/finsightApi';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => (status === 204 ? '' : JSON.stringify(body)),
  };
}

const REAL_SME = {
  id: 42,
  name: 'Cedar Valley Bakery LLC',
  currency: 'USD',
  createdAt: '2026-01-01T00:00:00Z',
  isSynthetic: false,
  archivedAt: null,
  openingCashDate: '2026-01-01',
  openingCashAmount: '5000.00',
  openingCashUpdatedAt: '2026-01-01T00:00:00Z',
};

describe('Role-Specific Navigation, Stale-State Prevention & Web UX Quality', () => {
  afterEach(() => {
    cleanup();
    clearAuthToken();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps SME_OWNER strictly FinSight-only with zero BankPilot UI or branding', async () => {
    setAuthToken('real-owner-jwt');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const path = String(url);
        if (path === '/api/auth/me') {
          return jsonResponse({
            user: {
              id: 10,
              email: 'owner@cedarbakery.com',
              fullName: 'Sam Owner',
              role: 'SME_OWNER',
            },
          });
        }
        if (path === '/api/health' || path === '/api/health/database') {
          return jsonResponse({ status: 'UP' });
        }
        if (path === '/api/smes') {
          return jsonResponse([REAL_SME]);
        }
        return jsonResponse({});
      }),
    );

    render(<App />);
    const smeSelect = await screen.findByLabelText(/Selected SME/i);
    await waitFor(() => expect(smeSelect.value).toBe('42'));

    const sidebar = screen.getByRole('complementary', { name: /Primary Navigation/i });
    expect(within(sidebar).getByText('FinSight SME')).toBeInTheDocument();
    expect(within(sidebar).getByText('SME Cash Flow')).toBeInTheDocument();
    expect(within(sidebar).getByRole('tab', { name: /Cash Flow & Forecast/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole('tab', { name: /Invoices & Ledger/i })).toBeInTheDocument();
    expect(within(sidebar).getByRole('tab', { name: /Scenario Simulator/i })).toBeInTheDocument();

    // Zero BankPilot references anywhere in authenticated SME_OWNER UI
    expect(document.body.textContent || '').not.toMatch(/BankPilot/i);
  });

  it('puts BankPilot Review at top of sidebar for BANK_ANALYST and labels Assigned SME Audit (Read-Only) with zero write buttons', async () => {
    setAuthToken('analyst-jwt');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const path = String(url);
        if (path === '/api/auth/me') {
          return jsonResponse({
            user: {
              id: 20,
              email: 'analyst@bank.org',
              fullName: 'Dana Analyst',
              role: 'BANK_ANALYST',
            },
          });
        }
        if (path === '/api/health' || path === '/api/health/database') {
          return jsonResponse({ status: 'UP' });
        }
        if (path === '/api/smes') {
          return jsonResponse([REAL_SME]);
        }
        if (path.includes('/invoices/summary')) {
          return jsonResponse({
            smeId: 42,
            currency: 'USD',
            asOfDate: '2026-01-31',
            buckets: [],
            invoices: [
              {
                id: 501,
                reference: 'INV-A1',
                direction: 'INFLOW',
                dueDate: '2026-02-10',
                recordedStatus: 'UNPAID',
                effectiveStatus: 'UNPAID',
                statusMismatch: false,
                overdue: false,
                faceAmount: '300.00',
                paidToDate: '0.00',
                outstanding: '300.00',
                overpayment: '0.00',
              },
            ],
          });
        }
        if (path.includes('/aging')) {
          return jsonResponse({
            smeId: 42,
            currency: 'USD',
            asOfDate: '2026-01-31',
            receivables: { buckets: [] },
            payables: { buckets: [] },
          });
        }
        if (path.includes('/transactions')) {
          return jsonResponse({
            smeId: 42,
            currency: 'USD',
            from: null,
            to: null,
            transactions: [
              {
                id: 701,
                bookedDate: '2026-01-10',
                direction: 'INFLOW',
                transactionType: 'CUSTOMER_RECEIPT',
                currency: 'USD',
                amount: '250.00',
                description: 'Sample receipt',
              },
            ],
          });
        }
        if (path.includes('/scenarios')) {
          return jsonResponse([]);
        }
        return jsonResponse({});
      }),
    );

    render(<App />);
    expect(await screen.findByText(/Human-Governed Financial Review Boundary/i)).toBeInTheDocument();

    // Verify BankPilot Review appears BEFORE Assigned SME Audit (Read-Only) in sidebar DOM order
    const sidebar = screen.getByRole('complementary', { name: /Primary Navigation/i });
    const bankpilotBtn = within(sidebar).getByRole('button', { name: /BankPilot Review/i });
    const auditSectionLabel = within(sidebar).getByText('Assigned SME Audit (Read-Only)');
    expect(
      Boolean(bankpilotBtn.compareDocumentPosition(auditSectionLabel) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);

    // Switch to Overview audit tab -> read-only labels present, zero write/create buttons
    fireEvent.click(within(sidebar).getByRole('tab', { name: /Cash Flow & Forecast/i }));
    expect(screen.getAllByText('Assigned SME Audit (Read-Only)').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Read-Only Audit')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /New SME/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Manage SME/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Save Audited Balance/i })).not.toBeInTheDocument();

    // Switch to Invoices & Ledger -> load summary & ledger, verify zero write buttons
    fireEvent.click(within(sidebar).getByRole('tab', { name: /Invoices & Ledger/i }));
    expect(screen.queryByRole('button', { name: /New Invoice/i })).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/As-Of Date/i), { target: { value: '2026-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load Summary' }));
    expect(await screen.findByText('INV-A1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Pay$/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Cancel$/i })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Transactions Ledger/i }));
    expect(screen.queryByRole('button', { name: /Record Transaction/i })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Load Ledger' }));
    expect(await screen.findByText('Sample receipt')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Void$/i })).not.toBeInTheDocument();

    // Switch to Scenarios -> zero create/delete buttons and read-only empty copy
    fireEvent.click(within(sidebar).getByRole('tab', { name: /Scenario Simulator/i }));
    expect(await screen.findByText(/Read-Only Scenario Access/i)).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: /Create New Scenario/i })).not.toBeInTheDocument();
    expect(
      screen.queryByText(/You can create and organize saved scenarios/i),
    ).not.toBeInTheDocument();

    // Clicking sidebar brand logo returns analyst to BankPilot Review
    fireEvent.click(within(sidebar).getByRole('button', { name: /BankPilot Home/i }));
    expect(await screen.findByText(/Human-Governed Financial Review Boundary/i)).toBeInTheDocument();
  });

  it('syncs committed opening balance after Manage SME update (no stale amount) and cleans up state on archive', async () => {
    setAuthToken('real-owner-jwt');
    let currentSme = { ...REAL_SME };
    const cashFlowRequests = [];

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init = {}) => {
        const path = String(url);
        const method = (init.method || 'GET').toUpperCase();

        if (path === '/api/auth/me') {
          return jsonResponse({
            user: {
              id: 10,
              email: 'owner@cedarbakery.com',
              fullName: 'Sam Owner',
              role: 'SME_OWNER',
            },
          });
        }
        if (path === '/api/health' || path === '/api/health/database') {
          return jsonResponse({ status: 'UP' });
        }
        if (path === '/api/smes' && method === 'GET') {
          return jsonResponse(currentSme ? [currentSme] : []);
        }
        if (path.includes('/opening-balance/audit')) {
          return jsonResponse([]);
        }
        if (path.endsWith('/opening-balance') && method === 'PUT') {
          const body = JSON.parse(init.body);
          currentSme = {
            ...currentSme,
            openingCashDate: body.openingDate,
            openingCashAmount: body.openingAmount,
          };
          return jsonResponse(currentSme);
        }
        if (path.endsWith('/archive') && method === 'POST') {
          const archived = { ...currentSme, archivedAt: '2026-02-01T00:00:00Z' };
          currentSme = null;
          return jsonResponse(archived);
        }
        if (path.includes('/cash-flow')) {
          cashFlowRequests.push(path);
          const qs = new URLSearchParams(path.split('?')[1] || '');
          const amt = qs.get('openingAmount') || '5000.00';
          return jsonResponse({
            smeId: 42,
            opening: { date: '2026-01-01', currency: 'USD', amount: amt },
            endDate: '2026-01-31',
            warningThreshold: '0.00',
            days: [
              {
                date: '2026-01-31',
                openingBalance: amt,
                inflow: '0.00',
                outflow: '0.00',
                netMovement: '0.00',
                closingBalance: amt,
              },
            ],
            warnings: [],
          });
        }
        if (path.includes('/transactions')) {
          return jsonResponse({ smeId: 42, transactions: [] });
        }
        if (path.includes('/forecast')) {
          return jsonResponse(
            { status: 422, error: 'INSUFFICIENT_HISTORY', message: 'Need more history' },
            422,
          );
        }
        return jsonResponse({});
      }),
    );

    render(<App />);
    const smeSelect = await screen.findByLabelText(/Selected SME/i);
    await waitFor(() => expect(smeSelect.value).toBe('42'));

    // Apply initial opening cash (5000.00)
    fireEvent.change(screen.getByLabelText(/End \/ Cutoff Date/i), {
      target: { value: '2026-01-31' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Apply Opening Cash/i }));
    await screen.findByLabelText('Closing Balance $5,000.00');

    // Open Manage SME and update audited opening balance to 7500.00
    fireEvent.click(screen.getByRole('button', { name: /Manage SME/i }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Opening Amount/i), {
      target: { value: '7500.00' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Save Audited Opening Balance/i }));

    expect(
      await within(dialog).findByText(/Audited opening balance saved \(\$7,500\.00/i),
    ).toBeInTheDocument();

    // CashFlowForecastView must re-fetch with 7500.00 (no stale 5000.00!)
    await waitFor(() => {
      expect(cashFlowRequests.some((u) => u.includes('openingAmount=7500.00'))).toBe(true);
    });
    expect(await screen.findByLabelText('Closing Balance $7,500.00')).toBeInTheDocument();

    // Archive SME -> transitions cleanly to empty onboarding without disabled control card
    fireEvent.click(within(dialog).getByRole('button', { name: /^Archive SME$/i }));
    fireEvent.click(within(dialog).getByRole('button', { name: /Confirm Archive/i }));

    expect(
      await screen.findByRole('button', { name: /Create Your First SME/i }),
    ).toBeInTheDocument();
    expect(screen.getByText(/Archived SME "Cedar Valley Bakery LLC"/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Selected SME/i)).not.toBeInTheDocument();
  });

  it('auto-loads invoice summary after creating invoice with blank As-Of Date, requires confirm for Cancel & Void, and shows success banners', async () => {
    setAuthToken('real-owner-jwt');
    let invoices = [];
    let transactions = [];
    let cancelCalls = 0;
    let voidCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url, init = {}) => {
        const path = String(url);
        const method = (init.method || 'GET').toUpperCase();

        if (path === '/api/auth/me') {
          return jsonResponse({
            user: {
              id: 10,
              email: 'owner@cedarbakery.com',
              fullName: 'Sam Owner',
              role: 'SME_OWNER',
            },
          });
        }
        if (path === '/api/health' || path === '/api/health/database') {
          return jsonResponse({ status: 'UP' });
        }
        if (path === '/api/smes') {
          return jsonResponse([REAL_SME]);
        }
        if (path.endsWith('/invoices') && method === 'POST') {
          const body = JSON.parse(init.body);
          const inv = {
            id: 901,
            reference: body.reference,
            direction: body.direction,
            dueDate: body.dueDate,
            recordedStatus: 'UNPAID',
            effectiveStatus: 'UNPAID',
            statusMismatch: false,
            overdue: false,
            faceAmount: body.amount,
            paidToDate: '0.00',
            outstanding: body.amount,
            overpayment: '0.00',
          };
          invoices = [inv];
          return jsonResponse(inv, 201);
        }
        if (path.endsWith('/cancel') && method === 'POST') {
          cancelCalls += 1;
          invoices = invoices.map((i) => ({
            ...i,
            recordedStatus: 'CANCELLED',
            effectiveStatus: 'CANCELLED',
            outstanding: '0.00',
          }));
          return jsonResponse(invoices[0]);
        }
        if (path.includes('/invoices/summary')) {
          return jsonResponse({
            smeId: 42,
            currency: 'USD',
            asOfDate: '2026-01-15',
            buckets: [],
            invoices,
          });
        }
        if (path.includes('/aging')) {
          return jsonResponse({
            smeId: 42,
            currency: 'USD',
            asOfDate: '2026-01-15',
            receivables: { buckets: [] },
            payables: { buckets: [] },
          });
        }
        if (path.endsWith('/transactions') && method === 'POST') {
          const body = JSON.parse(init.body);
          const tx = {
            id: 801,
            bookedDate: body.bookedDate,
            direction: body.direction,
            transactionType: body.transactionType,
            currency: body.currency,
            amount: body.amount,
            description: body.description,
            voidedAt: null,
          };
          transactions = [tx];
          return jsonResponse(tx, 201);
        }
        if (path.endsWith('/void') && method === 'POST') {
          voidCalls += 1;
          transactions = [];
          return jsonResponse({ id: 801, voidedAt: '2026-01-16T00:00:00Z' });
        }
        if (path.includes('/transactions')) {
          return jsonResponse({
            smeId: 42,
            currency: 'USD',
            from: null,
            to: null,
            transactions,
          });
        }
        return jsonResponse({});
      }),
    );

    render(<App />);
    await screen.findByLabelText(/Selected SME/i);

    // Go straight to Invoices & Ledger while As-Of Date is blank
    fireEvent.click(screen.getByRole('tab', { name: /Invoices & Ledger/i }));
    expect(screen.getByText(/Explicit As-Of Date Required/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /New Invoice/i }));
    const invDialog = screen.getByRole('dialog');
    fireEvent.change(within(invDialog).getByLabelText(/^Reference$/i), {
      target: { value: 'INV-AUTO-1' },
    });
    fireEvent.change(within(invDialog).getByLabelText(/Issue Date/i), {
      target: { value: '2026-01-15' },
    });
    fireEvent.change(within(invDialog).getByLabelText(/Due Date/i), {
      target: { value: '2026-02-15' },
    });
    fireEvent.change(within(invDialog).getByLabelText(/Subtotal/i), {
      target: { value: '1000.00' },
    });
    fireEvent.change(within(invDialog).getByLabelText(/Tax Amount/i), {
      target: { value: '100.00' },
    });

    // Exact BigInt live total preview
    expect(within(invDialog).getByText('$1,100.00')).toBeInTheDocument();

    fireEvent.click(within(invDialog).getByRole('button', { name: 'Create Invoice' }));

    // Automatically loads summary and displays created invoice + success alert
    expect(await screen.findByText('INV-AUTO-1')).toBeInTheDocument();
    expect(screen.getByText(/Invoice INV-AUTO-1 \(\$1,100\.00\) created\./i)).toBeInTheDocument();

    // Cancel requires confirmation step
    fireEvent.click(screen.getByRole('button', { name: /^Cancel$/i }));
    expect(cancelCalls).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: /Confirm Cancel/i }));
    await waitFor(() => expect(cancelCalls).toBe(1));
    expect(await screen.findByText(/Invoice INV-AUTO-1 cancelled\./i)).toBeInTheDocument();

    // Switch to Transactions Ledger, record a transaction, and void with confirmation
    fireEvent.click(screen.getByRole('tab', { name: /Transactions Ledger/i }));
    fireEvent.click(screen.getByRole('button', { name: /Record Transaction/i }));
    const txDialog = screen.getByRole('dialog');
    fireEvent.change(within(txDialog).getByLabelText(/Booked Date/i), {
      target: { value: '2026-01-15' },
    });
    fireEvent.change(within(txDialog).getByLabelText(/^Amount \(/i), {
      target: { value: '250.00' },
    });
    fireEvent.change(within(txDialog).getByLabelText(/Description/i), {
      target: { value: 'Walk-in sales' },
    });
    fireEvent.click(within(txDialog).getByRole('button', { name: 'Record Transaction' }));

    expect(await screen.findByText('Walk-in sales')).toBeInTheDocument();
    expect(screen.getByText(/Transaction recorded \(\$250\.00 on 2026-01-15\)\./i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /^Void$/i }));
    expect(voidCalls).toBe(0);
    fireEvent.click(screen.getByRole('button', { name: /Confirm Void/i }));
    await waitFor(() => expect(voidCalls).toBe(1));
    expect(
      await screen.findByText(/Transaction #801 voided and excluded from active cash-flow calculations\./i),
    ).toBeInTheDocument();
  });

  it('shows Invoices & Ledger quick action for real SMEs and surfaces transaction load errors instead of false empty states', async () => {
    const onNavigateTab = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        const path = String(url);
        if (path.includes('/cash-flow')) {
          return jsonResponse({
            smeId: 42,
            opening: { date: '2026-01-01', currency: 'USD', amount: '5000.00' },
            endDate: '2026-01-31',
            warningThreshold: '0.00',
            days: [
              {
                date: '2026-01-31',
                openingBalance: '5000.00',
                inflow: '0.00',
                outflow: '0.00',
                netMovement: '0.00',
                closingBalance: '5000.00',
              },
            ],
            warnings: [],
          });
        }
        if (path.includes('/transactions')) {
          return jsonResponse(
            { status: 500, error: 'INTERNAL_ERROR', message: 'Ledger query timed out' },
            500,
          );
        }
        if (path.includes('/forecast')) {
          return jsonResponse(
            { status: 422, error: 'INSUFFICIENT_HISTORY', message: 'Need more daily history' },
            422,
          );
        }
        return jsonResponse({});
      }),
    );

    render(
      <CashFlowForecastView
        sme={REAL_SME}
        params={{
          openingDate: '2026-01-01',
          openingAmount: '5000.00',
          currency: 'USD',
          endDate: '2026-01-31',
        }}
        user={{ email: 'owner@cedarbakery.com', role: 'SME_OWNER' }}
        onNavigateTab={onNavigateTab}
        fs1Preset={null}
      />,
    );

    const quickActions = await screen.findByRole('region', { name: 'Quick Actions' });
    expect(within(quickActions).queryByRole('button', { name: /FS1 Preset/i })).not.toBeInTheDocument();
    const invQuickBtn = within(quickActions).getByRole('button', { name: /Invoices & Ledger/i });
    fireEvent.click(invQuickBtn);
    expect(onNavigateTab).toHaveBeenCalledWith('invoices');

    expect(await screen.findByText(/Unable to load transaction outflows/i)).toBeInTheDocument();
    expect(screen.getByText(/Unable to load recent transactions/i)).toBeInTheDocument();
    expect(screen.queryByText(/No recorded transactions in this window/i)).not.toBeInTheDocument();
  });

  it('shows stale model hint in BankPilotView when switching models after analysis and avoids duplicate SME error alerts', async () => {
    const fetchMock = vi.fn(async (url) => {
      const path = String(url);
      if (path.includes('/cash-flow')) {
        return jsonResponse({
          smeId: 42,
          opening: { date: '2026-01-01', currency: 'USD', amount: '5000.00' },
          endDate: '2026-01-31',
          warningThreshold: '0.00',
          days: [{ date: '2026-01-31', closingBalance: '5100.00' }],
          warnings: [],
        });
      }
      if (path.includes('/invoices/summary')) {
        return jsonResponse({ smeId: 42, currency: 'USD', buckets: [], invoices: [] });
      }
      if (path.includes('/forecast')) {
        return jsonResponse({
          smeId: 42,
          currency: 'USD',
          historyDays: 365,
          model: { name: 'ensemble_ml', version: 'CM2', usesOpenInvoices: true, openInvoiceCount: 0 },
          forecasts: [
            {
              horizonDays: 7,
              targetDate: '2026-02-07',
              predictedClosingBalance: '5200.00',
              interval95: { lower: '4900.00', upper: '5500.00' },
            },
          ],
        });
      }
      return jsonResponse({});
    });
    vi.stubGlobal('fetch', fetchMock);

    const onRetrySmes = vi.fn();
    const { rerender } = render(
      <BankPilotView
        smes={[]}
        smesLoading={false}
        smesError={new Error('Registry unreachable')}
        onRetrySmes={onRetrySmes}
      />,
    );

    const retryBtn = screen.getByRole('button', { name: /^Retry$/i });
    fireEvent.click(retryBtn);
    expect(onRetrySmes).toHaveBeenCalledTimes(1);

    // Rerender with real SME and analyze
    rerender(<BankPilotView smes={[REAL_SME]} smesLoading={false} smesError={null} />);
    fireEvent.change(screen.getByLabelText(/Opening date for Cedar Valley Bakery LLC/i), {
      target: { value: '2026-01-01' },
    });
    fireEvent.change(screen.getByLabelText(/End date for Cedar Valley Bakery LLC/i), {
      target: { value: '2026-01-31' },
    });
    fireEvent.change(screen.getByLabelText(/Opening amount for Cedar Valley Bakery LLC/i), {
      target: { value: '5000.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^Analyze$/i }));

    await screen.findByText(/ensemble_ml \(CM2\)/i);

    // Change model selector -> stale forecast hint appears
    fireEvent.change(screen.getByLabelText(/Portfolio Forecast Model/i), {
      target: { value: 'drift_calendar' },
    });
    expect(screen.getByText(/Portfolio forecast model changed to/i)).toBeInTheDocument();

    // Open Dossier for real SME -> SyntheticProvenanceBanner must NOT appear
    fireEvent.click(screen.getByRole('button', { name: /Open Dossier/i }));
    const dossier = screen.getByRole('region', { name: /Human-Governed Review Dossier/i });
    expect(within(dossier).queryByTestId('synthetic-provenance-banner')).not.toBeInTheDocument();
  });
});
