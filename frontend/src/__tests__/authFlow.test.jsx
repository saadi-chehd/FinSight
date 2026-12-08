import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { App } from '../App';
import { clearAuthToken, getAuthToken } from '../api/finsightApi';

const SAMPLE_SMES = [
  {
    id: 1,
    name: 'SYNTHETIC FS1-20261018-A Alpha Services',
    currency: 'USD',
    createdAt: '2026-10-18T12:00:00Z',
  },
];

function createAuthFlowFetchMock() {
  return vi.fn(async (url, init = {}) => {
    const path = String(url);
    if (path === '/api/auth/demo') {
      const body = JSON.parse(init.body || '{}');
      if (body.role === 'BANK_ANALYST') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            JSON.stringify({
              token: 'demo-analyst-token',
              expiresAt: '2026-12-31T23:59:59Z',
              user: {
                id: 102,
                email: 'analyst-demo@finsight.local',
                fullName: 'Demo BankPilot Analyst',
                role: 'BANK_ANALYST',
              },
            }),
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          JSON.stringify({
            token: 'demo-owner-token',
            expiresAt: '2026-12-31T23:59:59Z',
            user: {
              id: 101,
              email: 'owner-demo@finsight.local',
              fullName: 'Demo SME Owner',
              role: 'SME_OWNER',
            },
          }),
      };
    }
    if (path === '/api/auth/register') {
      const body = JSON.parse(init.body || '{}');
      return {
        ok: true,
        status: 201,
        text: async () =>
          JSON.stringify({
            token: 'registered-token-1',
            expiresAt: '2026-12-31T23:59:59Z',
            user: {
              id: 201,
              email: body.email,
              fullName: body.fullName,
              role: body.role,
            },
          }),
      };
    }
    if (path === '/api/auth/logout') {
      return {
        ok: true,
        status: 204,
        text: async () => '',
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
                inflow: '100.00',
                outflow: '0.00',
                netMovement: '100.00',
                closingBalance: '5100.00',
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
        text: async () => JSON.stringify({ smeId: 1, transactions: [] }),
      };
    }
    if (path.includes('/invoices/summary')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ smeId: 1, currency: 'USD', buckets: [], invoices: [] }),
      };
    }
    if (path.includes('/forecast')) {
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ smeId: 1, forecasts: [], model: { name: 'ensemble_ml', version: 'CM2' } }),
      };
    }
    return {
      ok: true,
      status: 200,
      text: async () => JSON.stringify({}),
    };
  });
}

describe('Welcome & Authentication End-to-End Flows', () => {
  afterEach(() => {
    cleanup();
    clearAuthToken();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('navigates Welcome -> Sign In -> AuthPage -> Demo SME Owner -> FinSight -> Sign Out -> Welcome -> Demo BankPilot Analyst -> BankPilot', async () => {
    const fetchMock = createAuthFlowFetchMock();
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    // 1. Welcome page is shown when unauthenticated
    expect(screen.getByRole('heading', { name: /See cash gaps before they happen\./i })).toBeInTheDocument();
    expect(screen.getByText('-52.32%')).toBeInTheDocument();
    expect(screen.getByText('80% / 95%')).toBeInTheDocument();
    expect(screen.getByText('BigDecimal')).toBeInTheDocument();

    // 2. Click Sign In -> opens AuthPage
    fireEvent.click(screen.getByRole('button', { name: /^Sign In$/i }));
    expect(screen.getByRole('heading', { name: /Sign in to FinSight \+ BankPilot/i })).toBeInTheDocument();

    // 3. Click Demo as SME Owner -> enters FinSight workspace with user badge
    fireEvent.click(screen.getByRole('button', { name: /Demo as SME Owner/i }));

    const userPill = await screen.findByLabelText('Signed-in user');
    expect(within(userPill).getByText('Demo SME Owner')).toBeInTheDocument();
    expect(within(userPill).getByText('SME Owner')).toBeInTheDocument();
    expect(getAuthToken()).toBe('demo-owner-token');

    const smeSelect = await screen.findByLabelText(/Selected SME/i);
    await waitFor(() => expect(smeSelect.value).toBe('1'));
    expect(screen.getByRole('tab', { name: /Cash Flow & Forecast/i })).toBeInTheDocument();

    // 4. Sign Out -> returns to WelcomePage and clears token
    fireEvent.click(screen.getByRole('button', { name: /Sign Out/i }));
    expect(
      await screen.findByRole('heading', { name: /See cash gaps before they happen\./i }),
    ).toBeInTheDocument();
    expect(getAuthToken()).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => String(u) === '/api/auth/logout')).toBe(true);

    // 5. Welcome -> Sign In -> Demo as BankPilot Analyst -> enters BankPilot workspace
    fireEvent.click(screen.getByRole('button', { name: /Sign In to Platform/i }));
    fireEvent.click(screen.getByRole('button', { name: /Demo as BankPilot Analyst/i }));

    const analystPill = await screen.findByLabelText('Signed-in user');
    expect(within(analystPill).getByText('Demo BankPilot Analyst')).toBeInTheDocument();
    expect(within(analystPill).getByText('BankPilot Analyst')).toBeInTheDocument();
    expect(await screen.findByText(/Human-Governed Financial Review Boundary/i)).toBeInTheDocument();
  });

  it('validates Register fields client-side before submitting and creates an account on valid input', async () => {
    const fetchMock = createAuthFlowFetchMock();
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);

    // Open Register via Get Started
    fireEvent.click(screen.getByRole('button', { name: /^Get Started$/i }));
    expect(screen.getByRole('heading', { name: /Create your account/i })).toBeInTheDocument();

    // Submit empty form -> client validation blocks /api/auth/register
    fireEvent.click(screen.getByRole('button', { name: /^Create Account$/i }));
    expect(screen.getByText(/Full name is required\./i)).toBeInTheDocument();
    expect(screen.getByText(/Email address is required\./i)).toBeInTheDocument();
    expect(screen.getByText(/Password is required\./i)).toBeInTheDocument();

    // Invalid email + short password (< 8 chars)
    fireEvent.change(screen.getByLabelText(/Full Name/i), { target: { value: 'Jordan Taylor' } });
    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'not-an-email' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: /^Create Account$/i }));

    expect(screen.getByText(/Enter a valid email address\./i)).toBeInTheDocument();
    expect(screen.getByText(/Password must be at least 8 characters\./i)).toBeInTheDocument();
    expect(fetchMock.mock.calls.filter(([u]) => String(u) === '/api/auth/register')).toHaveLength(0);

    // Fix inputs, select BankPilot Analyst role, and submit
    fireEvent.change(screen.getByLabelText(/Email/i), { target: { value: 'jordan@bank.org' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'securepass99' } });
    fireEvent.click(screen.getByRole('radio', { name: /BankPilot Analyst/i }));
    fireEvent.click(screen.getByRole('button', { name: /^Create Account$/i }));

    const userPill = await screen.findByLabelText('Signed-in user');
    expect(within(userPill).getByText('Jordan Taylor')).toBeInTheDocument();
    expect(within(userPill).getByText('BankPilot Analyst')).toBeInTheDocument();
    expect(getAuthToken()).toBe('registered-token-1');
  });

  it('collapses top opening cash controls to a 1-line summary bar when active and expands on Edit', async () => {
    const fetchMock = createAuthFlowFetchMock();
    vi.stubGlobal('fetch', fetchMock);

    render(<App />);
    fireEvent.click(screen.getByRole('button', { name: /Try Interactive Demo/i }));

    const smeSelect = await screen.findByLabelText(/Selected SME/i);
    await waitFor(() => expect(smeSelect.value).toBe('1'));

    fireEvent.click(screen.getByRole('button', { name: /Load FS1 Synthetic Preset/i }));

    expect(await screen.findByText(/Opening 5000\.00 USD · 2024-01-01 → 2025-12-31/i)).toBeInTheDocument();
    const editBtn = screen.getByRole('button', { name: /^Edit$/i });
    fireEvent.click(editBtn);

    const amountInput = screen.getByLabelText(/Opening Balance/i);
    expect(amountInput).toBeVisible();
    fireEvent.change(amountInput, { target: { value: '6500.00' } });
    fireEvent.click(screen.getByRole('button', { name: /Apply Opening Cash/i }));

    expect(await screen.findByText(/Opening 6500\.00 USD · 2024-01-01 → 2025-12-31/i)).toBeInTheDocument();
  });
});
