import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Download,
  FileSpreadsheet,
  FlaskConical,
  GitBranch,
  Minus,
  PieChart,
  Receipt,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import {
  CASH_FLOW_DISCLAIMER,
  FORECAST_MODELS,
  getCashFlow,
  getEnsembleWeightRows,
  getForecast,
  getTransactions,
} from '../api/finsightApi';
import {
  compareMoneyStrings,
  exportCsv,
  formatCentsToRaw,
  formatMoneyDisplay,
  isSyntheticSme,
  parseMoneyToCents,
  subtractMoneyStrings,
  sumMoneyStrings,
  validateMoneyInput,
} from '../utils/money';
import {
  canViewTechnicalDiagnostics,
  formatHorizonsLabel,
  isDemoUser,
  validateHorizonsInput,
} from '../utils/forecastLimits';
import { CashFlowChart } from './CashFlowChart';
import {
  ApiErrorAlert,
  Badge,
  DisclaimerBanner,
  EmptyState,
  LoadingSkeleton,
} from './Common';

const QUICK_HORIZONS = ['7,30', '7,14,30', '7,30,60'];
const PAGE_SIZE = 25;
const DONUT_COLORS = ['#2563EB', '#0D9488', '#475569', '#D97706', '#6366F1'];

const CURRENCY_SYMBOLS = {
  USD: '$',
  EUR: '€',
  GBP: '£',
  TRY: '₺',
};

/**
 * Splits an exact 2-decimal monetary string into grouped main amount and muted cents
 * purely via validateMoneyInput string parsing (zero floating-point conversion).
 */
function splitMoneyParts(amountStr, currency = 'USD') {
  if (amountStr === null || amountStr === undefined || amountStr === '') {
    return { main: '—', cents: '' };
  }
  const check = validateMoneyInput(amountStr, { allowNegative: true, allowZero: true });
  if (!check.valid) {
    return { main: String(amountStr), cents: '' };
  }
  const normalized = check.normalized;
  const isNegative = normalized.startsWith('-');
  const unsigned = isNegative ? normalized.slice(1) : normalized;
  const [whole, frac] = unsigned.split('.');
  const groupedWhole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const symbol = CURRENCY_SYMBOLS[currency] || `${currency} `;
  const signPrefix = isNegative ? '-' : '';
  return {
    main: `${signPrefix}${symbol}${groupedWhole}`,
    cents: `.${frac}`,
  };
}

/**
 * Formats a recorded transaction amount with explicit + for INFLOW or - for OUTFLOW
 * without floating-point arithmetic.
 */
function formatTxSignedAmount(amount, direction, currency = 'USD') {
  const check = validateMoneyInput(amount, { allowNegative: true, allowZero: true });
  if (!check.valid) {
    return String(amount ?? '—');
  }
  const unsigned = check.normalized.startsWith('-') ? check.normalized.slice(1) : check.normalized;
  const formatted = formatMoneyDisplay(unsigned, currency);
  if (unsigned === '0.00') {
    return formatted;
  }
  return direction === 'INFLOW' ? `+${formatted}` : `-${formatted}`;
}

function buildSmoothSvgPath(pts, minY, maxY) {
  if (pts.length === 0) return '';
  if (pts.length === 1) return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  if (pts.length === 2) {
    return `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)} L ${pts[1].x.toFixed(2)} ${pts[1].y.toFixed(2)}`;
  }
  const clampY = (y) => Math.max(minY, Math.min(maxY, y));
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 0; i < pts.length - 1; i += 1) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const cp1x = p1.x + (p2.x - p0.x) / 6;
    const cp1y = clampY(p1.y + (p2.y - p0.y) / 6);
    const cp2x = p2.x - (p3.x - p1.x) / 6;
    const cp2y = clampY(p2.y - (p3.y - p1.y) / 6);
    d += ` C ${cp1x.toFixed(2)} ${cp1y.toFixed(2)}, ${cp2x.toFixed(2)} ${cp2y.toFixed(2)}, ${p2.x.toFixed(2)} ${p2.y.toFixed(2)}`;
  }
  return d;
}

function HeroTrajectorySparkline({ days = [], forecast = null, warningThreshold = '0.00' }) {
  const uid = useId();
  const gradId = `hero-spark-grad-${uid}`;

  const model = useMemo(() => {
    if (!Array.isArray(days) || days.length === 0) return null;

    const WIDTH = 540;
    const HEIGHT = 152;
    const PAD = { top: 14, right: 12, bottom: 10, left: 6 };
    const plotW = WIDTH - PAD.left - PAD.right;
    const plotH = HEIGHT - PAD.top - PAD.bottom;

    // Downsample long histories while preserving start, origin, and end points
    const originDate = forecast?.originDate || days[days.length - 1].date;
    let originIdx = days.findIndex((d) => d.date === originDate);
    if (originIdx < 0) originIdx = days.length - 1;

    let sampled = days;
    if (days.length > 72) {
      const step = Math.ceil(days.length / 64);
      const picked = new Set([0, originIdx, days.length - 1]);
      for (let i = 0; i < days.length; i += step) {
        picked.add(i);
      }
      sampled = Array.from(picked)
        .sort((a, b) => a - b)
        .map((idx) => days[idx]);
    }

    const histNodes = sampled.map((d) => ({
      date: d.date,
      ms: Date.parse(`${d.date}T00:00:00Z`),
      val: Number(parseMoneyToCents(d.closingBalance)) / 100,
    }));

    const sortedFc = Array.isArray(forecast?.forecasts)
      ? [...forecast.forecasts].sort((a, b) => a.horizonDays - b.horizonDays)
      : [];

    const fcNodes = sortedFc.map((f) => ({
      date: f.targetDate,
      ms: Date.parse(`${f.targetDate}T00:00:00Z`),
      val: Number(parseMoneyToCents(f.predictedClosingBalance)) / 100,
      low80: f.interval80?.lower ? Number(parseMoneyToCents(f.interval80.lower)) / 100 : null,
      high80: f.interval80?.upper ? Number(parseMoneyToCents(f.interval80.upper)) / 100 : null,
    }));

    let minMs = histNodes[0].ms;
    let maxMs =
      fcNodes.length > 0
        ? Math.max(histNodes[histNodes.length - 1].ms, fcNodes[fcNodes.length - 1].ms)
        : histNodes[histNodes.length - 1].ms;
    if (maxMs <= minMs) {
      minMs -= 86400000;
      maxMs += 86400000;
    }

    let minVal = histNodes[0].val;
    let maxVal = histNodes[0].val;
    for (const p of histNodes) {
      if (p.val < minVal) minVal = p.val;
      if (p.val > maxVal) maxVal = p.val;
    }
    for (const f of fcNodes) {
      if (f.val < minVal) minVal = f.val;
      if (f.val > maxVal) maxVal = f.val;
      if (f.low80 !== null && f.low80 < minVal) minVal = f.low80;
      if (f.high80 !== null && f.high80 > maxVal) maxVal = f.high80;
    }

    const span = maxVal - minVal;
    const padVal = span > 0 ? span * 0.16 : Math.max(Math.abs(maxVal) * 0.12, 50);
    const yMin = minVal - padVal;
    const yMax = maxVal + padVal;

    const xScale = (ms) => PAD.left + ((ms - minMs) / (maxMs - minMs)) * plotW;
    const yScale = (val) => PAD.top + plotH - ((val - yMin) / (yMax - yMin)) * plotH;

    const plottedHist = histNodes.map((p) => ({
      ...p,
      x: xScale(p.ms),
      y: yScale(p.val),
    }));

    const originNode =
      plottedHist.find((p) => p.date === originDate) || plottedHist[plottedHist.length - 1];

    const plottedFc = fcNodes.map((f) => ({
      ...f,
      x: xScale(f.ms),
      y: yScale(f.val),
      yLow80: f.low80 !== null ? yScale(f.low80) : yScale(f.val),
      yHigh80: f.high80 !== null ? yScale(f.high80) : yScale(f.val),
    }));

    const histPath = buildSmoothSvgPath(plottedHist, PAD.top, PAD.top + plotH);
    const bottomY = PAD.top + plotH;
    const areaPath =
      plottedHist.length > 1
        ? `${histPath} L ${plottedHist[plottedHist.length - 1].x.toFixed(2)} ${bottomY.toFixed(2)} L ${plottedHist[0].x.toFixed(2)} ${bottomY.toFixed(2)} Z`
        : '';

    let fcPath = '';
    let fcBandPoints = '';
    if (plottedFc.length > 0) {
      const anchor = { x: originNode.x, y: originNode.y };
      fcPath = [anchor, ...plottedFc]
        .map((p, idx) => `${idx === 0 ? 'M' : 'L'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`)
        .join(' ');
      const upper = [anchor, ...plottedFc.map((p) => ({ x: p.x, y: p.yHigh80 }))];
      const lower = [...plottedFc.map((p) => ({ x: p.x, y: p.yLow80 })).reverse(), anchor];
      fcBandPoints = [...upper, ...lower].map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' ');
    }

    const thresholdVal = Number(parseMoneyToCents(warningThreshold || '0.00')) / 100;
    const thresholdVisible = thresholdVal >= yMin && thresholdVal <= yMax;
    const thresholdY = thresholdVisible ? yScale(thresholdVal) : null;

    return {
      WIDTH,
      HEIGHT,
      PAD,
      plottedHist,
      plottedFc,
      originNode,
      histPath,
      areaPath,
      fcPath,
      fcBandPoints,
      thresholdY,
    };
  }, [days, forecast, warningThreshold]);

  if (!model) return null;

  return (
    <div className="hero-sparkline-wrap">
      <svg
        viewBox={`0 0 ${model.WIDTH} ${model.HEIGHT}`}
        style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
        role="img"
        aria-label="Closing balance trajectory sparkline"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#2563EB" stopOpacity="0.14" />
            <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
          </linearGradient>
        </defs>

        {model.thresholdY !== null && (
          <line
            x1={model.PAD.left}
            x2={model.WIDTH - model.PAD.right}
            y1={model.thresholdY}
            y2={model.thresholdY}
            stroke="#D97706"
            strokeOpacity="0.65"
            strokeWidth="1.25"
            strokeDasharray="4 4"
          />
        )}

        {model.fcBandPoints && (
          <polygon points={model.fcBandPoints} fill="rgba(13, 148, 136, 0.14)" />
        )}

        {model.areaPath && <path d={model.areaPath} fill={`url(#${gradId})`} />}

        {model.plottedHist.length > 1 && (
          <path
            d={model.histPath}
            fill="none"
            stroke="#1D4ED8"
            strokeWidth="2.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}

        {model.fcPath && (
          <path
            d={model.fcPath}
            fill="none"
            stroke="#0D9488"
            strokeWidth="2"
            strokeDasharray="5 4"
            strokeLinecap="round"
          />
        )}

        {model.plottedFc.map((fp) => (
          <circle
            key={fp.date}
            cx={fp.x}
            cy={fp.y}
            r="3.2"
            fill="#0D9488"
            stroke="#ffffff"
            strokeWidth="1.3"
          />
        ))}

        {/* Soft cobalt origin node at originDate */}
        <circle
          cx={model.originNode.x}
          cy={model.originNode.y}
          r="9"
          fill="rgba(29, 78, 216, 0.16)"
        />
        <circle
          cx={model.originNode.x}
          cy={model.originNode.y}
          r="4.6"
          fill="#1D4ED8"
          stroke="#ffffff"
          strokeWidth="2.2"
        />
      </svg>
    </div>
  );
}

function computeOutflowMix(txList) {
  const byType = new Map();
  let outflowCount = 0;

  for (const tx of txList) {
    if (!tx || tx.direction !== 'OUTFLOW') continue;
    let cents;
    try {
      cents = parseMoneyToCents(tx.amount);
    } catch {
      continue;
    }
    if (cents < 0n) cents = -cents;
    if (cents === 0n) continue;
    outflowCount += 1;
    const category = tx.transactionType || 'UNCATEGORIZED';
    byType.set(category, (byType.get(category) || 0n) + cents);
  }

  const entries = Array.from(byType.entries())
    .map(([type, cents]) => ({ type, cents }))
    .sort((a, b) => {
      if (b.cents > a.cents) return 1;
      if (b.cents < a.cents) return -1;
      return a.type.localeCompare(b.type);
    });

  if (entries.length === 0) {
    return { slices: [], totalRaw: '0.00', outflowCount: 0 };
  }

  let grouped = entries;
  if (entries.length > 4) {
    const top4 = entries.slice(0, 4);
    let otherCents = 0n;
    for (let i = 4; i < entries.length; i += 1) {
      otherCents += entries[i].cents;
    }
    grouped = [...top4, { type: 'Other', cents: otherCents }];
  }

  const totalRaw = sumMoneyStrings(grouped.map((g) => formatCentsToRaw(g.cents)));
  const totalCents = parseMoneyToCents(totalRaw);
  if (totalCents <= 0n) {
    return { slices: [], totalRaw: '0.00', outflowCount: 0 };
  }

  const slices = grouped.map((g, idx) => {
    const tenths = Number((g.cents * 1000n + totalCents / 2n) / totalCents) / 10;
    const pctText = `${tenths % 1 === 0 ? tenths.toFixed(0) : tenths.toFixed(1)}%`;
    const frac = Number((g.cents * 10000n) / totalCents) / 10000;
    return {
      type: g.type,
      cents: g.cents,
      raw: formatCentsToRaw(g.cents),
      frac,
      pctText,
      color: DONUT_COLORS[idx % DONUT_COLORS.length],
    };
  });

  return { slices, totalRaw, outflowCount };
}

function OutflowDonutChart({ slices, totalFormatted }) {
  const size = 176;
  const cx = size / 2;
  const cy = size / 2;
  const r = 68;
  const strokeWidth = 14;
  const circumference = 2 * Math.PI * r;
  const useRoundCaps = slices.length > 1 && slices.every((s) => s.frac * circumference >= 24);
  const gap = slices.length === 1 ? 0 : useRoundCaps ? 19 : 3;

  let cumulative = 0;
  const segments = slices.map((slice) => {
    const segLen = slice.frac * circumference;
    const dashLen = slices.length === 1 ? circumference : Math.max(2, segLen - gap);
    const dashArray = slices.length === 1 ? `${circumference} 0` : `${dashLen.toFixed(2)} ${circumference.toFixed(2)}`;
    const dashOffset = -(cumulative + (slices.length > 1 ? gap / 2 : 0)) + circumference * 0.25;
    cumulative += segLen;
    return {
      ...slice,
      dashArray,
      dashOffset,
    };
  });

  return (
    <div className="donut-svg-wrap">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label="Outflow Category Mix Donut Chart"
      >
        <circle
          cx={cx}
          cy={cy}
          r={r}
          fill="none"
          stroke="#F1F5F9"
          strokeWidth={strokeWidth}
        />
        {segments.map((seg) => (
          <circle
            key={seg.type}
            cx={cx}
            cy={cy}
            r={r}
            fill="none"
            stroke={seg.color}
            strokeWidth={strokeWidth}
            strokeLinecap={slices.length === 1 || useRoundCaps ? 'round' : 'butt'}
            strokeDasharray={seg.dashArray}
            strokeDashoffset={seg.dashOffset}
          />
        ))}
      </svg>
      <div className="donut-center">
        <span className="donut-center-value tabular-nums">{totalFormatted}</span>
        <span className="donut-center-label">Total Outflows</span>
      </div>
    </div>
  );
}

export function CashFlowForecastView({
  sme,
  params,
  user,
  onNavigateTab,
  onApplyFs1Preset,
  fs1Preset,
}) {
  const showTechnicalDiagnostics = canViewTechnicalDiagnostics(user);
  const demoUser = isDemoUser(user);

  const [cashFlowState, setCashFlowState] = useState({ key: null, data: null });
  const [cashFlowLoading, setCashFlowLoading] = useState(false);
  const [cashFlowError, setCashFlowError] = useState(null);
  const [cashFlowNonce, setCashFlowNonce] = useState(0);

  const [txData, setTxData] = useState(null);
  const [txLoading, setTxLoading] = useState(false);
  const [txError, setTxError] = useState(null);
  const [txNonce, setTxNonce] = useState(0);

  const [model, setModel] = useState('ensemble_ml');
  const effectiveModel = showTechnicalDiagnostics ? model : 'ensemble_ml';
  const [horizonsDraft, setHorizonsDraft] = useState('7,30');
  const [committedHorizons, setCommittedHorizons] = useState('7,30');
  const [horizonsError, setHorizonsError] = useState(null);

  const [forecastState, setForecastState] = useState({ key: null, data: null });
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastError, setForecastError] = useState(null);
  const [forecastNonce, setForecastNonce] = useState(0);

  const [subTab, setSubTab] = useState('summary');
  const [dateSearch, setDateSearch] = useState('');
  const [warningsOnly, setWarningsOnly] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);

  const smeId = sme?.id;
  const openingDate = params?.openingDate;
  const openingAmount = params?.openingAmount;
  const currency = params?.currency || sme?.currency || 'USD';
  const endDate = params?.endDate;

  const requestKey =
    smeId && openingDate && openingAmount !== undefined && currency && endDate
      ? `${smeId}|${openingDate}|${openingAmount}|${currency}|${endDate}`
      : null;

  const cashFlowReport = cashFlowState.key === requestKey ? cashFlowState.data : null;
  const forecast = forecastState.key === requestKey ? forecastState.data : null;
  const historyDays = forecast?.historyDays ?? (cashFlowReport?.days?.length || null);

  // Fetch deterministic daily cash-flow report independently
  useEffect(() => {
    if (!requestKey) {
      setCashFlowState({ key: null, data: null });
      setCashFlowError(null);
      setCashFlowLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    setCashFlowLoading(true);
    setCashFlowError(null);

    getCashFlow(smeId, { openingDate, openingAmount, currency, endDate }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setCashFlowState({ key: requestKey, data });
          setCurrentPage(1);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setCashFlowError(err);
          setCashFlowState({ key: requestKey, data: null });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setCashFlowLoading(false);
        }
      });

    return () => controller.abort();
  }, [requestKey, smeId, openingDate, openingAmount, currency, endDate, cashFlowNonce]);

  // Fetch recorded transactions independently so errors or {} mocks never break cash-flow/forecast
  useEffect(() => {
    if (!smeId || !openingDate || !endDate) {
      setTxData(null);
      setTxError(null);
      setTxLoading(false);
      return undefined;
    }

    const controller = new AbortController();
    setTxLoading(true);
    setTxError(null);

    getTransactions(smeId, { from: openingDate, to: endDate }, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setTxData(data);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setTxError(err);
          setTxData(null);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setTxLoading(false);
        }
      });

    return () => controller.abort();
  }, [smeId, openingDate, endDate, cashFlowNonce, txNonce]);

  // Fetch conditional forecast independently so 503/422 never blocks the cash-flow report
  useEffect(() => {
    if (!requestKey) {
      setForecastState({ key: null, data: null });
      setForecastError(null);
      setForecastLoading(false);
      return undefined;
    }

    const horizonCheck = validateHorizonsInput(committedHorizons, {
      model: effectiveModel,
      historyDays,
    });
    if (!horizonCheck.valid) {
      setHorizonsError(horizonCheck.error);
      setForecastLoading(false);
      return undefined;
    }

    setHorizonsError(null);
    const controller = new AbortController();
    setForecastLoading(true);
    setForecastError(null);

    getForecast(
      smeId,
      {
        openingDate,
        openingAmount,
        currency,
        endDate,
        horizons: horizonCheck.normalized,
        model: effectiveModel,
      },
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) {
          setForecastState({ key: requestKey, data });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setForecastError(err);
          setForecastState({ key: requestKey, data: null });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setForecastLoading(false);
        }
      });

    return () => controller.abort();
    // Intentionally omit historyDays so loading initial forecast/cashFlow does not re-fetch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [requestKey, smeId, openingDate, openingAmount, currency, endDate, committedHorizons, effectiveModel, forecastNonce]);

  const warningsByDate = useMemo(() => {
    const map = new Map();
    for (const w of cashFlowReport?.warnings || []) {
      if (w?.date) {
        map.set(w.date, w);
      }
    }
    return map;
  }, [cashFlowReport]);

  const kpis = useMemo(() => {
    if (!cashFlowReport) return null;
    const days = cashFlowReport.days || [];
    const warnings = cashFlowReport.warnings || [];
    const threshold = cashFlowReport.warningThreshold || '0.00';

    const openingAmountStr = cashFlowReport.opening?.amount ?? openingAmount;
    const endingClosing =
      days.length > 0 ? days[days.length - 1].closingBalance : openingAmountStr;

    let minDay = days.length > 0 ? days[0] : null;
    for (let i = 1; i < days.length; i += 1) {
      if (compareMoneyStrings(days[i].closingBalance, minDay.closingBalance) < 0) {
        minDay = days[i];
      }
    }

    const totalInflows = sumMoneyStrings(days.map((d) => d.inflow));
    const totalOutflows = sumMoneyStrings(days.map((d) => d.outflow));
    const netDelta = subtractMoneyStrings(endingClosing, openingAmountStr);

    let shortfallCount = 0;
    let belowBufferCount = 0;
    for (const w of warnings) {
      if (w.kind === 'POTENTIAL_CASH_SHORTFALL') {
        shortfallCount += 1;
      } else if (w.kind === 'BELOW_CONFIGURED_BUFFER') {
        belowBufferCount += 1;
      }
    }

    return {
      openingAmount: openingAmountStr,
      openingDate: cashFlowReport.opening?.date ?? openingDate,
      endingClosing,
      endDate: cashFlowReport.endDate ?? endDate,
      minBalance: minDay ? minDay.closingBalance : openingAmountStr,
      minDate: minDay ? minDay.date : openingDate,
      totalInflows,
      totalOutflows,
      netDelta,
      netDeltaCmp: compareMoneyStrings(netDelta, '0.00'),
      dayCount: days.length,
      warningThreshold: threshold,
      totalWarnings: warnings.length,
      shortfallCount,
      belowBufferCount,
    };
  }, [cashFlowReport, openingAmount, openingDate, endDate]);

  const txList = useMemo(
    () => (Array.isArray(txData?.transactions) ? txData.transactions : []),
    [txData],
  );

  const outflowMix = useMemo(() => computeOutflowMix(txList), [txList]);

  const recentTransactions = useMemo(() => {
    if (txList.length === 0) return [];
    return [...txList]
      .sort((a, b) => {
        const dateCmp = String(b.bookedDate ?? '').localeCompare(String(a.bookedDate ?? ''));
        if (dateCmp !== 0) return dateCmp;
        return Number(b.id ?? 0) - Number(a.id ?? 0);
      })
      .slice(0, 5);
  }, [txList]);

  const filteredDays = useMemo(() => {
    const days = cashFlowReport?.days || [];
    const searchTrimmed = dateSearch.trim();
    return days.filter((day) => {
      if (warningsOnly && !warningsByDate.has(day.date)) {
        return false;
      }
      if (searchTrimmed && !day.date.includes(searchTrimmed)) {
        return false;
      }
      return true;
    });
  }, [cashFlowReport, dateSearch, warningsOnly, warningsByDate]);

  const totalPages = Math.max(1, Math.ceil(filteredDays.length / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedDays = useMemo(() => {
    const startIdx = (safePage - 1) * PAGE_SIZE;
    return filteredDays.slice(startIdx, startIdx + PAGE_SIZE);
  }, [filteredDays, safePage]);

  const sortedForecasts = useMemo(() => {
    if (!forecast || !Array.isArray(forecast.forecasts)) return [];
    return [...forecast.forecasts].sort((a, b) => a.horizonDays - b.horizonDays);
  }, [forecast]);

  const ensembleWeightRows = useMemo(
    () => getEnsembleWeightRows(forecast?.model?.ensembleWeights),
    [forecast],
  );

  if (!sme || !params) {
    return (
      <EmptyState
        icon={Wallet}
        title="Explicit Opening Cash Required"
        description={
          fs1Preset || showTechnicalDiagnostics
            ? 'Enter explicit openingDate, openingAmount, currency, and endDate values above (or click the FS1 Synthetic Preset when available) to compute daily cash flow and conditional forecasts. Opening balances are never silently defaulted to 0.00.'
            : 'Enter your opening date, exact 2-decimal opening balance, and cutoff date above to compute daily cash flow and your forward cash-flow outlook. Opening balances are never silently defaulted to 0.00.'
        }
      />
    );
  }

  const handleApplyHorizons = (e) => {
    e.preventDefault();
    const check = validateHorizonsInput(horizonsDraft, { model: effectiveModel, historyDays });
    if (!check.valid) {
      setHorizonsError(check.error);
      return;
    }
    setHorizonsError(null);
    setHorizonsDraft(check.normalized);
    setCommittedHorizons(check.normalized);
  };

  const handleQuickHorizon = (preset) => {
    setHorizonsDraft(preset);
    const check = validateHorizonsInput(preset, { model: effectiveModel, historyDays });
    if (!check.valid) {
      setHorizonsError(check.error);
      return;
    }
    setHorizonsError(null);
    setCommittedHorizons(check.normalized);
  };

  const handleExportCsv = () => {
    const reportCurrency = cashFlowReport?.opening?.currency || currency;
    const headers = [
      'Date',
      'Currency',
      'Opening Balance',
      'Inflow',
      'Outflow',
      'Net Movement',
      'Closing Balance',
      'Status',
      'Gap To Threshold',
    ];
    const rows = filteredDays.map((d) => {
      const warning = warningsByDate.get(d.date);
      return [
        d.date,
        reportCurrency,
        d.openingBalance,
        d.inflow,
        d.outflow,
        d.netMovement,
        d.closingBalance,
        warning ? warning.kind : 'OK',
        warning ? warning.gapToThreshold : '0.00',
      ];
    });
    exportCsv(`finsight-cashflow-sme-${sme.id}-${openingDate}-to-${endDate}.csv`, headers, rows);
  };

  const reportCurrency = cashFlowReport?.opening?.currency || currency;
  const heroParts = kpis ? splitMoneyParts(kpis.endingClosing, reportCurrency) : null;
  const syntheticFlag = isSyntheticSme(sme);

  return (
    <div className="section-stack">
      <div className="segmented-tabs no-print" role="tablist" aria-label="Cash Flow Sections">
        <button
          type="button"
          role="tab"
          id="cf-tab-summary"
          aria-selected={subTab === 'summary'}
          aria-controls="cf-panel-summary"
          className={`segmented-tab ${subTab === 'summary' ? 'active' : ''}`}
          onClick={() => setSubTab('summary')}
        >
          Summary &amp; Forecast
        </button>
        <button
          type="button"
          role="tab"
          id="cf-tab-charts"
          aria-selected={subTab === 'charts'}
          aria-controls="cf-panel-charts"
          className={`segmented-tab ${subTab === 'charts' ? 'active' : ''}`}
          onClick={() => setSubTab('charts')}
        >
          {showTechnicalDiagnostics ? 'Detailed Chart & Models' : 'Detailed Chart'}
        </button>
        <button
          type="button"
          role="tab"
          id="cf-tab-ledger"
          aria-selected={subTab === 'ledger'}
          aria-controls="cf-panel-ledger"
          className={`segmented-tab ${subTab === 'ledger' ? 'active' : ''}`}
          onClick={() => setSubTab('ledger')}
        >
          Daily Ledger Table
          {cashFlowReport?.days?.length > 0 && (
            <span className="segmented-tab-count tabular-nums">{cashFlowReport.days.length}</span>
          )}
        </button>
      </div>

      {cashFlowLoading && !cashFlowReport && <LoadingSkeleton rows={6} />}

      {cashFlowError && (
        <ApiErrorAlert
          error={cashFlowError}
          title="Unable to load daily cash-flow report"
          onRetry={() => setCashFlowNonce((n) => n + 1)}
        />
      )}

      {subTab === 'summary' && (
        <div
          id="cf-panel-summary"
          role="tabpanel"
          aria-labelledby="cf-tab-summary"
          className="section-stack"
        >
          {cashFlowReport && kpis && heroParts && (
            <>
              {/* TOP BENTO ROW: Hero Closing Balance & Trajectory + Quick Actions + Active SME Gradient Card */}
              <section className="bento-row-top" aria-label="Closing Balance and Quick Actions">
                <div className="card hero-balance-card">
                  <div>
                    <div className="hero-balance-header">
                      <div>
                        <p className="hero-balance-label">Closing Balance</p>
                        <p className="hero-balance-sub">
                          Cutoff <span className="mono">{kpis.endDate}</span> · {kpis.dayCount} day(s)
                        </p>
                      </div>

                      <span
                        className={`delta-pill tabular-nums ${
                          kpis.netDeltaCmp > 0
                            ? 'positive'
                            : kpis.netDeltaCmp < 0
                              ? 'negative'
                              : 'neutral'
                        }`}
                      >
                        {kpis.netDeltaCmp > 0 ? (
                          <TrendingUp size={13} aria-hidden="true" />
                        ) : kpis.netDeltaCmp < 0 ? (
                          <TrendingDown size={13} aria-hidden="true" />
                        ) : (
                          <Minus size={13} aria-hidden="true" />
                        )}
                        {formatMoneyDisplay(kpis.netDelta, reportCurrency, { showSign: true })} vs opening
                      </span>
                    </div>

                    <div
                      className="hero-amount-wrap tabular-nums"
                      aria-label={`Closing Balance ${formatMoneyDisplay(kpis.endingClosing, reportCurrency)}`}
                    >
                      <span className="hero-amount">{heroParts.main}</span>
                      {heroParts.cents && <span className="hero-cents">{heroParts.cents}</span>}
                    </div>
                  </div>

                  <HeroTrajectorySparkline
                    days={cashFlowReport.days}
                    forecast={forecast}
                    warningThreshold={kpis.warningThreshold}
                  />
                </div>

                <div className="bento-right-stack">
                  <div className="quick-actions-grid no-print" role="region" aria-label="Quick Actions">
                    {fs1Preset ? (
                      <button
                        type="button"
                        className="quick-action-tile"
                        onClick={() => onApplyFs1Preset?.()}
                        disabled={!onApplyFs1Preset}
                        title={`Apply ${fs1Preset.key} (${fs1Preset.openingAmount})`}
                      >
                        <span className="quick-action-orb orb-violet" aria-hidden="true">
                          <FlaskConical size={17} />
                        </span>
                        <span className="quick-action-label">FS1 Preset</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="quick-action-tile"
                        onClick={() => onNavigateTab?.('invoices')}
                      >
                        <span className="quick-action-orb orb-violet" aria-hidden="true">
                          <FileSpreadsheet size={17} />
                        </span>
                        <span className="quick-action-label">Invoices &amp; Ledger</span>
                      </button>
                    )}

                    <button
                      type="button"
                      className="quick-action-tile"
                      onClick={() => {
                        setForecastNonce((n) => n + 1);
                        setCashFlowNonce((n) => n + 1);
                      }}
                    >
                      <span className="quick-action-orb orb-mint" aria-hidden="true">
                        <RefreshCw size={17} />
                      </span>
                      <span className="quick-action-label">Refresh Forecast</span>
                    </button>

                    <button
                      type="button"
                      className="quick-action-tile"
                      onClick={() => onNavigateTab?.('scenarios')}
                    >
                      <span className="quick-action-orb orb-amber" aria-hidden="true">
                        <GitBranch size={17} />
                      </span>
                      <span className="quick-action-label">Open Scenarios</span>
                    </button>

                    <button
                      type="button"
                      className="quick-action-tile"
                      onClick={handleExportCsv}
                      disabled={filteredDays.length === 0}
                    >
                      <span className="quick-action-orb orb-pink" aria-hidden="true">
                        <Download size={17} />
                      </span>
                      <span className="quick-action-label">Export CSV</span>
                    </button>
                  </div>

                  <div className="sme-gradient-card" aria-label="Active SME Context">
                    <div className="sme-gradient-top">
                      <div style={{ minWidth: 0 }}>
                        <div className="sme-gradient-caption mono" style={{ marginBottom: 4 }}>
                          #{sme.id}
                        </div>
                        <h3 className="sme-gradient-name">{sme.name}</h3>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                        <span className="sme-gradient-pill">{sme.currency || reportCurrency}</span>
                        {syntheticFlag && <span className="sme-gradient-pill">SYNTHETIC</span>}
                      </div>
                    </div>

                    <div className="sme-gradient-meta">
                      <div>
                        <div className="sme-gradient-caption">Explicit Opening Balance</div>
                        <div className="sme-gradient-opening tabular-nums">
                          {formatMoneyDisplay(kpis.openingAmount, reportCurrency)}
                        </div>
                      </div>

                      <div className="sme-gradient-caption mono" style={{ textAlign: 'right' }}>
                        {kpis.openingDate} → {kpis.endDate}
                      </div>
                    </div>
                  </div>
                </div>
              </section>

              {/* SECOND BENTO ROW: Outflow Category Mix Donut + Recent Recorded Transactions */}
              <section className="bento-row-mid" aria-label="Outflow Mix and Recent Transactions">
                <div className="card donut-card">
                  <div className="card-header" style={{ marginBottom: 0 }}>
                    <div>
                      <h3 className="card-title">
                        <PieChart size={16} color="#1D4ED8" aria-hidden="true" />
                        Outflow Category Mix
                      </h3>
                      <p className="card-subtitle">
                        {outflowMix.outflowCount > 0
                          ? `${outflowMix.outflowCount} recorded outflow(s) grouped by type`
                          : 'Disbursement breakdown by transaction type'}
                      </p>
                    </div>
                  </div>

                  {txLoading && txData === null ? (
                    <div className="skeleton" style={{ height: 156 }} aria-busy="true" />
                  ) : txError ? (
                    <ApiErrorAlert
                      error={txError}
                      title="Unable to load transaction outflows"
                      onRetry={() => setTxNonce((n) => n + 1)}
                    />
                  ) : outflowMix.slices.length === 0 ? (
                    <div className="empty-state" style={{ padding: '26px 16px' }}>
                      <PieChart size={24} strokeWidth={1.6} aria-hidden="true" />
                      <p style={{ marginTop: 8 }}>No outflows recorded in this window</p>
                    </div>
                  ) : (
                    <div className="donut-layout">
                      <OutflowDonutChart
                        slices={outflowMix.slices}
                        totalFormatted={formatMoneyDisplay(outflowMix.totalRaw, reportCurrency)}
                      />
                      <div className="donut-legend" aria-label="Outflow category breakdown">
                        {outflowMix.slices.map((slice) => (
                          <div key={slice.type} className="donut-legend-row">
                            <div className="donut-legend-left">
                              <span
                                className="donut-dot"
                                style={{ background: slice.color }}
                                aria-hidden="true"
                              />
                              <span className="donut-label" title={slice.type}>
                                {slice.type}
                              </span>
                            </div>
                            <span className="donut-pct tabular-nums">{slice.pctText}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="card recent-tx-card">
                  <div className="card-header" style={{ marginBottom: 0 }}>
                    <div>
                      <h3 className="card-title">
                        <Receipt size={16} color="#047857" aria-hidden="true" />
                        Recent Transactions
                      </h3>
                      <p className="card-subtitle">
                        Latest recorded ledger movements in active window
                      </p>
                    </div>
                    <button
                      type="button"
                      className="link-mint-btn no-print"
                      onClick={() => onNavigateTab?.('invoices')}
                    >
                      See all
                    </button>
                  </div>

                  {txLoading && txData === null ? (
                    <div className="section-stack" style={{ gap: 8 }} aria-busy="true">
                      <div className="skeleton" style={{ height: 48 }} />
                      <div className="skeleton" style={{ height: 48 }} />
                      <div className="skeleton" style={{ height: 48 }} />
                    </div>
                  ) : txError ? (
                    <ApiErrorAlert
                      error={txError}
                      title="Unable to load recent transactions"
                      onRetry={() => setTxNonce((n) => n + 1)}
                    />
                  ) : recentTransactions.length === 0 ? (
                    <div className="empty-state" style={{ padding: '26px 16px' }}>
                      <Receipt size={24} strokeWidth={1.6} aria-hidden="true" />
                      <p style={{ marginTop: 8 }}>No recorded transactions in this window</p>
                    </div>
                  ) : (
                    <div className="recent-tx-list">
                      {recentTransactions.map((tx, idx) => {
                        const isInflow = tx.direction === 'INFLOW';
                        const txCurrency = tx.currency || reportCurrency;
                        const rowKey = tx.id ?? `${tx.bookedDate}-${tx.transactionType}-${idx}`;
                        return (
                          <div key={rowKey} className="recent-tx-row">
                            <div className="recent-tx-left">
                              <span
                                className={`tx-icon-box ${isInflow ? 'inflow' : 'outflow'}`}
                                aria-hidden="true"
                              >
                                {isInflow ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                              </span>
                              <div className="tx-meta">
                                <span className="tx-title">
                                  {tx.description || tx.transactionType || 'Recorded Transaction'}
                                </span>
                                <span className="tx-sub">
                                  <span className="mono">{tx.bookedDate}</span> · {tx.transactionType || tx.direction}
                                </span>
                              </div>
                            </div>
                            <span
                              className={`tabular-nums ${
                                isInflow ? 'tx-amount-inflow' : 'tx-amount-outflow'
                              }`}
                            >
                              {formatTxSignedAmount(tx.amount, tx.direction, txCurrency)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </section>
            </>
          )}

          {/* Forecast Controls & Diagnostics Card (independent error boundary) */}
          <section className="card section-stack" aria-label="Forecast Controls and Diagnostics">
            <div className="card-header" style={{ marginBottom: 0 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <h3 className="card-title">
                    <TrendingUp size={17} color="#1D4ED8" />
                    {showTechnicalDiagnostics
                      ? 'Conditional Forecast Controls & Diagnostics'
                      : 'Cash-Flow Outlook'}
                  </h3>
                  {showTechnicalDiagnostics && demoUser && (
                    <Badge tone="sky">Demo / Technical Diagnostics</Badge>
                  )}
                </div>
                <p className="card-subtitle">
                  {showTechnicalDiagnostics
                    ? 'Conformal prediction intervals derived strictly from historical daily closing balances'
                    : 'Expected closing balances and confidence ranges based on your historical daily cash flow'}
                </p>
              </div>
              <button
                type="button"
                className="btn btn-secondary btn-sm no-print"
                onClick={() => setForecastNonce((n) => n + 1)}
                disabled={forecastLoading}
              >
                <RefreshCw size={13} />
                {forecastLoading ? 'Running Forecast…' : 'Re-run Forecast'}
              </button>
            </div>

            <form className="toolbar no-print" onSubmit={handleApplyHorizons} style={{ marginBottom: 0 }} noValidate>
              {showTechnicalDiagnostics && (
                <div className="field" style={{ minWidth: 230 }}>
                  <label className="field-label" htmlFor="forecast-model-select">
                    Forecasting Model
                  </label>
                  <select
                    id="forecast-model-select"
                    className="select"
                    value={model}
                    onChange={(e) => setModel(e.target.value)}
                  >
                    {FORECAST_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="field" style={{ minWidth: 210, flex: '1 1 210px', maxWidth: 360 }}>
                <label className="field-label" htmlFor="forecast-horizons-input">
                  {formatHorizonsLabel({ model: effectiveModel, historyDays })}
                </label>
                <input
                  id="forecast-horizons-input"
                  type="text"
                  className={`input mono ${horizonsError ? 'input-error' : ''}`}
                  placeholder="e.g. 7,30"
                  value={horizonsDraft}
                  onChange={(e) => {
                    setHorizonsDraft(e.target.value);
                    if (horizonsError) setHorizonsError(null);
                  }}
                />
                {horizonsError && <span className="field-error">{horizonsError}</span>}
              </div>

              <button type="submit" className="btn btn-primary">
                Apply Horizons
              </button>

              <div className="field">
                <span className="field-label">Quick Presets</span>
                <div className="btn-row">
                  {QUICK_HORIZONS.map((preset) => (
                    <button
                      key={preset}
                      type="button"
                      className={`btn btn-sm ${
                        committedHorizons === preset && !horizonsError ? 'btn-primary' : 'btn-secondary'
                      }`}
                      onClick={() => handleQuickHorizon(preset)}
                    >
                      {preset}
                    </button>
                  ))}
                </div>
              </div>
            </form>

            {forecastLoading && !forecast && (
              <div className="kpi-grid" aria-busy="true">
                <div className="skeleton" style={{ height: 88 }} />
                <div className="skeleton" style={{ height: 88 }} />
              </div>
            )}

            {forecastError && (
              forecastError.status === 422 && !showTechnicalDiagnostics ? (
                <DisclaimerBanner
                  title="More cash history needed for an outlook"
                  text={forecastError.message || 'Record more daily cash history before generating a forward cash-flow outlook. Deterministic cash flow and invoice aging remain available above.'}
                />
              ) : (
                <ApiErrorAlert
                  error={forecastError}
                  title="Forecasting Service Unavailable or Input Rejected"
                  onRetry={() => setForecastNonce((n) => n + 1)}
                />
              )
            )}

            {forecast && (
              <div className="section-stack" style={{ gap: 14 }}>
                {showTechnicalDiagnostics && (
                  <>
                    <div className="btn-row">
                      {forecast.model?.version && (
                        <Badge tone="indigo">Version: {forecast.model.version}</Badge>
                      )}
                      {forecast.model?.name && <Badge tone="neutral">Model: {forecast.model.name}</Badge>}
                      {forecast.model?.usesOpenInvoices && (
                        <Badge tone="teal">Invoice-Aware ML</Badge>
                      )}
                      {forecast.model?.openInvoiceCount != null && (
                        <Badge tone="sky">Open Invoices: {forecast.model.openInvoiceCount}</Badge>
                      )}
                      {forecast.model?.activeMembers?.length > 0 && (
                        <Badge tone="indigo">
                          Active Members: {forecast.model.activeMembers.join(', ')}
                        </Badge>
                      )}
                    </div>

                    {(forecast.model?.intervalMethod ||
                      forecast.model?.minHistoryDays !== undefined ||
                      forecast.historyDays !== undefined ||
                      forecast.originDate) && (
                      <div className="cm2-meta-strip tabular-nums">
                        {forecast.model?.intervalMethod && (
                          <span>
                            Interval: <span className="mono">{forecast.model.intervalMethod}</span>
                          </span>
                        )}
                        {forecast.model?.minHistoryDays !== undefined && (
                          <span>Min History: {forecast.model.minHistoryDays}d</span>
                        )}
                        {forecast.historyDays !== undefined && (
                          <span>History Days: {forecast.historyDays}d</span>
                        )}
                        {forecast.originDate && (
                          <span>
                            Origin: <span className="mono">{forecast.originDate}</span>
                          </span>
                        )}
                      </div>
                    )}

                    {forecast.model?.description && (
                      <p className="card-subtitle" style={{ margin: 0 }}>
                        {forecast.model.description}
                      </p>
                    )}

                    {ensembleWeightRows.length > 0 && (
                      <div
                        className="banner"
                        style={{
                          background: '#F8FAFC',
                          borderColor: '#E2E8F0',
                          color: 'var(--text-primary)',
                          padding: '12px 16px',
                        }}
                        aria-label="Ensemble Horizon Weights"
                      >
                        <div className="banner-content">
                          <p className="banner-title" style={{ marginBottom: 4 }}>
                            Ensemble Horizon Weights (Past OOS MAE Inverse-Squared)
                          </p>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            {ensembleWeightRows.map((row) => (
                              <div
                                key={row.horizon}
                                className="tabular-nums"
                                style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5 }}
                              >
                                <strong className="mono">+{row.horizon}d:</strong>
                                {row.members.map((m) => (
                                  <Badge key={m.member} tone="neutral">
                                    {m.member}: {m.percentText}
                                  </Badge>
                                ))}
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </>
                )}

                <div className="kpi-grid">
                  {sortedForecasts.map((item) => {
                    const fcCurrency = forecast.currency || currency;
                    return (
                      <div key={item.horizonDays} className="kpi-card">
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                          }}
                        >
                          <span className="kpi-label">+{item.horizonDays} Day Horizon</span>
                          <Badge tone="teal">{item.targetDate}</Badge>
                        </div>
                        <span className="kpi-value tabular-nums">
                          {formatMoneyDisplay(item.predictedClosingBalance, fcCurrency)}
                        </span>
                        <span className="kpi-meta tabular-nums">
                          {showTechnicalDiagnostics ? '80% CI:' : 'Likely range (80%):'}{' '}
                          {formatMoneyDisplay(item.interval80?.lower, fcCurrency)} →{' '}
                          {formatMoneyDisplay(item.interval80?.upper, fcCurrency)}
                        </span>
                        <span className="kpi-meta tabular-nums">
                          {showTechnicalDiagnostics ? '95% CI:' : 'Conservative range (95%):'}{' '}
                          {formatMoneyDisplay(item.interval95?.lower, fcCurrency)} →{' '}
                          {formatMoneyDisplay(item.interval95?.upper, fcCurrency)}
                        </span>
                        {showTechnicalDiagnostics && (
                          <span className="kpi-meta">Residual count: {item.residualCount}</span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {forecast.disclaimer && (
                  <DisclaimerBanner title="Conditional Forecast Notice" text={forecast.disclaimer} />
                )}
              </div>
            )}
          </section>
        </div>
      )}

      {subTab === 'charts' && (
        <div
          id="cf-panel-charts"
          role="tabpanel"
          aria-labelledby="cf-tab-charts"
          className="section-stack"
        >
          {cashFlowReport && kpis && (
            <>
              <DisclaimerBanner title="Conditional Cash-Flow Roll-Forward Notice" text={CASH_FLOW_DISCLAIMER} />

              {/* Compact Analytical KPI Strip (balanced 3x2 grid) */}
              <section className="kpi-grid-6" aria-label="Cash-Flow Summary Metrics">
                <div className="kpi-card">
                  <span className="kpi-label">Opening Cash</span>
                  <span className="kpi-value tabular-nums">
                    {formatMoneyDisplay(kpis.openingAmount, reportCurrency)}
                  </span>
                  <span className="kpi-meta mono">As of {kpis.openingDate}</span>
                </div>

                <div className="kpi-card">
                  <span className="kpi-label">Ending Closing Cash</span>
                  <span
                    className={`kpi-value tabular-nums ${
                      compareMoneyStrings(kpis.endingClosing, '0.00') < 0 ? 'negative' : ''
                    }`}
                  >
                    {formatMoneyDisplay(kpis.endingClosing, reportCurrency)}
                  </span>
                  <span className="kpi-meta mono">Cutoff {kpis.endDate}</span>
                </div>

                <div className="kpi-card">
                  <span className="kpi-label">Minimum Balance</span>
                  <span
                    className={`kpi-value tabular-nums ${
                      compareMoneyStrings(kpis.minBalance, '0.00') < 0
                        ? 'negative'
                        : compareMoneyStrings(kpis.minBalance, kpis.warningThreshold) < 0
                          ? 'warning'
                          : ''
                    }`}
                  >
                    {formatMoneyDisplay(kpis.minBalance, reportCurrency)}
                  </span>
                  <span className="kpi-meta mono">Observed {kpis.minDate}</span>
                </div>

                <div className="kpi-card">
                  <span className="kpi-label">Total Inflows</span>
                  <span className="kpi-value positive tabular-nums">
                    {formatMoneyDisplay(kpis.totalInflows, reportCurrency)}
                  </span>
                  <span className="kpi-meta">{kpis.dayCount} day(s) recorded</span>
                </div>

                <div className="kpi-card">
                  <span className="kpi-label">Total Outflows</span>
                  <span className="kpi-value tabular-nums">
                    {formatMoneyDisplay(kpis.totalOutflows, reportCurrency)}
                  </span>
                  <span className="kpi-meta">Gross daily disbursements</span>
                </div>

                <div className="kpi-card">
                  <span className="kpi-label">Liquidity Warnings</span>
                  <span
                    className={`kpi-value tabular-nums ${
                      kpis.shortfallCount > 0
                        ? 'negative'
                        : kpis.belowBufferCount > 0
                          ? 'warning'
                          : 'positive'
                    }`}
                  >
                    {kpis.totalWarnings}
                  </span>
                  <span className="kpi-meta">
                    Buffer {formatMoneyDisplay(kpis.warningThreshold, reportCurrency)} ·{' '}
                    {kpis.shortfallCount} shortfall, {kpis.belowBufferCount} below buffer
                  </span>
                </div>
              </section>

              {kpis.totalWarnings > 0 && (
                <div className="banner banner-warning" role="note">
                  <AlertTriangle size={18} className="banner-icon" aria-hidden="true" />
                  <div className="banner-content">
                    <p className="banner-title">Liquidity Threshold Interpretation</p>
                    <p className="banner-text">
                      <strong>POTENTIAL_CASH_SHORTFALL</strong> ({kpis.shortfallCount} day(s)) indicates a
                      closing balance below {formatMoneyDisplay('0.00', reportCurrency)} under the supplied
                      opening cash. <strong>BELOW_CONFIGURED_BUFFER</strong> ({kpis.belowBufferCount} day(s))
                      indicates a non-negative closing balance below the configured{' '}
                      {formatMoneyDisplay(kpis.warningThreshold, reportCurrency)} threshold.
                    </p>
                  </div>
                </div>
              )}

              {/* Interactive Cash Flow & Conformal Forecast Chart */}
              <CashFlowChart
                days={cashFlowReport.days}
                warnings={cashFlowReport.warnings}
                warningThreshold={cashFlowReport.warningThreshold}
                currency={reportCurrency}
                forecast={forecast}
                showTechnicalDiagnostics={showTechnicalDiagnostics}
              />
            </>
          )}
        </div>
      )}

      {/* Daily Roll-Forward Table */}
      {subTab === 'ledger' && (
        <div
          id="cf-panel-ledger"
          role="tabpanel"
          aria-labelledby="cf-tab-ledger"
          className="section-stack"
        >
          {cashFlowReport && (
            <section className="card" aria-label="Daily Cash-Flow Roll-Forward Table">
              <div className="card-header">
                <div>
                  <h3 className="card-title">Daily Cash-Flow Roll-Forward Ledger</h3>
                  <p className="card-subtitle">
                    Deterministic daily opening, inflows, outflows, net movement, and closing balances
                  </p>
                </div>
                <button
                  type="button"
                  className="btn btn-secondary btn-sm no-print"
                  onClick={handleExportCsv}
                  disabled={filteredDays.length === 0}
                >
                  <Download size={14} />
                  Download Ledger CSV ({filteredDays.length})
                </button>
              </div>

              <div className="toolbar no-print">
                <div className="field" style={{ minWidth: 220 }}>
                  <label className="field-label" htmlFor="cashflow-date-search">
                    Search Date (YYYY-MM-DD)
                  </label>
                  <div style={{ position: 'relative' }}>
                    <Search
                      size={14}
                      style={{
                        position: 'absolute',
                        left: 10,
                        top: '50%',
                        transform: 'translateY(-50%)',
                        color: 'var(--text-muted)',
                        pointerEvents: 'none',
                      }}
                    />
                    <input
                      id="cashflow-date-search"
                      type="text"
                      className="input mono"
                      style={{ paddingLeft: 30 }}
                      placeholder="e.g. 2024-05"
                      value={dateSearch}
                      onChange={(e) => {
                        setDateSearch(e.target.value);
                        setCurrentPage(1);
                      }}
                    />
                  </div>
                </div>

                <label className="checkbox-label" style={{ paddingBottom: 8 }}>
                  <input
                    type="checkbox"
                    checked={warningsOnly}
                    onChange={(e) => {
                      setWarningsOnly(e.target.checked);
                      setCurrentPage(1);
                    }}
                  />
                  Warnings Only
                </label>
              </div>

              {filteredDays.length === 0 ? (
                <EmptyState
                  title="No matching roll-forward days"
                  description="Adjust your date search or uncheck Warnings Only to view daily balances."
                />
              ) : (
                <>
                  <div className="table-wrap">
                    <table className="data-table">
                      <thead>
                        <tr>
                          <th>Date</th>
                          <th className="num">Opening Balance</th>
                          <th className="num">Inflow</th>
                          <th className="num">Outflow</th>
                          <th className="num">Net Movement</th>
                          <th className="num">Closing Balance</th>
                          <th>Status</th>
                        </tr>
                      </thead>
                      <tbody>
                        {paginatedDays.map((day) => {
                          const warning = warningsByDate.get(day.date);
                          const isShortfall = warning?.kind === 'POTENTIAL_CASH_SHORTFALL';
                          const isBelowBuffer = warning?.kind === 'BELOW_CONFIGURED_BUFFER';
                          const netCmp = compareMoneyStrings(day.netMovement, '0.00');
                          const closingCmp = compareMoneyStrings(day.closingBalance, '0.00');

                          return (
                            <tr
                              key={day.date}
                              className={
                                isShortfall ? 'row-danger' : isBelowBuffer ? 'row-warning' : undefined
                              }
                            >
                              <td className="mono">{day.date}</td>
                              <td className="num tabular-nums">
                                {formatMoneyDisplay(day.openingBalance, reportCurrency)}
                              </td>
                              <td className="num tabular-nums">
                                {formatMoneyDisplay(day.inflow, reportCurrency)}
                              </td>
                              <td className="num tabular-nums">
                                {formatMoneyDisplay(day.outflow, reportCurrency)}
                              </td>
                              <td
                                className="num tabular-nums"
                                style={{
                                  color:
                                    netCmp > 0
                                      ? '#059669'
                                      : netCmp < 0
                                        ? '#BE123C'
                                        : undefined,
                                }}
                              >
                                {formatMoneyDisplay(day.netMovement, reportCurrency, { showSign: true })}
                              </td>
                              <td
                                className="num tabular-nums"
                                style={{
                                  fontWeight: 600,
                                  color: closingCmp < 0 ? '#BE123C' : undefined,
                                }}
                              >
                                {formatMoneyDisplay(day.closingBalance, reportCurrency)}
                              </td>
                              <td>
                                {warning ? (
                                  <div className="toolbar-inline" style={{ gap: 6 }}>
                                    <Badge tone={isShortfall ? 'red' : 'amber'}>{warning.kind}</Badge>
                                    <span className="tabular-nums" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                                      Gap: {formatMoneyDisplay(warning.gapToThreshold, reportCurrency)}
                                    </span>
                                  </div>
                                ) : (
                                  <Badge tone="green">OK</Badge>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="pagination-bar no-print">
                    <span>
                      Showing {(safePage - 1) * PAGE_SIZE + 1}–
                      {Math.min(safePage * PAGE_SIZE, filteredDays.length)} of {filteredDays.length} day(s)
                    </span>
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={safePage <= 1}
                        onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      >
                        <ChevronLeft size={14} />
                        Previous
                      </button>
                      <span>
                        Page {safePage} of {totalPages}
                      </span>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        disabled={safePage >= totalPages}
                        onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      >
                        Next
                        <ChevronRight size={14} />
                      </button>
                    </div>
                  </div>
                </>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}
