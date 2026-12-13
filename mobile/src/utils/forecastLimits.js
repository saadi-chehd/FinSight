export const MAX_HORIZON_CAP = 365;
export const MIN_RESIDUAL_COUNT = 20;

export const CM1_MIN_FIT_DAYS = {
  naive: 1,
  drift_calendar: 60,
  ridge_lag_calendar: 60,
};

export const ML_MIN_LAG = 28;
export const ML_MIN_TRAIN_PAIRS = 30;
export const ML_BASE_MIN_FIT_DAYS = 90;

export const DEMO_USER_EMAILS = new Set(['sme@finsight.local', 'analyst@bankpilot.local']);

export function isDemoUser(user) {
  return Boolean(user?.email && DEMO_USER_EMAILS.has(String(user.email).trim().toLowerCase()));
}

export function canViewTechnicalDiagnostics(user) {
  return Boolean(user && (user.role === 'BANK_ANALYST' || isDemoUser(user)));
}

/**
 * Minimum daily history length required by forecasting/experiments/cash_flow_models.py
 * and cash_flow_ml.py for the given model and maximum horizon.
 */
export function minRequiredHistoryDays(model, maxHorizon) {
  const numeric = Number(maxHorizon);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }
  const h = Math.floor(numeric);
  if (h <= 0) return null;

  const m = model || 'ensemble_ml';
  if (m === 'naive') {
    return h + MIN_RESIDUAL_COUNT;
  }
  if (m === 'drift_calendar' || m === 'ridge_lag_calendar') {
    return h + CM1_MIN_FIT_DAYS[m] + MIN_RESIDUAL_COUNT - 1;
  }
  // ML models: gbdt_direct, invoice_aware_ml, ensemble_ml
  return (
    Math.max(ML_BASE_MIN_FIT_DAYS, ML_MIN_LAG + ML_MIN_TRAIN_PAIRS + h) +
    h +
    (MIN_RESIDUAL_COUNT - 1)
  );
}

/**
 * Maximum supported forecast horizon (days) given model and available daily history,
 * clamped to [0, MAX_HORIZON_CAP]. Returns null when historyDays is unknown/non-positive.
 */
export function getMaxSupportedHorizon(model, historyDays) {
  if (historyDays == null || historyDays === '' || typeof historyDays === 'boolean') {
    return null;
  }
  const numeric = Number(historyDays);
  if (!Number.isFinite(numeric) || numeric <= 0) {
    return null;
  }

  const days = Math.floor(numeric);
  if (days <= 0) {
    return 0;
  }

  const m = model || 'ensemble_ml';
  let raw;
  if (m === 'naive') {
    raw = days - MIN_RESIDUAL_COUNT;
  } else if (m === 'drift_calendar' || m === 'ridge_lag_calendar') {
    raw = days - (CM1_MIN_FIT_DAYS[m] + MIN_RESIDUAL_COUNT - 1);
  } else if (days < 110) {
    raw = 0;
  } else if (days <= 142) {
    raw = Math.min(32, days - 109);
  } else {
    raw = Math.floor((days - 77) / 2);
  }

  return Math.max(0, Math.min(MAX_HORIZON_CAP, raw));
}

export function formatHorizonsLabel({ model, historyDays } = {}) {
  const maxSupported = getMaxSupportedHorizon(model, historyDays);
  if (maxSupported == null) {
    return `Horizons 1–${MAX_HORIZON_CAP}d · 7–90d recommended`;
  }
  if (maxSupported === 0) {
    const minDays = minRequiredHistoryDays(model, 1);
    return `Need ${minDays}d+ history for 1d horizon · 7–90d recommended`;
  }
  return `Horizons 1–${maxSupported}d · 7–90d recommended`;
}

export function validateHorizonsInput(raw, { model, historyDays } = {}) {
  const maxSupported = getMaxSupportedHorizon(model, historyDays);
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return {
      valid: false,
      horizons: [],
      normalized: null,
      maxHorizon: null,
      maxSupported,
      error: 'Enter at least one forecast horizon in days (e.g. 7,30).',
    };
  }

  const parts = trimmed
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) {
    return {
      valid: false,
      horizons: [],
      normalized: null,
      maxHorizon: null,
      maxSupported,
      error: 'Enter at least one forecast horizon in days (e.g. 7,30).',
    };
  }

  const parsed = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return {
        valid: false,
        horizons: [],
        normalized: null,
        maxHorizon: null,
        maxSupported,
        error: 'Forecast horizons must be positive whole numbers in days (e.g. 7,30).',
      };
    }
    const n = Number(part);
    if (!Number.isSafeInteger(n) || n < 1) {
      return {
        valid: false,
        horizons: [],
        normalized: null,
        maxHorizon: null,
        maxSupported,
        error: 'Forecast horizons must be positive whole numbers in days (e.g. 7,30).',
      };
    }
    parsed.push(n);
  }

  const uniqueSorted = Array.from(new Set(parsed)).sort((a, b) => a - b);
  const maxHorizon = uniqueSorted[uniqueSorted.length - 1];

  if (maxSupported != null && maxHorizon > maxSupported) {
    const days = Math.floor(Number(historyDays));
    if (maxSupported === 0) {
      const minDays = minRequiredHistoryDays(model, 1);
      return {
        valid: false,
        horizons: [],
        normalized: null,
        maxHorizon,
        maxSupported,
        error: `With ${days} days of history, this model requires at least ${minDays} days of daily history (7–90 days recommended).`,
      };
    }
    return {
      valid: false,
      horizons: [],
      normalized: null,
      maxHorizon,
      maxSupported,
      error: `With ${days} days of history, the maximum reliable horizon for this model is ${maxSupported} days (7–90 days recommended).`,
    };
  }

  if (maxHorizon > MAX_HORIZON_CAP) {
    return {
      valid: false,
      horizons: [],
      normalized: null,
      maxHorizon,
      maxSupported,
      error: `Forecast horizons cannot exceed ${MAX_HORIZON_CAP} days (7–90 days recommended).`,
    };
  }

  return {
    valid: true,
    horizons: uniqueSorted,
    normalized: uniqueSorted.join(','),
    maxHorizon,
    maxSupported,
    error: null,
  };
}
