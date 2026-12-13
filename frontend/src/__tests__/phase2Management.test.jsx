import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../App';
import { clearAuthToken, setAuthToken } from '../api/finsightApi';

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

describe('Phase 2 real SME creation, invoices, payments, aging, and transactions UI', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    cleanup();
    clearAuthToken();
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('shows empty workspace for new real SME owner, creates SME, creates invoice, and records payment', async () => {
    setAuthToken('real-owner-token');

    let smes = [];
    const invoices = [];
    const transactions = [];

    globalThis.fetch = vi.fn(async (url, init = {}) => {
      const path = String(url);
      const method = (init.method || 'GET').toUpperCase();

      if (path === '/api/auth/me') {
        return jsonResponse({
          user: {
            id: 501,
            email: 'owner@realbakery.local',
            fullName: 'Real Owner',
            role: 'SME_OWNER',
          },
        });
      }
      if (path === '/api/health' || path === '/api/health/database') {
        return jsonResponse({ status: 'UP' });
      }
      if (path === '/api/smes' && method === 'GET') {
        return jsonResponse(smes);
      }
      if (path === '/api/smes' && method === 'POST') {
        const body = JSON.parse(init.body);
        const created = {
          id: 77,
          name: body.name,
          currency: body.currency,
          createdAt: '2026-01-01T00:00:00Z',
          isSynthetic: false,
          archivedAt: null,
          openingCashDate: body.openingCashDate || null,
          openingCashAmount: body.openingCashAmount || null,
          openingCashUpdatedAt: null,
        };
        smes = [created];
        return jsonResponse(created, 201);
      }
      if (path.includes('/invoices/summary')) {
        const openInvoices = invoices.filter((i) => i.effectiveStatus !== 'CANCELLED');
        const outstanding = openInvoices.reduce(
          (acc, i) => acc + Number(i.outstanding || 0),
          0,
        );
        return jsonResponse({
          smeId: 77,
          currency: 'USD',
          asOfDate: '2026-01-31',
          buckets: [
            {
              direction: 'INFLOW',
              status: 'PARTIALLY_PAID',
              count: openInvoices.filter((i) => i.effectiveStatus === 'PARTIALLY_PAID').length,
              faceAmount: openInvoices.reduce((a, i) => a + Number(i.faceAmount), 0).toFixed(2),
              paidToDate: openInvoices.reduce((a, i) => a + Number(i.paidToDate), 0).toFixed(2),
              outstanding: outstanding.toFixed(2),
              overdueCount: 0,
              overdueOutstanding: '0.00',
            },
          ],
          invoices,
        });
      }
      if (path.includes('/aging')) {
        return jsonResponse({
          smeId: 77,
          currency: 'USD',
          asOfDate: '2026-01-31',
          receivables: {
            direction: 'INFLOW',
            openCount: invoices.length,
            totalOutstanding: invoices.reduce((a, i) => a + Number(i.outstanding), 0).toFixed(2),
            overdueCount: 0,
            overdueOutstanding: '0.00',
            buckets: [
              {
                bucket: 'NOT_YET_DUE',
                label: 'Not yet due',
                count: invoices.length,
                outstanding: invoices.reduce((a, i) => a + Number(i.outstanding), 0).toFixed(2),
              },
              { bucket: 'DAYS_1_30', label: '1-30 days overdue', count: 0, outstanding: '0.00' },
              { bucket: 'DAYS_31_60', label: '31-60 days overdue', count: 0, outstanding: '0.00' },
              { bucket: 'DAYS_61_90', label: '61-90 days overdue', count: 0, outstanding: '0.00' },
              { bucket: 'OVER_90', label: 'More than 90 days overdue', count: 0, outstanding: '0.00' },
            ],
          },
          payables: {
            direction: 'OUTFLOW',
            openCount: 0,
            totalOutstanding: '0.00',
            overdueCount: 0,
            overdueOutstanding: '0.00',
            buckets: [
              { bucket: 'NOT_YET_DUE', label: 'Not yet due', count: 0, outstanding: '0.00' },
              { bucket: 'DAYS_1_30', label: '1-30 days overdue', count: 0, outstanding: '0.00' },
              { bucket: 'DAYS_31_60', label: '31-60 days overdue', count: 0, outstanding: '0.00' },
              { bucket: 'DAYS_61_90', label: '61-90 days overdue', count: 0, outstanding: '0.00' },
              { bucket: 'OVER_90', label: 'More than 90 days overdue', count: 0, outstanding: '0.00' },
            ],
          },
        });
      }
      if (path.endsWith('/invoices') && method === 'POST') {
        const body = JSON.parse(init.body);
        invoices.push({
          id: 901,
          reference: body.reference,
          direction: body.direction,
          dueDate: body.dueDate,
          recordedStatus: 'UNPAID',
          effectiveStatus: 'UNPAID',
          statusMismatch: false,
          faceAmount: body.amount,
          paidToDate: '0.00',
          outstanding: body.amount,
          overpayment: '0.00',
          overdue: false,
        });
        return jsonResponse(invoices[0], 201);
      }
      if (path.endsWith('/payments') && method === 'POST') {
        const body = JSON.parse(init.body);
        invoices[0] = {
          ...invoices[0],
          recordedStatus: 'PARTIALLY_PAID',
          effectiveStatus: 'PARTIALLY_PAID',
          paidToDate: body.amount,
          outstanding: (Number(invoices[0].faceAmount) - Number(body.amount)).toFixed(2),
        };
        const tx = {
          id: 301,
          invoiceId: 901,
          bookedDate: body.bookedDate,
          currency: 'USD',
          direction: 'INFLOW',
          transactionType: 'CUSTOMER_RECEIPT',
          amount: body.amount,
          description: body.description || 'Invoice payment',
        };
        transactions.push(tx);
        return jsonResponse({ payment: tx, invoice: invoices[0] }, 201);
      }
      if (path.includes('/transactions')) {
        return jsonResponse({
          smeId: 77,
          currency: 'USD',
          from: null,
          to: null,
          transactions,
        });
      }
      return jsonResponse({});
    });

    render(<App />);

    // Real owner starts with empty workspace and creates first SME
    const createFirstBtn = await screen.findByRole('button', { name: /Create Your First SME/i });
    fireEvent.click(createFirstBtn);

    const smeDialog = screen.getByRole('dialog');
    fireEvent.change(within(smeDialog).getByLabelText(/Business Name/i), {
      target: { value: 'Horizon Bakery Co' },
    });
    fireEvent.change(within(smeDialog).getByLabelText(/Opening Date/i), {
      target: { value: '2026-01-01' },
    });
    fireEvent.change(within(smeDialog).getByLabelText(/^Opening Balance \(/i), {
      target: { value: '5000.00' },
    });
    fireEvent.click(within(smeDialog).getByRole('button', { name: 'Create SME' }));

    await waitFor(() => {
      expect(screen.getByDisplayValue('5000.00')).toBeTruthy();
    });
    expect(screen.queryByTestId('synthetic-provenance-banner')).toBeNull();

    // Navigate to Invoices & Ledger tab, load summary as of 2026-01-31, create invoice, and record partial payment
    fireEvent.click(screen.getByRole('tab', { name: /Invoices & Ledger/i }));

    fireEvent.change(screen.getByLabelText(/As-Of Date/i), { target: { value: '2026-01-31' } });
    fireEvent.click(screen.getByRole('button', { name: 'Load Summary' }));

    await screen.findByText(/AR \/ AP Aging Schedule/i);

    fireEvent.click(screen.getByRole('button', { name: /New Invoice/i }));
    const invDialog = screen.getByRole('dialog');
    fireEvent.change(within(invDialog).getByLabelText(/^Reference$/i), { target: { value: 'INV-REAL-01' } });
    fireEvent.change(within(invDialog).getByLabelText(/Issue Date/i), { target: { value: '2026-01-05' } });
    fireEvent.change(within(invDialog).getByLabelText(/Due Date/i), { target: { value: '2026-02-15' } });
    fireEvent.change(within(invDialog).getByLabelText(/Subtotal/i), { target: { value: '1000.00' } });
    fireEvent.click(within(invDialog).getByRole('button', { name: 'Create Invoice' }));

    await screen.findByText('INV-REAL-01');

    fireEvent.click(screen.getByRole('button', { name: 'Pay' }));
    const payDialog = screen.getByRole('dialog');
    fireEvent.change(within(payDialog).getByLabelText(/Payment Amount/i), { target: { value: '400.00' } });
    fireEvent.click(within(payDialog).getByRole('button', { name: 'Record Payment' }));

    const matches = await screen.findAllByText('$600.00');
    expect(matches.length).toBeGreaterThanOrEqual(1);
    const statuses = await screen.findAllByText('PARTIALLY_PAID');
    expect(statuses.length).toBeGreaterThanOrEqual(1);
  });
});
