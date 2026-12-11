import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import Badge from '../components/Badge';
import GlassCard from '../components/GlassCard';
import {
  getFriendlyErrorMessage,
  getInvoiceSummary,
  getTransactions,
} from '../api/mobileApi';
import { COLORS, RADII, SHADOWS, SPACING, TYPOGRAPHY, monoFont, tabularNums } from '../theme';
import {
  compareMoneyStrings,
  formatMoneyDisplay,
  isSyntheticSme,
  isValidIsoDate,
  subtractMoneyStrings,
  sumMoneyStrings,
  validateMoneyInput,
} from '../utils/money';

const INVOICE_PAGE_SIZE = 20;
const TX_PAGE_SIZE = 25;

const INVOICE_FILTER_CHIPS = [
  { id: 'ALL', label: 'All' },
  { id: 'OVERDUE', label: 'Overdue' },
  { id: 'MISMATCH', label: 'Mismatch' },
  { id: 'INFLOW', label: 'Inflow' },
  { id: 'OUTFLOW', label: 'Outflow' },
];

const TX_DIRECTION_CHIPS = [
  { id: 'ALL', label: 'All' },
  { id: 'INFLOW', label: 'Inflow' },
  { id: 'OUTFLOW', label: 'Outflow' },
];

function statusTone(status) {
  switch (status) {
    case 'PAID':
      return 'positive';
    case 'PARTIALLY_PAID':
      return 'warning';
    case 'UNPAID':
      return 'danger';
    default:
      return 'neutral';
  }
}

function directionTone(direction) {
  return direction === 'INFLOW' ? 'emerald' : 'cobalt';
}

function computeDirectionTotals(buckets, direction) {
  const matching = (buckets || []).filter((b) => b.direction === direction);
  return {
    count: matching.reduce((acc, b) => acc + Number(b.count || 0), 0),
    faceAmount: sumMoneyStrings(matching.map((b) => b.faceAmount)),
    paidToDate: sumMoneyStrings(matching.map((b) => b.paidToDate)),
    outstanding: sumMoneyStrings(matching.map((b) => b.outstanding)),
    overdueCount: matching.reduce((acc, b) => acc + Number(b.overdueCount || 0), 0),
    overdueOutstanding: sumMoneyStrings(matching.map((b) => b.overdueOutstanding)),
  };
}

function formatTxSignedAmount(amount, direction, currency = 'USD') {
  const check = validateMoneyInput(amount, { allowNegative: true, allowZero: true });
  if (!check.valid) {
    return String(amount ?? '—');
  }
  const unsigned = check.normalized.startsWith('-')
    ? check.normalized.slice(1)
    : check.normalized;
  const formatted = formatMoneyDisplay(unsigned, currency);
  if (unsigned === '0.00') {
    return formatted;
  }
  return direction === 'INFLOW' ? `+${formatted}` : `-${formatted}`;
}

function DirectionSummaryCard({ title, subtitle, direction, totals, currency }) {
  const isInflow = direction === 'INFLOW';
  const hasOverdue =
    totals.overdueCount > 0 || compareMoneyStrings(totals.overdueOutstanding, '0.00') > 0;

  return (
    <GlassCard tone="default" padding={16}>
      <View style={styles.dirHeader}>
        <View style={styles.dirTitleRow}>
          <View style={[styles.dirIconBox, isInflow ? styles.dirIconInflow : styles.dirIconOutflow]}>
            <Ionicons
              name={isInflow ? 'arrow-down-outline' : 'arrow-up-outline'}
              size={16}
              color={isInflow ? COLORS.emerald : COLORS.cobalt}
            />
          </View>
          <View style={styles.dirTitleCol}>
            <Text style={TYPOGRAPHY.h3}>{title}</Text>
            <Text style={TYPOGRAPHY.caption}>{subtitle}</Text>
          </View>
        </View>
        <Badge tone={directionTone(direction)} label={direction} />
      </View>

      <View style={styles.dirGrid}>
        <View style={styles.dirCell}>
          <Text style={styles.dirCellLabel}>Count</Text>
          <Text style={styles.dirCellValue}>{totals.count}</Text>
          <Text style={[styles.dirCellSub, totals.overdueCount > 0 && styles.textDanger]}>
            Overdue: {totals.overdueCount}
          </Text>
        </View>

        <View style={styles.dirCell}>
          <Text style={styles.dirCellLabel}>Face / Paid</Text>
          <Text style={styles.dirCellValue} numberOfLines={1} adjustsFontSizeToFit>
            {formatMoneyDisplay(totals.faceAmount, currency)}
          </Text>
          <Text style={styles.dirCellSub} numberOfLines={1}>
            Paid {formatMoneyDisplay(totals.paidToDate, currency)}
          </Text>
        </View>

        <View style={styles.dirCell}>
          <Text style={styles.dirCellLabel}>Outstanding</Text>
          <Text
            style={[styles.dirCellValue, isInflow && styles.textPositive]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {formatMoneyDisplay(totals.outstanding, currency)}
          </Text>
        </View>

        <View style={styles.dirCell}>
          <Text style={styles.dirCellLabel}>Overdue Bal.</Text>
          <Text
            style={[styles.dirCellValue, hasOverdue && styles.textDanger]}
            numberOfLines={1}
            adjustsFontSizeToFit
          >
            {formatMoneyDisplay(totals.overdueOutstanding, currency)}
          </Text>
        </View>
      </View>
    </GlassCard>
  );
}

export function InvoicesScreen({ sme, params }) {
  const [section, setSection] = useState('summary');

  const defaultAsOfDate = params?.endDate || '';
  const defaultFrom = params?.openingDate || '';
  const defaultTo = params?.endDate || '';

  // Summary state
  const [asOfDate, setAsOfDate] = useState(defaultAsOfDate);
  const [asOfError, setAsOfError] = useState('');
  const [summary, setSummary] = useState(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryError, setSummaryError] = useState(null);
  const [invoiceFilter, setInvoiceFilter] = useState('ALL');
  const [visibleInvoiceCount, setVisibleInvoiceCount] = useState(INVOICE_PAGE_SIZE);

  // Transactions state
  const [fromDate, setFromDate] = useState(defaultFrom);
  const [toDate, setToDate] = useState(defaultTo);
  const [txValidationError, setTxValidationError] = useState('');
  const [ledger, setLedger] = useState(null);
  const [txLoading, setTxLoading] = useState(false);
  const [txError, setTxError] = useState(null);
  const [txDirectionFilter, setTxDirectionFilter] = useState('ALL');
  const [visibleTxCount, setVisibleTxCount] = useState(TX_PAGE_SIZE);

  const summaryAbortRef = useRef(null);
  const txAbortRef = useRef(null);
  const prevSmeIdRef = useRef(sme?.id ?? null);
  const prevDefaultsRef = useRef({
    asOfDate: defaultAsOfDate,
    from: defaultFrom,
    to: defaultTo,
  });

  const loadSummary = useCallback(
    async (targetAsOf) => {
      if (!sme?.id) return;
      const trimmed = String(targetAsOf ?? '').trim();
      if (!isValidIsoDate(trimmed)) {
        setAsOfError('Enter a valid YYYY-MM-DD as-of date.');
        return;
      }

      if (summaryAbortRef.current) summaryAbortRef.current.abort();
      const controller = new AbortController();
      summaryAbortRef.current = controller;

      setAsOfError('');
      setSummaryLoading(true);
      setSummaryError(null);
      try {
        const data = await getInvoiceSummary(sme.id, { asOfDate: trimmed }, controller.signal);
        if (!controller.signal.aborted) {
          setSummary(data);
          setVisibleInvoiceCount(INVOICE_PAGE_SIZE);
        }
      } catch (err) {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setSummaryError(err);
        }
      } finally {
        if (!controller.signal.aborted) {
          setSummaryLoading(false);
        }
      }
    },
    [sme?.id],
  );

  const loadTransactions = useCallback(
    async (targetFrom, targetTo) => {
      if (!sme?.id) return;
      const cleanFrom = String(targetFrom ?? '').trim();
      const cleanTo = String(targetTo ?? '').trim();

      if (cleanFrom && !isValidIsoDate(cleanFrom)) {
        setTxValidationError('From date must be YYYY-MM-DD.');
        return;
      }
      if (cleanTo && !isValidIsoDate(cleanTo)) {
        setTxValidationError('To date must be YYYY-MM-DD.');
        return;
      }
      if (cleanFrom && cleanTo && cleanTo < cleanFrom) {
        setTxValidationError('To date must be on or after From date.');
        return;
      }

      if (txAbortRef.current) txAbortRef.current.abort();
      const controller = new AbortController();
      txAbortRef.current = controller;

      setTxValidationError('');
      setTxLoading(true);
      setTxError(null);
      try {
        const data = await getTransactions(
          sme.id,
          { from: cleanFrom || undefined, to: cleanTo || undefined },
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setLedger(data);
          setVisibleTxCount(TX_PAGE_SIZE);
        }
      } catch (err) {
        if (!controller.signal.aborted && err?.name !== 'AbortError') {
          setTxError(err);
        }
      } finally {
        if (!controller.signal.aborted) {
          setTxLoading(false);
        }
      }
    },
    [sme?.id],
  );

  useEffect(() => {
    return () => {
      if (summaryAbortRef.current) summaryAbortRef.current.abort();
      if (txAbortRef.current) txAbortRef.current.abort();
    };
  }, []);

  // Reset on SME switch and sync defaults from committed opening params
  useEffect(() => {
    const currentSmeId = sme?.id ?? null;
    const smeChanged = prevSmeIdRef.current !== currentSmeId;

    if (smeChanged) {
      prevSmeIdRef.current = currentSmeId;
      if (summaryAbortRef.current) summaryAbortRef.current.abort();
      if (txAbortRef.current) txAbortRef.current.abort();

      setSummary(null);
      setSummaryError(null);
      setAsOfError('');
      setInvoiceFilter('ALL');
      setVisibleInvoiceCount(INVOICE_PAGE_SIZE);

      setLedger(null);
      setTxError(null);
      setTxValidationError('');
      setTxDirectionFilter('ALL');
      setVisibleTxCount(TX_PAGE_SIZE);

      setAsOfDate(defaultAsOfDate);
      setFromDate(defaultFrom);
      setToDate(defaultTo);
    } else {
      if (defaultAsOfDate && defaultAsOfDate !== prevDefaultsRef.current.asOfDate) {
        setAsOfDate((prev) =>
          !prev || prev === prevDefaultsRef.current.asOfDate ? defaultAsOfDate : prev,
        );
      }
      if (defaultFrom && defaultFrom !== prevDefaultsRef.current.from) {
        setFromDate((prev) => (!prev || prev === prevDefaultsRef.current.from ? defaultFrom : prev));
      }
      if (defaultTo && defaultTo !== prevDefaultsRef.current.to) {
        setToDate((prev) => (!prev || prev === prevDefaultsRef.current.to ? defaultTo : prev));
      }
    }

    prevDefaultsRef.current = {
      asOfDate: defaultAsOfDate,
      from: defaultFrom,
      to: defaultTo,
    };
  }, [sme?.id, defaultAsOfDate, defaultFrom, defaultTo]);

  // Auto-fetch summary & transactions when explicit window params exist
  useEffect(() => {
    if (!sme?.id) return;
    if (isValidIsoDate(defaultAsOfDate)) {
      loadSummary(defaultAsOfDate);
    }
  }, [sme?.id, defaultAsOfDate, loadSummary]);

  useEffect(() => {
    if (!sme?.id) return;
    if (isValidIsoDate(defaultFrom) && isValidIsoDate(defaultTo) && defaultTo >= defaultFrom) {
      loadTransactions(defaultFrom, defaultTo);
    }
  }, [sme?.id, defaultFrom, defaultTo, loadTransactions]);

  const summaryCurrency = summary?.currency || sme?.currency || 'USD';
  const syntheticSme = isSyntheticSme(sme);

  const inflowTotals = useMemo(
    () => computeDirectionTotals(summary?.buckets, 'INFLOW'),
    [summary?.buckets],
  );
  const outflowTotals = useMemo(
    () => computeDirectionTotals(summary?.buckets, 'OUTFLOW'),
    [summary?.buckets],
  );

  const filteredInvoices = useMemo(() => {
    const list = Array.isArray(summary?.invoices) ? summary.invoices : [];
    return list.filter((inv) => {
      if (invoiceFilter === 'OVERDUE') return Boolean(inv.overdue);
      if (invoiceFilter === 'MISMATCH') return Boolean(inv.statusMismatch);
      if (invoiceFilter === 'INFLOW') return inv.direction === 'INFLOW';
      if (invoiceFilter === 'OUTFLOW') return inv.direction === 'OUTFLOW';
      return true;
    });
  }, [summary?.invoices, invoiceFilter]);

  const visibleInvoices = useMemo(
    () => filteredInvoices.slice(0, visibleInvoiceCount),
    [filteredInvoices, visibleInvoiceCount],
  );

  const ledgerCurrency = ledger?.currency || sme?.currency || 'USD';

  const sortedFilteredTransactions = useMemo(() => {
    const list = Array.isArray(ledger?.transactions) ? ledger.transactions : [];
    const filtered = list.filter((tx) => {
      if (txDirectionFilter === 'INFLOW') return tx.direction === 'INFLOW';
      if (txDirectionFilter === 'OUTFLOW') return tx.direction === 'OUTFLOW';
      return true;
    });
    return [...filtered].sort((a, b) => {
      const dateCmp = String(b.bookedDate ?? '').localeCompare(String(a.bookedDate ?? ''));
      if (dateCmp !== 0) return dateCmp;
      return Number(b.id ?? 0) - Number(a.id ?? 0);
    });
  }, [ledger?.transactions, txDirectionFilter]);

  const txStrip = useMemo(() => {
    const inflows = sumMoneyStrings(
      sortedFilteredTransactions.filter((t) => t.direction === 'INFLOW').map((t) => t.amount),
    );
    const outflows = sumMoneyStrings(
      sortedFilteredTransactions.filter((t) => t.direction === 'OUTFLOW').map((t) => t.amount),
    );
    const net = subtractMoneyStrings(inflows, outflows);
    return {
      inflows,
      outflows,
      net,
      netCmp: compareMoneyStrings(net, '0.00'),
    };
  }, [sortedFilteredTransactions]);

  const visibleTransactions = useMemo(
    () => sortedFilteredTransactions.slice(0, visibleTxCount),
    [sortedFilteredTransactions, visibleTxCount],
  );

  if (!sme) {
    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.emptyContent}>
        <GlassCard padding={20}>
          <Text style={TYPOGRAPHY.h2}>Select an SME</Text>
          <Text style={[TYPOGRAPHY.body, { marginTop: SPACING.sm }]}>
            Choose an SME from the header selector to inspect invoice aging and recorded ledger
            transactions.
          </Text>
        </GlassCard>
      </ScrollView>
    );
  }

  const handleUseFs1Date = () => {
    const fs1Date = '2025-12-31';
    setAsOfDate(fs1Date);
    setAsOfError('');
    loadSummary(fs1Date);
  };

  const handleClearTxDates = () => {
    setFromDate('');
    setToDate('');
    setTxValidationError('');
    loadTransactions('', '');
  };

  return (
    <View style={styles.container}>
      {/* Segmented Control */}
      <View style={styles.segmentedWrap}>
        <Pressable
          style={({ pressed }) => [
            styles.segmentBtn,
            section === 'summary' && styles.segmentBtnActive,
            pressed && styles.pressed,
          ]}
          onPress={() => setSection('summary')}
          accessibilityRole="tab"
          accessibilityState={{ selected: section === 'summary' }}
        >
          <Text style={[styles.segmentText, section === 'summary' && styles.segmentTextActive]}>
            Summary
            {summary?.invoices ? ` (${summary.invoices.length})` : ''}
          </Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [
            styles.segmentBtn,
            section === 'transactions' && styles.segmentBtnActive,
            pressed && styles.pressed,
          ]}
          onPress={() => setSection('transactions')}
          accessibilityRole="tab"
          accessibilityState={{ selected: section === 'transactions' }}
        >
          <Text
            style={[styles.segmentText, section === 'transactions' && styles.segmentTextActive]}
          >
            Transactions
            {ledger?.transactions ? ` (${ledger.transactions.length})` : ''}
          </Text>
        </Pressable>
      </View>

      {section === 'summary' ? (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* As-Of Date Toolbar */}
          <GlassCard padding={16}>
            <Text style={styles.fieldLabel}>As-Of Cutoff Date (YYYY-MM-DD)</Text>
            <View style={styles.dateInputRow}>
              <TextInput
                style={[styles.input, asOfError && styles.inputError]}
                value={asOfDate}
                onChangeText={(txt) => {
                  setAsOfDate(txt);
                  if (asOfError) setAsOfError('');
                }}
                placeholder="2025-12-31"
                placeholderTextColor={COLORS.textCents}
                autoCapitalize="none"
                autoCorrect={false}
              />
              <Pressable
                style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
                onPress={() => loadSummary(asOfDate)}
                disabled={summaryLoading}
                accessibilityRole="button"
              >
                <Text style={styles.primaryBtnText}>Load</Text>
              </Pressable>
            </View>

            {Boolean(asOfError) && <Text style={styles.validationText}>{asOfError}</Text>}

            {syntheticSme && (
              <Pressable
                style={({ pressed }) => [styles.fs1Chip, pressed && styles.pressed]}
                onPress={handleUseFs1Date}
                disabled={summaryLoading}
                accessibilityRole="button"
              >
                <Ionicons name="flask-outline" size={15} color={COLORS.warning} />
                <Text style={styles.fs1ChipText}>Use 2025-12-31 (FS1)</Text>
              </Pressable>
            )}
          </GlassCard>

          {summaryError && (
            <GlassCard tone="danger">
              <Text style={styles.errorTitle}>Failed to load invoice summary</Text>
              <Text style={styles.errorBody}>{getFriendlyErrorMessage(summaryError)}</Text>
              <Pressable
                style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                onPress={() => loadSummary(asOfDate)}
              >
                <Text style={styles.retryBtnText}>Retry</Text>
              </Pressable>
            </GlassCard>
          )}

          {summaryLoading && !summary ? (
            <GlassCard style={styles.loadingCard}>
              <ActivityIndicator size="small" color={COLORS.cobalt} />
              <Text style={styles.loadingText}>Computing invoice settlement as of cutoff…</Text>
            </GlassCard>
          ) : !summary ? (
            <GlassCard padding={18}>
              <Text style={TYPOGRAPHY.h3}>Explicit As-Of Date Required</Text>
              <Text style={[TYPOGRAPHY.body, { marginTop: SPACING.xs }]}>
                Enter an explicit YYYY-MM-DD cutoff date above to compute invoice settlement and
                overdue aging.
              </Text>
            </GlassCard>
          ) : (
            <>
              {/* Gross-reporting policy note */}
              <GlassCard tone="inset" padding={12}>
                <View style={styles.policyRow}>
                  <Ionicons name="shield-checkmark-outline" size={16} color={COLORS.cobalt} />
                  <Text style={styles.policyText}>
                    Gross reporting: Receivables (INFLOW) and Payables (OUTFLOW) are never netted.
                    Overdue reflects invoices past dueDate with outstanding &gt; 0.00 as of{' '}
                    <Text style={styles.monoInline}>{summary.asOfDate}</Text>.
                  </Text>
                </View>
              </GlassCard>

              {/* Two Distinct Summary Cards */}
              <DirectionSummaryCard
                title="Receivables"
                subtitle="Customer inflows (gross)"
                direction="INFLOW"
                totals={inflowTotals}
                currency={summaryCurrency}
              />
              <DirectionSummaryCard
                title="Payables"
                subtitle="Supplier outflows (gross)"
                direction="OUTFLOW"
                totals={outflowTotals}
                currency={summaryCurrency}
              />

              {/* Filter Chips */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.chipRow}
              >
                {INVOICE_FILTER_CHIPS.map((chip) => {
                  const active = invoiceFilter === chip.id;
                  return (
                    <Pressable
                      key={chip.id}
                      style={({ pressed }) => [
                        styles.filterChip,
                        active && styles.filterChipActive,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => {
                        setInvoiceFilter(chip.id);
                        setVisibleInvoiceCount(INVOICE_PAGE_SIZE);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text
                        style={[styles.filterChipText, active && styles.filterChipTextActive]}
                      >
                        {chip.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>

              {/* Invoice Cards */}
              <View style={styles.listHeader}>
                <Text style={TYPOGRAPHY.label}>
                  Invoices ({filteredInvoices.length})
                </Text>
              </View>

              {filteredInvoices.length === 0 ? (
                <GlassCard padding={16}>
                  <Text style={TYPOGRAPHY.body}>No invoices match the selected filter.</Text>
                </GlassCard>
              ) : (
                <>
                  {visibleInvoices.map((inv) => {
                    const cardTone = inv.overdue
                      ? 'danger'
                      : inv.statusMismatch
                        ? 'warning'
                        : 'default';
                    const isInflowInv = inv.direction === 'INFLOW';
                    return (
                      <GlassCard key={inv.id ?? inv.reference} tone={cardTone} padding={16}>
                        <View style={styles.invTopRow}>
                          <Text style={styles.invRef}>{inv.reference}</Text>
                          <View style={styles.invBadgeGroup}>
                            <Badge tone={directionTone(inv.direction)} label={inv.direction} />
                            <Badge
                              tone={statusTone(inv.effectiveStatus)}
                              label={inv.effectiveStatus}
                            />
                          </View>
                        </View>

                        <View style={styles.invFlagRow}>
                          <Text style={styles.invDue}>
                            Due <Text style={styles.monoInline}>{inv.dueDate}</Text>
                          </Text>
                          <View style={styles.invBadgeGroup}>
                            {Boolean(inv.overdue) && <Badge tone="danger" label="OVERDUE" />}
                            {Boolean(inv.statusMismatch) && (
                              <Badge tone="warning" label="MISMATCH" />
                            )}
                          </View>
                        </View>

                        {Boolean(inv.statusMismatch && inv.recordedStatus) && (
                          <Text style={styles.mismatchNote}>
                            Recorded status: {inv.recordedStatus} → Effective: {inv.effectiveStatus}
                          </Text>
                        )}

                        <View style={styles.invAmountsRow}>
                          <View style={styles.invAmtCol}>
                            <Text style={styles.invAmtLabel}>Face</Text>
                            <Text style={styles.invAmtValue}>
                              {formatMoneyDisplay(inv.faceAmount, summaryCurrency)}
                            </Text>
                          </View>
                          <View style={styles.invAmtCol}>
                            <Text style={styles.invAmtLabel}>Paid</Text>
                            <Text style={styles.invAmtValue}>
                              {formatMoneyDisplay(inv.paidToDate, summaryCurrency)}
                            </Text>
                          </View>
                          <View style={styles.invAmtColRight}>
                            <Text style={styles.invAmtLabel}>Outstanding</Text>
                            <Text
                              style={[
                                styles.invAmtValue,
                                styles.invAmtValueRight,
                                inv.overdue
                                  ? styles.textDanger
                                  : isInflowInv
                                    ? styles.textPositive
                                    : null,
                              ]}
                            >
                              {formatMoneyDisplay(inv.outstanding, summaryCurrency)}
                            </Text>
                          </View>
                        </View>
                      </GlassCard>
                    );
                  })}

                  {visibleInvoiceCount < filteredInvoices.length && (
                    <Pressable
                      style={({ pressed }) => [styles.loadMoreBtn, pressed && styles.pressed]}
                      onPress={() => setVisibleInvoiceCount((c) => c + INVOICE_PAGE_SIZE)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.loadMoreText}>
                        Load More ({filteredInvoices.length - visibleInvoiceCount} remaining)
                      </Text>
                    </Pressable>
                  )}
                </>
              )}
            </>
          )}
        </ScrollView>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.content}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
        >
          {/* Optional from / to Date Inputs */}
          <GlassCard padding={16}>
            <View style={styles.txDatesRow}>
              <View style={styles.txDateCol}>
                <Text style={styles.fieldLabel}>From (Optional)</Text>
                <TextInput
                  style={[styles.input, txValidationError && styles.inputError]}
                  value={fromDate}
                  onChangeText={(txt) => {
                    setFromDate(txt);
                    if (txValidationError) setTxValidationError('');
                  }}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={COLORS.textCents}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
              <View style={styles.txDateCol}>
                <Text style={styles.fieldLabel}>To (Optional)</Text>
                <TextInput
                  style={[styles.input, txValidationError && styles.inputError]}
                  value={toDate}
                  onChangeText={(txt) => {
                    setToDate(txt);
                    if (txValidationError) setTxValidationError('');
                  }}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={COLORS.textCents}
                  autoCapitalize="none"
                  autoCorrect={false}
                />
              </View>
            </View>

            {Boolean(txValidationError) && (
              <Text style={styles.validationText}>{txValidationError}</Text>
            )}

            <View style={styles.txActionsRow}>
              <Pressable
                style={({ pressed }) => [styles.primaryBtn, { flex: 1 }, pressed && styles.pressed]}
                onPress={() => loadTransactions(fromDate, toDate)}
                disabled={txLoading}
                accessibilityRole="button"
              >
                <Text style={styles.primaryBtnText}>Load Ledger</Text>
              </Pressable>

              {(Boolean(fromDate) || Boolean(toDate)) && (
                <Pressable
                  style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
                  onPress={handleClearTxDates}
                  disabled={txLoading}
                  accessibilityRole="button"
                >
                  <Text style={styles.secondaryBtnText}>Clear</Text>
                </Pressable>
              )}
            </View>
          </GlassCard>

          {txError && (
            <GlassCard tone="danger">
              <Text style={styles.errorTitle}>Failed to load transactions</Text>
              <Text style={styles.errorBody}>{getFriendlyErrorMessage(txError)}</Text>
              <Pressable
                style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
                onPress={() => loadTransactions(fromDate, toDate)}
              >
                <Text style={styles.retryBtnText}>Retry</Text>
              </Pressable>
            </GlassCard>
          )}

          {txLoading && !ledger ? (
            <GlassCard style={styles.loadingCard}>
              <ActivityIndicator size="small" color={COLORS.cobalt} />
              <Text style={styles.loadingText}>Loading recorded ledger transactions…</Text>
            </GlassCard>
          ) : !ledger ? (
            <GlassCard padding={18}>
              <Text style={TYPOGRAPHY.h3}>Recorded Transactions Ledger</Text>
              <Text style={[TYPOGRAPHY.body, { marginTop: SPACING.xs }]}>
                Optionally enter From / To dates (or leave blank for full history) and tap Load
                Ledger.
              </Text>
            </GlassCard>
          ) : (
            <>
              {/* Inflow / Outflow / Net Summary Strip */}
              <GlassCard tone="inset" padding={14}>
                <View style={styles.stripRow}>
                  <View style={styles.stripCell}>
                    <Text style={styles.stripLabel}>Inflows</Text>
                    <Text style={[styles.stripVal, styles.textPositive]} numberOfLines={1}>
                      {formatMoneyDisplay(txStrip.inflows, ledgerCurrency)}
                    </Text>
                  </View>
                  <View style={styles.stripCell}>
                    <Text style={styles.stripLabel}>Outflows</Text>
                    <Text style={styles.stripVal} numberOfLines={1}>
                      {formatMoneyDisplay(txStrip.outflows, ledgerCurrency)}
                    </Text>
                  </View>
                  <View style={styles.stripCell}>
                    <Text style={styles.stripLabel}>Net</Text>
                    <Text
                      style={[
                        styles.stripVal,
                        txStrip.netCmp > 0
                          ? styles.textPositive
                          : txStrip.netCmp < 0
                            ? styles.textDanger
                            : null,
                      ]}
                      numberOfLines={1}
                    >
                      {formatMoneyDisplay(txStrip.net, ledgerCurrency, { showSign: true })}
                    </Text>
                  </View>
                </View>
              </GlassCard>

              {/* Direction Filter Chips */}
              <View style={styles.chipRow}>
                {TX_DIRECTION_CHIPS.map((chip) => {
                  const active = txDirectionFilter === chip.id;
                  return (
                    <Pressable
                      key={chip.id}
                      style={({ pressed }) => [
                        styles.filterChip,
                        active && styles.filterChipActive,
                        pressed && styles.pressed,
                      ]}
                      onPress={() => {
                        setTxDirectionFilter(chip.id);
                        setVisibleTxCount(TX_PAGE_SIZE);
                      }}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text
                        style={[styles.filterChipText, active && styles.filterChipTextActive]}
                      >
                        {chip.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <View style={styles.listHeader}>
                <Text style={TYPOGRAPHY.label}>
                  Transactions ({sortedFilteredTransactions.length}) · Newest First
                </Text>
              </View>

              {sortedFilteredTransactions.length === 0 ? (
                <GlassCard padding={16}>
                  <Text style={TYPOGRAPHY.body}>
                    No recorded transactions match the active filters.
                  </Text>
                </GlassCard>
              ) : (
                <>
                  {visibleTransactions.map((tx, idx) => {
                    const isInflow = tx.direction === 'INFLOW';
                    const txCurrency = tx.currency || ledgerCurrency;
                    const rowKey = tx.id ?? `${tx.bookedDate}-${tx.transactionType}-${idx}`;
                    return (
                      <GlassCard key={rowKey} padding={16}>
                        <View style={styles.txCardRow}>
                          <View
                            style={[
                              styles.txIconBox,
                              isInflow ? styles.dirIconInflow : styles.dirIconOutflow,
                            ]}
                          >
                            <Ionicons
                              name={isInflow ? 'arrow-down-outline' : 'arrow-up-outline'}
                              size={16}
                              color={isInflow ? COLORS.emerald : COLORS.cobalt}
                            />
                          </View>

                          <View style={styles.txMetaCol}>
                            <Text style={styles.txTitle} numberOfLines={2}>
                              {tx.description || tx.transactionType || 'Recorded Transaction'}
                            </Text>
                            <Text style={styles.txSub}>
                              <Text style={styles.monoInline}>{tx.bookedDate}</Text> ·{' '}
                              {tx.transactionType || tx.direction}
                              {tx.invoiceId != null ? ` · Inv #${tx.invoiceId}` : ''}
                            </Text>
                          </View>

                          <Text
                            style={[
                              styles.txAmount,
                              isInflow ? styles.textPositive : styles.txAmountOutflow,
                            ]}
                          >
                            {formatTxSignedAmount(tx.amount, tx.direction, txCurrency)}
                          </Text>
                        </View>
                      </GlassCard>
                    );
                  })}

                  {visibleTxCount < sortedFilteredTransactions.length && (
                    <Pressable
                      style={({ pressed }) => [styles.loadMoreBtn, pressed && styles.pressed]}
                      onPress={() => setVisibleTxCount((c) => c + TX_PAGE_SIZE)}
                      accessibilityRole="button"
                    >
                      <Text style={styles.loadMoreText}>
                        Load More ({sortedFilteredTransactions.length - visibleTxCount} remaining)
                      </Text>
                    </Pressable>
                  )}
                </>
              )}
            </>
          )}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  content: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.xxl + 12,
    gap: SPACING.md,
  },
  emptyContent: {
    padding: SPACING.lg,
  },
  segmentedWrap: {
    flexDirection: 'row',
    marginHorizontal: SPACING.lg,
    marginTop: SPACING.sm,
    marginBottom: SPACING.md,
    padding: 4,
    borderRadius: RADII.md,
    backgroundColor: COLORS.bgSubtle,
    borderWidth: 1,
    borderColor: COLORS.border,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.sm,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.sm,
  },
  segmentBtnActive: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.subtle,
  },
  segmentText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textMuted,
    ...tabularNums,
  },
  segmentTextActive: {
    color: COLORS.cobalt,
  },
  pressed: {
    opacity: 0.78,
  },
  fieldLabel: {
    ...TYPOGRAPHY.label,
    fontSize: 10.5,
    marginBottom: 6,
  },
  dateInputRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    alignItems: 'center',
  },
  input: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    paddingHorizontal: 12,
    fontFamily: monoFont,
    fontSize: 14,
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  inputError: {
    borderColor: COLORS.danger,
  },
  validationText: {
    ...TYPOGRAPHY.caption,
    color: COLORS.danger,
    marginTop: 6,
  },
  primaryBtn: {
    minHeight: 44,
    paddingHorizontal: 18,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.cobalt,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOWS.subtle,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.white,
  },
  secondaryBtn: {
    minHeight: 44,
    paddingHorizontal: 16,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  fs1Chip: {
    minHeight: 44,
    marginTop: SPACING.sm,
    paddingHorizontal: 14,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.warningSoft,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 6,
  },
  fs1ChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.warning,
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
  errorTitle: {
    ...TYPOGRAPHY.h3,
    color: COLORS.danger,
    marginBottom: 4,
  },
  errorBody: {
    ...TYPOGRAPHY.caption,
    color: COLORS.textSecondary,
    marginBottom: SPACING.md,
  },
  retryBtn: {
    minHeight: 44,
    alignSelf: 'flex-start',
    paddingHorizontal: 16,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    justifyContent: 'center',
  },
  retryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  policyRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  policyText: {
    flex: 1,
    ...TYPOGRAPHY.caption,
    color: COLORS.textSecondary,
  },
  monoInline: {
    fontFamily: monoFont,
    color: COLORS.textPrimary,
  },
  dirHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  dirTitleRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  dirTitleCol: {
    flex: 1,
  },
  dirIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  dirIconInflow: {
    backgroundColor: COLORS.emeraldSoft,
    borderColor: COLORS.emeraldBorder,
  },
  dirIconOutflow: {
    backgroundColor: COLORS.cobaltSoft,
    borderColor: COLORS.cobaltBorder,
  },
  dirGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  dirCell: {
    width: '47.5%',
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADII.sm,
    padding: 10,
  },
  dirCellLabel: {
    ...TYPOGRAPHY.label,
    fontSize: 10,
    marginBottom: 4,
  },
  dirCellValue: {
    fontSize: 15.5,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  dirCellSub: {
    ...TYPOGRAPHY.caption,
    fontSize: 11,
    marginTop: 2,
    ...tabularNums,
  },
  chipRow: {
    flexDirection: 'row',
    gap: 8,
    paddingVertical: 2,
  },
  filterChip: {
    minHeight: 44,
    paddingHorizontal: 14,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterChipActive: {
    backgroundColor: COLORS.cobaltSoft,
    borderColor: COLORS.cobaltBorder,
  },
  filterChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  filterChipTextActive: {
    color: COLORS.cobalt,
  },
  listHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  invTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 6,
  },
  invRef: {
    fontFamily: monoFont,
    fontSize: 14.5,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  invBadgeGroup: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  invFlagRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 8,
  },
  invDue: {
    ...TYPOGRAPHY.caption,
  },
  mismatchNote: {
    ...TYPOGRAPHY.caption,
    color: COLORS.warning,
    marginBottom: 8,
  },
  invAmountsRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: 8,
  },
  invAmtCol: {
    flex: 1,
  },
  invAmtColRight: {
    flex: 1,
    alignItems: 'flex-end',
  },
  invAmtLabel: {
    ...TYPOGRAPHY.label,
    fontSize: 10,
    marginBottom: 2,
  },
  invAmtValue: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  invAmtValueRight: {
    textAlign: 'right',
    fontWeight: '700',
  },
  loadMoreBtn: {
    minHeight: 48,
    borderRadius: RADII.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOWS.subtle,
  },
  loadMoreText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.cobalt,
  },
  txDatesRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  txDateCol: {
    flex: 1,
  },
  txActionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 4,
  },
  stripRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  stripCell: {
    flex: 1,
  },
  stripLabel: {
    ...TYPOGRAPHY.label,
    fontSize: 10,
    marginBottom: 3,
  },
  stripVal: {
    fontSize: 14.5,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  txCardRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  txIconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  txMetaCol: {
    flex: 1,
    gap: 2,
  },
  txTitle: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  txSub: {
    ...TYPOGRAPHY.caption,
    fontSize: 11.5,
  },
  txAmount: {
    fontSize: 14.5,
    fontWeight: '700',
    textAlign: 'right',
    ...tabularNums,
  },
  txAmountOutflow: {
    color: COLORS.textPrimary,
  },
  textPositive: {
    color: COLORS.positive,
  },
  textDanger: {
    color: COLORS.danger,
  },
});

export default InvoicesScreen;
