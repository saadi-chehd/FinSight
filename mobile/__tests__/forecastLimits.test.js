import {
  DEMO_USER_EMAILS,
  MAX_HORIZON_CAP,
  canViewTechnicalDiagnostics,
  formatHorizonsLabel,
  getMaxSupportedHorizon,
  isDemoUser,
  minRequiredHistoryDays,
  validateHorizonsInput,
} from '../src/utils/forecastLimits';

describe('isDemoUser and canViewTechnicalDiagnostics', () => {
  test('isDemoUser matches known demo emails case-insensitively and rejects real accounts', () => {
    expect(DEMO_USER_EMAILS.has('sme@finsight.local')).toBe(true);
    expect(DEMO_USER_EMAILS.has('analyst@bankpilot.local')).toBe(true);

    expect(isDemoUser({ email: 'sme@finsight.local', role: 'SME_OWNER' })).toBe(true);
    expect(isDemoUser({ email: '  SME@FinSight.LOCAL ', role: 'SME_OWNER' })).toBe(true);
    expect(isDemoUser({ email: 'analyst@bankpilot.local', role: 'BANK_ANALYST' })).toBe(true);

    expect(isDemoUser({ email: 'founder@acme.com', role: 'SME_OWNER' })).toBe(false);
    expect(isDemoUser({ email: 'analyst@bank.com', role: 'BANK_ANALYST' })).toBe(false);
    expect(isDemoUser({})).toBe(false);
    expect(isDemoUser(null)).toBe(false);
    expect(isDemoUser(undefined)).toBe(false);
  });

  test('canViewTechnicalDiagnostics gates real SME owners while enabling demo and analyst views', () => {
    expect(canViewTechnicalDiagnostics({ email: 'founder@acme.com', role: 'SME_OWNER' })).toBe(false);
    expect(canViewTechnicalDiagnostics({ email: 'sme@finsight.local', role: 'SME_OWNER' })).toBe(true);
    expect(canViewTechnicalDiagnostics({ email: 'analyst@bankpilot.local', role: 'BANK_ANALYST' })).toBe(true);
    expect(canViewTechnicalDiagnostics({ email: 'real-analyst@bank.com', role: 'BANK_ANALYST' })).toBe(true);
    expect(canViewTechnicalDiagnostics(null)).toBe(false);
    expect(canViewTechnicalDiagnostics(undefined)).toBe(false);
  });
});

describe('minRequiredHistoryDays and getMaxSupportedHorizon', () => {
  test('returns null when historyDays is omitted, non-finite, or non-positive', () => {
    expect(getMaxSupportedHorizon('ensemble_ml', null)).toBeNull();
    expect(getMaxSupportedHorizon('ensemble_ml', undefined)).toBeNull();
    expect(getMaxSupportedHorizon('ensemble_ml', 0)).toBeNull();
    expect(getMaxSupportedHorizon('ensemble_ml', -10)).toBeNull();
    expect(getMaxSupportedHorizon('ensemble_ml', NaN)).toBeNull();
    expect(getMaxSupportedHorizon('ensemble_ml', '')).toBeNull();
  });

  test('computes exact ground-truth boundaries for ML models (gbdt_direct, invoice_aware_ml, ensemble_ml)', () => {
    const mlModels = ['gbdt_direct', 'invoice_aware_ml', 'ensemble_ml'];

    for (const model of mlModels) {
      expect(minRequiredHistoryDays(model, 1)).toBe(110);
      expect(minRequiredHistoryDays(model, 32)).toBe(141);
      expect(minRequiredHistoryDays(model, 33)).toBe(143);
      expect(minRequiredHistoryDays(model, 327)).toBe(731);
      expect(minRequiredHistoryDays(model, 328)).toBe(733);

      expect(getMaxSupportedHorizon(model, 109)).toBe(0);
      expect(getMaxSupportedHorizon(model, 110)).toBe(1);
      expect(getMaxSupportedHorizon(model, 141)).toBe(32);
      expect(getMaxSupportedHorizon(model, 142)).toBe(32);
      expect(getMaxSupportedHorizon(model, 143)).toBe(33);
      expect(getMaxSupportedHorizon(model, 731)).toBe(327);
      expect(getMaxSupportedHorizon(model, 732)).toBe(327);
      expect(getMaxSupportedHorizon(model, 733)).toBe(328);
      expect(getMaxSupportedHorizon(model, 900)).toBe(MAX_HORIZON_CAP);
    }
  });

  test('computes exact ground-truth boundaries for CM1 models (naive, drift_calendar, ridge_lag_calendar)', () => {
    expect(minRequiredHistoryDays('naive', 1)).toBe(21);
    expect(getMaxSupportedHorizon('naive', 20)).toBe(0);
    expect(getMaxSupportedHorizon('naive', 21)).toBe(1);
    expect(getMaxSupportedHorizon('naive', 385)).toBe(365);
    expect(getMaxSupportedHorizon('naive', 450)).toBe(MAX_HORIZON_CAP);

    for (const model of ['drift_calendar', 'ridge_lag_calendar']) {
      expect(minRequiredHistoryDays(model, 1)).toBe(80);
      expect(getMaxSupportedHorizon(model, 79)).toBe(0);
      expect(getMaxSupportedHorizon(model, 80)).toBe(1);
      expect(getMaxSupportedHorizon(model, 444)).toBe(365);
      expect(getMaxSupportedHorizon(model, 600)).toBe(MAX_HORIZON_CAP);
    }
  });
});

describe('formatHorizonsLabel and validateHorizonsInput', () => {
  test('formats guidance label before and after historyDays loads', () => {
    expect(formatHorizonsLabel({ model: 'ensemble_ml', historyDays: null })).toBe(
      'Horizons 1–365d · 7–90d recommended',
    );
    expect(formatHorizonsLabel({ model: 'ensemble_ml', historyDays: 731 })).toBe(
      'Horizons 1–327d · 7–90d recommended',
    );
    expect(formatHorizonsLabel({ model: 'ensemble_ml', historyDays: 90 })).toContain('110d+');
  });

  test('rejects horizons above supported maximum with friendly message containing days and maxSupported', () => {
    const res = validateHorizonsInput('328', { model: 'ensemble_ml', historyDays: 731 });
    expect(res.valid).toBe(false);
    expect(res.maxSupported).toBe(327);
    expect(res.error).toContain('731');
    expect(res.error).toContain('327');
    expect(res.error).toContain('7–90 days recommended');
  });

  test('accepts valid presets, normalizes spacing/order, and rejects malformed inputs', () => {
    expect(validateHorizonsInput('7,30', { model: 'ensemble_ml', historyDays: 731 })).toEqual({
      valid: true,
      horizons: [7, 30],
      normalized: '7,30',
      maxHorizon: 30,
      maxSupported: 327,
      error: null,
    });

    expect(validateHorizonsInput('30, 7, 14, 30', { model: 'ensemble_ml', historyDays: null })).toEqual({
      valid: true,
      horizons: [7, 14, 30],
      normalized: '7,14,30',
      maxHorizon: 30,
      maxSupported: null,
      error: null,
    });

    expect(validateHorizonsInput('366', { model: 'ensemble_ml', historyDays: null }).valid).toBe(false);
    expect(validateHorizonsInput('0,7', { model: 'ensemble_ml', historyDays: null }).valid).toBe(false);
    expect(validateHorizonsInput('abc', { model: 'ensemble_ml', historyDays: null }).valid).toBe(false);
    expect(validateHorizonsInput('', { model: 'ensemble_ml', historyDays: null }).valid).toBe(false);
  });
});
