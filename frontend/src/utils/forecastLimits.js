export const MAX_HORIZON_CAP = 365;

export const DEMO_USER_EMAILS = new Set(['sme@finsight.local', 'analyst@bankpilot.local']);

const CM1_MIN_FIT_DAYS = {
  naive: 1,
  drift_calendar: 60,
  ridge_lag_calendar: 60,
};

const MIN_RESIDUAL_COUNT = 20;

export function isDemoUser(user) {
  return Boolean(user?.email && DEMO_USER_EMAILS.has(String(user.email).trim().toLowerCase()));
}

export function canViewTechnicalDiagnostics(user) {
  return Boolean(user && (user.role === 'BANK_ANALYST' || isDemoUser(user)));
}

export function minRequiredHistoryDays(model = 'ensemble_ml', maxHorizon = 1) {
  const m = model || 'ensemble_ml';
  const h = Math.max(1, Math.floor(Number(maxHorizon) || 1));

  if (m === 'naive') {
    return h + MIN_RESIDUAL_COUNT;
  }
  if (m === 'drift_calendar' || m === 'ridge_lag_calendar') {
    return h + CM1_MIN_FIT_DAYS[m] + MIN_RESIDUAL_COUNT - 1;
  }
  // ML models: gbdt_direct, invoice_aware_ml, ensemble_ml
  return Math.max(90, 58 + h) + h + (MIN_RESIDUAL_COUNT - 1);
}

export function getMaxSupportedHorizon(model = 'ensemble_ml', historyDays = null) {
  if (
    historyDays === null ||
    historyDays === undefined ||
    historyDays === '' ||
    !Number.isFinite(Number(historyDays)) ||
    Number(historyDays) <= 0
  ) {
    return null;
  }

  const days = Math.floor(Number(historyDays));
  const m = model || 'ensemble_ml';
  let rawMax;

  if (m === 'naive') {
    rawMax = days - 20;
  } else if (m === 'drift_calendar' || m === 'ridge_lag_calendar') {
    rawMax = days - 79;
  } else if (days < 110) {
    rawMax = 0;
  } else if (days <= 142) {
    rawMax = Math.min(32, days - 109);
  } else {
    rawMax = Math.floor((days - 77) / 2);
  }

  return Math.max(0, Math.min(MAX_HORIZON_CAP, rawMax));
}

export function formatHorizonsLabel({ model = 'ensemble_ml', historyDays = null } = {}) {
  const maxH = getMaxSupportedHorizon(model, historyDays);
  if (maxH === 0) {
    return `Horizons (need ≥${minRequiredHistoryDays(model, 1)}d history; loaded ${Math.floor(Number(historyDays))}d)`;
  }
  if (maxH !== null) {
    return `Horizons (1–${maxH} days · 7–90d recommended)`;
  }
  return 'Horizons (1–365 days · 7–90d recommended)';
}

export function validateHorizonsInput(raw, { model = 'ensemble_ml', historyDays = null } = {}) {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) {
    return { valid: false, normalized: null, error: 'Enter at least one forecast horizon (1–365).' };
  }

  const parts = trimmed.split(',').map((p) => p.trim());
  if (parts.some((p) => p === '')) {
    return {
      valid: false,
      normalized: null,
      error: 'Horizons must be comma-separated integers without empty entries (e.g. 7,30).',
    };
  }

  const seen = new Set();
  const parsed = [];
  const maxSupported = getMaxSupportedHorizon(model, historyDays);

  for (const part of parts) {
    if (!/^\d+$/.test(part)) {
      return {
        valid: false,
        normalized: null,
        error: `Invalid horizon "${part}". Use positive integers between 1 and 365.`,
      };
    }
    const num = Number(part);
    if (!Number.isInteger(num) || num < 1 || num > MAX_HORIZON_CAP) {
      return {
        valid: false,
        normalized: null,
        error: `Horizon ${part} is out of range. Allowed range is 1..${MAX_HORIZON_CAP} days.`,
      };
    }
    if (seen.has(num)) {
      return {
        valid: false,
        normalized: null,
        error: `Duplicate horizon ${num}. All horizon days must be unique.`,
      };
    }
    if (maxSupported !== null && num > maxSupported) {
      const loadedDays = Math.floor(Number(historyDays));
      if (maxSupported === 0) {
        return {
          valid: false,
          normalized: null,
          error: `${loadedDays} days of history is below the minimum ${minRequiredHistoryDays(model, 1)} days required for a 1-day forecast.`,
        };
      }
      return {
        valid: false,
        normalized: null,
        error: `With ${loadedDays} days of history, the maximum reliable horizon for this model is ${maxSupported} days (7–90 days recommended).`,
      };
    }
    seen.add(num);
    parsed.push(num);
  }

  return { valid: true, normalized: parsed.join(','), error: null };
}
