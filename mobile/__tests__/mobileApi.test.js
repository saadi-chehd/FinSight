jest.mock('expo/virtual/env', () => ({ env: process.env }), { virtual: true });

jest.mock('expo-secure-store', () => {
  const store = new Map();
  return {
    getItemAsync: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
    setItemAsync: jest.fn(async (key, val) => {
      store.set(key, String(val));
    }),
    deleteItemAsync: jest.fn(async (key) => {
      store.delete(key);
    }),
    __clear: () => store.clear(),
    __has: (key) => store.has(key),
  };
}, { virtual: true });

jest.mock('@react-native-async-storage/async-storage', () => {
  const store = new Map();
  return {
    __esModule: true,
    default: {
      getItem: jest.fn(async (key) => (store.has(key) ? store.get(key) : null)),
      setItem: jest.fn(async (key, val) => {
        store.set(key, String(val));
      }),
      removeItem: jest.fn(async (key) => {
        store.delete(key);
      }),
      __clear: () => store.clear(),
      __setRaw: (key, val) => store.set(key, String(val)),
    },
  };
});

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    expoConfig: {
      hostUri: '192.168.1.42:8081',
    },
  },
}));

import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import {
  AUTH_TOKEN_KEY,
  ApiClientError,
  chatBankPilotCopilot,
  clearAuthToken,
  clearCustomApiBaseUrl,
  demoLogin,
  extractLanApiUrl,
  getApiBaseUrl,
  getAuthToken,
  getCashFlow,
  getCurrentUser,
  getFriendlyErrorMessage,
  hydrateApiConfig,
  loginUser,
  logoutUser,
  normalizeBaseUrl,
  resolveApiBaseUrl,
  setAuthToken,
  setCustomApiBaseUrl,
  setOnUnauthorized,
} from '../src/api/mobileApi';

function mockJsonResponse(body, { status = 200, statusText = 'OK' } = {}) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText,
    text: async () => (body === null ? '' : JSON.stringify(body)),
  };
}

describe('mobileApi URL resolution, auth headers, and error handling', () => {
  const originalFetch = global.fetch;

  beforeEach(async () => {
    jest.clearAllMocks();
    AsyncStorage.__clear();
    SecureStore.__clear();
    await clearAuthToken();
    await clearCustomApiBaseUrl();
    setOnUnauthorized(null);
  });

  afterAll(() => {
    global.fetch = originalFetch;
  });

  test('extractLanApiUrl extracts host from Expo hostUri', () => {
    expect(extractLanApiUrl('192.168.1.42:8081')).toBe('http://192.168.1.42:8080');
    expect(extractLanApiUrl('exp://10.0.0.15:19000')).toBe('http://10.0.0.15:8080');
    expect(extractLanApiUrl('localhost:8081')).toBe('http://localhost:8080');
    expect(extractLanApiUrl('')).toBeNull();
    expect(extractLanApiUrl(null)).toBeNull();
  });

  test('resolveApiBaseUrl respects priority: customUrl > envUrl > hostUri > fallbackUrl', () => {
    expect(
      resolveApiBaseUrl({
        customUrl: 'https://custom.example.com/',
        envUrl: 'http://env.example.com:8080',
        hostUri: '192.168.1.42:8081',
        fallbackUrl: 'http://127.0.0.1:8080',
      }),
    ).toBe('https://custom.example.com');

    expect(
      resolveApiBaseUrl({
        customUrl: '',
        envUrl: '10.0.2.2:8080/',
        hostUri: '192.168.1.42:8081',
        fallbackUrl: 'http://127.0.0.1:8080',
      }),
    ).toBe('http://10.0.2.2:8080');

    expect(
      resolveApiBaseUrl({
        customUrl: null,
        envUrl: null,
        hostUri: '192.168.1.42:8081',
        fallbackUrl: 'http://127.0.0.1:8080',
      }),
    ).toBe('http://192.168.1.42:8080');

    expect(
      resolveApiBaseUrl({
        customUrl: null,
        envUrl: null,
        hostUri: null,
        fallbackUrl: 'http://127.0.0.1:8080',
      }),
    ).toBe('http://127.0.0.1:8080');

    expect(normalizeBaseUrl('192.168.1.10:8080///')).toBe('http://192.168.1.10:8080');
  });

  test('setCustomApiBaseUrl updates active base URL and falls back to Expo hostUri when cleared', async () => {
    expect(getApiBaseUrl()).toBe('http://192.168.1.42:8080');
    await setCustomApiBaseUrl('http://10.0.0.99:9090/');
    expect(getApiBaseUrl()).toBe('http://10.0.0.99:9090');
    await clearCustomApiBaseUrl();
    expect(getApiBaseUrl()).toBe('http://192.168.1.42:8080');
  });

  test('attaches Bearer header on /api/smes/**, /api/auth/me, /api/auth/logout and omits on /api/auth/login & /api/auth/demo', async () => {
    await setAuthToken('jwt-mobile-123');
    global.fetch = jest.fn().mockResolvedValue(mockJsonResponse({ ok: true }));

    await getCashFlow(1, {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2025-12-31',
    });
    expect(global.fetch.mock.calls[0][0]).toContain('/api/smes/1/cash-flow?');
    expect(global.fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer jwt-mobile-123');

    await getCurrentUser();
    expect(global.fetch.mock.calls[1][0]).toMatch(/\/api\/auth\/me$/);
    expect(global.fetch.mock.calls[1][1].headers.Authorization).toBe('Bearer jwt-mobile-123');

    await logoutUser();
    expect(global.fetch.mock.calls[2][0]).toMatch(/\/api\/auth\/logout$/);
    expect(global.fetch.mock.calls[2][1].headers.Authorization).toBe('Bearer jwt-mobile-123');

    await loginUser({ email: 'owner@finsight.test', password: 'password123' });
    expect(global.fetch.mock.calls[3][0]).toMatch(/\/api\/auth\/login$/);
    expect(global.fetch.mock.calls[3][1].headers.Authorization).toBeUndefined();

    await demoLogin('BANK_ANALYST');
    expect(global.fetch.mock.calls[4][0]).toMatch(/\/api\/auth\/demo$/);
    expect(global.fetch.mock.calls[4][1].headers.Authorization).toBeUndefined();
  });

  test.each([
    {
      status: 400,
      error: 'BAD_REQUEST',
      message: 'Invalid monetary amount',
      path: '/api/smes/1/cash-flow',
      friendlyMatch: /Invalid request parameters \(400\): Invalid monetary amount/,
    },
    {
      status: 401,
      error: 'UNAUTHORIZED',
      message: 'Token expired',
      path: '/api/smes/1/cash-flow',
      friendlyMatch: /Authentication failed \(401\): Token expired/,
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
      message: 'Insufficient history',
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
    'throws ApiClientError for HTTP $status and formats friendly message',
    async ({ status, error, message, path, friendlyMatch }) => {
      global.fetch = jest
        .fn()
        .mockResolvedValue(mockJsonResponse({ status, error, message, path }, { status }));

      let caught = null;
      try {
        await getCashFlow(1, {
          openingDate: '2024-01-01',
          openingAmount: '5000.00',
          currency: 'USD',
          endDate: '2025-12-31',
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

  test('401 on /api/smes clears auth token and triggers onUnauthorized while /api/auth/login 401 does not', async () => {
    const onUnauthorized = jest.fn();
    setOnUnauthorized(onUnauthorized);
    await setAuthToken('jwt-active');

    global.fetch = jest.fn().mockResolvedValueOnce(
      mockJsonResponse(
        { status: 401, error: 'UNAUTHORIZED', message: 'Expired', path: '/api/smes/1/cash-flow' },
        { status: 401 },
      ),
    );

    await expect(
      getCashFlow(1, {
        openingDate: '2024-01-01',
        openingAmount: '5000.00',
        currency: 'USD',
        endDate: '2025-12-31',
      }),
    ).rejects.toBeInstanceOf(ApiClientError);

    expect(getAuthToken()).toBeNull();
    expect(SecureStore.deleteItemAsync).toHaveBeenCalledWith(AUTH_TOKEN_KEY);
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(AUTH_TOKEN_KEY);
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(onUnauthorized).toHaveBeenCalledWith('session_expired');

    await setAuthToken('jwt-keep-for-login-error');
    global.fetch = jest.fn().mockResolvedValueOnce(
      mockJsonResponse(
        { status: 401, error: 'UNAUTHORIZED', message: 'Invalid password', path: '/api/auth/login' },
        { status: 401 },
      ),
    );

    await expect(loginUser({ email: 'a@b.com', password: 'wrong' })).rejects.toBeInstanceOf(
      ApiClientError,
    );
    expect(getAuthToken()).toBe('jwt-keep-for-login-error');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);

    // 403 must NOT clear token or trigger onUnauthorized
    global.fetch = jest.fn().mockResolvedValueOnce(
      mockJsonResponse(
        { status: 403, error: 'FORBIDDEN', message: 'Access denied', path: '/api/smes/2/cash-flow' },
        { status: 403 },
      ),
    );
    await expect(
      getCashFlow(2, {
        openingDate: '2024-01-01',
        openingAmount: '5000.00',
        currency: 'USD',
        endDate: '2025-12-31',
      }),
    ).rejects.toBeInstanceOf(ApiClientError);
    expect(getAuthToken()).toBe('jwt-keep-for-login-error');
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  test('stores auth tokens in SecureStore, migrates legacy AsyncStorage token, and wipes both on clearAuthToken', async () => {
    await setAuthToken('secure-tok-1');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(AUTH_TOKEN_KEY, 'secure-tok-1');
    expect(AsyncStorage.setItem).not.toHaveBeenCalled();

    await clearAuthToken();
    expect(SecureStore.__has(AUTH_TOKEN_KEY)).toBe(false);
    expect(getAuthToken()).toBeNull();

    // Simulate legacy plaintext token in AsyncStorage -> migrated to SecureStore and deleted from AsyncStorage
    AsyncStorage.__setRaw(AUTH_TOKEN_KEY, 'legacy-async-tok');
    const hydrated = await hydrateApiConfig();
    expect(hydrated.token).toBe('legacy-async-tok');
    expect(SecureStore.setItemAsync).toHaveBeenCalledWith(AUTH_TOKEN_KEY, 'legacy-async-tok');
    expect(AsyncStorage.removeItem).toHaveBeenCalledWith(AUTH_TOKEN_KEY);
  });

  test('chatBankPilotCopilot calls POST /api/smes/1/bankpilot/chat with Bearer header and JSON body', async () => {
    await setAuthToken('jwt-copilot-test');
    const mockReply = {
      smeId: 1,
      smeName: 'SYNTHETIC FS1-20261018-A Fictional Retail',
      currency: 'USD',
      reply: 'Check overdue receivables first.',
      recommendedNextSteps: ['Review top overdue invoice'],
      citedEvidence: { endingCash: '96934.82' },
      engineMode: 'DETERMINISTIC_COPILOT',
      advisoryNotice:
        'Advisory review copilot grounded in verified ledger evidence and conditional estimates. Human analysts retain full decision accountability.',
    };
    global.fetch = jest.fn().mockResolvedValueOnce(mockJsonResponse(mockReply));

    const payload = {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2025-12-31',
      model: 'ensemble_ml',
      messages: [{ role: 'user', content: 'What should I check next for this SME?' }],
    };

    const result = await chatBankPilotCopilot(1, payload);

    expect(result).toEqual(mockReply);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toMatch(/\/api\/smes\/1\/bankpilot\/chat$/);
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer jwt-copilot-test');
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(init.body)).toEqual(payload);
  });
});
