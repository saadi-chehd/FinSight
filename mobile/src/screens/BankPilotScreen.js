import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  ANALYST_CHECKLIST_ITEMS,
  BANKPILOT_GOVERNANCE_STATEMENT,
  CASH_FLOW_DISCLAIMER,
  FORECAST_MODELS,
  formatEnsembleWeightsSummary,
  getCashFlow,
  getForecast,
  getFriendlyErrorMessage,
  getInvoiceSummary,
} from '../api/mobileApi';
import { COLORS, RADII, SPACING, TYPOGRAPHY, monoFont, tabularNums } from '../theme';
import { buildMarkdownBrief, computePortfolioIndicators } from '../utils/brief';
import {
  formatMoneyDisplay,
  getFs1PresetForSme,
  isSyntheticSme,
  validateOpeningParams,
} from '../utils/money';
import Badge from '../components/Badge';
import BankPilotCopilotCard from '../components/BankPilotCopilotCard';
import GlassCard from '../components/GlassCard';

export { buildMarkdownBrief };

const EMPTY_ROW_DRAFT = {
  openingDate: '',
  openingAmount: '',
  endDate: '',
};

export function BankPilotScreen({
  smes = [],
  smesLoading = false,
  smesError = null,
  onRefreshSmes,
}) {
  const [draftsBySme, setDraftsBySme] = useState({});
  const [errorsBySme, setErrorsBySme] = useState({});
  const [loadingBySme, setLoadingBySme] = useState({});
  const [analysisBySme, setAnalysisBySme] = useState({});
  const [portfolioMessage, setPortfolioMessage] = useState(null);
  const [portfolioBusy, setPortfolioBusy] = useState(false);

  const [selectedModel, setSelectedModel] = useState('ensemble_ml');
  const [dossierSmeId, setDossierSmeId] = useState(null);
  const [checklistBySme, setChecklistBySme] = useState({});
  const [notesBySme, setNotesBySme] = useState({});
  const [copilotBySme, setCopilotBySme] = useState({});

  const selectedModelMeta = useMemo(
    () => FORECAST_MODELS.find((m) => m.id === selectedModel) || FORECAST_MODELS[0],
    [selectedModel],
  );

  const portfolioStats = useMemo(() => {
    let syntheticCount = 0;
    let analyzedCount = 0;
    let totalWarnings = 0;
    let totalShortfalls = 0;
    let totalBuffers = 0;

    for (const sme of smes) {
      if (isSyntheticSme(sme)) syntheticCount += 1;
      const analysis = analysisBySme[sme.id];
      if (analysis) {
        analyzedCount += 1;
        const ind = computePortfolioIndicators(analysis);
        totalWarnings += ind?.warningsCount || 0;
        totalShortfalls += ind?.shortfallCount || 0;
        totalBuffers += ind?.bufferCount || 0;
      }
    }

    return {
      totalSmes: smes.length,
      syntheticCount,
      standardCount: smes.length - syntheticCount,
      analyzedCount,
      totalWarnings,
      totalShortfalls,
      totalBuffers,
    };
  }, [smes, analysisBySme]);

  const hasFs1Presets = useMemo(
    () => smes.some((sme) => Boolean(getFs1PresetForSme(sme))),
    [smes],
  );

  const getDraftForSme = useCallback(
    (smeId) => draftsBySme[smeId] || EMPTY_ROW_DRAFT,
    [draftsBySme],
  );

  const updateRowDraft = (smeId, field, value) => {
    setPortfolioMessage(null);
    setDraftsBySme((prev) => ({
      ...prev,
      [smeId]: {
        ...(prev[smeId] || EMPTY_ROW_DRAFT),
        [field]: value,
      },
    }));
    setErrorsBySme((prev) => {
      if (!prev[smeId]?.[field]) return prev;
      const nextRowErrors = { ...prev[smeId] };
      delete nextRowErrors[field];
      return {
        ...prev,
        [smeId]: nextRowErrors,
      };
    });
  };

  const handlePopulateFs1Presets = () => {
    setPortfolioMessage(null);
    setDraftsBySme((prev) => {
      const next = { ...prev };
      for (const sme of smes) {
        const preset = getFs1PresetForSme(sme);
        if (preset) {
          next[sme.id] = {
            openingDate: preset.openingDate,
            openingAmount: preset.openingAmount,
            endDate: preset.endDate,
          };
        }
      }
      return next;
    });
    setErrorsBySme((prev) => {
      const next = { ...prev };
      for (const sme of smes) {
        if (getFs1PresetForSme(sme)) {
          delete next[sme.id];
        }
      }
      return next;
    });
  };

  const runSmeAnalysis = useCallback(
    async (sme, normalizedParams) => {
      setLoadingBySme((prev) => ({ ...prev, [sme.id]: true }));
      try {
        const [cfRes, invRes, fcRes] = await Promise.allSettled([
          getCashFlow(sme.id, normalizedParams),
          getInvoiceSummary(sme.id, { asOfDate: normalizedParams.endDate }),
          getForecast(sme.id, {
            ...normalizedParams,
            horizons: '7,30',
            model: selectedModel,
          }),
        ]);

        setAnalysisBySme((prev) => ({
          ...prev,
          [sme.id]: {
            params: normalizedParams,
            cashFlow: cfRes.status === 'fulfilled' ? cfRes.value : null,
            cashFlowError: cfRes.status === 'rejected' ? cfRes.reason : null,
            invoiceSummary: invRes.status === 'fulfilled' ? invRes.value : null,
            invoiceError: invRes.status === 'rejected' ? invRes.reason : null,
            forecast: fcRes.status === 'fulfilled' ? fcRes.value : null,
            forecastError: fcRes.status === 'rejected' ? fcRes.reason : null,
            analyzedAt: new Date().toISOString(),
          },
        }));
      } finally {
        setLoadingBySme((prev) => ({ ...prev, [sme.id]: false }));
      }
    },
    [selectedModel],
  );

  const handleAnalyzeRow = async (sme) => {
    setPortfolioMessage(null);
    const draft = getDraftForSme(sme.id);
    const check = validateOpeningParams({
      openingDate: draft.openingDate,
      openingAmount: draft.openingAmount,
      currency: sme.currency,
      endDate: draft.endDate,
    });

    if (!check.valid) {
      setErrorsBySme((prev) => ({ ...prev, [sme.id]: check.errors }));
      return;
    }

    setErrorsBySme((prev) => {
      const next = { ...prev };
      delete next[sme.id];
      return next;
    });
    setDraftsBySme((prev) => ({
      ...prev,
      [sme.id]: {
        openingDate: check.normalized.openingDate,
        openingAmount: check.normalized.openingAmount,
        endDate: check.normalized.endDate,
      },
    }));

    await runSmeAnalysis(sme, check.normalized);
  };

  const handleAnalyzePopulated = async () => {
    setPortfolioMessage(null);
    const populatedSmes = smes.filter((sme) => {
      const d = getDraftForSme(sme.id);
      return Boolean(
        String(d.openingDate).trim() ||
          String(d.openingAmount).trim() ||
          String(d.endDate).trim(),
      );
    });

    if (populatedSmes.length === 0) {
      setPortfolioMessage(
        'Enter explicit opening date, opening amount, and end date for at least one SME (or tap Populate FS1 Presets) before analyzing.',
      );
      return;
    }

    const nextErrors = { ...errorsBySme };
    const validPairs = [];

    for (const sme of populatedSmes) {
      const draft = getDraftForSme(sme.id);
      const check = validateOpeningParams({
        openingDate: draft.openingDate,
        openingAmount: draft.openingAmount,
        currency: sme.currency,
        endDate: draft.endDate,
      });
      if (!check.valid) {
        nextErrors[sme.id] = check.errors;
      } else {
        delete nextErrors[sme.id];
        validPairs.push({ sme, normalized: check.normalized });
      }
    }

    setErrorsBySme(nextErrors);

    if (validPairs.length === 0) {
      return;
    }

    setDraftsBySme((prev) => {
      const next = { ...prev };
      for (const { sme, normalized } of validPairs) {
        next[sme.id] = {
          openingDate: normalized.openingDate,
          openingAmount: normalized.openingAmount,
          endDate: normalized.endDate,
        };
      }
      return next;
    });

    setPortfolioBusy(true);
    try {
      await Promise.all(
        validPairs.map(({ sme, normalized }) => runSmeAnalysis(sme, normalized)),
      );
    } finally {
      setPortfolioBusy(false);
    }
  };

  const dossierSme = useMemo(
    () => smes.find((s) => String(s.id) === String(dossierSmeId)) || null,
    [smes, dossierSmeId],
  );
  const dossierAnalysis = dossierSme ? analysisBySme[dossierSme.id] || null : null;
  const dossierIndicators = useMemo(
    () => computePortfolioIndicators(dossierAnalysis),
    [dossierAnalysis],
  );
  const dossierDraft = dossierSme ? getDraftForSme(dossierSme.id) : EMPTY_ROW_DRAFT;
  const dossierCopilotParams = useMemo(() => {
    if (!dossierSme) return null;
    if (dossierAnalysis?.params) return dossierAnalysis.params;
    const check = validateOpeningParams({
      openingDate: dossierDraft.openingDate,
      openingAmount: dossierDraft.openingAmount,
      currency: dossierSme.currency,
      endDate: dossierDraft.endDate,
    });
    return check.valid ? check.normalized : null;
  }, [dossierSme, dossierAnalysis, dossierDraft]);
  const dossierChecklist = dossierSme ? checklistBySme[dossierSme.id] || {} : {};
  const dossierNotes = dossierSme ? notesBySme[dossierSme.id] || '' : '';
  const dossierForecastModel = dossierAnalysis?.forecast?.model || null;
  const dossierEnsembleSummary = formatEnsembleWeightsSummary(
    dossierForecastModel?.ensembleWeights,
  );

  const updateCopilotState = useCallback((smeId, updater) => {
    setCopilotBySme((prev) => ({
      ...prev,
      [smeId]: typeof updater === 'function' ? updater(prev[smeId]) : updater,
    }));
  }, []);

  const toggleChecklistItem = (smeId, itemId) => {
    setChecklistBySme((prev) => ({
      ...prev,
      [smeId]: {
        ...(prev[smeId] || {}),
        [itemId]: !prev[smeId]?.[itemId],
      },
    }));
  };

  const updateAnalystNotes = (smeId, value) => {
    setNotesBySme((prev) => ({
      ...prev,
      [smeId]: value,
    }));
  };

  const handleShareBrief = async () => {
    if (!dossierSme) return;
    const markdown = buildMarkdownBrief({
      sme: dossierSme,
      draft: dossierDraft,
      analysis: dossierAnalysis,
      indicators: dossierIndicators,
      checklist: dossierChecklist,
      notes: dossierNotes,
      selectedModel,
    });
    try {
      await Share.share({
        title: `BankPilot Review Brief — ${dossierSme.name}`,
        message: markdown,
      });
    } catch (err) {
      Alert.alert('Share Failed', err?.message || 'Unable to export review brief.');
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      keyboardShouldPersistTaps="handled"
      refreshControl={
        onRefreshSmes ? (
          <RefreshControl
            refreshing={Boolean(smesLoading && smes.length > 0)}
            onRefresh={onRefreshSmes}
            tintColor={COLORS.emerald}
          />
        ) : undefined
      }
    >
      {/* Clean Frosted-Rose Left-Accent Governance Boundary Card */}
      <GlassCard style={styles.governanceCard}>
        <View style={styles.governanceRow}>
          <View style={styles.governanceIcon}>
            <Ionicons name="shield-outline" size={20} color={COLORS.danger} />
          </View>
          <View style={styles.governanceContent}>
            <Text style={styles.governanceTitle}>Human-Governed Financial Review Boundary</Text>
            <Text style={styles.governanceText}>{BANKPILOT_GOVERNANCE_STATEMENT}</Text>
          </View>
        </View>
      </GlassCard>

      {smesError && smes.length === 0 && (
        <GlassCard tone="rose">
          <Text style={styles.errorTitle}>Unable to load SME registry</Text>
          <Text style={styles.errorText}>{getFriendlyErrorMessage(smesError)}</Text>
          {onRefreshSmes && (
            <Pressable
              accessibilityRole="button"
              onPress={onRefreshSmes}
              style={styles.inlineRetryBtn}
            >
              <Text style={styles.inlineRetryText}>Retry</Text>
            </Pressable>
          )}
        </GlassCard>
      )}

      {/* Portfolio KPI Summary */}
      {smes.length > 0 && (
        <View style={styles.summaryGrid}>
          <GlassCard padding={12} style={styles.summaryCard}>
            <Text style={styles.kpiLabel}>Portfolio Entities</Text>
            <Text style={styles.kpiBig}>{portfolioStats.totalSmes}</Text>
            <Text style={styles.kpiMeta}>
              {portfolioStats.syntheticCount} FS1 synthetic · {portfolioStats.standardCount} std
            </Text>
          </GlassCard>

          <GlassCard padding={12} style={styles.summaryCard}>
            <Text style={styles.kpiLabel}>Analyzed / Warnings</Text>
            <Text style={styles.kpiBig}>
              {portfolioStats.analyzedCount}/{portfolioStats.totalSmes}
            </Text>
            <Text style={styles.kpiMeta}>
              {portfolioStats.analyzedCount > 0
                ? `${portfolioStats.totalWarnings} warn (${portfolioStats.totalShortfalls} shortfall)`
                : 'Explicit opening required'}
            </Text>
          </GlassCard>
        </View>
      )}

      {/* CM2 Forecast Model Chips + Batch Actions */}
      <GlassCard>
        <View style={styles.cardHeader}>
          <View style={styles.cardTitleWrap}>
            <Text style={styles.cardTitle}>Portfolio Forecast Model</Text>
            <Text style={styles.cardSubtitle}>
              {selectedModelMeta.shortLabel} ·{' '}
              {selectedModelMeta.invoiceAware ? 'Uses open invoices' : 'Cash-only'}
            </Text>
          </View>
          {onRefreshSmes && (
            <Pressable
              accessibilityRole="button"
              onPress={onRefreshSmes}
              disabled={smesLoading}
              style={styles.miniRefresh}
            >
              <Ionicons name="refresh" size={15} color={COLORS.emerald} />
              <Text style={styles.miniRefreshText}>Refresh</Text>
            </Pressable>
          )}
        </View>

        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.modelChipsRow}
        >
          {FORECAST_MODELS.map((model) => {
            const active = selectedModel === model.id;
            return (
              <Pressable
                key={model.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => setSelectedModel(model.id)}
                style={[styles.modelChip, active && styles.modelChipActive]}
              >
                <Text style={[styles.modelChipText, active && styles.modelChipTextActive]}>
                  {model.shortLabel}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        <View style={styles.batchActions}>
          <Pressable
            accessibilityRole="button"
            onPress={handlePopulateFs1Presets}
            disabled={!hasFs1Presets}
            style={[styles.presetBtn, !hasFs1Presets && styles.btnDisabled]}
          >
            <Ionicons name="flask-outline" size={15} color={COLORS.warning} />
            <Text style={styles.presetBtnText}>Populate FS1 Presets (Demo Only)</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            onPress={handleAnalyzePopulated}
            disabled={portfolioBusy || smes.length === 0}
            style={[styles.primaryBtn, (portfolioBusy || smes.length === 0) && styles.btnDisabled]}
          >
            {portfolioBusy ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Ionicons name="play" size={15} color={COLORS.white} />
            )}
            <Text style={styles.primaryBtnText}>
              {portfolioBusy ? 'Analyzing…' : 'Analyze Populated'}
            </Text>
          </Pressable>
        </View>

        {portfolioMessage && (
          <GlassCard tone="amber" padding={12} style={styles.portfolioAlert}>
            <Text style={styles.amberNoticeText}>{portfolioMessage}</Text>
          </GlassCard>
        )}
      </GlassCard>

      {/* Per-SME Cards */}
      {smesLoading && smes.length === 0 ? (
        <GlassCard>
          <View style={styles.loadingRow}>
            <ActivityIndicator color={COLORS.emerald} />
            <Text style={styles.loadingText}>Loading SME portfolio…</Text>
          </View>
        </GlassCard>
      ) : smes.length === 0 ? (
        <GlassCard>
          <View style={styles.emptyBlock}>
            <Ionicons name="business-outline" size={28} color={COLORS.textMuted} />
            <Text style={styles.emptyTitle}>No SMEs available for BankPilot review</Text>
            <Text style={styles.emptyText}>
              Load SME records into PostgreSQL and refresh to inspect multi-SME liquidity
              indicators and human-governed review dossiers.
            </Text>
          </View>
        </GlassCard>
      ) : (
        <View style={styles.stack}>
          {smes.map((sme) => {
            const draft = getDraftForSme(sme.id);
            const rowErrors = errorsBySme[sme.id] || {};
            const isRowLoading = Boolean(loadingBySme[sme.id]);
            const analysis = analysisBySme[sme.id] || null;
            const indicators = computePortfolioIndicators(analysis);
            const synthetic = isSyntheticSme(sme);
            const hasShortfall = (indicators?.shortfallCount || 0) > 0;
            const hasWarnings = (indicators?.warningsCount || 0) > 0;

            return (
              <GlassCard
                key={sme.id}
                style={[
                  hasShortfall && styles.smeCardShortfall,
                  !hasShortfall && hasWarnings && styles.smeCardWarning,
                ]}
              >
                {/* SME Identity Header */}
                <View style={styles.smeHeader}>
                  <View style={styles.smeNameCol}>
                    <Text style={styles.smeName}>{sme.name}</Text>
                    <Text style={styles.smeId}>SME #{sme.id}</Text>
                  </View>
                  <View style={styles.badgeRow}>
                    <Badge tone="cobalt">{sme.currency}</Badge>
                    {synthetic && <Badge tone="amber">SYNTHETIC</Badge>}
                  </View>
                </View>

                {/* Explicit Opening Inputs (starting blank) */}
                <View style={styles.inputsStack}>
                  <View style={styles.twoColRow}>
                    <View style={styles.colField}>
                      <Text style={styles.fieldLabel}>Opening Date</Text>
                      <TextInput
                        value={draft.openingDate}
                        onChangeText={(val) => updateRowDraft(sme.id, 'openingDate', val)}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor={COLORS.textCents}
                        autoCapitalize="none"
                        style={[
                          styles.input,
                          styles.monoInput,
                          rowErrors.openingDate && styles.inputError,
                        ]}
                      />
                      {rowErrors.openingDate && (
                        <Text style={styles.fieldError}>{rowErrors.openingDate}</Text>
                      )}
                    </View>

                    <View style={styles.colField}>
                      <Text style={styles.fieldLabel}>End Date</Text>
                      <TextInput
                        value={draft.endDate}
                        onChangeText={(val) => updateRowDraft(sme.id, 'endDate', val)}
                        placeholder="YYYY-MM-DD"
                        placeholderTextColor={COLORS.textCents}
                        autoCapitalize="none"
                        style={[
                          styles.input,
                          styles.monoInput,
                          rowErrors.endDate && styles.inputError,
                        ]}
                      />
                      {rowErrors.endDate && (
                        <Text style={styles.fieldError}>{rowErrors.endDate}</Text>
                      )}
                    </View>
                  </View>

                  <View style={styles.fieldGroupCompact}>
                    <Text style={styles.fieldLabel}>
                      Explicit Opening Cash ({sme.currency})
                    </Text>
                    <TextInput
                      value={draft.openingAmount}
                      onChangeText={(val) => updateRowDraft(sme.id, 'openingAmount', val)}
                      keyboardType="decimal-pad"
                      placeholder="Explicit amount (never defaulted to 0.00)"
                      placeholderTextColor={COLORS.textCents}
                      style={[
                        styles.input,
                        styles.monoInput,
                        rowErrors.openingAmount && styles.inputError,
                      ]}
                    />
                    {rowErrors.openingAmount && (
                      <Text style={styles.fieldError}>{rowErrors.openingAmount}</Text>
                    )}
                  </View>
                </View>

                {/* Row Actions */}
                <View style={styles.smeActions}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => handleAnalyzeRow(sme)}
                    disabled={isRowLoading}
                    style={[styles.analyzeBtn, isRowLoading && styles.btnDisabled]}
                  >
                    {isRowLoading ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Ionicons name="analytics-outline" size={15} color={COLORS.white} />
                    )}
                    <Text style={styles.analyzeBtnText}>
                      {isRowLoading ? 'Analyzing…' : 'Analyze'}
                    </Text>
                  </Pressable>

                  <Pressable
                    accessibilityRole="button"
                    onPress={() => setDossierSmeId(sme.id)}
                    style={styles.secondaryBtn}
                  >
                    <Ionicons name="document-text-outline" size={15} color={COLORS.textSecondary} />
                    <Text style={styles.secondaryBtnText}>Open Dossier</Text>
                  </Pressable>
                </View>

                {/* Compact Audited Indicators */}
                {analysis && indicators && (
                  <View style={styles.indicatorsPanel}>
                    {analysis.cashFlowError && (
                      <Text style={styles.fieldError}>
                        Cash-Flow Error: {getFriendlyErrorMessage(analysis.cashFlowError)}
                      </Text>
                    )}
                    {analysis.invoiceError && (
                      <Text style={styles.fieldError}>
                        Invoice Summary Error: {getFriendlyErrorMessage(analysis.invoiceError)}
                      </Text>
                    )}

                    <View style={styles.indicatorGrid}>
                      <View style={styles.indicatorCell}>
                        <Text style={styles.kpiLabel}>Ending Cash</Text>
                        <Text
                          style={styles.indicatorVal}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.75}
                        >
                          {indicators.endingCash != null
                            ? formatMoneyDisplay(indicators.endingCash, sme.currency)
                            : '—'}
                        </Text>
                        <Text style={styles.kpiMeta}>{indicators.endingCashDate || 'Cutoff'}</Text>
                      </View>

                      <View style={styles.indicatorCell}>
                        <Text style={styles.kpiLabel}>Min Cash</Text>
                        <Text
                          style={styles.indicatorVal}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.75}
                        >
                          {indicators.minCash
                            ? formatMoneyDisplay(indicators.minCash.amount, sme.currency)
                            : '—'}
                        </Text>
                        <Text style={styles.kpiMeta}>{indicators.minCash?.date || 'Window low'}</Text>
                      </View>
                    </View>

                    <View style={styles.indicatorGrid}>
                      <View style={styles.indicatorCell}>
                        <Text style={styles.kpiLabel}>Warnings / Mismatches</Text>
                        <View style={styles.inlineBadges}>
                          <Badge
                            tone={
                              indicators.shortfallCount > 0
                                ? 'rose'
                                : (indicators.warningsCount || 0) > 0
                                  ? 'amber'
                                  : 'green'
                            }
                          >
                            {indicators.warningsCount != null
                              ? `${indicators.warningsCount} warn`
                              : '—'}
                          </Badge>
                          <Badge tone={(indicators.statusMismatchCount || 0) > 0 ? 'amber' : 'neutral'}>
                            {indicators.statusMismatchCount != null
                              ? `${indicators.statusMismatchCount} mismatch`
                              : '—'}
                          </Badge>
                        </View>
                      </View>

                      <View style={styles.indicatorCell}>
                        <Text style={styles.kpiLabel}>Overdue AR / AP (Gross)</Text>
                        <Text style={styles.grossLine}>
                          AR:{' '}
                          {indicators.overdueReceivables
                            ? `${formatMoneyDisplay(indicators.overdueReceivables.amount, sme.currency)} (${indicators.overdueReceivables.count})`
                            : '—'}
                        </Text>
                        <Text style={styles.grossLine}>
                          AP:{' '}
                          {indicators.overduePayables
                            ? `${formatMoneyDisplay(indicators.overduePayables.amount, sme.currency)} (${indicators.overduePayables.count})`
                            : '—'}
                        </Text>
                      </View>
                    </View>

                    {/* Forecast block with graceful degradation */}
                    <View style={styles.forecastBox}>
                      {analysis.forecastError ? (
                        <View style={styles.forecastErrRow}>
                          <Badge tone="amber">Forecast unavailable</Badge>
                          <Text style={styles.kpiMeta}>
                            {getFriendlyErrorMessage(analysis.forecastError)}
                          </Text>
                        </View>
                      ) : indicators.forecast7d || indicators.forecast30d ? (
                        <View style={styles.forecastData}>
                          <View style={styles.forecastModelRow}>
                            {analysis.forecast?.model?.usesOpenInvoices && (
                              <Badge tone="emerald">Invoice-Aware ML</Badge>
                            )}
                            <Text style={styles.forecastModelMeta}>
                              {analysis.forecast?.model?.name || selectedModel} (
                              {analysis.forecast?.model?.version || selectedModelMeta.version})
                            </Text>
                          </View>
                          {indicators.forecast7d && (
                            <Text style={styles.forecastRowText}>
                              7d:{' '}
                              {formatMoneyDisplay(
                                indicators.forecast7d.predictedClosingBalance,
                                sme.currency,
                              )}{' '}
                              (95% L:{' '}
                              {formatMoneyDisplay(
                                indicators.forecast7d.interval95?.lower,
                                sme.currency,
                              )}
                              )
                            </Text>
                          )}
                          {indicators.forecast30d && (
                            <Text style={styles.forecastRowText}>
                              30d:{' '}
                              {formatMoneyDisplay(
                                indicators.forecast30d.predictedClosingBalance,
                                sme.currency,
                              )}{' '}
                              (95% L:{' '}
                              {formatMoneyDisplay(
                                indicators.forecast30d.interval95?.lower,
                                sme.currency,
                              )}
                              )
                            </Text>
                          )}
                        </View>
                      ) : (
                        <Text style={styles.kpiMeta}>No forecast horizons returned.</Text>
                      )}
                    </View>
                  </View>
                )}
              </GlassCard>
            );
          })}
        </View>
      )}

      {/* Review Dossier Modal */}
      <Modal
        visible={Boolean(dossierSme)}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setDossierSmeId(null)}
      >
        <SafeAreaView style={styles.modalRoot} edges={['top', 'bottom']}>
          <KeyboardAvoidingView
            style={styles.modalKeyboardWrap}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          >
            {dossierSme && (
              <>
                <View style={styles.modalHeader}>
                  <View style={styles.modalTitleCol}>
                    <Text style={styles.modalTitle}>Review Dossier</Text>
                    <Text style={styles.modalSubtitle} numberOfLines={1}>
                      {dossierSme.name} · {dossierSme.currency} · Read-Only Audit
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Close review dossier"
                    onPress={() => setDossierSmeId(null)}
                    style={styles.modalCloseBtn}
                  >
                    <Ionicons name="close" size={20} color={COLORS.textSecondary} />
                  </Pressable>
                </View>

              <ScrollView
                contentContainerStyle={styles.modalScroll}
                keyboardShouldPersistTaps="handled"
              >
                {isSyntheticSme(dossierSme) && (
                  <GlassCard tone="amber">
                    <View style={styles.governanceRow}>
                      <Ionicons name="flask-outline" size={18} color={COLORS.warning} />
                      <View style={styles.governanceContent}>
                        <Text style={styles.provenanceTitle}>Synthetic Data Provenance (FS1)</Text>
                        <Text style={styles.amberNoticeText}>
                          {dossierSme.name} uses deterministically generated synthetic records for
                          demonstration — not real SME performance or audited bank balances.
                        </Text>
                      </View>
                    </View>
                  </GlassCard>
                )}

                {dossierAnalysis?.cashFlowError && (
                  <GlassCard tone="rose">
                    <Text style={styles.errorText}>
                      Cash-Flow Error: {getFriendlyErrorMessage(dossierAnalysis.cashFlowError)}
                    </Text>
                  </GlassCard>
                )}
                {dossierAnalysis?.invoiceError && (
                  <GlassCard tone="rose">
                    <Text style={styles.errorText}>
                      Invoice Error: {getFriendlyErrorMessage(dossierAnalysis.invoiceError)}
                    </Text>
                  </GlassCard>
                )}
                {dossierAnalysis?.forecastError && (
                  <GlassCard tone="amber">
                    <Text style={styles.amberNoticeText}>
                      Forecast Unavailable: {getFriendlyErrorMessage(dossierAnalysis.forecastError)}
                    </Text>
                  </GlassCard>
                )}

                {/* Audited Indicators */}
                {dossierIndicators && (
                  <GlassCard>
                    <Text style={styles.sectionLabel}>Audited Indicators</Text>
                    <View style={styles.indicatorGrid}>
                      <View style={styles.indicatorCell}>
                        <Text style={styles.kpiLabel}>Ending Cash</Text>
                        <Text
                          style={styles.indicatorVal}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.75}
                        >
                          {dossierIndicators.endingCash != null
                            ? formatMoneyDisplay(dossierIndicators.endingCash, dossierSme.currency)
                            : '—'}
                        </Text>
                        <Text style={styles.kpiMeta}>
                          {dossierIndicators.endingCashDate || 'Cutoff'}
                        </Text>
                      </View>
                      <View style={styles.indicatorCell}>
                        <Text style={styles.kpiLabel}>Minimum Cash</Text>
                        <Text
                          style={styles.indicatorVal}
                          numberOfLines={1}
                          adjustsFontSizeToFit
                          minimumFontScale={0.75}
                        >
                          {dossierIndicators.minCash
                            ? formatMoneyDisplay(
                                dossierIndicators.minCash.amount,
                                dossierSme.currency,
                              )
                            : '—'}
                        </Text>
                        <Text style={styles.kpiMeta}>
                          {dossierIndicators.minCash?.date || 'Window low'}
                        </Text>
                      </View>
                    </View>

                    <View style={[styles.indicatorGrid, { marginTop: SPACING.sm }]}>
                      <View style={styles.indicatorCell}>
                        <Text style={styles.kpiLabel}>Overdue AR (INFLOW)</Text>
                        <Text style={styles.grossLine}>
                          {dossierIndicators.overdueReceivables
                            ? `${formatMoneyDisplay(dossierIndicators.overdueReceivables.amount, dossierSme.currency)} (${dossierIndicators.overdueReceivables.count})`
                            : '—'}
                        </Text>
                      </View>
                      <View style={styles.indicatorCell}>
                        <Text style={styles.kpiLabel}>Overdue AP (OUTFLOW)</Text>
                        <Text style={styles.grossLine}>
                          {dossierIndicators.overduePayables
                            ? `${formatMoneyDisplay(dossierIndicators.overduePayables.amount, dossierSme.currency)} (${dossierIndicators.overduePayables.count})`
                            : '—'}
                        </Text>
                      </View>
                    </View>

                    <View style={[styles.forecastBox, { marginTop: SPACING.sm }]}>
                      <Text style={styles.forecastRowText}>
                        7d:{' '}
                        {dossierIndicators.forecast7d
                          ? `${formatMoneyDisplay(dossierIndicators.forecast7d.predictedClosingBalance, dossierSme.currency)} (95% L: ${formatMoneyDisplay(dossierIndicators.forecast7d.interval95?.lower, dossierSme.currency)})`
                          : 'Unavailable'}
                      </Text>
                      <Text style={styles.forecastRowText}>
                        30d:{' '}
                        {dossierIndicators.forecast30d
                          ? `${formatMoneyDisplay(dossierIndicators.forecast30d.predictedClosingBalance, dossierSme.currency)} (95% L: ${formatMoneyDisplay(dossierIndicators.forecast30d.interval95?.lower, dossierSme.currency)})`
                          : 'Unavailable'}
                      </Text>
                    </View>
                  </GlassCard>
                )}

                {/* AI Analyst Copilot */}
                <BankPilotCopilotCard
                  sme={dossierSme}
                  params={dossierCopilotParams}
                  selectedModel={selectedModel}
                  copilotState={copilotBySme[dossierSme.id]}
                  onUpdateState={updateCopilotState}
                />

                {/* Full Calculation Provenance */}
                <GlassCard>
                  <Text style={styles.sectionLabel}>Calculation Provenance</Text>
                  <View style={styles.provList}>
                    <ProvenanceRow label="SME ID" value={String(dossierSme.id)} mono />
                    <ProvenanceRow
                      label="Synthetic Flag"
                      value={isSyntheticSme(dossierSme) ? 'YES (FS1 Synthetic)' : 'NO'}
                    />
                    <ProvenanceRow
                      label="Opening Date"
                      value={
                        dossierAnalysis?.params?.openingDate || dossierDraft.openingDate || 'Not set'
                      }
                      mono
                    />
                    <ProvenanceRow
                      label="Explicit Opening"
                      value={
                        dossierAnalysis?.params?.openingAmount
                          ? formatMoneyDisplay(
                              dossierAnalysis.params.openingAmount,
                              dossierSme.currency,
                            )
                          : dossierDraft.openingAmount
                            ? formatMoneyDisplay(dossierDraft.openingAmount, dossierSme.currency)
                            : 'Not set'
                      }
                      mono
                    />
                    <ProvenanceRow
                      label="End / Cutoff Date"
                      value={dossierAnalysis?.params?.endDate || dossierDraft.endDate || 'Not set'}
                      mono
                    />
                    <ProvenanceRow
                      label="Warning Threshold"
                      value={
                        dossierAnalysis?.cashFlow?.warningThreshold != null
                          ? formatMoneyDisplay(
                              dossierAnalysis.cashFlow.warningThreshold,
                              dossierSme.currency,
                            )
                          : 'N/A'
                      }
                      mono
                    />
                    <ProvenanceRow
                      label="Forecast Model"
                      value={
                        dossierForecastModel
                          ? `${dossierForecastModel.name} (${dossierForecastModel.version || selectedModelMeta.version})`
                          : `${selectedModelMeta.id} (${selectedModelMeta.version})`
                      }
                      mono
                    />
                    <ProvenanceRow
                      label="Interval Method"
                      value={
                        dossierForecastModel?.intervalMethod ||
                        'split_conformal_past_rolling_residuals'
                      }
                      mono
                    />
                    <ProvenanceRow
                      label="usesOpenInvoices"
                      value={
                        dossierForecastModel
                          ? dossierForecastModel.usesOpenInvoices
                            ? 'Yes (Invoice-Aware)'
                            : 'No (Cash-Only)'
                          : 'N/A'
                      }
                    />
                    <ProvenanceRow
                      label="Open Invoice Count"
                      value={
                        dossierForecastModel?.openInvoiceCount != null
                          ? String(dossierForecastModel.openInvoiceCount)
                          : 'N/A'
                      }
                      mono
                    />
                    <ProvenanceRow
                      label="Active Members"
                      value={
                        dossierForecastModel?.activeMembers?.length > 0
                          ? dossierForecastModel.activeMembers.join(', ')
                          : 'N/A'
                      }
                      mono
                    />
                    <ProvenanceRow
                      label="Ensemble Weights"
                      value={dossierEnsembleSummary || 'N/A'}
                    />
                  </View>
                </GlassCard>

                {/* 5-Item Interactive Analyst Checklist */}
                <GlassCard>
                  <Text style={styles.sectionLabel}>Human Analyst Review Checklist</Text>
                  <View style={styles.checklistStack}>
                    {ANALYST_CHECKLIST_ITEMS.map((item) => {
                      const checked = Boolean(dossierChecklist[item.id]);
                      return (
                        <Pressable
                          key={item.id}
                          accessibilityRole="checkbox"
                          accessibilityState={{ checked }}
                          onPress={() => toggleChecklistItem(dossierSme.id, item.id)}
                          style={[styles.checklistRow, checked && styles.checklistRowChecked]}
                        >
                          <Ionicons
                            name={checked ? 'checkbox' : 'square-outline'}
                            size={20}
                            color={checked ? COLORS.emerald : COLORS.textMuted}
                          />
                          <Text style={[styles.checklistText, checked && styles.checklistTextChecked]}>
                            {item.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </GlassCard>

                {/* Analyst Notes */}
                <GlassCard>
                  <Text style={styles.sectionLabel}>Analyst Notes</Text>
                  <TextInput
                    multiline
                    numberOfLines={5}
                    value={dossierNotes}
                    onChangeText={(val) => updateAnalystNotes(dossierSme.id, val)}
                    placeholder="Document manual bank statement verification, status-mismatch invoice follow-up, or conformal bound notes..."
                    placeholderTextColor={COLORS.textCents}
                    textAlignVertical="top"
                    style={styles.notesInput}
                  />
                </GlassCard>

                {/* Conditional Disclaimers */}
                <GlassCard tone="inset">
                  <Text style={styles.sectionLabel}>Conditional Disclaimers</Text>
                  <Text style={styles.disclaimerText}>{CASH_FLOW_DISCLAIMER}</Text>
                  {dossierAnalysis?.forecast?.disclaimer && (
                    <Text style={[styles.disclaimerText, { marginTop: SPACING.sm }]}>
                      {dossierAnalysis.forecast.disclaimer}
                    </Text>
                  )}
                </GlassCard>

                {/* Export / Share Review Brief */}
                <Pressable
                  accessibilityRole="button"
                  onPress={handleShareBrief}
                  style={styles.shareBtn}
                >
                  <Ionicons name="share-outline" size={18} color={COLORS.white} />
                  <Text style={styles.shareBtnText}>Share Markdown Review Brief</Text>
                </Pressable>
              </ScrollView>
              </>
            )}
          </KeyboardAvoidingView>
        </SafeAreaView>
      </Modal>
    </ScrollView>
  );
}

function ProvenanceRow({ label, value, mono = false }) {
  return (
    <View style={styles.provRow}>
      <Text style={styles.provLabel}>{label}</Text>
      <Text style={[styles.provValue, mono && styles.provValueMono]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xxl * 2,
    gap: SPACING.md,
  },
  stack: {
    gap: SPACING.md,
  },
  governanceCard: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.dangerBorder,
    borderLeftWidth: 4,
    borderLeftColor: COLORS.danger,
  },
  governanceRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.md,
  },
  governanceIcon: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  governanceContent: {
    flex: 1,
    gap: 4,
  },
  governanceTitle: {
    ...TYPOGRAPHY.h3,
    color: COLORS.dangerInk,
  },
  errorTitle: {
    ...TYPOGRAPHY.h3,
    color: COLORS.dangerInk,
  },
  provenanceTitle: {
    ...TYPOGRAPHY.h3,
    color: COLORS.warningInk,
  },
  governanceText: {
    ...TYPOGRAPHY.body,
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.textSecondary,
  },
  summaryGrid: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  summaryCard: {
    flex: 1,
    gap: 4,
  },
  kpiLabel: {
    ...TYPOGRAPHY.caption,
  },
  kpiBig: {
    fontSize: 22,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  kpiMeta: {
    ...TYPOGRAPHY.caption,
    ...tabularNums,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  cardTitleWrap: {
    flex: 1,
    gap: 2,
  },
  cardTitle: {
    ...TYPOGRAPHY.h2,
  },
  cardSubtitle: {
    ...TYPOGRAPHY.caption,
  },
  miniRefresh: {
    minHeight: 44,
    paddingHorizontal: SPACING.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  miniRefreshText: {
    color: COLORS.emerald,
    fontSize: 13,
    fontWeight: '600',
  },
  modelChipsRow: {
    gap: SPACING.xs,
    paddingVertical: SPACING.xs,
  },
  modelChip: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    justifyContent: 'center',
  },
  modelChipActive: {
    borderColor: COLORS.emeraldBorder,
    backgroundColor: COLORS.emeraldSoft,
  },
  modelChipText: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  modelChipTextActive: {
    color: COLORS.emerald,
  },
  batchActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
    marginTop: SPACING.md,
  },
  presetBtn: {
    flex: 1,
    minWidth: 180,
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
    backgroundColor: COLORS.warningSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  presetBtnText: {
    color: COLORS.warning,
    fontSize: 12,
    fontWeight: '700',
  },
  primaryBtn: {
    flex: 1,
    minWidth: 150,
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.emerald,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryBtnText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '700',
  },
  portfolioAlert: {
    marginTop: SPACING.md,
  },
  amberNoticeText: {
    color: COLORS.warningInk,
    fontSize: 13,
    lineHeight: 18,
  },
  errorText: {
    color: COLORS.danger,
    fontSize: 13,
    lineHeight: 18,
  },
  inlineRetryBtn: {
    marginTop: SPACING.sm,
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    backgroundColor: COLORS.surface,
    justifyContent: 'center',
  },
  inlineRetryText: {
    color: COLORS.danger,
    fontWeight: '600',
    fontSize: 13,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: SPACING.sm,
    paddingVertical: SPACING.lg,
  },
  loadingText: {
    ...TYPOGRAPHY.body,
    fontSize: 13,
  },
  emptyBlock: {
    alignItems: 'center',
    paddingVertical: SPACING.lg,
    gap: SPACING.sm,
  },
  emptyTitle: {
    ...TYPOGRAPHY.h3,
    textAlign: 'center',
  },
  emptyText: {
    ...TYPOGRAPHY.caption,
    textAlign: 'center',
    maxWidth: 320,
  },
  smeCardShortfall: {
    borderColor: COLORS.dangerBorder,
    borderLeftWidth: 4,
    borderLeftColor: COLORS.danger,
  },
  smeCardWarning: {
    borderColor: COLORS.warningBorder,
    borderLeftWidth: 4,
    borderLeftColor: COLORS.warningAccent,
  },
  smeHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  smeNameCol: {
    flex: 1,
    gap: 2,
  },
  smeName: {
    ...TYPOGRAPHY.h3,
  },
  smeId: {
    ...TYPOGRAPHY.caption,
    fontFamily: monoFont,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inputsStack: {
    gap: SPACING.sm,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  colField: {
    flex: 1,
    gap: 4,
  },
  fieldGroupCompact: {
    gap: 4,
  },
  fieldLabel: {
    ...TYPOGRAPHY.label,
  },
  input: {
    minHeight: 44,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  monoInput: {
    fontFamily: monoFont,
    ...tabularNums,
  },
  inputError: {
    borderColor: COLORS.danger,
  },
  fieldError: {
    color: COLORS.danger,
    fontSize: 12,
  },
  smeActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: SPACING.md,
  },
  analyzeBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.emerald,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  analyzeBtnText: {
    color: COLORS.white,
    fontSize: 13,
    fontWeight: '700',
  },
  secondaryBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  secondaryBtnText: {
    color: COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  btnDisabled: {
    opacity: 0.5,
  },
  indicatorsPanel: {
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: SPACING.sm,
  },
  indicatorGrid: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  indicatorCell: {
    flex: 1,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.sm,
    gap: 3,
  },
  indicatorVal: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  inlineBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 4,
    marginTop: 2,
  },
  grossLine: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
    ...tabularNums,
  },
  forecastBox: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.sm,
    gap: 4,
  },
  forecastErrRow: {
    gap: 4,
  },
  forecastData: {
    gap: 4,
  },
  forecastModelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  forecastModelMeta: {
    fontFamily: monoFont,
    fontSize: 11,
    color: COLORS.textMuted,
  },
  forecastRowText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  modalRoot: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  modalKeyboardWrap: {
    flex: 1,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  modalTitleCol: {
    flex: 1,
    gap: 2,
  },
  modalTitle: {
    ...TYPOGRAPHY.h2,
  },
  modalSubtitle: {
    ...TYPOGRAPHY.caption,
  },
  modalCloseBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalScroll: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xxl * 2,
    gap: SPACING.md,
  },
  sectionLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: SPACING.sm,
  },
  provList: {
    gap: 8,
  },
  provRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.md,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  provLabel: {
    ...TYPOGRAPHY.caption,
    flexShrink: 0,
  },
  provValue: {
    fontSize: 12,
    color: COLORS.textPrimary,
    textAlign: 'right',
    flex: 1,
    ...tabularNums,
  },
  provValueMono: {
    fontFamily: monoFont,
  },
  checklistStack: {
    gap: SPACING.xs,
  },
  checklistRow: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  checklistRowChecked: {
    borderColor: COLORS.emeraldBorder,
    backgroundColor: COLORS.emeraldSoft,
  },
  checklistText: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 18,
  },
  checklistTextChecked: {
    color: COLORS.emerald,
    fontWeight: '600',
  },
  notesInput: {
    minHeight: 112,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.surface,
    padding: SPACING.md,
    color: COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 19,
  },
  disclaimerText: {
    ...TYPOGRAPHY.caption,
    lineHeight: 18,
    color: COLORS.textSecondary,
  },
  shareBtn: {
    minHeight: 48,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.emerald,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  shareBtnText: {
    color: COLORS.white,
    fontSize: 15,
    fontWeight: '700',
  },
});

export default BankPilotScreen;
