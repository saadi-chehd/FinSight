import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  SCENARIO_DISCLAIMER,
  createScenario,
  deleteScenario,
  getFriendlyErrorMessage,
  getInvoiceSummary,
  listScenarios,
  simulateScenario,
} from '../api/mobileApi';
import { COLORS, RADII, SHADOWS, SPACING, TYPOGRAPHY, monoFont, tabularNums } from '../theme';
import {
  compareMoneyStrings,
  formatMoneyDisplay,
  isValidIsoDate,
  validateMoneyInput,
} from '../utils/money';
import { isDemoUser } from '../utils/forecastLimits';
import { ANALYST_AUDIT_LABEL, canWriteSmeForUser } from '../utils/navigation';
import Badge from '../components/Badge';
import GlassCard from '../components/GlassCard';

const KIND_BADGE_TONE = {
  BASELINE: 'neutral',
  LATE_PAYMENT: 'amber',
  NEW_CONTRACT: 'emerald',
};

const KIND_OPTIONS = [
  { id: 'LATE_PAYMENT', label: 'Late Payment', hint: 'Delay existing SME invoice(s)' },
  { id: 'NEW_CONTRACT', label: 'New Contract', hint: 'Add expected cash inflow(s)' },
  { id: 'BASELINE', label: 'Baseline', hint: 'Compare with zero shock inputs' },
];

const INITIAL_DAY_LIMIT = 15;

function makeEmptyLateRow(id) {
  return { id, invoiceId: '', delayDays: '14' };
}

function makeEmptyContractRow(id, defaultDate = '') {
  return { id, amount: '', expectedDate: defaultDate };
}

function formatScenarioInputsSummary(scenario, currency, invoiceMap) {
  const inputs = Array.isArray(scenario?.inputs) ? scenario.inputs : [];
  if (scenario?.kind === 'BASELINE' || inputs.length === 0) {
    return 'Baseline comparison (no shock adjustments)';
  }
  if (scenario.kind === 'LATE_PAYMENT') {
    return inputs
      .map((inp) => {
        const inv = invoiceMap.get(Number(inp.invoiceId));
        const refLabel = inv?.reference ? ` (${inv.reference})` : '';
        return `Invoice #${inp.invoiceId}${refLabel} +${inp.delayDays}d`;
      })
      .join(' · ');
  }
  if (scenario.kind === 'NEW_CONTRACT') {
    return inputs
      .map(
        (inp) =>
          `${formatMoneyDisplay(inp.amount, currency, { showSign: true })} on ${inp.expectedDate}`,
      )
      .join(' · ');
  }
  return `${inputs.length} input(s)`;
}

export function ScenariosScreen({
  user = null,
  sme,
  params,
  refreshKey = 0,
  canCreateSme = false,
  onOpenCreateSme,
  onOpenOpeningSheet,
}) {
  const isAnalystReadOnly = user?.role === 'BANK_ANALYST';
  const isDemoReadOnly = isDemoUser(user);
  const canMutateScenarios = canWriteSmeForUser(user, sme);
  const [workflowTab, setWorkflowTab] = useState('simulate');
  const userPickedTabRef = useRef(false);
  const activeWorkflowTab = canMutateScenarios ? workflowTab : 'simulate';

  const [scenarios, setScenarios] = useState([]);
  const [scenariosLoading, setScenariosLoading] = useState(false);
  const [scenariosError, setScenariosError] = useState(null);

  // Invoice picker for LATE_PAYMENT creation & scenario input labels
  const [invoiceAsOfDate, setInvoiceAsOfDate] = useState(params?.endDate || '2025-12-31');
  const [invoiceSummary, setInvoiceSummary] = useState(null);
  const [invoicesLoading, setInvoicesLoading] = useState(false);
  const [invoicesError, setInvoicesError] = useState(null);

  // Create form state
  const nextRowIdRef = useRef(2);
  const [name, setName] = useState('');
  const [kind, setKind] = useState('LATE_PAYMENT');
  const [lateRows, setLateRows] = useState(() => [makeEmptyLateRow(1)]);
  const [activeLateRowId, setActiveLateRowId] = useState(1);
  const [contractRows, setContractRows] = useState(() => [
    makeEmptyContractRow(1, params?.openingDate || ''),
  ]);
  const [formErrors, setFormErrors] = useState({});
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState(null);

  // Saved scenario management
  const [selectedScenarioId, setSelectedScenarioId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);
  const [deleteError, setDeleteError] = useState(null);
  const [actionSuccess, setActionSuccess] = useState(null);

  // Simulation result state
  const [simulatingId, setSimulatingId] = useState(null);
  const [simResult, setSimResult] = useState(null);
  const [simError, setSimError] = useState(null);
  const [showAllDays, setShowAllDays] = useState(false);
  const [dayLimit, setDayLimit] = useState(INITIAL_DAY_LIMIT);

  const simAbortRef = useRef(null);

  const fetchScenarios = useCallback(
    async (signal) => {
      if (!sme?.id) return;
      setScenariosLoading(true);
      setScenariosError(null);
      try {
        const data = await listScenarios(sme.id, signal);
        if (signal?.aborted) return;
        const list = Array.isArray(data) ? data : [];
        setScenarios(list);
        if (!userPickedTabRef.current) {
          setWorkflowTab(canMutateScenarios && list.length === 0 ? 'create' : 'simulate');
        }
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setScenariosError(err);
        }
      } finally {
        if (!signal?.aborted) {
          setScenariosLoading(false);
        }
      }
    },
    [sme?.id, canMutateScenarios],
  );

  const fetchInvoices = useCallback(
    async (asOfDate, signal) => {
      if (!sme?.id || !isValidIsoDate(asOfDate)) return;
      setInvoicesLoading(true);
      setInvoicesError(null);
      try {
        const data = await getInvoiceSummary(sme.id, { asOfDate }, signal);
        if (signal?.aborted) return;
        setInvoiceSummary(data);
      } catch (err) {
        if (err?.name !== 'AbortError') {
          setInvoicesError(err);
        }
      } finally {
        if (!signal?.aborted) {
          setInvoicesLoading(false);
        }
      }
    },
    [sme?.id],
  );

  useEffect(() => {
    if (params?.endDate && isValidIsoDate(params.endDate)) {
      setInvoiceAsOfDate(params.endDate);
    }
  }, [params?.endDate]);

  useEffect(() => {
    userPickedTabRef.current = false;
    setWorkflowTab('simulate');
    setSelectedScenarioId(null);
    setConfirmDeleteId(null);
    setDeleteError(null);
    setActionSuccess(null);
    setCreateError(null);
    setFormErrors({});
    setName('');
    const initialLateId = nextRowIdRef.current++;
    setLateRows([makeEmptyLateRow(initialLateId)]);
    setActiveLateRowId(initialLateId);
    setContractRows([makeEmptyContractRow(nextRowIdRef.current++, params?.openingDate || '')]);
    setSimResult(null);
    setSimError(null);
    setShowAllDays(false);
    setDayLimit(INITIAL_DAY_LIMIT);

    if (!sme?.id) {
      setScenarios([]);
      setInvoiceSummary(null);
      return undefined;
    }

    const controller = new AbortController();
    fetchScenarios(controller.signal);
    return () => controller.abort();
  }, [sme?.id, fetchScenarios]);

  useEffect(() => {
    setSimResult(null);
    setSimError(null);
    setDayLimit(INITIAL_DAY_LIMIT);
    if (simAbortRef.current) {
      simAbortRef.current.abort();
      simAbortRef.current = null;
      setSimulatingId(null);
    }
  }, [params?.openingDate, params?.openingAmount, params?.currency, params?.endDate]);

  useEffect(() => {
    if (!sme?.id || !isValidIsoDate(invoiceAsOfDate)) return undefined;
    const controller = new AbortController();
    fetchInvoices(invoiceAsOfDate, controller.signal);
    return () => controller.abort();
  }, [sme?.id, invoiceAsOfDate, fetchInvoices, refreshKey]);

  const prevRefreshKeyRef = useRef(refreshKey);
  useEffect(() => {
    if (refreshKey === prevRefreshKeyRef.current) return;
    prevRefreshKeyRef.current = refreshKey;
    if (!sme?.id) return;
    fetchScenarios();
  }, [refreshKey, sme?.id, fetchScenarios]);

  const invoices = useMemo(() => {
    const raw = Array.isArray(invoiceSummary?.invoices) ? invoiceSummary.invoices : [];
    return [...raw].sort((a, b) => {
      const aOpen = compareMoneyStrings(a.outstanding || '0.00', '0.00') > 0 ? 0 : 1;
      const bOpen = compareMoneyStrings(b.outstanding || '0.00', '0.00') > 0 ? 0 : 1;
      if (aOpen !== bOpen) return aOpen - bOpen;
      return Number(a.id) - Number(b.id);
    });
  }, [invoiceSummary]);

  const invoiceMap = useMemo(() => {
    const map = new Map();
    for (const inv of invoices) {
      map.set(Number(inv.id), inv);
    }
    return map;
  }, [invoices]);

  const quickInvoices = useMemo(() => invoices.slice(0, 14), [invoices]);

  const selectWorkflowTab = (nextTab) => {
    userPickedTabRef.current = true;
    setWorkflowTab(nextTab);
  };

  const addLateRow = () => {
    const id = nextRowIdRef.current++;
    setLateRows((prev) => [...prev, makeEmptyLateRow(id)]);
    setActiveLateRowId(id);
  };

  const removeLateRow = (rowId) => {
    setLateRows((prev) => {
      if (prev.length <= 1) return prev;
      const next = prev.filter((r) => r.id !== rowId);
      if (activeLateRowId === rowId && next[0]) {
        setActiveLateRowId(next[0].id);
      }
      return next;
    });
    setFormErrors({});
  };

  const updateLateRow = (rowId, field, value) => {
    setLateRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)));
    setFormErrors((prev) => ({ ...prev, rows: undefined, inputs: undefined }));
  };

  const applyQuickInvoiceChip = (invoiceId) => {
    const targetRow =
      lateRows.find((r) => r.id === activeLateRowId) ||
      lateRows.find((r) => !String(r.invoiceId).trim()) ||
      lateRows[0];
    if (!targetRow) return;
    setActiveLateRowId(targetRow.id);
    updateLateRow(targetRow.id, 'invoiceId', String(invoiceId));
  };

  const addContractRow = () => {
    setContractRows((prev) => [
      ...prev,
      makeEmptyContractRow(nextRowIdRef.current++, params?.openingDate || ''),
    ]);
  };

  const removeContractRow = (rowId) => {
    setContractRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== rowId) : prev));
    setFormErrors({});
  };

  const updateContractRow = (rowId, field, value) => {
    setContractRows((prev) => prev.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)));
    setFormErrors((prev) => ({ ...prev, rows: undefined, inputs: undefined }));
  };

  const handleCreateSubmit = async () => {
    if (!sme?.id) return;

    const errors = {};
    const trimmedName = name.trim();
    if (!trimmedName) {
      errors.name = 'Scenario name is required.';
    }

    let normalizedInputs = [];

    if (kind === 'BASELINE') {
      normalizedInputs = [];
    } else if (kind === 'LATE_PAYMENT') {
      if (lateRows.length === 0) {
        errors.inputs = 'At least one invoice delay adjustment is required.';
      } else {
        const rowErrors = {};
        const seenInvoiceIds = new Set();
        const parsedRows = [];

        lateRows.forEach((row, idx) => {
          const rErr = {};
          const invRaw = String(row.invoiceId ?? '').trim();
          const invNum = /^\d+$/.test(invRaw) ? Number(invRaw) : NaN;
          if (!Number.isSafeInteger(invNum) || invNum <= 0) {
            rErr.invoiceId = 'Select an invoice chip or enter a positive integer ID.';
          } else if (seenInvoiceIds.has(invNum)) {
            rErr.invoiceId = `Duplicate invoice #${invNum} in scenario.`;
          } else {
            seenInvoiceIds.add(invNum);
          }

          const delayRaw = String(row.delayDays ?? '').trim();
          const delayNum = /^\d+$/.test(delayRaw) ? Number(delayRaw) : NaN;
          if (!Number.isInteger(delayNum) || delayNum < 1 || delayNum > 3650) {
            rErr.delayDays = 'Delay days must be an integer between 1 and 3650.';
          }

          if (Object.keys(rErr).length > 0) {
            rowErrors[idx] = rErr;
          } else {
            parsedRows.push({
              invoiceId: invNum,
              delayDays: delayNum,
              amount: null,
              expectedDate: null,
            });
          }
        });

        if (Object.keys(rowErrors).length > 0) {
          errors.rows = rowErrors;
        } else {
          normalizedInputs = parsedRows;
        }
      }
    } else if (kind === 'NEW_CONTRACT') {
      if (contractRows.length === 0) {
        errors.inputs = 'At least one new contract inflow is required.';
      } else {
        const rowErrors = {};
        const parsedRows = [];

        contractRows.forEach((row, idx) => {
          const rErr = {};
          const moneyCheck = validateMoneyInput(row.amount, {
            allowNegative: false,
            allowZero: false,
          });
          if (!moneyCheck.valid) {
            rErr.amount = moneyCheck.error;
          }

          const dateTrimmed = String(row.expectedDate ?? '').trim();
          if (!isValidIsoDate(dateTrimmed)) {
            rErr.expectedDate = 'Valid expected date (YYYY-MM-DD) is required.';
          }

          if (Object.keys(rErr).length > 0) {
            rowErrors[idx] = rErr;
          } else {
            parsedRows.push({
              invoiceId: null,
              delayDays: null,
              amount: moneyCheck.normalized,
              expectedDate: dateTrimmed,
            });
          }
        });

        if (Object.keys(rowErrors).length > 0) {
          errors.rows = rowErrors;
        } else {
          normalizedInputs = parsedRows;
        }
      }
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    setCreateError(null);
    setActionSuccess(null);
    setCreating(true);
    try {
      const created = await createScenario(sme.id, {
        name: trimmedName,
        kind,
        inputs: normalizedInputs,
      });
      await fetchScenarios();
      setName('');
      const freshLateId = nextRowIdRef.current++;
      setLateRows([makeEmptyLateRow(freshLateId)]);
      setActiveLateRowId(freshLateId);
      setContractRows([makeEmptyContractRow(nextRowIdRef.current++, params?.openingDate || '')]);
      if (created?.id) {
        setSelectedScenarioId(created.id);
      }
      setActionSuccess(`Scenario "${trimmedName}" saved. Tap Simulate to compare.`);
      userPickedTabRef.current = true;
      setWorkflowTab('simulate');
    } catch (err) {
      setCreateError(err);
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteScenario = async (scenarioId) => {
    if (!sme?.id) return;
    setDeletingId(scenarioId);
    setDeleteError(null);
    setActionSuccess(null);
    try {
      await deleteScenario(sme.id, scenarioId);
      setConfirmDeleteId(null);
      if (selectedScenarioId === scenarioId) {
        setSelectedScenarioId(null);
      }
      if (simResult?.scenario?.id === scenarioId) {
        setSimResult(null);
      }
      setActionSuccess('Scenario deleted.');
      await fetchScenarios();
    } catch (err) {
      setDeleteError(err);
    } finally {
      setDeletingId(null);
    }
  };

  const handleSimulate = async (scenario) => {
    if (!sme?.id || !scenario?.id) return;
    if (!params) {
      Alert.alert(
        'Opening Cash Required',
        'Set an explicit opening balance, opening date, and end date before simulating.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Set Opening Cash',
            onPress: () => onOpenOpeningSheet?.(),
          },
        ],
      );
      return;
    }

    if (simAbortRef.current) {
      simAbortRef.current.abort();
    }
    const controller = new AbortController();
    simAbortRef.current = controller;

    setSelectedScenarioId(scenario.id);
    setSimulatingId(scenario.id);
    setSimError(null);

    try {
      const result = await simulateScenario(
        sme.id,
        scenario.id,
        {
          openingDate: params.openingDate,
          openingAmount: params.openingAmount,
          currency: params.currency,
          endDate: params.endDate,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setSimResult(result);
      setShowAllDays(false);
      setDayLimit(INITIAL_DAY_LIMIT);
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setSimError(err);
      }
    } finally {
      if (!controller.signal.aborted) {
        setSimulatingId(null);
      }
    }
  };

  const allDays = useMemo(
    () => (Array.isArray(simResult?.days) ? simResult.days : []),
    [simResult],
  );

  const changedDays = useMemo(
    () => allDays.filter((d) => compareMoneyStrings(d.closingBalanceDelta, '0.00') !== 0),
    [allDays],
  );

  const displayedDays = showAllDays ? allDays : changedDays;
  const visibleDays = useMemo(
    () => displayedDays.slice(0, dayLimit),
    [displayedDays, dayLimit],
  );

  if (!sme) {
    return (
      <ScrollView contentContainerStyle={styles.container}>
        <GlassCard>
          <View style={styles.emptyBlock}>
            <Ionicons name="git-branch-outline" size={28} color={COLORS.cobalt} />
            <Text style={styles.emptyTitle}>
              {canCreateSme
                ? 'Create your first SME to run scenarios'
                : isAnalystReadOnly
                  ? ANALYST_AUDIT_LABEL
                  : 'Select an SME to run scenarios'}
            </Text>
            <Text style={styles.emptyText}>
              {canCreateSme
                ? 'Create an SME workspace first to define what-if assumptions and compare non-mutating cash-flow outcomes.'
                : isAnalystReadOnly
                  ? 'Select an assigned SME above to inspect and simulate saved scenarios in read-only audit mode.'
                  : 'Choose an SME above to inspect saved scenarios, create what-if assumptions, and compare non-mutating cash-flow outcomes.'}
            </Text>
            {canCreateSme && typeof onOpenCreateSme === 'function' && (
              <Pressable
                accessibilityRole="button"
                onPress={onOpenCreateSme}
                style={styles.primaryBtn}
              >
                <Ionicons name="add" size={16} color={COLORS.white} />
                <Text style={styles.primaryBtnText}>Create SME</Text>
              </Pressable>
            )}
          </View>
        </GlassCard>
      </ScrollView>
    );
  }

  const currency = simResult?.opening?.currency || params?.currency || sme.currency || 'USD';
  const minDeltaCmp = simResult
    ? compareMoneyStrings(simResult.minClosingBalanceDelta, '0.00')
    : 0;
  const baseWarningsCount = Array.isArray(simResult?.baselineWarnings)
    ? simResult.baselineWarnings.length
    : 0;
  const scenWarningsCount = Array.isArray(simResult?.scenarioWarnings)
    ? simResult.scenarioWarnings.length
    : 0;
  const warningDiff = scenWarningsCount - baseWarningsCount;

  return (
    <KeyboardAvoidingView
      style={styles.flexRoot}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      {!canMutateScenarios && (
        <GlassCard tone="cobalt">
          <Text style={styles.noticeTitle}>
            {isAnalystReadOnly ? ANALYST_AUDIT_LABEL : 'Read-Only Scenario Access'}
          </Text>
          <Text style={styles.noticeText}>
            {isAnalystReadOnly
              ? 'BankPilot Analysts can inspect and simulate saved scenarios for assigned SMEs, while scenario creation and deletion are restricted to SME Owners.'
              : isDemoReadOnly
                ? 'Demo sessions are read-only and cannot create or delete scenarios.'
                : 'This SME is read-only and cannot create or delete scenarios.'}
          </Text>
        </GlassCard>
      )}

      {/* Segmented Toggle: Simulate | Create */}
      <View style={styles.segmentedWrap}>
        <Pressable
          accessibilityRole="tab"
          accessibilityState={{ selected: activeWorkflowTab === 'simulate' }}
          onPress={() => selectWorkflowTab('simulate')}
          style={[styles.segmentedBtn, activeWorkflowTab === 'simulate' && styles.segmentedBtnActive]}
        >
          <Ionicons
            name="play-outline"
            size={15}
            color={activeWorkflowTab === 'simulate' ? COLORS.cobalt : COLORS.textMuted}
          />
          <Text
            style={[
              styles.segmentedText,
              activeWorkflowTab === 'simulate' && styles.segmentedTextActive,
            ]}
          >
            Simulate ({scenarios.length})
          </Text>
        </Pressable>

        {canMutateScenarios && (
          <Pressable
            accessibilityRole="tab"
            accessibilityState={{ selected: activeWorkflowTab === 'create' }}
            onPress={() => selectWorkflowTab('create')}
            style={[styles.segmentedBtn, activeWorkflowTab === 'create' && styles.segmentedBtnActive]}
          >
            <Ionicons
              name="add-circle-outline"
              size={15}
              color={activeWorkflowTab === 'create' ? COLORS.cobalt : COLORS.textMuted}
            />
            <Text
              style={[
                styles.segmentedText,
                activeWorkflowTab === 'create' && styles.segmentedTextActive,
              ]}
            >
              Create
            </Text>
          </Pressable>
        )}
      </View>

      {activeWorkflowTab === 'simulate' && (
        <View style={styles.stack}>
          {!params && (
            <GlassCard tone="amber">
              <View style={styles.noticeRow}>
                <Ionicons name="alert-circle-outline" size={20} color={COLORS.warning} />
                <View style={styles.noticeBody}>
                  <Text style={styles.noticeTitle}>Explicit Opening Cash Required</Text>
                  <Text style={styles.noticeText}>
                    Set an explicit opening cash balance and date window before running a
                    simulation.
                  </Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => onOpenOpeningSheet?.()}
                    style={styles.amberCta}
                  >
                    <Ionicons name="wallet-outline" size={15} color={COLORS.white} />
                    <Text style={styles.amberCtaText}>Set Opening Cash</Text>
                  </Pressable>
                </View>
              </View>
            </GlassCard>
          )}

          <GlassCard>
            <View style={styles.cardHeader}>
              <View style={styles.cardTitleWrap}>
                <Text style={styles.cardTitle}>Saved Scenarios</Text>
                <Text style={styles.cardSubtitle}>
                  Deterministic what-if comparisons without mutating ledger records.
                </Text>
              </View>
              <Pressable
                accessibilityRole="button"
                onPress={() => fetchScenarios()}
                disabled={scenariosLoading}
                style={styles.secondaryBtn}
              >
                <Ionicons name="refresh" size={14} color={COLORS.textSecondary} />
                <Text style={styles.secondaryBtnText}>Refresh</Text>
              </Pressable>
            </View>

            {scenariosError && (
              <GlassCard tone="rose" padding={12} style={styles.innerBanner}>
                <Text style={styles.errorText}>{getFriendlyErrorMessage(scenariosError)}</Text>
                <Pressable onPress={() => fetchScenarios()} style={styles.inlineRetryBtn}>
                  <Text style={styles.inlineRetryText}>Retry</Text>
                </Pressable>
              </GlassCard>
            )}

            {actionSuccess && (
              <GlassCard tone="positive" padding={12} style={styles.innerBanner}>
                <Text style={styles.successText}>{actionSuccess}</Text>
              </GlassCard>
            )}

            {deleteError && (
              <GlassCard tone="rose" padding={12} style={styles.innerBanner}>
                <Text style={styles.errorText}>{getFriendlyErrorMessage(deleteError)}</Text>
              </GlassCard>
            )}

            {scenariosLoading && scenarios.length === 0 ? (
              <View style={styles.loadingRow}>
                <ActivityIndicator color={COLORS.cobalt} />
                <Text style={styles.loadingText}>Loading scenarios…</Text>
              </View>
            ) : scenarios.length === 0 ? (
              <View style={styles.emptyBlock}>
                <Ionicons name="git-branch-outline" size={26} color={COLORS.textMuted} />
                <Text style={styles.emptyTitle}>No saved scenarios yet</Text>
                <Text style={styles.emptyText}>
                  {canMutateScenarios
                    ? 'Create a LATE_PAYMENT, NEW_CONTRACT, or BASELINE scenario to compare liquidity.'
                    : 'No scenarios have been created by the SME Owner yet.'}
                </Text>
                {canMutateScenarios && (
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => selectWorkflowTab('create')}
                    style={styles.primaryBtn}
                  >
                    <Ionicons name="add" size={16} color={COLORS.white} />
                    <Text style={styles.primaryBtnText}>Create Scenario</Text>
                  </Pressable>
                )}
              </View>
            ) : (
              <View style={styles.listStack}>
                {scenarios.map((scenario) => {
                  const isActive =
                    selectedScenarioId === scenario.id || simResult?.scenario?.id === scenario.id;
                  const isSimulating = simulatingId === scenario.id;
                  const isConfirmingDelete = confirmDeleteId === scenario.id;
                  const isDeleting = deletingId === scenario.id;

                  return (
                    <GlassCard
                      key={scenario.id}
                      tone={isActive ? 'cobalt' : 'inset'}
                      padding={14}
                      style={styles.scenarioCard}
                    >
                      <View style={styles.scenarioHeader}>
                        <View style={styles.scenarioTitleCol}>
                          <Text style={styles.scenarioName}>{scenario.name}</Text>
                          <Text style={styles.scenarioId}>ID #{scenario.id}</Text>
                        </View>
                        <Badge tone={KIND_BADGE_TONE[scenario.kind] || 'neutral'}>
                          {scenario.kind}
                        </Badge>
                      </View>

                      <Text style={styles.scenarioSummary}>
                        {formatScenarioInputsSummary(scenario, sme.currency, invoiceMap)}
                      </Text>

                      <View style={styles.scenarioActions}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => handleSimulate(scenario)}
                          disabled={Boolean(simulatingId)}
                          style={[
                            styles.simulateBtn,
                            !params && styles.simulateBtnPrompt,
                            Boolean(simulatingId) && styles.btnDisabled,
                          ]}
                        >
                          {isSimulating ? (
                            <ActivityIndicator size="small" color={COLORS.white} />
                          ) : (
                            <Ionicons
                              name={params ? 'play' : 'wallet-outline'}
                              size={14}
                              color={params ? COLORS.white : COLORS.warning}
                            />
                          )}
                          <Text
                            style={[
                              styles.simulateBtnText,
                              !params && styles.simulateBtnPromptText,
                            ]}
                          >
                            {isSimulating
                              ? 'Simulating…'
                              : params
                                ? 'Simulate'
                                : 'Set Opening Cash'}
                          </Text>
                        </Pressable>

                        {canMutateScenarios && (isConfirmingDelete ? (
                          <View style={styles.confirmRow}>
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => handleDeleteScenario(scenario.id)}
                              disabled={isDeleting}
                              style={[styles.dangerBtn, isDeleting && styles.btnDisabled]}
                            >
                              <Text style={styles.dangerBtnText}>
                                {isDeleting ? 'Deleting…' : 'Confirm'}
                              </Text>
                            </Pressable>
                            <Pressable
                              accessibilityRole="button"
                              onPress={() => setConfirmDeleteId(null)}
                              disabled={isDeleting}
                              style={styles.secondaryBtn}
                            >
                              <Text style={styles.secondaryBtnText}>Cancel</Text>
                            </Pressable>
                          </View>
                        ) : (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => {
                              setDeleteError(null);
                              setConfirmDeleteId(scenario.id);
                            }}
                            disabled={Boolean(deletingId)}
                            style={[styles.dangerOutlineBtn, Boolean(deletingId) && styles.btnDisabled]}
                          >
                            <Ionicons name="trash-outline" size={14} color={COLORS.danger} />
                            <Text style={styles.dangerOutlineText}>Delete</Text>
                          </Pressable>
                        ))}
                      </View>
                    </GlassCard>
                  );
                })}
              </View>
            )}
          </GlassCard>

          {simError && (
            <GlassCard tone="rose">
              <Text style={styles.noticeTitle}>Simulation Failed</Text>
              <Text style={styles.errorText}>{getFriendlyErrorMessage(simError)}</Text>
              {selectedScenarioId && params && (
                <Pressable
                  onPress={() => {
                    const target = scenarios.find((s) => s.id === selectedScenarioId);
                    if (target) handleSimulate(target);
                  }}
                  style={styles.inlineRetryBtn}
                >
                  <Text style={styles.inlineRetryText}>Retry Simulation</Text>
                </Pressable>
              )}
            </GlassCard>
          )}

          {simulatingId ? (
            <GlassCard>
              <View style={styles.loadingRow}>
                <ActivityIndicator color={COLORS.cobalt} />
                <Text style={styles.loadingText}>Running deterministic simulation…</Text>
              </View>
            </GlassCard>
          ) : simResult ? (
            <View style={styles.stack}>
              {/* Explicit Non-Mutation Disclaimer */}
              <GlassCard tone="cobalt">
                <View style={styles.noticeRow}>
                  <Ionicons name="shield-checkmark-outline" size={19} color={COLORS.cobalt} />
                  <View style={styles.noticeBody}>
                    <Text style={styles.noticeTitle}>
                      Non-Mutating Simulation ({simResult.scenario?.name || 'Scenario'})
                    </Text>
                    <Text style={styles.noticeText}>
                      {simResult.disclaimer || SCENARIO_DISCLAIMER}
                    </Text>
                    <Text style={styles.windowMeta}>
                      Window: {simResult.opening?.date} → {simResult.endDate} · Opening:{' '}
                      {formatMoneyDisplay(simResult.opening?.amount, currency)}
                    </Text>
                  </View>
                </View>
              </GlassCard>

              {/* Baseline vs Scenario Min Balance + Delta Card */}
              <GlassCard>
                <Text style={styles.sectionLabel}>Baseline vs. Scenario Minimum Balance</Text>
                <View style={styles.compareGrid}>
                  <View style={styles.compareCell}>
                    <Text style={styles.kpiLabel}>Baseline Min</Text>
                    <Text
                      style={styles.kpiValue}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}
                    >
                      {formatMoneyDisplay(simResult.baselineMinClosingBalance?.amount, currency)}
                    </Text>
                    <Text style={styles.kpiMeta}>
                      {simResult.baselineMinClosingBalance?.date || '—'}
                    </Text>
                  </View>
                  <View style={styles.compareCell}>
                    <Text style={styles.kpiLabel}>Scenario Min</Text>
                    <Text
                      style={styles.kpiValue}
                      numberOfLines={1}
                      adjustsFontSizeToFit
                      minimumFontScale={0.75}
                    >
                      {formatMoneyDisplay(simResult.scenarioMinClosingBalance?.amount, currency)}
                    </Text>
                    <Text style={styles.kpiMeta}>
                      {simResult.scenarioMinClosingBalance?.date || '—'}
                    </Text>
                  </View>
                </View>

                <View style={styles.deltaStrip}>
                  <Text style={styles.deltaLabel}>Min Balance Delta</Text>
                  <View style={styles.deltaValueWrap}>
                    <Text
                      style={[
                        styles.deltaValue,
                        minDeltaCmp > 0
                          ? styles.positiveText
                          : minDeltaCmp < 0
                            ? styles.negativeText
                            : null,
                      ]}
                    >
                      {formatMoneyDisplay(simResult.minClosingBalanceDelta, currency, {
                        showSign: true,
                      })}
                    </Text>
                    <Text style={styles.kpiMeta}>
                      {minDeltaCmp > 0
                        ? 'Improves minimum balance'
                        : minDeltaCmp < 0
                          ? 'Reduces minimum balance'
                          : 'No change in minimum balance'}
                    </Text>
                  </View>
                </View>
              </GlassCard>

              {/* Baseline vs Scenario Warnings Delta Card */}
              <GlassCard tone={warningDiff > 0 ? 'amber' : 'default'}>
                <Text style={styles.sectionLabel}>Baseline vs. Scenario Warnings</Text>
                <View style={styles.warningsRow}>
                  <View>
                    <Text
                      style={[
                        styles.warningsCountText,
                        warningDiff > 0
                          ? styles.negativeText
                          : warningDiff < 0
                            ? styles.positiveText
                            : null,
                      ]}
                    >
                      {baseWarningsCount} → {scenWarningsCount}
                    </Text>
                    <Text style={styles.kpiMeta}>
                      Threshold: {formatMoneyDisplay(simResult.warningThreshold, currency)}
                    </Text>
                  </View>
                  <Badge
                    tone={warningDiff > 0 ? 'rose' : warningDiff < 0 ? 'green' : 'neutral'}
                  >
                    {warningDiff > 0
                      ? `+${warningDiff} warning(s)`
                      : warningDiff < 0
                        ? `${warningDiff} warning(s)`
                        : 'No warning delta'}
                  </Badge>
                </View>
              </GlassCard>

              {/* Simulation Notes */}
              <GlassCard>
                <Text style={styles.sectionLabel}>Simulation Notes</Text>
                {Array.isArray(simResult.notes) && simResult.notes.length > 0 ? (
                  <View style={styles.notesList}>
                    {simResult.notes.map((note, idx) => (
                      <View key={idx} style={styles.noteItem}>
                        <Text style={styles.noteBullet}>•</Text>
                        <Text style={styles.noteText}>{note}</Text>
                      </View>
                    ))}
                  </View>
                ) : (
                  <Text style={styles.kpiMeta}>No additional simulation notes returned.</Text>
                )}
              </GlassCard>

              {/* Sample Changed Days */}
              <GlassCard>
                <View style={styles.cardHeader}>
                  <View style={styles.cardTitleWrap}>
                    <Text style={styles.cardTitle}>Daily Balance Delta</Text>
                    <Text style={styles.cardSubtitle}>
                      {changedDays.length} of {allDays.length} day(s) have a non-zero delta.
                    </Text>
                  </View>
                </View>

                <View style={styles.chipRow}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setShowAllDays(false);
                      setDayLimit(INITIAL_DAY_LIMIT);
                    }}
                    style={[styles.filterChip, !showAllDays && styles.filterChipActive]}
                  >
                    <Text
                      style={[styles.filterChipText, !showAllDays && styles.filterChipTextActive]}
                    >
                      Changed Days ({changedDays.length})
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setShowAllDays(true);
                      setDayLimit(INITIAL_DAY_LIMIT);
                    }}
                    style={[styles.filterChip, showAllDays && styles.filterChipActive]}
                  >
                    <Text
                      style={[styles.filterChipText, showAllDays && styles.filterChipTextActive]}
                    >
                      All Days ({allDays.length})
                    </Text>
                  </Pressable>
                </View>

                {visibleDays.length === 0 ? (
                  <Text style={styles.emptyText}>
                    Every simulated day has closingBalanceDelta = 0.00. Switch to All Days to inspect
                    the full schedule.
                  </Text>
                ) : (
                  <View style={styles.daysList}>
                    {visibleDays.map((day) => {
                      const deltaCmp = compareMoneyStrings(day.closingBalanceDelta, '0.00');
                      return (
                        <View key={day.date} style={styles.dayRow}>
                          <View style={styles.dayTop}>
                            <Text style={styles.dayDate}>{day.date}</Text>
                            <Text
                              style={[
                                styles.dayDelta,
                                deltaCmp > 0
                                  ? styles.positiveText
                                  : deltaCmp < 0
                                    ? styles.negativeText
                                    : styles.mutedText,
                              ]}
                            >
                              {formatMoneyDisplay(day.closingBalanceDelta, currency, {
                                showSign: true,
                              })}
                            </Text>
                          </View>
                          <View style={styles.daySubRow}>
                            <Text style={styles.daySubText}>
                              Base: {formatMoneyDisplay(day.baselineClosingBalance, currency)}
                            </Text>
                            <Text style={styles.daySubText}>
                              Scen: {formatMoneyDisplay(day.scenarioClosingBalance, currency)}
                            </Text>
                          </View>
                        </View>
                      );
                    })}

                    {displayedDays.length > dayLimit && (
                      <Pressable
                        accessibilityRole="button"
                        onPress={() => setDayLimit((prev) => prev + INITIAL_DAY_LIMIT)}
                        style={styles.loadMoreBtn}
                      >
                        <Text style={styles.loadMoreText}>
                          Show More Days ({displayedDays.length - dayLimit} remaining)
                        </Text>
                      </Pressable>
                    )}
                  </View>
                )}
              </GlassCard>
            </View>
          ) : null}
        </View>
      )}

      {canMutateScenarios && activeWorkflowTab === 'create' && (
        <View style={styles.stack}>
          <GlassCard>
            <Text style={styles.cardTitle}>Create Scenario</Text>
            <Text style={styles.cardSubtitle}>
              Define deterministic what-if assumptions for {sme.name} ({sme.currency}).
            </Text>

            {createError && (
              <GlassCard tone="rose" padding={12} style={styles.innerBanner}>
                <Text style={styles.errorText}>{getFriendlyErrorMessage(createError)}</Text>
              </GlassCard>
            )}

            {/* Scenario Name */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Scenario Name</Text>
              <TextInput
                value={name}
                onChangeText={(text) => {
                  setName(text);
                  if (formErrors.name) {
                    setFormErrors((prev) => ({ ...prev, name: undefined }));
                  }
                }}
                placeholder="e.g. Key receivable delayed 14 days"
                placeholderTextColor={COLORS.textCents}
                style={[styles.input, formErrors.name && styles.inputError]}
              />
              {formErrors.name && <Text style={styles.fieldError}>{formErrors.name}</Text>}
            </View>

            {/* Segmented Kind Picker */}
            <View style={styles.fieldGroup}>
              <Text style={styles.fieldLabel}>Scenario Kind</Text>
              <View style={styles.kindGrid}>
                {KIND_OPTIONS.map((opt) => {
                  const active = kind === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                      onPress={() => {
                        setKind(opt.id);
                        setFormErrors({});
                        setCreateError(null);
                      }}
                      style={[styles.kindBtn, active && styles.kindBtnActive]}
                    >
                      <Text style={[styles.kindTitle, active && styles.kindTitleActive]}>
                        {opt.id}
                      </Text>
                      <Text style={styles.kindHint}>{opt.hint}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {kind === 'BASELINE' && (
              <GlassCard tone="inset" padding={12} style={styles.innerBanner}>
                <Text style={styles.noticeText}>
                  BASELINE submits `inputs: []` and compares the ledger roll-forward with zero
                  shock adjustments.
                </Text>
              </GlassCard>
            )}

            {kind === 'LATE_PAYMENT' && (
              <View style={styles.stack}>
                {/* Quick Invoice Chips from getInvoiceSummary */}
                <GlassCard tone="inset" padding={12}>
                  <View style={styles.cardHeader}>
                    <Text style={styles.fieldLabel}>Quick Invoice Chips (As-Of {invoiceAsOfDate})</Text>
                    <Pressable
                      onPress={() => fetchInvoices(invoiceAsOfDate)}
                      disabled={invoicesLoading}
                      style={styles.miniRefresh}
                    >
                      <Ionicons name="refresh" size={13} color={COLORS.cobalt} />
                      <Text style={styles.miniRefreshText}>Reload</Text>
                    </Pressable>
                  </View>

                  {invoicesError && (
                    <Text style={styles.fieldError}>{getFriendlyErrorMessage(invoicesError)}</Text>
                  )}

                  {invoicesLoading ? (
                    <View style={styles.loadingRow}>
                      <ActivityIndicator size="small" color={COLORS.cobalt} />
                      <Text style={styles.loadingText}>Loading SME invoices…</Text>
                    </View>
                  ) : quickInvoices.length === 0 ? (
                    <Text style={styles.kpiMeta}>
                      No invoices returned for {invoiceAsOfDate}. Enter an invoice ID manually.
                    </Text>
                  ) : (
                    <ScrollView
                      horizontal
                      showsHorizontalScrollIndicator={false}
                      contentContainerStyle={styles.invoiceChipsScroll}
                    >
                      {quickInvoices.map((inv) => {
                        const selectedInActive =
                          String(
                            lateRows.find((r) => r.id === activeLateRowId)?.invoiceId ?? '',
                          ) === String(inv.id);
                        return (
                          <Pressable
                            key={inv.id}
                            accessibilityRole="button"
                            onPress={() => applyQuickInvoiceChip(inv.id)}
                            style={[
                              styles.invoiceChip,
                              selectedInActive && styles.invoiceChipActive,
                            ]}
                          >
                            <Text style={styles.invoiceChipTitle}>
                              #{inv.id} · {inv.reference || inv.direction}
                            </Text>
                            <Text style={styles.invoiceChipMeta}>
                              {inv.direction} · {formatMoneyDisplay(inv.outstanding, sme.currency)} ·{' '}
                              {inv.effectiveStatus}
                            </Text>
                          </Pressable>
                        );
                      })}
                    </ScrollView>
                  )}
                </GlassCard>

                {formErrors.inputs && <Text style={styles.fieldError}>{formErrors.inputs}</Text>}

                {lateRows.map((row, idx) => {
                  const rowErr = formErrors.rows?.[idx] || {};
                  const isFocusedRow = activeLateRowId === row.id;
                  return (
                    <GlassCard
                      key={row.id}
                      tone={isFocusedRow ? 'cobalt' : 'inset'}
                      padding={12}
                    >
                      <View style={styles.rowHeader}>
                        <Pressable
                          accessibilityRole="button"
                          onPress={() => setActiveLateRowId(row.id)}
                          style={styles.rowTitleBtn}
                        >
                          <Text style={styles.rowTitle}>Delay Adjustment #{idx + 1}</Text>
                        </Pressable>
                        {lateRows.length > 1 && (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => removeLateRow(row.id)}
                            style={styles.removeRowBtn}
                          >
                            <Ionicons name="close-circle-outline" size={15} color={COLORS.danger} />
                            <Text style={styles.removeRowText}>Remove</Text>
                          </Pressable>
                        )}
                      </View>

                      <View style={styles.twoColRow}>
                        <View style={styles.colField}>
                          <Text style={styles.fieldLabel}>Invoice ID</Text>
                          <TextInput
                            value={String(row.invoiceId)}
                            onFocus={() => setActiveLateRowId(row.id)}
                            onChangeText={(val) => updateLateRow(row.id, 'invoiceId', val)}
                            keyboardType="number-pad"
                            placeholder="e.g. 10"
                            placeholderTextColor={COLORS.textCents}
                            style={[styles.input, styles.monoInput, rowErr.invoiceId && styles.inputError]}
                          />
                          {rowErr.invoiceId && (
                            <Text style={styles.fieldError}>{rowErr.invoiceId}</Text>
                          )}
                        </View>

                        <View style={styles.colField}>
                          <Text style={styles.fieldLabel}>Delay Days (1–3650)</Text>
                          <TextInput
                            value={String(row.delayDays)}
                            onFocus={() => setActiveLateRowId(row.id)}
                            onChangeText={(val) => updateLateRow(row.id, 'delayDays', val)}
                            keyboardType="number-pad"
                            placeholder="14"
                            placeholderTextColor={COLORS.textCents}
                            style={[styles.input, styles.monoInput, rowErr.delayDays && styles.inputError]}
                          />
                          {rowErr.delayDays && (
                            <Text style={styles.fieldError}>{rowErr.delayDays}</Text>
                          )}
                        </View>
                      </View>
                    </GlassCard>
                  );
                })}

                <Pressable
                  accessibilityRole="button"
                  onPress={addLateRow}
                  style={styles.secondaryBtn}
                >
                  <Ionicons name="add" size={16} color={COLORS.textSecondary} />
                  <Text style={styles.secondaryBtnText}>Add Invoice Delay Row</Text>
                </Pressable>
              </View>
            )}

            {kind === 'NEW_CONTRACT' && (
              <View style={styles.stack}>
                {formErrors.inputs && <Text style={styles.fieldError}>{formErrors.inputs}</Text>}

                {contractRows.map((row, idx) => {
                  const rowErr = formErrors.rows?.[idx] || {};
                  return (
                    <GlassCard key={row.id} tone="inset" padding={12}>
                      <View style={styles.rowHeader}>
                        <Text style={styles.rowTitle}>New Contract Inflow #{idx + 1}</Text>
                        {contractRows.length > 1 && (
                          <Pressable
                            accessibilityRole="button"
                            onPress={() => removeContractRow(row.id)}
                            style={styles.removeRowBtn}
                          >
                            <Ionicons name="close-circle-outline" size={15} color={COLORS.danger} />
                            <Text style={styles.removeRowText}>Remove</Text>
                          </Pressable>
                        )}
                      </View>

                      <View style={styles.twoColRow}>
                        <View style={styles.colField}>
                          <Text style={styles.fieldLabel}>Amount ({sme.currency})</Text>
                          <TextInput
                            value={row.amount}
                            onChangeText={(val) => updateContractRow(row.id, 'amount', val)}
                            keyboardType="decimal-pad"
                            placeholder="2500.00"
                            placeholderTextColor={COLORS.textCents}
                            style={[styles.input, styles.monoInput, rowErr.amount && styles.inputError]}
                          />
                          {rowErr.amount && <Text style={styles.fieldError}>{rowErr.amount}</Text>}
                        </View>

                        <View style={styles.colField}>
                          <Text style={styles.fieldLabel}>Expected Date</Text>
                          <TextInput
                            value={row.expectedDate}
                            onChangeText={(val) => updateContractRow(row.id, 'expectedDate', val)}
                            placeholder="YYYY-MM-DD"
                            placeholderTextColor={COLORS.textCents}
                            autoCapitalize="none"
                            style={[
                              styles.input,
                              styles.monoInput,
                              rowErr.expectedDate && styles.inputError,
                            ]}
                          />
                          {rowErr.expectedDate && (
                            <Text style={styles.fieldError}>{rowErr.expectedDate}</Text>
                          )}
                        </View>
                      </View>
                    </GlassCard>
                  );
                })}

                <Pressable
                  accessibilityRole="button"
                  onPress={addContractRow}
                  style={styles.secondaryBtn}
                >
                  <Ionicons name="add" size={16} color={COLORS.textSecondary} />
                  <Text style={styles.secondaryBtnText}>Add Contract Inflow Row</Text>
                </Pressable>
              </View>
            )}

            <Pressable
              accessibilityRole="button"
              onPress={handleCreateSubmit}
              disabled={creating}
              style={[styles.submitBtn, creating && styles.btnDisabled]}
            >
              {creating ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <Ionicons name="checkmark-circle-outline" size={18} color={COLORS.white} />
              )}
              <Text style={styles.submitBtnText}>
                {creating ? 'Creating Scenario…' : 'Save Scenario'}
              </Text>
            </Pressable>
          </GlassCard>
        </View>
      )}
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flexRoot: {
    flex: 1,
  },
  container: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xxl * 2,
    gap: SPACING.md,
  },
  stack: {
    gap: SPACING.md,
  },
  listStack: {
    gap: SPACING.sm,
  },
  segmentedWrap: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSubtle,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 4,
    gap: 4,
  },
  segmentedBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.pill,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  segmentedBtnActive: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.subtle,
  },
  segmentedText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  segmentedTextActive: {
    color: COLORS.cobalt,
  },
  cardHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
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
  sectionLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: SPACING.sm,
  },
  noticeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.md,
  },
  noticeBody: {
    flex: 1,
    gap: 6,
  },
  noticeTitle: {
    ...TYPOGRAPHY.h3,
  },
  noticeText: {
    ...TYPOGRAPHY.body,
    fontSize: 13,
    lineHeight: 18,
  },
  windowMeta: {
    ...TYPOGRAPHY.caption,
    fontFamily: monoFont,
    color: COLORS.textSecondary,
  },
  amberCta: {
    marginTop: 4,
    alignSelf: 'flex-start',
    minHeight: 44,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.warning,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  amberCtaText: {
    color: COLORS.white,
    fontWeight: '700',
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
  innerBanner: {
    marginBottom: SPACING.md,
  },
  errorText: {
    color: COLORS.danger,
    fontSize: 13,
    lineHeight: 18,
  },
  successText: {
    color: COLORS.positive,
    fontSize: 13,
    fontWeight: '600',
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
  scenarioCard: {
    gap: SPACING.sm,
  },
  scenarioHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  scenarioTitleCol: {
    flex: 1,
    gap: 2,
  },
  scenarioName: {
    ...TYPOGRAPHY.h3,
  },
  scenarioId: {
    ...TYPOGRAPHY.caption,
    fontFamily: monoFont,
  },
  scenarioSummary: {
    ...TYPOGRAPHY.body,
    fontSize: 13,
    lineHeight: 18,
  },
  scenarioActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginTop: 4,
  },
  simulateBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.cobalt,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  simulateBtnPrompt: {
    backgroundColor: COLORS.warningSoft,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
  },
  simulateBtnText: {
    color: COLORS.white,
    fontWeight: '700',
    fontSize: 13,
  },
  simulateBtnPromptText: {
    color: COLORS.warning,
  },
  confirmRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  primaryBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.lg,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.cobalt,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  primaryBtnText: {
    color: COLORS.white,
    fontWeight: '700',
    fontSize: 13,
  },
  secondaryBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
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
    fontWeight: '600',
    fontSize: 13,
  },
  dangerOutlineBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    backgroundColor: COLORS.dangerSoft,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  dangerOutlineText: {
    color: COLORS.danger,
    fontWeight: '600',
    fontSize: 13,
  },
  dangerBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.danger,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dangerBtnText: {
    color: COLORS.white,
    fontWeight: '700',
    fontSize: 13,
  },
  btnDisabled: {
    opacity: 0.5,
  },
  compareGrid: {
    flexDirection: 'row',
    gap: SPACING.md,
  },
  compareCell: {
    flex: 1,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: 4,
  },
  kpiLabel: {
    ...TYPOGRAPHY.caption,
  },
  kpiValue: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  kpiMeta: {
    ...TYPOGRAPHY.caption,
    ...tabularNums,
  },
  deltaStrip: {
    marginTop: SPACING.md,
    paddingTop: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  deltaLabel: {
    ...TYPOGRAPHY.h3,
  },
  deltaValueWrap: {
    alignItems: 'flex-end',
  },
  deltaValue: {
    fontSize: 19,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  positiveText: {
    color: COLORS.positive,
  },
  negativeText: {
    color: COLORS.danger,
  },
  mutedText: {
    color: COLORS.textMuted,
  },
  warningsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  warningsCountText: {
    fontSize: 22,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  notesList: {
    gap: 6,
  },
  noteItem: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  noteBullet: {
    color: COLORS.cobalt,
    fontSize: 14,
    lineHeight: 20,
  },
  noteText: {
    flex: 1,
    ...TYPOGRAPHY.body,
    fontSize: 13,
  },
  chipRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  filterChip: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    justifyContent: 'center',
  },
  filterChipActive: {
    backgroundColor: COLORS.cobaltSoft,
    borderColor: COLORS.cobaltBorder,
  },
  filterChipText: {
    color: COLORS.textMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  filterChipTextActive: {
    color: COLORS.cobalt,
  },
  daysList: {
    gap: SPACING.xs,
  },
  dayRow: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: 4,
  },
  dayTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  dayDate: {
    fontFamily: monoFont,
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  dayDelta: {
    fontSize: 14,
    fontWeight: '700',
    ...tabularNums,
  },
  daySubRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  daySubText: {
    ...TYPOGRAPHY.caption,
    ...tabularNums,
  },
  loadMoreBtn: {
    marginTop: SPACING.sm,
    minHeight: 44,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  loadMoreText: {
    color: COLORS.textSecondary,
    fontWeight: '600',
    fontSize: 13,
  },
  fieldGroup: {
    marginTop: SPACING.md,
    gap: 6,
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
    fontSize: 14,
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
  kindGrid: {
    gap: SPACING.xs,
  },
  kindBtn: {
    minHeight: 48,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    justifyContent: 'center',
    gap: 2,
  },
  kindBtnActive: {
    borderColor: COLORS.cobaltBorder,
    backgroundColor: COLORS.cobaltSoft,
  },
  kindTitle: {
    fontFamily: monoFont,
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSecondary,
  },
  kindTitleActive: {
    color: COLORS.cobalt,
  },
  kindHint: {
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
    color: COLORS.cobalt,
    fontSize: 12,
    fontWeight: '600',
  },
  invoiceChipsScroll: {
    gap: SPACING.sm,
    paddingVertical: 4,
  },
  invoiceChip: {
    minHeight: 48,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.surface,
    justifyContent: 'center',
    gap: 2,
  },
  invoiceChipActive: {
    borderColor: COLORS.cobaltBorder,
    backgroundColor: COLORS.cobaltSoft,
  },
  invoiceChipTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  invoiceChipMeta: {
    fontSize: 11,
    color: COLORS.textMuted,
    ...tabularNums,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  rowTitleBtn: {
    minHeight: 44,
    justifyContent: 'center',
  },
  rowTitle: {
    ...TYPOGRAPHY.h3,
    fontSize: 14,
  },
  removeRowBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  removeRowText: {
    color: COLORS.danger,
    fontSize: 12,
    fontWeight: '600',
  },
  twoColRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  colField: {
    flex: 1,
    gap: 6,
  },
  submitBtn: {
    marginTop: SPACING.lg,
    minHeight: 48,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.cobalt,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  submitBtnText: {
    color: COLORS.white,
    fontWeight: '700',
    fontSize: 15,
  },
});

export default ScenariosScreen;
