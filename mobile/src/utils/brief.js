import {
  ANALYST_CHECKLIST_ITEMS,
  BANKPILOT_GOVERNANCE_STATEMENT,
  CASH_FLOW_DISCLAIMER,
  FORECAST_MODELS,
  formatEnsembleWeightsSummary,
  getFriendlyErrorMessage,
} from '../api/mobileApi';
import { compareMoneyStrings, formatMoneyDisplay, isSyntheticSme, sumMoneyStrings } from './money';

export function computePortfolioIndicators(analysis) {
  if (!analysis) {
    return null;
  }

  const { cashFlow, invoiceSummary, forecast } = analysis;
  const days = Array.isArray(cashFlow?.days) ? cashFlow.days : [];
  const warnings = Array.isArray(cashFlow?.warnings) ? cashFlow.warnings : [];

  let endingCash = null;
  let endingCashDate = cashFlow?.endDate || null;
  let minCash = null;
  if (days.length > 0) {
    const lastDay = days[days.length - 1];
    endingCash = lastDay.closingBalance;
    endingCashDate = lastDay.date || endingCashDate;

    let minDay = days[0];
    for (let i = 1; i < days.length; i += 1) {
      if (compareMoneyStrings(days[i].closingBalance, minDay.closingBalance) < 0) {
        minDay = days[i];
      }
    }
    minCash = { amount: minDay.closingBalance, date: minDay.date };
  } else if (cashFlow?.opening?.amount != null) {
    endingCash = cashFlow.opening.amount;
    minCash = { amount: cashFlow.opening.amount, date: cashFlow.opening.date };
  }

  const shortfallCount = warnings.filter((w) => w.kind === 'POTENTIAL_CASH_SHORTFALL').length;
  const bufferCount = warnings.filter((w) => w.kind === 'BELOW_CONFIGURED_BUFFER').length;

  let overdueReceivables = null;
  let overduePayables = null;
  let statusMismatchCount = null;
  if (invoiceSummary) {
    const buckets = Array.isArray(invoiceSummary.buckets) ? invoiceSummary.buckets : [];
    const inflowBuckets = buckets.filter((b) => b.direction === 'INFLOW');
    const outflowBuckets = buckets.filter((b) => b.direction === 'OUTFLOW');

    overdueReceivables = {
      amount: sumMoneyStrings(inflowBuckets.map((b) => b.overdueOutstanding || '0.00')),
      count: inflowBuckets.reduce((acc, b) => acc + Number(b.overdueCount || 0), 0),
    };
    overduePayables = {
      amount: sumMoneyStrings(outflowBuckets.map((b) => b.overdueOutstanding || '0.00')),
      count: outflowBuckets.reduce((acc, b) => acc + Number(b.overdueCount || 0), 0),
    };

    const invoices = Array.isArray(invoiceSummary.invoices) ? invoiceSummary.invoices : [];
    statusMismatchCount = invoices.filter((inv) => Boolean(inv.statusMismatch)).length;
  }

  const forecasts = Array.isArray(forecast?.forecasts) ? forecast.forecasts : [];
  const forecast7d = forecasts.find((f) => Number(f.horizonDays) === 7) || null;
  const forecast30d = forecasts.find((f) => Number(f.horizonDays) === 30) || null;

  return {
    endingCash,
    endingCashDate,
    minCash,
    warningsCount: cashFlow ? warnings.length : null,
    shortfallCount,
    bufferCount,
    overdueReceivables,
    overduePayables,
    statusMismatchCount,
    forecast7d,
    forecast30d,
  };
}

export function buildMarkdownBrief({
  sme,
  draft,
  analysis,
  indicators,
  checklist,
  notes,
  selectedModel = 'ensemble_ml',
}) {
  const synthetic = isSyntheticSme(sme);
  const currency = sme.currency;
  const activeParams = analysis?.params || draft;
  const cashFlow = analysis?.cashFlow || null;
  const forecast = analysis?.forecast || null;
  const forecastError = analysis?.forecastError || null;

  const selectedModelMeta =
    FORECAST_MODELS.find((m) => m.id === selectedModel) || FORECAST_MODELS[0];
  const forecastModel = forecast?.model || null;
  const modelLabel = forecastModel
    ? `${forecastModel.name} (${forecastModel.version || selectedModelMeta.version})`
    : `${selectedModelMeta.id} (${selectedModelMeta.version} — forecast unavailable)`;
  const intervalMethod =
    forecastModel?.intervalMethod || 'split_conformal_past_rolling_residuals';
  const historyDays = forecast?.historyDays ?? cashFlow?.days?.length ?? 'N/A';
  const usesOpenInvoicesText = forecastModel
    ? forecastModel.usesOpenInvoices
      ? 'Yes'
      : 'No'
    : 'N/A';
  const openInvoiceCountText =
    forecastModel?.openInvoiceCount != null ? String(forecastModel.openInvoiceCount) : 'N/A';
  const activeMembersText =
    forecastModel?.activeMembers?.length > 0 ? forecastModel.activeMembers.join(', ') : 'N/A';
  const ensembleWeightsText =
    formatEnsembleWeightsSummary(forecastModel?.ensembleWeights) || 'N/A';

  const lines = [
    '# BankPilot Human-Governed Financial Review Brief',
    '',
    `> **Governance Boundary:** ${BANKPILOT_GOVERNANCE_STATEMENT}`,
    '',
  ];

  if (synthetic) {
    lines.push(
      `> **Synthetic Data Provenance (FS1):** ${sme.name} uses deterministically generated synthetic dataset records for verification and demonstration — not real SME performance or audited bank balances.`,
      '',
    );
  }

  lines.push(
    '## 1. Calculation Provenance',
    '',
    '| Field | Value |',
    '| --- | --- |',
    `| SME ID | ${sme.id} |`,
    `| SME Name | ${sme.name} |`,
    `| Synthetic Data Flag | ${synthetic ? 'YES (FS1 Synthetic)' : 'NO'} |`,
    `| Currency | ${currency} |`,
    `| Opening Date | ${activeParams?.openingDate || 'Not set'} |`,
    `| Explicit Opening Amount | ${activeParams?.openingAmount ? formatMoneyDisplay(activeParams.openingAmount, currency) : 'Not set'} |`,
    `| End / Cutoff Date | ${activeParams?.endDate || 'Not set'} |`,
    `| Warning Threshold | ${cashFlow?.warningThreshold != null ? formatMoneyDisplay(cashFlow.warningThreshold, currency) : 'N/A'} |`,
    `| Forecast Model & Version | ${modelLabel} |`,
    `| Interval Method | ${intervalMethod} |`,
    `| History Days | ${historyDays} |`,
    `| Invoice-Aware ML (usesOpenInvoices) | ${usesOpenInvoicesText} |`,
    `| Open Invoice Count | ${openInvoiceCountText} |`,
    `| Active Ensemble Members | ${activeMembersText} |`,
    `| Ensemble Weights | ${ensembleWeightsText} |`,
    '',
    '## 2. Audited Indicators',
    '',
  );

  if (!analysis || !indicators) {
    lines.push('_No portfolio analysis has been executed for this SME yet._', '');
  } else {
    const f7Text = indicators.forecast7d
      ? `${formatMoneyDisplay(indicators.forecast7d.predictedClosingBalance, currency)} (95% lower: ${formatMoneyDisplay(indicators.forecast7d.interval95?.lower, currency)})`
      : forecastError
        ? `Unavailable (${getFriendlyErrorMessage(forecastError)})`
        : 'Unavailable';
    const f30Text = indicators.forecast30d
      ? `${formatMoneyDisplay(indicators.forecast30d.predictedClosingBalance, currency)} (95% lower: ${formatMoneyDisplay(indicators.forecast30d.interval95?.lower, currency)})`
      : forecastError
        ? `Unavailable (${getFriendlyErrorMessage(forecastError)})`
        : 'Unavailable';

    lines.push(
      `- **Ending Cash:** ${indicators.endingCash != null ? formatMoneyDisplay(indicators.endingCash, currency) : 'N/A'}`,
      `- **Minimum Cash:** ${indicators.minCash ? `${formatMoneyDisplay(indicators.minCash.amount, currency)} on ${indicators.minCash.date}` : 'N/A'}`,
      `- **Liquidity Warnings:** ${indicators.warningsCount ?? 'N/A'}`,
      `- **Overdue Receivables (INFLOW):** ${indicators.overdueReceivables ? `${formatMoneyDisplay(indicators.overdueReceivables.amount, currency)} (${indicators.overdueReceivables.count} overdue)` : 'N/A'}`,
      `- **Overdue Payables (OUTFLOW):** ${indicators.overduePayables ? `${formatMoneyDisplay(indicators.overduePayables.amount, currency)} (${indicators.overduePayables.count} overdue)` : 'N/A'}`,
      `- **Invoice Status Mismatches:** ${indicators.statusMismatchCount ?? 'N/A'}`,
      `- **7d Forecast:** ${f7Text}`,
      `- **30d Forecast:** ${f30Text}`,
      '',
    );
  }

  lines.push('## 3. Human Analyst Review Checklist', '');
  for (const item of ANALYST_CHECKLIST_ITEMS) {
    const checked = Boolean(checklist?.[item.id]);
    lines.push(`- [${checked ? 'x' : ' '}] ${item.label}`);
  }

  lines.push(
    '',
    '## 4. Analyst Notes',
    '',
    notes?.trim() ? notes.trim() : '_No analyst notes recorded._',
    '',
    '## 5. Conditional Analysis Disclaimers',
    '',
    `- **Cash-Flow Roll-Forward:** ${CASH_FLOW_DISCLAIMER}`,
  );

  if (forecast?.disclaimer) {
    lines.push(`- **Forecasting:** ${forecast.disclaimer}`);
  }

  lines.push('');
  return lines.join('\n');
}
