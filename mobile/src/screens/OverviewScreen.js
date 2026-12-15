import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Badge from '../components/Badge';
import GlassCard from '../components/GlassCard';
import MobileCashFlowChart from '../components/MobileCashFlowChart';
import {
  CASH_FLOW_DISCLAIMER,
  FORECAST_MODELS,
  getCashFlow,
  getEnsembleWeightRows,
  getFinancialSummary,
  getForecast,
  getFriendlyErrorMessage,
} from '../api/mobileApi';
import { COLORS, RADII, SHADOWS, SPACING, TYPOGRAPHY, monoFont, tabularNums } from '../theme';
import {
  compareMoneyStrings,
  formatMoneyDisplay,
  isSyntheticSme,
  splitMoneyParts,
  subtractMoneyStrings,
  sumMoneyStrings,
} from '../utils/money';
import {
  canViewTechnicalDiagnostics,
  formatHorizonsLabel,
  getMaxSupportedHorizon,
  isDemoUser,
  validateHorizonsInput,
} from '../utils/forecastLimits';

const HORIZON_PRESETS = ['7,30', '7,14,30', '7,30,60'];

export function OverviewScreen({
  user,
  sme,
  params,
  refreshKey = 0,
  smesLoading = false,
  smesError = null,
  onRefreshSmes,
  canCreateSme = false,
  onOpenCreateSme,
  onOpenOpeningSheet,
  onApplyFs1Preset,
  fs1Preset,
}) {
  const [cashFlowState, setCashFlowState] = useState({ key: null, data: null });
  const [cashFlowLoading, setCashFlowLoading] = useState(false);
  const [cashFlowError, setCashFlowError] = useState(null);
  const [cashFlowNonce, setCashFlowNonce] = useState(0);
  const [summaryState, setSummaryState] = useState({ key: null, data: null });

  const [model, setModel] = useState('ensemble_ml');
  const [horizons, setHorizons] = useState('7,30');
  const [horizonsError, setHorizonsError] = useState(null);
  const [forecastState, setForecastState] = useState({ key: null, data: null });
  const [forecastLoading, setForecastLoading] = useState(false);
  const [forecastError, setForecastError] = useState(null);
  const [forecastNonce, setForecastNonce] = useState(0);

  const showTechnicalDiagnostics = canViewTechnicalDiagnostics(user);
  const demoUser = isDemoUser(user);
  const effectiveModel = showTechnicalDiagnostics ? model : 'ensemble_ml';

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
  const summaryData = summaryState.key === requestKey ? summaryState.data : null;
  const forecast = forecastState.key === requestKey ? forecastState.data : null;

  const historyDays = forecast?.historyDays ?? (cashFlowReport?.days?.length || null);
  const maxSupportedHorizon = getMaxSupportedHorizon(effectiveModel, historyDays);

  // Fetch deterministic daily cash-flow report independently.
  useEffect(() => {
    if (!requestKey) {
      setCashFlowState({ key: null, data: null });
      setSummaryState({ key: null, data: null });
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

    getFinancialSummary(smeId, { asOfDate: endDate, openingDate, openingAmount, currency }, controller.signal)
      .then((sumRes) => {
        if (!controller.signal.aborted) setSummaryState({ key: requestKey, data: sumRes });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSummaryState({ key: requestKey, data: null });
      });

    return () => controller.abort();
  }, [requestKey, smeId, openingDate, openingAmount, currency, endDate, cashFlowNonce, refreshKey]);

  // Fetch conditional forecast independently so 503/422 errors never block cash flow.
  useEffect(() => {
    if (!requestKey) {
      setForecastState({ key: null, data: null });
      setForecastError(null);
      setForecastLoading(false);
      return undefined;
    }

    const horizonCheck = validateHorizonsInput(horizons, {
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
  }, [
    requestKey,
    smeId,
    openingDate,
    openingAmount,
    currency,
    endDate,
    horizons,
    effectiveModel,
    forecastNonce,
    refreshKey,
  ]);

  const handleSelectHorizonsPreset = useCallback(
    (preset) => {
      const check = validateHorizonsInput(preset, {
        model: effectiveModel,
        historyDays,
      });
      if (!check.valid) {
        setHorizonsError(check.error);
        return;
      }
      setHorizonsError(null);
      setHorizons(check.normalized);
    },
    [effectiveModel, historyDays],
  );

  const handleRefreshAll = useCallback(() => {
    setCashFlowNonce((n) => n + 1);
    setForecastNonce((n) => n + 1);
  }, []);

  const kpis = useMemo(() => {
    if (!cashFlowReport) return null;
    const days = Array.isArray(cashFlowReport.days) ? cashFlowReport.days : [];
    const warnings = Array.isArray(cashFlowReport.warnings) ? cashFlowReport.warnings : [];
    const threshold = cashFlowReport.warningThreshold || '0.00';

    const openingAmountStr = cashFlowReport.opening?.amount ?? openingAmount ?? '0.00';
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
      if (w?.kind === 'POTENTIAL_CASH_SHORTFALL') {
        shortfallCount += 1;
      } else if (w?.kind === 'BELOW_CONFIGURED_BUFFER') {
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
      shortfallCount,
      belowBufferCount,
      totalWarnings: warnings.length,
    };
  }, [cashFlowReport, openingAmount, openingDate, endDate]);

  const sortedForecasts = useMemo(() => {
    if (!forecast || !Array.isArray(forecast.forecasts)) return [];
    return [...forecast.forecasts].sort((a, b) => a.horizonDays - b.horizonDays);
  }, [forecast]);

  const ensembleWeightRows = useMemo(
    () => getEnsembleWeightRows(forecast?.model?.ensembleWeights),
    [forecast],
  );

  const syntheticSme = isSyntheticSme(sme);
  const reportCurrency = cashFlowReport?.opening?.currency || currency;
  const heroParts = kpis ? splitMoneyParts(kpis.endingClosing, reportCurrency) : null;

  if (!sme) {
    if (smesLoading) {
      return (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.emptyContent}
          showsVerticalScrollIndicator={false}
        >
          <GlassCard style={styles.loadingCard}>
            <ActivityIndicator size="small" color={COLORS.cobalt} />
            <Text style={styles.loadingText}>Loading authorized SMEs…</Text>
          </GlassCard>
        </ScrollView>
      );
    }
    if (smesError) {
      return (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.emptyContent}
          showsVerticalScrollIndicator={false}
        >
          <GlassCard tone="danger" padding={20}>
            <View style={styles.errorHeader}>
              <Ionicons name="alert-circle-outline" size={20} color={COLORS.danger} />
              <Text style={styles.errorTitle}>Unable to load SMEs</Text>
            </View>
            <Text style={styles.errorBody}>{smesError}</Text>
            {typeof onRefreshSmes === 'function' && (
              <Pressable
                style={({ pressed }) => [styles.retryBtn, pressed && styles.btnPressed]}
                onPress={onRefreshSmes}
                accessibilityRole="button"
              >
                <Ionicons name="refresh-outline" size={16} color={COLORS.textPrimary} />
                <Text style={styles.retryBtnText}>Retry</Text>
              </Pressable>
            )}
          </GlassCard>
        </ScrollView>
      );
    }
    if (canCreateSme && typeof onOpenCreateSme === 'function') {
      return (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.emptyContent}
          showsVerticalScrollIndicator={false}
        >
          <GlassCard tone="default" padding={20}>
            <View style={styles.emptyIconWrap}>
              <Ionicons name="business-outline" size={26} color={COLORS.cobalt} />
            </View>
            <Text style={styles.emptyTitle}>Create Your First SME Workspace</Text>
            <Text style={styles.emptyBody}>
              Your registered account starts empty and isolated from synthetic demo data. Create your SME to enter an opening cash balance, add invoices, and track transactions.
            </Text>
            <Pressable
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.btnPressed]}
              onPress={onOpenCreateSme}
              accessibilityRole="button"
              accessibilityLabel="Create SME"
            >
              <Ionicons name="add-circle-outline" size={18} color={COLORS.white} />
              <Text style={styles.primaryBtnText}>Create SME</Text>
            </Pressable>
          </GlassCard>
        </ScrollView>
      );
    }
    const isAnalyst = user?.role === 'BANK_ANALYST';
    return (
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.emptyContent}
        showsVerticalScrollIndicator={false}
      >
        <GlassCard tone="default" padding={20}>
          <View style={styles.emptyIconWrap}>
            <Ionicons name="business-outline" size={26} color={COLORS.cobalt} />
          </View>
          <Text style={styles.emptyTitle}>
            {isAnalyst ? 'No Assigned SMEs for Audit' : 'No SME Workspace Selected'}
          </Text>
          <Text style={styles.emptyBody}>
            {isAnalyst
              ? 'No SMEs are currently assigned to your analyst account for read-only audit. Ask an administrator to assign SME access or tap Refresh.'
              : 'No SME workspace is currently available. Tap Refresh to check again.'}
          </Text>
          {typeof onRefreshSmes === 'function' && (
            <Pressable
              style={({ pressed }) => [styles.retryBtn, pressed && styles.btnPressed]}
              onPress={onRefreshSmes}
              accessibilityRole="button"
            >
              <Ionicons name="refresh-outline" size={16} color={COLORS.textPrimary} />
              <Text style={styles.retryBtnText}>Refresh SMEs</Text>
            </Pressable>
          )}
        </GlassCard>
      </ScrollView>
    );
  }

  if (!params) {
    return (
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.emptyContent}
        showsVerticalScrollIndicator={false}
      >
        <GlassCard tone="default" padding={20}>
          <View style={styles.emptyIconWrap}>
            <Ionicons name="wallet-outline" size={26} color={COLORS.cobalt} />
          </View>
          <Text style={styles.emptyTitle}>Explicit Opening Cash Required</Text>
          <Text style={styles.emptyBody}>
            {showTechnicalDiagnostics
              ? 'Enter an explicit opening balance, currency, and date window to compute daily cash-flow balances and conditional CM2 forecasts. Opening cash is never silently defaulted to 0.00.'
              : 'Enter an explicit opening balance, currency, and date window to compute daily cash-flow balances and conditional forecasts. Opening cash is never silently defaulted to 0.00.'}
          </Text>

          <View style={styles.emptyActions}>
            {typeof onOpenOpeningSheet === 'function' && (
              <Pressable
                style={({ pressed }) => [
                  styles.primaryBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={onOpenOpeningSheet}
                accessibilityRole="button"
                accessibilityLabel="Set Opening Cash"
              >
                <Ionicons name="create-outline" size={18} color={COLORS.white} />
                <Text style={styles.primaryBtnText}>Set Opening Cash</Text>
              </Pressable>
            )}

            {fs1Preset && typeof onApplyFs1Preset === 'function' && (
              <Pressable
                style={({ pressed }) => [
                  styles.presetBtn,
                  pressed && styles.btnPressed,
                ]}
                onPress={() => onApplyFs1Preset(fs1Preset)}
                accessibilityRole="button"
                accessibilityLabel="Load FS1 Synthetic Preset"
              >
                <Ionicons name="flask-outline" size={17} color={COLORS.warning} />
                <Text style={styles.presetBtnText}>
                  Load FS1 Synthetic Preset ({formatMoneyDisplay(fs1Preset.openingAmount, fs1Preset.currency)})
                </Text>
              </Pressable>
            )}
          </View>
        </GlassCard>
      </ScrollView>
    );
  }

  const netBadgeTone =
    kpis?.netDeltaCmp > 0 ? 'positive' : kpis?.netDeltaCmp < 0 ? 'danger' : 'neutral';

  const minTone =
    kpis && compareMoneyStrings(kpis.minBalance, '0.00') < 0
      ? 'danger'
      : kpis && compareMoneyStrings(kpis.minBalance, kpis.warningThreshold) < 0
        ? 'warning'
        : 'default';

  const warningTone =
    kpis && kpis.shortfallCount > 0
      ? 'danger'
      : kpis && kpis.belowBufferCount > 0
        ? 'warning'
        : 'default';

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      showsVerticalScrollIndicator={false}
      refreshControl={
        <RefreshControl
          refreshing={cashFlowLoading && Boolean(cashFlowReport)}
          onRefresh={handleRefreshAll}
          tintColor={COLORS.cobalt}
        />
      }
    >
      {/* Cash-flow loading & error states */}
      {cashFlowLoading && !cashFlowReport && (
        <GlassCard style={styles.loadingCard}>
          <ActivityIndicator size="small" color={COLORS.cobalt} />
          <Text style={styles.loadingText}>Computing daily cash-flow roll-forward…</Text>
        </GlassCard>
      )}

      {cashFlowError && (
        <GlassCard tone="danger">
          <View style={styles.errorHeader}>
            <Ionicons name="alert-circle-outline" size={20} color={COLORS.danger} />
            <Text style={styles.errorTitle}>Unable to load cash-flow report</Text>
          </View>
          <Text style={styles.errorBody}>{getFriendlyErrorMessage(cashFlowError)}</Text>
          <Pressable
            style={({ pressed }) => [styles.retryBtn, pressed && styles.btnPressed]}
            onPress={() => setCashFlowNonce((n) => n + 1)}
            accessibilityRole="button"
          >
            <Ionicons name="refresh-outline" size={16} color={COLORS.textPrimary} />
            <Text style={styles.retryBtnText}>Retry Cash Flow</Text>
          </Pressable>
        </GlassCard>
      )}

      {/* Hero Closing Cash Card + Trajectory Chart */}
      {cashFlowReport && kpis && heroParts && (
        <>
          <GlassCard padding={18}>
            <View style={styles.heroHeader}>
              <View style={styles.heroTitleCol}>
                <Text style={styles.heroLabel}>Closing Cash</Text>
                <Text style={styles.heroSub}>
                  Cutoff <Text style={styles.monoText}>{kpis.endDate}</Text> · {kpis.dayCount}{' '}
                  {kpis.dayCount === 1 ? 'day' : 'days'}
                </Text>
              </View>

              <View style={styles.heroBadges}>
                {syntheticSme && <Badge tone="warning" label="SYNTHETIC" />}
                <Badge
                  tone={netBadgeTone}
                  label={`${formatMoneyDisplay(kpis.netDelta, reportCurrency, {
                    showSign: true,
                  })} vs opening`}
                />
              </View>
            </View>

            <View
              style={styles.heroAmountRow}
              accessibilityLabel={`Closing Cash ${formatMoneyDisplay(
                kpis.endingClosing,
                reportCurrency,
              )}`}
            >
              <Text style={TYPOGRAPHY.heroAmount}>{heroParts.main}</Text>
              {Boolean(heroParts.cents) && (
                <Text style={TYPOGRAPHY.heroCents}>{heroParts.cents}</Text>
              )}
            </View>

            <MobileCashFlowChart
              days={cashFlowReport.days}
              forecast={forecast}
              warningThreshold={kpis.warningThreshold}
              currency={reportCurrency}
            />
          </GlassCard>

          {/* Compact 2x2 KPI Grid */}
          <View style={styles.kpiGrid}>
            <View style={styles.kpiRow}>
              <GlassCard style={styles.kpiCard} padding={14}>
                <Text style={styles.kpiLabel}>Opening Balance</Text>
                <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit>
                  {formatMoneyDisplay(kpis.openingAmount, reportCurrency)}
                </Text>
                <Text style={styles.kpiMeta}>As of {kpis.openingDate}</Text>
              </GlassCard>

              <GlassCard style={styles.kpiCard} tone={minTone} padding={14}>
                <Text style={styles.kpiLabel}>Minimum Balance</Text>
                <Text
                  style={[
                    styles.kpiValue,
                    minTone === 'danger' && styles.textDanger,
                    minTone === 'warning' && styles.textWarning,
                  ]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatMoneyDisplay(kpis.minBalance, reportCurrency)}
                </Text>
                <Text style={styles.kpiMeta}>On {kpis.minDate}</Text>
              </GlassCard>
            </View>

            <View style={styles.kpiRow}>
              <GlassCard style={styles.kpiCard} padding={14}>
                <Text style={styles.kpiLabel}>Total Inflows</Text>
                <Text
                  style={[styles.kpiValue, styles.textPositive]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                >
                  {formatMoneyDisplay(kpis.totalInflows, reportCurrency)}
                </Text>
                <Text style={styles.kpiMeta}>{kpis.dayCount}d window</Text>
              </GlassCard>

              <GlassCard style={styles.kpiCard} tone={warningTone} padding={14}>
                <Text style={styles.kpiLabel}>Outflows & Warnings</Text>
                <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit>
                  {formatMoneyDisplay(kpis.totalOutflows, reportCurrency)}
                </Text>
                <Text
                  style={[
                    styles.kpiMeta,
                    kpis.shortfallCount > 0
                      ? styles.textDanger
                      : kpis.belowBufferCount > 0
                        ? styles.textWarning
                        : null,
                  ]}
                >
                  {kpis.shortfallCount} shortfall · {kpis.belowBufferCount} buffer
                </Text>
              </GlassCard>
            </View>
          </View>

          {summaryData && (
            <GlassCard tone="default" padding={14}>
              <Text style={[TYPOGRAPHY.label, { marginBottom: 8 }]}>
                AR / AP Position (As of {summaryData.asOfDate})
              </Text>
              <View style={styles.kpiRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.kpiLabel}>Receivables Open</Text>
                  <Text
                    style={[styles.kpiValue, styles.textPositive]}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {formatMoneyDisplay(summaryData.receivablesOutstanding, reportCurrency)}
                  </Text>
                  <Text style={styles.kpiMeta}>
                    Overdue {formatMoneyDisplay(summaryData.receivablesOverdue, reportCurrency)}
                  </Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.kpiLabel}>Payables Open</Text>
                  <Text
                    style={styles.kpiValue}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    minimumFontScale={0.75}
                  >
                    {formatMoneyDisplay(summaryData.payablesOutstanding, reportCurrency)}
                  </Text>
                  <Text style={styles.kpiMeta}>
                    Overdue {formatMoneyDisplay(summaryData.payablesOverdue, reportCurrency)}
                  </Text>
                </View>
              </View>
            </GlassCard>
          )}
        </>
      )}

      {/* Forecast / Cash-Flow Outlook Card (Independent of Cash-Flow Errors) */}
      <GlassCard tone="default" padding={16}>
        <View style={styles.forecastHeader}>
          <View style={styles.forecastTitleWrap}>
            <View style={styles.forecastTitleRow}>
              <View style={styles.forecastIconBox}>
                <Ionicons name="analytics-outline" size={16} color={COLORS.cobalt} />
              </View>
              <Text style={TYPOGRAPHY.h3}>
                {showTechnicalDiagnostics ? 'CM2 Conditional Forecast' : 'Cash-Flow Outlook'}
              </Text>
              {showTechnicalDiagnostics && demoUser ? (
                <Badge tone="cobalt" label="Demo / Technical View" />
              ) : null}
            </View>
            <Text style={styles.forecastSub}>
              {showTechnicalDiagnostics
                ? 'Conformal 80% & 95% intervals from daily closing cash'
                : 'Expected balance & likely ranges from your daily cash history'}
            </Text>
          </View>

          <Pressable
            style={({ pressed }) => [
              styles.iconActionBtn,
              pressed && styles.btnPressed,
            ]}
            onPress={() => setForecastNonce((n) => n + 1)}
            disabled={forecastLoading}
            accessibilityRole="button"
            accessibilityLabel="Retry or refresh forecast"
          >
            {forecastLoading ? (
              <ActivityIndicator size="small" color={COLORS.cobalt} />
            ) : (
              <Ionicons name="refresh-outline" size={18} color={COLORS.textSecondary} />
            )}
          </Pressable>
        </View>

        {/* Horizon preset selector + dynamic guidance */}
        <View style={styles.horizonPickerSection}>
          <View style={styles.horizonPickerHeader}>
            <Text style={styles.horizonPickerLabel}>Forecast Horizons</Text>
            <Text style={styles.horizonGuidanceText}>
              {maxSupportedHorizon != null && maxSupportedHorizon > 0
                ? `Horizons 1–${maxSupportedHorizon}d · 7–90d recommended`
                : formatHorizonsLabel({ model: effectiveModel, historyDays })}
            </Text>
          </View>

          <View style={styles.horizonPresetRow}>
            {HORIZON_PRESETS.map((preset) => {
              const active = horizons === preset;
              const presetLabel = preset
                .split(',')
                .map((d) => `${d}d`)
                .join(' · ');
              return (
                <Pressable
                  key={preset}
                  style={({ pressed }) => [
                    styles.horizonChip,
                    active && styles.horizonChipActive,
                    pressed && styles.btnPressed,
                  ]}
                  onPress={() => handleSelectHorizonsPreset(preset)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`Horizons ${preset}`}
                >
                  <Text
                    style={[
                      styles.horizonChipText,
                      active && styles.horizonChipTextActive,
                    ]}
                  >
                    {presetLabel}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {horizonsError ? (
            <View style={styles.horizonsErrorBanner}>
              <Ionicons name="alert-circle-outline" size={15} color={COLORS.warning} />
              <Text style={styles.horizonsErrorText}>{horizonsError}</Text>
            </View>
          ) : null}
        </View>

        {/* Horizontal scrollable model picker chips (technical/demo users only) */}
        {showTechnicalDiagnostics ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.modelStrip}
          >
            {FORECAST_MODELS.map((m) => {
              const active = model === m.id;
              return (
                <Pressable
                  key={m.id}
                  style={({ pressed }) => [
                    styles.modelChip,
                    active && styles.modelChipActive,
                    pressed && styles.btnPressed,
                  ]}
                  onPress={() => setModel(m.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                >
                  <Text style={[styles.modelChipText, active && styles.modelChipTextActive]}>
                    {m.shortLabel}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        ) : null}

        {forecastLoading && !forecast && (
          <View style={styles.forecastLoadingBox}>
            <ActivityIndicator size="small" color={COLORS.cobalt} />
            <Text style={styles.loadingText}>Running conditional forecast…</Text>
          </View>
        )}

        {forecastError && (
          <GlassCard tone="warning" padding={14} style={styles.forecastErrorCard}>
            <View style={styles.errorHeader}>
              <Ionicons name="warning-outline" size={18} color={COLORS.warning} />
              <Text style={styles.forecastErrorTitle}>
                Forecast unavailable ({forecastError.status || 'Error'})
              </Text>
            </View>
            <Text style={styles.errorBody}>{getFriendlyErrorMessage(forecastError)}</Text>
            <Pressable
              style={({ pressed }) => [styles.retryBtn, pressed && styles.btnPressed]}
              onPress={() => setForecastNonce((n) => n + 1)}
              accessibilityRole="button"
            >
              <Ionicons name="refresh-outline" size={15} color={COLORS.textPrimary} />
              <Text style={styles.retryBtnText}>Retry Forecast</Text>
            </Pressable>
          </GlassCard>
        )}

        {forecast && (
          <View style={styles.forecastBody}>
            {/* Model capability & provenance pills (technical/demo users only) */}
            {showTechnicalDiagnostics ? (
              <View style={styles.badgeRow}>
                {Boolean(forecast.model?.version) && (
                  <Badge tone="cobalt" label={forecast.model.version} />
                )}
                {Boolean(forecast.model?.usesOpenInvoices) && (
                  <Badge tone="emerald" label="Invoice-Aware ML" />
                )}
                {forecast.model?.openInvoiceCount != null && (
                  <Badge
                    tone="neutral"
                    label={`Open Invoices: ${forecast.model.openInvoiceCount}`}
                  />
                )}
                {Array.isArray(forecast.model?.activeMembers) &&
                  forecast.model.activeMembers.length > 0 && (
                    <Badge
                      tone="neutral"
                      label={`Active Members: ${forecast.model.activeMembers.length}`}
                    />
                  )}
                {forecast.historyDays != null && (
                  <Badge tone="neutral" label={`${forecast.historyDays}d history`} />
                )}
              </View>
            ) : null}

            {/* Compact ensemble weights (technical/demo users only) */}
            {showTechnicalDiagnostics && ensembleWeightRows.length > 0 && (
              <GlassCard tone="inset" padding={12}>
                <Text style={styles.weightsTitle}>Ensemble Weights</Text>
                {ensembleWeightRows.map((row) => (
                  <View key={row.horizon} style={styles.weightRow}>
                    <Text style={styles.weightHorizon}>+{row.horizon}d</Text>
                    <Text style={styles.weightValues}>
                      {row.members.map((m) => `${m.member} ${m.percentText}`).join(' · ')}
                    </Text>
                  </View>
                ))}
              </GlassCard>
            )}

            {/* Horizon Cards */}
            <View style={styles.horizonList}>
              {sortedForecasts.map((item) => {
                const fcCurrency = forecast.currency || reportCurrency;
                return (
                  <GlassCard key={item.horizonDays} tone="inset" padding={14}>
                    <View style={styles.horizonTop}>
                      <View>
                        <Text style={styles.horizonLabel}>+{item.horizonDays} Day Horizon</Text>
                        <Text style={styles.horizonDate}>{item.targetDate}</Text>
                      </View>
                      {showTechnicalDiagnostics ? (
                        <Text style={styles.horizonPoint}>
                          {formatMoneyDisplay(item.predictedClosingBalance, fcCurrency)}
                        </Text>
                      ) : (
                        <View style={styles.horizonPointCol}>
                          <Text style={styles.horizonPointLabel}>Expected Balance</Text>
                          <Text style={styles.horizonPoint}>
                            {formatMoneyDisplay(item.predictedClosingBalance, fcCurrency)}
                          </Text>
                        </View>
                      )}
                    </View>

                    <View style={styles.intervalRows}>
                      <View style={styles.intervalRow}>
                        <Text style={styles.intervalTag}>
                          {showTechnicalDiagnostics ? '80% CI' : 'Likely Range (80%)'}
                        </Text>
                        <Text style={styles.intervalRange}>
                          {formatMoneyDisplay(item.interval80?.lower, fcCurrency)} →{' '}
                          {formatMoneyDisplay(item.interval80?.upper, fcCurrency)}
                        </Text>
                      </View>
                      <View style={styles.intervalRow}>
                        <Text style={styles.intervalTag}>
                          {showTechnicalDiagnostics ? '95% CI' : 'Conservative Range (95%)'}
                        </Text>
                        <Text style={styles.intervalRange}>
                          {formatMoneyDisplay(item.interval95?.lower, fcCurrency)} →{' '}
                          {formatMoneyDisplay(item.interval95?.upper, fcCurrency)}
                        </Text>
                      </View>
                    </View>
                  </GlassCard>
                );
              })}
            </View>
          </View>
        )}

        {/* Conditional-estimate disclaimer */}
        <View style={styles.disclaimerWrap}>
          <Ionicons name="information-circle-outline" size={15} color={COLORS.textMuted} />
          <Text style={styles.disclaimerText}>
            {forecast?.disclaimer || CASH_FLOW_DISCLAIMER}
          </Text>
        </View>
      </GlassCard>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  content: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xxl + 12,
    gap: SPACING.md,
  },
  emptyContent: {
    padding: SPACING.lg,
    paddingTop: SPACING.xxl,
  },
  emptyIconWrap: {
    width: 52,
    height: 52,
    borderRadius: 16,
    backgroundColor: COLORS.cobaltSoft,
    borderWidth: 1,
    borderColor: COLORS.cobaltBorder,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: SPACING.md,
  },
  emptyTitle: {
    ...TYPOGRAPHY.h2,
    marginBottom: SPACING.sm,
  },
  emptyBody: {
    ...TYPOGRAPHY.body,
    color: COLORS.textSecondary,
    marginBottom: SPACING.lg,
  },
  emptyActions: {
    gap: SPACING.sm,
  },
  primaryBtn: {
    minHeight: 48,
    borderRadius: RADII.md,
    backgroundColor: COLORS.cobalt,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: SPACING.lg,
    ...SHADOWS.subtle,
  },
  primaryBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.white,
  },
  presetBtn: {
    minHeight: 48,
    borderRadius: RADII.md,
    backgroundColor: COLORS.warningSoft,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: SPACING.lg,
  },
  presetBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.warning,
  },
  btnPressed: {
    opacity: 0.78,
  },
  loadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
  },
  loadingText: {
    ...TYPOGRAPHY.body,
    color: COLORS.textMuted,
  },
  errorHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  errorTitle: {
    ...TYPOGRAPHY.h3,
    color: COLORS.danger,
  },
  forecastErrorTitle: {
    ...TYPOGRAPHY.h3,
    color: COLORS.warning,
  },
  errorBody: {
    ...TYPOGRAPHY.caption,
    color: COLORS.textSecondary,
    marginBottom: SPACING.md,
  },
  retryBtn: {
    minHeight: 44,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
  },
  retryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  heroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  heroTitleCol: {
    flex: 1,
  },
  heroLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: 2,
  },
  heroSub: {
    ...TYPOGRAPHY.caption,
  },
  monoText: {
    fontFamily: monoFont,
    color: COLORS.textSecondary,
  },
  heroBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 6,
  },
  heroAmountRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    marginBottom: SPACING.xs,
  },
  kpiGrid: {
    gap: SPACING.sm,
  },
  kpiRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  kpiCard: {
    flex: 1,
  },
  kpiLabel: {
    ...TYPOGRAPHY.label,
    fontSize: 10.5,
    marginBottom: 6,
  },
  kpiValue: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
    marginBottom: 4,
  },
  kpiMeta: {
    ...TYPOGRAPHY.caption,
    fontSize: 11.5,
  },
  textPositive: {
    color: COLORS.positive,
  },
  textDanger: {
    color: COLORS.danger,
  },
  textWarning: {
    color: COLORS.warning,
  },
  forecastHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
  },
  forecastTitleWrap: {
    flex: 1,
  },
  forecastTitleRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 8,
    marginBottom: 2,
  },
  forecastIconBox: {
    width: 28,
    height: 28,
    borderRadius: 8,
    backgroundColor: COLORS.cobaltSoft,
    borderWidth: 1,
    borderColor: COLORS.cobaltBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  forecastSub: {
    ...TYPOGRAPHY.caption,
  },
  iconActionBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modelStrip: {
    gap: 8,
    paddingBottom: SPACING.md,
  },
  horizonPickerSection: {
    marginTop: SPACING.md,
    marginBottom: SPACING.sm,
    gap: SPACING.xs,
  },
  horizonPickerHeader: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 6,
  },
  horizonPickerLabel: {
    ...TYPOGRAPHY.label,
    fontSize: 10.5,
  },
  horizonGuidanceText: {
    ...TYPOGRAPHY.caption,
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
  horizonPresetRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingTop: 2,
  },
  horizonChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  horizonChipActive: {
    backgroundColor: COLORS.cobaltSoft,
    borderColor: COLORS.cobaltBorder,
  },
  horizonChipText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  horizonChipTextActive: {
    color: COLORS.cobalt,
    fontWeight: '700',
  },
  horizonsErrorBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    marginTop: 4,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.warningSoft,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
  },
  horizonsErrorText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    color: COLORS.warningInk,
    fontWeight: '500',
  },
  modelChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  modelChipActive: {
    backgroundColor: COLORS.cobalt,
    borderColor: COLORS.cobalt,
  },
  modelChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  modelChipTextActive: {
    color: COLORS.white,
  },
  forecastLoadingBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.md,
  },
  forecastErrorCard: {
    marginTop: SPACING.xs,
  },
  forecastBody: {
    gap: SPACING.md,
  },
  badgeRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  weightsTitle: {
    ...TYPOGRAPHY.label,
    fontSize: 10.5,
    marginBottom: 6,
  },
  weightRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 8,
    marginTop: 3,
  },
  weightHorizon: {
    fontFamily: monoFont,
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.cobalt,
    ...tabularNums,
  },
  weightValues: {
    flex: 1,
    fontSize: 12,
    color: COLORS.textSecondary,
    ...tabularNums,
  },
  horizonList: {
    gap: SPACING.sm,
  },
  horizonTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: SPACING.sm,
  },
  horizonLabel: {
    ...TYPOGRAPHY.label,
    color: COLORS.cobalt,
  },
  horizonDate: {
    fontFamily: monoFont,
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  horizonPointCol: {
    alignItems: 'flex-end',
  },
  horizonPointLabel: {
    ...TYPOGRAPHY.label,
    fontSize: 10,
    marginBottom: 2,
  },
  horizonPoint: {
    fontSize: 19,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  intervalRows: {
    gap: 4,
    paddingTop: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  intervalRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  intervalTag: {
    ...TYPOGRAPHY.caption,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  intervalRange: {
    fontSize: 12.5,
    color: COLORS.textSecondary,
    flexShrink: 1,
    textAlign: 'right',
    ...tabularNums,
  },
  disclaimerWrap: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    marginTop: SPACING.md,
    paddingTop: SPACING.sm,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  disclaimerText: {
    flex: 1,
    ...TYPOGRAPHY.caption,
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
});

export default OverviewScreen;
