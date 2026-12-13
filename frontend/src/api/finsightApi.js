export const FORECAST_MODELS = [
  {
    id: 'ensemble_ml',
    label: 'Weighted Ensemble ML (CM2 — Invoice-Aware)',
    shortLabel: 'Ensemble ML (CM2)',
    version: 'CM2',
    invoiceAware: true,
    ml: true,
  },
  {
    id: 'invoice_aware_ml',
    label: 'Invoice-Aware GBDT + Ridge (CM2)',
    shortLabel: 'Invoice-Aware ML (CM2)',
    version: 'CM2',
    invoiceAware: true,
    ml: true,
  },
  {
    id: 'gbdt_direct',
    label: 'Gradient Boosting Direct (CM2)',
    shortLabel: 'GBDT Direct (CM2)',
    version: 'CM2',
    invoiceAware: false,
    ml: true,
  },
  {
    id: 'drift_calendar',
    label: 'Drift + Calendar (CM1)',
    shortLabel: 'Drift + Calendar (CM1)',
    version: 'CM1',
    invoiceAware: false,
    ml: false,
  },
  {
    id: 'ridge_lag_calendar',
    label: 'Ridge Lag + Calendar (CM1)',
    shortLabel: 'Ridge + Calendar (CM1)',
    version: 'CM1',
    invoiceAware: false,
    ml: false,
  },
  {
    id: 'naive',
    label: 'Naïve Persistence',
    shortLabel: 'Naïve',
    version: 'CM1',
    invoiceAware: false,
    ml: false,
  },
];

/**
 * Normalizes per-horizon ensemble weights into sorted rows with formatted percentages.
 */
export function getEnsembleWeightRows(ensembleWeights) {
  if (!ensembleWeights || typeof ensembleWeights !== 'object') {
    return [];
  }
  return Object.entries(ensembleWeights)
    .sort(([hA], [hB]) => Number(hA) - Number(hB))
    .map(([horizon, weights]) => {
      const members = Object.entries(weights || {})
        .filter(([, value]) => typeof value === 'number' && Number.isFinite(value))
        .map(([member, value]) => ({
          member,
          weight: value,
          percentText: `${(value * 100).toFixed(1)}%`,
        }));
      return { horizon: String(horizon), members };
    })
    .filter((row) => row.members.length > 0);
}

/**
 * Formats per-horizon ensemble weights into a single compact text summary.
 */
export function formatEnsembleWeightsSummary(ensembleWeights) {
  const rows = getEnsembleWeightRows(ensembleWeights);
  if (rows.length === 0) return null;
  return rows
    .map(
      (row) =>
        `+${row.horizon}d: ${row.members.map((m) => `${m.member} ${m.percentText}`).join(', ')}`,
    )
    .join(' | ');
}

export const CASH_FLOW_DISCLAIMER =
  'Conditional arithmetic roll-forward based strictly on the caller-supplied opening balance and recorded ledger movements. Does not invent receipts, mutate ledger records, or constitute a solvency proof.';

export const BANKPILOT_GOVERNANCE_STATEMENT =
  'Human-Governed Review Boundary: BankPilot surfaces audited cash-flow indicators, invoice aging, and conditional forecasts for human analyst review only. It never computes an automated credit score, default probability, risk grade, or lending approval.';

export const BANKPILOT_COPILOT_ADVISORY_NOTICE =
  'Advisory review copilot grounded in verified ledger evidence and conditional estimates. Human analysts retain full decision accountability.';

const AUTH_TOKEN_KEY = 'finsight_auth_token';
let memoryAuthToken = null;
let onUnauthorizedHandler = null;

/**
 * Reads the persisted auth token with a memory fallback when localStorage is unavailable.
 */
export function getAuthToken() {
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      return globalThis.localStorage.getItem(AUTH_TOKEN_KEY) || null;
    }
  } catch {
    // Fall back to in-memory token when storage access throws (e.g. private browsing).
  }
  return memoryAuthToken;
}

/**
 * Persists the auth token in localStorage and mirrors it to memory fallback.
 */
export function setAuthToken(token) {
  const normalized = token ? String(token) : null;
  memoryAuthToken = normalized;
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      if (normalized) {
        globalThis.localStorage.setItem(AUTH_TOKEN_KEY, normalized);
      } else {
        globalThis.localStorage.removeItem(AUTH_TOKEN_KEY);
      }
    }
  } catch {
    // Memory fallback already holds the token.
  }
  return normalized;
}

/**
 * Clears the stored auth token from localStorage and memory fallback.
 */
export function clearAuthToken() {
  memoryAuthToken = null;
  try {
    if (typeof globalThis !== 'undefined' && globalThis.localStorage) {
      globalThis.localStorage.removeItem(AUTH_TOKEN_KEY);
    }
  } catch {
    // Memory fallback already cleared.
  }
}

/**
 * Registers a callback invoked when a non-auth API request returns HTTP 401.
 */
export function setOnUnauthorized(handler) {
  onUnauthorizedHandler = typeof handler === 'function' ? handler : null;
}

export class ApiClientError extends Error {
  constructor({ status, error, message, path, cause }) {
    super(message || `Request failed (${status})`);
    this.name = 'ApiClientError';
    this.status = status;
    this.error = error || 'REQUEST_FAILED';
    this.path = path || '';
    if (cause) this.cause = cause;
  }
}

export function getFriendlyErrorMessage(err) {
  if (!err) return 'An unexpected error occurred.';
  if (err instanceof ApiClientError) {
    if (err.status === 503) {
      if (err.error === 'FORECAST_SERVICE_UNAVAILABLE') {
        return `Forecasting service unavailable (503): ${err.message}. Ensure the Python forecasting service is running on port 8000.`;
      }
      return `Service unavailable (503): ${err.message}. Verify backend and PostgreSQL are running.`;
    }
    if (err.status === 422) {
      return `Forecast validation rejected (422): ${err.message}`;
    }
    if (err.status === 401) {
      return `Authentication failed (401): ${err.message}`;
    }
    if (err.status === 403) {
      return `Access denied (403): ${err.message}`;
    }
    if (err.status === 429) {
      return `Rate limit exceeded (429): ${err.message}`;
    }
    if (err.status === 409) {
      return `Conflict (409): ${err.message}`;
    }
    if (err.status === 404) {
      return `Resource not found (404): ${err.message}`;
    }
    if (err.status === 400) {
      return `Invalid request parameters (400): ${err.message}`;
    }
    return `${err.error} (${err.status}): ${err.message}`;
  }
  return err.message || 'Network request failed. Check that the backend and Vite proxy are running.';
}

export function shouldAttachAuthHeader(path) {
  const p = String(path ?? '');
  return p.startsWith('/api/smes') || p === '/api/auth/me' || p === '/api/auth/logout';
}

async function requestJson(path, { method = 'GET', body, signal } = {}) {
  const headers = { Accept: 'application/json' };
  const token = getAuthToken();
  if (token && shouldAttachAuthHeader(path)) {
    headers.Authorization = `Bearer ${token}`;
  }
  const init = { method, headers, signal };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (networkErr) {
    if (networkErr?.name === 'AbortError') {
      throw networkErr;
    }
    throw new ApiClientError({
      status: 0,
      error: 'NETWORK_ERROR',
      message: 'Unable to reach /api proxy. Check that backend and Vite dev server are running.',
      path,
      cause: networkErr,
    });
  }

  if (response.status === 204) {
    return null;
  }

  let payload = null;
  const text = await response.text();
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const resolvedStatus = payload?.status ?? response.status;
    if ((response.status === 401 || resolvedStatus === 401) && !String(path).startsWith('/api/auth/')) {
      clearAuthToken();
      if (typeof onUnauthorizedHandler === 'function') {
        onUnauthorizedHandler('session_expired');
      }
    }
    throw new ApiClientError({
      status: resolvedStatus,
      error: payload?.error ?? `HTTP_${response.status}`,
      message: payload?.message ?? response.statusText ?? 'Request failed',
      path: payload?.path ?? path,
    });
  }

  return payload;
}

export function registerUser({ email, fullName, password, role }, signal) {
  return requestJson('/api/auth/register', {
    method: 'POST',
    body: { email, fullName, password, role },
    signal,
  });
}

export function loginUser({ email, password }, signal) {
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: { email, password },
    signal,
  });
}

export function demoLogin(role = 'SME_OWNER', signal) {
  return requestJson('/api/auth/demo', {
    method: 'POST',
    body: { role },
    signal,
  });
}

export function getCurrentUser(signal) {
  return requestJson('/api/auth/me', { signal });
}

export function logoutUser(signal) {
  return requestJson('/api/auth/logout', {
    method: 'POST',
    signal,
  });
}

export function getBackendHealth(signal) {
  return requestJson('/api/health', { signal });
}

export function getDatabaseHealth(signal) {
  return requestJson('/api/health/database', { signal });
}

export function listSmes({ includeArchived = false } = {}, signal) {
  if (arguments.length === 1 && arguments[0] instanceof AbortSignal) {
    return requestJson('/api/smes', { signal: arguments[0] });
  }
  const qs = new URLSearchParams();
  if (includeArchived) qs.set('includeArchived', 'true');
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/smes${suffix}`, { signal });
}

export function createSme(
  { name, currency, openingCashDate, openingCashAmount, openingBalanceNote },
  signal,
) {
  const body = { name, currency };
  if (openingCashDate && openingCashAmount) {
    body.openingCashDate = openingCashDate;
    body.openingCashAmount = openingCashAmount;
    if (openingBalanceNote) body.openingBalanceNote = openingBalanceNote;
  }
  return requestJson('/api/smes', { method: 'POST', body, signal });
}

export function getSme(smeId, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}`, { signal });
}

export function updateSme(smeId, { name, currency }, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}`, {
    method: 'PATCH',
    body: { name, currency },
    signal,
  });
}

export function archiveSme(smeId, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/archive`, {
    method: 'POST',
    signal,
  });
}

export function updateOpeningBalance(smeId, { openingDate, openingAmount, currency, note }, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/opening-balance`, {
    method: 'PUT',
    body: { openingDate, openingAmount, currency, note },
    signal,
  });
}

export function getOpeningBalanceAudit(smeId, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/opening-balance/audit`, { signal });
}

export function listInvoices(
  smeId,
  { direction, status, overdueOnly = false, asOfDate, search, page = 0, size = 25 } = {},
  signal,
) {
  const qs = new URLSearchParams({ page: String(page), size: String(size) });
  if (direction && direction !== 'ALL') qs.set('direction', direction);
  if (status && status !== 'ALL') qs.set('status', status);
  if (overdueOnly) qs.set('overdueOnly', 'true');
  if (asOfDate) qs.set('asOfDate', asOfDate);
  if (search) qs.set('search', search);
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/invoices?${qs.toString()}`, { signal });
}

export function createInvoice(
  smeId,
  { reference, direction, counterparty, issueDate, dueDate, currency, subtotal, taxAmount, amount, notes },
  signal,
) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/invoices`, {
    method: 'POST',
    body: {
      reference,
      direction,
      counterparty,
      issueDate,
      dueDate,
      currency,
      subtotal,
      taxAmount,
      amount,
      notes,
    },
    signal,
  });
}

export function getInvoice(smeId, invoiceId, { asOfDate } = {}, signal) {
  const qs = new URLSearchParams();
  if (asOfDate) qs.set('asOfDate', asOfDate);
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(
    `/api/smes/${encodeURIComponent(smeId)}/invoices/${encodeURIComponent(invoiceId)}${suffix}`,
    { signal },
  );
}

export function updateInvoice(smeId, invoiceId, payload, signal) {
  return requestJson(
    `/api/smes/${encodeURIComponent(smeId)}/invoices/${encodeURIComponent(invoiceId)}`,
    { method: 'PATCH', body: payload, signal },
  );
}

export function cancelInvoice(smeId, invoiceId, signal) {
  return requestJson(
    `/api/smes/${encodeURIComponent(smeId)}/invoices/${encodeURIComponent(invoiceId)}/cancel`,
    { method: 'POST', signal },
  );
}

export function recordInvoicePayment(
  smeId,
  invoiceId,
  { bookedDate, amount, currency, description, idempotencyKey },
  signal,
) {
  return requestJson(
    `/api/smes/${encodeURIComponent(smeId)}/invoices/${encodeURIComponent(invoiceId)}/payments`,
    {
      method: 'POST',
      body: { bookedDate, amount, currency, description, idempotencyKey },
      signal,
    },
  );
}

export function createTransaction(
  smeId,
  { bookedDate, direction, transactionType, amount, currency, description, idempotencyKey },
  signal,
) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/transactions`, {
    method: 'POST',
    body: { bookedDate, direction, transactionType, amount, currency, description, idempotencyKey },
    signal,
  });
}

export function updateTransaction(smeId, transactionId, payload, signal) {
  return requestJson(
    `/api/smes/${encodeURIComponent(smeId)}/transactions/${encodeURIComponent(transactionId)}`,
    { method: 'PATCH', body: payload, signal },
  );
}

export function voidTransaction(smeId, transactionId, reason, signal) {
  return requestJson(
    `/api/smes/${encodeURIComponent(smeId)}/transactions/${encodeURIComponent(transactionId)}/void`,
    { method: 'POST', body: reason ? { reason } : {}, signal },
  );
}

export function getAgingReport(smeId, { asOfDate }, signal) {
  const qs = new URLSearchParams({ asOfDate });
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/aging?${qs.toString()}`, { signal });
}

export function getFinancialSummary(
  smeId,
  { asOfDate, openingDate, openingAmount, currency },
  signal,
) {
  const qs = new URLSearchParams({ asOfDate });
  if (openingDate && openingAmount !== undefined && openingAmount !== '' && currency) {
    qs.set('openingDate', openingDate);
    qs.set('openingAmount', openingAmount);
    qs.set('currency', currency);
  }
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/summary?${qs.toString()}`, { signal });
}

export function getForecastReadiness(
  smeId,
  { endDate, openingDate, horizons = '7,30', model = 'ensemble_ml' },
  signal,
) {
  const qs = new URLSearchParams({ endDate });
  if (openingDate) qs.set('openingDate', openingDate);
  if (horizons) qs.set('horizons', horizons);
  if (model) qs.set('model', model);
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/forecast/readiness?${qs.toString()}`, {
    signal,
  });
}

export function getCashFlow(smeId, { openingDate, openingAmount, currency, endDate }, signal) {
  const qs = new URLSearchParams({ openingDate, openingAmount, currency, endDate });
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/cash-flow?${qs.toString()}`, { signal });
}

export function getInvoiceSummary(smeId, { asOfDate }, signal) {
  const qs = new URLSearchParams({ asOfDate });
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/invoices/summary?${qs.toString()}`, { signal });
}

export function getTransactions(
  smeId,
  { from, to, direction, transactionType, includeVoided = false, page, size } = {},
  signal,
) {
  const qs = new URLSearchParams();
  if (from) qs.set('from', from);
  if (to) qs.set('to', to);
  if (direction && direction !== 'ALL') qs.set('direction', direction);
  if (transactionType && transactionType !== 'ALL') qs.set('transactionType', transactionType);
  if (includeVoided) qs.set('includeVoided', 'true');
  if (page !== undefined && size !== undefined) {
    qs.set('page', String(page));
    qs.set('size', String(size));
  }
  const suffix = qs.toString() ? `?${qs.toString()}` : '';
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/transactions${suffix}`, { signal });
}

export function listScenarios(smeId, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/scenarios`, { signal });
}

export function createScenario(smeId, { name, kind, inputs }, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/scenarios`, {
    method: 'POST',
    body: { name, kind, inputs },
    signal,
  });
}

export function deleteScenario(smeId, scenarioId, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/scenarios/${encodeURIComponent(scenarioId)}`, {
    method: 'DELETE',
    signal,
  });
}

export function simulateScenario(smeId, scenarioId, { openingDate, openingAmount, currency, endDate }, signal) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/scenarios/${encodeURIComponent(scenarioId)}/simulate`, {
    method: 'POST',
    body: { openingDate, openingAmount, currency, endDate },
    signal,
  });
}

export function getForecast(
  smeId,
  { openingDate, openingAmount, currency, endDate, horizons = '7,30', model = 'drift_calendar' },
  signal,
) {
  const qs = new URLSearchParams({ openingDate, openingAmount, currency, endDate });
  if (horizons) qs.set('horizons', horizons);
  if (model) qs.set('model', model);
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/forecast?${qs.toString()}`, { signal });
}

export function chatBankPilotCopilot(
  smeId,
  { openingDate, openingAmount, currency, endDate, model = 'ensemble_ml', messages },
  signal,
) {
  return requestJson(`/api/smes/${encodeURIComponent(smeId)}/bankpilot/chat`, {
    method: 'POST',
    body: { openingDate, openingAmount, currency, endDate, model, messages },
    signal,
  });
}
