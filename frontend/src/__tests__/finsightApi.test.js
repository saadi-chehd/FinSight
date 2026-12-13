import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ApiClientError,
  FORECAST_MODELS,
  chatBankPilotCopilot,
  clearAuthToken,
  createScenario,
  demoLogin,
  formatEnsembleWeightsSummary,
  getAuthToken,
  getCashFlow,
  getCurrentUser,
  getEnsembleWeightRows,
  getForecast,
  getFriendlyErrorMessage,
  getInvoiceSummary,
  loginUser,
  logoutUser,
  registerUser,
  setAuthToken,
  setOnUnauthorized,
  simulateScenario,
} from '../api/finsightApi';

function mockJsonResponse(body, { status = 200, statusText = 'OK' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: async () => (body === null ? '' : JSON.stringify(body)),
  };
}

describe('finsightApi endpoints and error handling', () => {
  afterEach(() => {
    clearAuthToken();
    setOnUnauthorized(null);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('calls getCashFlow with exact relative /api path and query params', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({ smeId: 1, days: [], warnings: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await getCashFlow(1, {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2024-01-31',
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      '/api/smes/1/cash-flow?openingDate=2024-01-01&openingAmount=5000.00&currency=USD&endDate=2024-01-31',
    );
    expect(init.method).toBe('GET');
    expect(init.headers.Accept).toBe('application/json');
  });

  it('calls getInvoiceSummary with exact relative /api path and asOfDate query param', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({ smeId: 2, buckets: [], invoices: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await getInvoiceSummary(2, { asOfDate: '2024-01-15' });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/smes/2/invoices/summary?asOfDate=2024-01-15');
    expect(init.method).toBe('GET');
  });

  it('calls createScenario with POST and JSON body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({ id: 5, name: 'Delay' }, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);

    const payload = {
      name: 'Delayed key receivable',
      kind: 'LATE_PAYMENT',
      inputs: [{ invoiceId: 10, delayDays: 14, amount: null, expectedDate: null }],
    };

    await createScenario(1, payload);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/smes/1/scenarios');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual(payload);
  });

  it('calls simulateScenario with POST and opening cash JSON body', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({ smeId: 1, days: [] }));
    vi.stubGlobal('fetch', fetchMock);

    const opening = {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2024-01-31',
    };

    await simulateScenario(1, 5, opening);

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/smes/1/scenarios/5/simulate');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual(opening);
  });

  it('calls getForecast with exact relative /api path and horizons/model query params', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({ smeId: 1, forecasts: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await getForecast(1, {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2024-12-31',
      horizons: '7,30',
      model: 'drift_calendar',
    });

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe(
      '/api/smes/1/forecast?openingDate=2024-01-01&openingAmount=5000.00&currency=USD&endDate=2024-12-31&horizons=7%2C30&model=drift_calendar',
    );
    expect(init.method).toBe('GET');
  });

  it('calls chatBankPilotCopilot with POST, Bearer token, and exact JSON contract', async () => {
    setAuthToken('jwt-copilot-1');
    const mockResponse = {
      smeId: 1,
      smeName: 'SYNTHETIC FS1-20261018-A Fictional Retail',
      currency: 'USD',
      reply: 'Review overdue receivables and minimum cash dates.',
      recommendedNextSteps: ['Inspect INV-101 ($1,200.00)'],
      citedEvidence: {
        openingDate: '2024-01-01',
        openingAmount: '5000.00',
        endDate: '2025-12-31',
        endingCash: '96934.82',
        minCash: '4140.34',
        minCashDate: '2024-01-29',
        liquidityWarningCount: 0,
        overdueReceivablesCount: 1,
        overdueReceivablesAmount: '1200.00',
        overduePayablesCount: 0,
        overduePayablesAmount: '0.00',
        statusMismatchCount: 0,
        topOverdueInvoices: [],
        forecastModel: 'ensemble_ml',
        forecast7d: '98172.44',
        forecast30d: '101404.40',
        forecast30dLower95: '94200.00',
      },
      engineMode: 'GEMINI_AI',
      advisoryNotice:
        'Advisory review copilot grounded in verified ledger evidence and conditional estimates. Human analysts retain full decision accountability.',
    };
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse(mockResponse));
    vi.stubGlobal('fetch', fetchMock);

    const payload = {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2025-12-31',
      messages: [{ role: 'user', content: 'What should I check next for this SME?' }],
    };

    const res = await chatBankPilotCopilot(1, payload);

    expect(res).toEqual(mockResponse);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/smes/1/bankpilot/chat');
    expect(init.method).toBe('POST');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.headers.Authorization).toBe('Bearer jwt-copilot-1');
    expect(JSON.parse(init.body)).toEqual({
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2025-12-31',
      model: 'ensemble_ml',
      messages: [{ role: 'user', content: 'What should I check next for this SME?' }],
    });
  });

  it.each([
    {
      status: 400,
      error: 'BAD_REQUEST',
      message: 'Invalid monetary amount',
      path: '/api/smes/1/cash-flow',
      friendlyMatch: /Invalid request parameters \(400\): Invalid monetary amount/,
    },
    {
      status: 404,
      error: 'NOT_FOUND',
      message: 'SME 99 not found',
      path: '/api/smes/99/cash-flow',
      friendlyMatch: /Resource not found \(404\): SME 99 not found/,
    },
    {
      status: 422,
      error: 'FORECAST_VALIDATION_ERROR',
      message: 'Insufficient history for requested horizon',
      path: '/api/smes/1/forecast',
      friendlyMatch: /Forecast validation rejected \(422\): Insufficient history/,
    },
    {
      status: 503,
      error: 'FORECAST_SERVICE_UNAVAILABLE',
      message: 'Connection refused',
      path: '/api/smes/1/forecast',
      friendlyMatch: /Forecasting service unavailable \(503\): Connection refused.*8000/,
    },
  ])(
    'parses HTTP $status ApiError envelope into ApiClientError and friendly message',
    async ({ status, error, message, path, friendlyMatch }) => {
      const fetchMock = vi.fn().mockResolvedValue(
        mockJsonResponse({ status, error, message, path }, { status }),
      );
      vi.stubGlobal('fetch', fetchMock);

      let caught = null;
      try {
        await getCashFlow(1, {
          openingDate: '2024-01-01',
          openingAmount: '5000.00',
          currency: 'USD',
          endDate: '2024-01-31',
        });
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(ApiClientError);
      expect(caught.status).toBe(status);
      expect(caught.error).toBe(error);
      expect(caught.message).toBe(message);
      expect(caught.path).toBe(path);
      expect(getFriendlyErrorMessage(caught)).toMatch(friendlyMatch);
    },
  );

  it('exports all 6 CM1 and CM2 FORECAST_MODELS with expected metadata', () => {
    expect(FORECAST_MODELS.map((m) => m.id)).toEqual([
      'ensemble_ml',
      'invoice_aware_ml',
      'gbdt_direct',
      'drift_calendar',
      'ridge_lag_calendar',
      'naive',
    ]);
    expect(FORECAST_MODELS.filter((m) => m.version === 'CM2')).toHaveLength(3);
    expect(FORECAST_MODELS.filter((m) => m.invoiceAware).map((m) => m.id)).toEqual([
      'ensemble_ml',
      'invoice_aware_ml',
    ]);
    expect(FORECAST_MODELS.filter((m) => m.ml).map((m) => m.id)).toEqual([
      'ensemble_ml',
      'invoice_aware_ml',
      'gbdt_direct',
    ]);
  });

  it('keeps drift_calendar as getForecast default model and formats ensemble weights', async () => {
    const fetchMock = vi.fn().mockResolvedValue(mockJsonResponse({ smeId: 1, forecasts: [] }));
    vi.stubGlobal('fetch', fetchMock);

    await getForecast(1, {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2024-12-31',
    });

    const [url] = fetchMock.mock.calls[0];
    expect(url).toContain('model=drift_calendar');

    const weights = {
      30: { drift_calendar: 0.25, invoice_aware_ml: 0.75 },
      7: { drift_calendar: 0.4, invoice_aware_ml: 0.6 },
    };
    const rows = getEnsembleWeightRows(weights);
    expect(rows.map((r) => r.horizon)).toEqual(['7', '30']);
    expect(rows[0].members[0].percentText).toBe('40.0%');
    expect(formatEnsembleWeightsSummary(weights)).toBe(
      '+7d: drift_calendar 40.0%, invoice_aware_ml 60.0% | +30d: drift_calendar 25.0%, invoice_aware_ml 75.0%',
    );
    expect(formatEnsembleWeightsSummary(null)).toBeNull();
  });

  it('stores and clears auth token safely, attaches Bearer header only when set, and clears on non-auth 401', async () => {
    expect(getAuthToken()).toBeNull();

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(mockJsonResponse({ smeId: 1, days: [], warnings: [] }))
      .mockResolvedValueOnce(mockJsonResponse({ smeId: 1, buckets: [], invoices: [] }))
      .mockResolvedValueOnce(
        mockJsonResponse(
          { status: 401, error: 'UNAUTHORIZED', message: 'Token expired', path: '/api/smes/1/cash-flow' },
          { status: 401 },
        ),
      )
      .mockResolvedValueOnce(
        mockJsonResponse(
          { status: 401, error: 'UNAUTHORIZED', message: 'Invalid credentials', path: '/api/auth/login' },
          { status: 401 },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    // Without token: Authorization header must NOT be sent
    await getCashFlow(1, {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2024-01-31',
    });
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();

    // With token: Authorization Bearer header is attached
    setAuthToken('jwt-abc-123');
    expect(getAuthToken()).toBe('jwt-abc-123');
    await getInvoiceSummary(1, { asOfDate: '2024-01-31' });
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer jwt-abc-123');

    // Non-/api/auth/ 401 clears token and invokes registered onUnauthorized handler
    const onUnauthorized = vi.fn();
    setOnUnauthorized(onUnauthorized);
    await expect(
      getCashFlow(1, {
        openingDate: '2024-01-01',
        openingAmount: '5000.00',
        currency: 'USD',
        endDate: '2024-01-31',
      }),
    ).rejects.toBeInstanceOf(ApiClientError);

    expect(getAuthToken()).toBeNull();
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledWith('session_expired');

    // /api/auth/ 401 must NOT invoke onUnauthorized handler and must NOT attach Bearer header
    setAuthToken('existing-token');
    await expect(loginUser({ email: 'a@b.com', password: 'wrongpassword' })).rejects.toBeInstanceOf(
      ApiClientError,
    );
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBeUndefined();
    expect(getAuthToken()).toBe('existing-token');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('calls auth endpoints (register, login, demo, me, logout) and formats 401/403/409 errors', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        mockJsonResponse(
          { token: 't1', expiresAt: '2026-01-01T00:00:00Z', user: { id: 1, role: 'SME_OWNER' } },
          { status: 201 },
        ),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({ token: 't2', expiresAt: '2026-01-01T00:00:00Z', user: { id: 1 } }),
      )
      .mockResolvedValueOnce(
        mockJsonResponse({ token: 't3', expiresAt: '2026-01-01T00:00:00Z', user: { id: 2, role: 'BANK_ANALYST' } }),
      )
      .mockResolvedValueOnce(mockJsonResponse({ user: { id: 2, role: 'BANK_ANALYST' } }))
      .mockResolvedValueOnce(mockJsonResponse(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    await registerUser({
      email: 'owner@sme.test',
      fullName: 'Owner Name',
      password: 'password123',
      role: 'SME_OWNER',
    });
    expect(fetchMock.mock.calls[0][0]).toBe('/api/auth/register');
    expect(fetchMock.mock.calls[0][1].method).toBe('POST');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      email: 'owner@sme.test',
      fullName: 'Owner Name',
      password: 'password123',
      role: 'SME_OWNER',
    });

    await loginUser({ email: 'owner@sme.test', password: 'password123' });
    expect(fetchMock.mock.calls[1][0]).toBe('/api/auth/login');
    expect(fetchMock.mock.calls[1][1].method).toBe('POST');

    await demoLogin('BANK_ANALYST');
    expect(fetchMock.mock.calls[2][0]).toBe('/api/auth/demo');
    expect(JSON.parse(fetchMock.mock.calls[2][1].body)).toEqual({ role: 'BANK_ANALYST' });

    setAuthToken('t3');
    await getCurrentUser();
    expect(fetchMock.mock.calls[3][0]).toBe('/api/auth/me');
    expect(fetchMock.mock.calls[3][1].headers.Authorization).toBe('Bearer t3');

    const logoutRes = await logoutUser();
    expect(logoutRes).toBeNull();
    expect(fetchMock.mock.calls[4][0]).toBe('/api/auth/logout');
    expect(fetchMock.mock.calls[4][1].method).toBe('POST');

    expect(
      getFriendlyErrorMessage(new ApiClientError({ status: 401, error: 'UNAUTHORIZED', message: 'Bad credentials' })),
    ).toMatch(/401.*Bad credentials/);
    expect(
      getFriendlyErrorMessage(new ApiClientError({ status: 403, error: 'FORBIDDEN', message: 'Restricted' })),
    ).toMatch(/403.*Restricted/);
    expect(
      getFriendlyErrorMessage(new ApiClientError({ status: 409, error: 'CONFLICT', message: 'Email in use' })),
    ).toMatch(/409.*Email in use/);
  });

  it('falls back to memory token storage when localStorage throws', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => {
        throw new Error('SecurityError');
      },
      setItem: () => {
        throw new Error('SecurityError');
      },
      removeItem: () => {
        throw new Error('SecurityError');
      },
    });

    setAuthToken('mem-token-1');
    expect(getAuthToken()).toBe('mem-token-1');
    clearAuthToken();
    expect(getAuthToken()).toBeNull();
  });
});
