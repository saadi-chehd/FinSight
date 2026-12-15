jest.mock('expo/virtual/env', () => ({ env: process.env }), { virtual: true });
jest.mock('expo-secure-store', () => ({
  getItemAsync: jest.fn(async () => null),
  setItemAsync: jest.fn(async () => {}),
  deleteItemAsync: jest.fn(async () => {}),
}), { virtual: true });
jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => {}),
    removeItem: jest.fn(async () => {}),
  },
}));
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { hostUri: '127.0.0.1:8081' } },
}));

import {
  clearAuthToken,
  createInvoice,
  createSme,
  createTransaction,
  getAgingReport,
  getFinancialSummary,
  getForecastReadiness,
  recordInvoicePayment,
  setAuthToken,
  updateOpeningBalance,
  voidTransaction,
} from '../src/api/mobileApi';
import { getFs1PresetForSme, isSyntheticSme } from '../src/utils/money';

describe('Phase 2 mobile API and real vs synthetic classification', () => {
  const originalFetch = global.fetch;

  beforeEach(async () => {
    global.fetch = jest.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => JSON.stringify({ ok: true }),
    }));
    await setAuthToken('mobile-test-token');
  });

  afterEach(async () => {
    await clearAuthToken();
    global.fetch = originalFetch;
    jest.clearAllMocks();
  });

  test('isSyntheticSme respects authoritative boolean isSynthetic over spoofed SME names', () => {
    const spoofedReal = { id: 10, name: 'SYNTHETIC FS1-20261018-A Spoof LLC', isSynthetic: false };
    const trueSynthetic = { id: 1, name: 'Demo Company', isSynthetic: true };

    expect(isSyntheticSme(spoofedReal)).toBe(false);
    expect(getFs1PresetForSme(spoofedReal)).toBeNull();
    expect(isSyntheticSme(trueSynthetic)).toBe(true);
  });

  test('createSme, updateOpeningBalance, createInvoice, recordInvoicePayment, transactions, aging, summary, and forecast readiness hit expected routes with bearer auth', async () => {
    await createSme({
      name: 'Cedar Mobile SME',
      currency: 'USD',
      openingCashDate: '2026-01-01',
      openingCashAmount: '1500.00',
    });
    await updateOpeningBalance(10, {
      openingDate: '2026-01-02',
      openingAmount: '2000.00',
      currency: 'USD',
      note: 'Bank statement',
    });
    await createInvoice(10, {
      reference: 'MOB-001',
      direction: 'INFLOW',
      issueDate: '2026-01-05',
      dueDate: '2026-01-25',
      currency: 'USD',
      subtotal: '500.00',
      taxAmount: '0.00',
      amount: '500.00',
    });
    await recordInvoicePayment(10, 42, {
      bookedDate: '2026-01-10',
      amount: '250.00',
      currency: 'USD',
      idempotencyKey: 'key-1',
    });
    await createTransaction(10, {
      bookedDate: '2026-01-12',
      direction: 'OUTFLOW',
      transactionType: 'PAYROLL',
      amount: '100.00',
      currency: 'USD',
    });
    await voidTransaction(10, 88, 'Duplicate entry');
    await getAgingReport(10, { asOfDate: '2026-01-31' });
    await getFinancialSummary(10, { asOfDate: '2026-01-31' });
    await getForecastReadiness(10, { endDate: '2026-01-31', horizons: '7,30', model: 'ensemble_ml' });

    const calls = global.fetch.mock.calls.map(([url, init]) => ({
      url: String(url),
      method: init.method,
      auth: init.headers.Authorization,
    }));

    expect(calls[0]).toEqual({
      url: 'http://127.0.0.1:8080/api/smes',
      method: 'POST',
      auth: 'Bearer mobile-test-token',
    });
    expect(calls[1].url).toBe('http://127.0.0.1:8080/api/smes/10/opening-balance');
    expect(calls[1].method).toBe('PUT');
    expect(calls[2].url).toBe('http://127.0.0.1:8080/api/smes/10/invoices');
    expect(calls[3].url).toBe('http://127.0.0.1:8080/api/smes/10/invoices/42/payments');
    expect(calls[4].url).toBe('http://127.0.0.1:8080/api/smes/10/transactions');
    expect(calls[5].url).toBe('http://127.0.0.1:8080/api/smes/10/transactions/88/void');
    expect(calls[6].url).toBe('http://127.0.0.1:8080/api/smes/10/aging?asOfDate=2026-01-31');
    expect(calls[7].url).toBe('http://127.0.0.1:8080/api/smes/10/summary?asOfDate=2026-01-31');
    expect(calls[8].url).toBe(
      'http://127.0.0.1:8080/api/smes/10/forecast/readiness?endDate=2026-01-31&horizons=7%2C30&model=ensemble_ml',
    );
  });
});
