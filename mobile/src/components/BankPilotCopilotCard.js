import React, { useEffect, useRef } from 'react';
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
import { chatBankPilotCopilot, getFriendlyErrorMessage } from '../api/mobileApi';
import { COLORS, RADII, SPACING, TYPOGRAPHY, monoFont, tabularNums } from '../theme';
import { formatMoneyDisplay } from '../utils/money';
import Badge from './Badge';
import GlassCard from './GlassCard';

export const COPILOT_ADVISORY_NOTICE =
  'Advisory review copilot grounded in verified ledger evidence and conditional estimates. Human analysts retain full decision accountability.';

export const MAX_COPILOT_MESSAGES = 10;
export const MAX_COPILOT_MESSAGE_CHARS = 2000;
export const MAX_COPILOT_TOTAL_CHARS = 8000;

export const COPILOT_QUICK_PROMPTS = [
  'What should I check next for this SME?',
  'Summarize overdue receivables and top invoices',
  'Review liquidity warnings and minimum cash',
  'Inspect 30d forecast and 95% lower bound',
];

export function buildCopilotRequestMessages(history, nextPrompt) {
  const trimmedNext = String(nextPrompt ?? '').trim();
  if (!trimmedNext) return [];
  const clippedNext = trimmedNext.slice(0, MAX_COPILOT_MESSAGE_CHARS);
  const candidates = [
    ...(Array.isArray(history) ? history : [])
      .filter((msg) => msg?.role === 'user' && typeof msg?.content === 'string' && msg.content.trim())
      .map((msg) => ({
        role: 'user',
        content: msg.content.trim().slice(0, MAX_COPILOT_MESSAGE_CHARS),
      })),
    { role: 'user', content: clippedNext },
  ].slice(-MAX_COPILOT_MESSAGES);

  const selected = [];
  let totalChars = 0;
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    const entry = candidates[i];
    if (selected.length > 0 && totalChars + entry.content.length > MAX_COPILOT_TOTAL_CHARS) {
      break;
    }
    selected.unshift(entry);
    totalChars += entry.content.length;
  }
  return selected;
}

const EMPTY_COPILOT_STATE = {
  messages: [],
  input: '',
  loading: false,
  error: null,
};

export function getEngineBadgeMeta(engineMode) {
  if (engineMode === 'GEMINI_AI') {
    return { tone: 'emerald', label: 'Gemini AI' };
  }
  if (engineMode === 'DETERMINISTIC_COPILOT') {
    return { tone: 'neutral', label: 'Deterministic Copilot' };
  }
  return { tone: 'neutral', label: 'Advisory Ready' };
}

export function BankPilotCopilotCard({
  sme,
  params,
  selectedModel = 'ensemble_ml',
  copilotState,
  onUpdateState,
}) {
  const state = copilotState || EMPTY_COPILOT_STATE;
  const messages = Array.isArray(state.messages) ? state.messages : [];
  const input = state.input || '';
  const loading = Boolean(state.loading);
  const error = state.error || null;
  const abortRef = useRef(null);

  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }, [sme?.id]);

  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, []);

  const lastAssistant = [...messages].reverse().find((m) => m.role === 'assistant');
  const engineBadge = getEngineBadgeMeta(lastAssistant?.engineMode);
  const advisoryNotice = lastAssistant?.advisoryNotice || COPILOT_ADVISORY_NOTICE;
  const currency = params?.currency || sme?.currency || 'USD';

  const sendPrompt = async (rawPrompt) => {
    const trimmed = String(rawPrompt ?? '').trim();
    if (!sme?.id || !params || !trimmed || loading) {
      return;
    }

    const userMsg = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      content: trimmed,
    };
    const priorInput = input;
    const requestMessages = buildCopilotRequestMessages(messages, trimmed);

    onUpdateState(sme.id, (prev) => ({
      ...(prev || EMPTY_COPILOT_STATE),
      messages: [...(prev?.messages || []), userMsg],
      input: trimmed === String(prev?.input || '').trim() ? '' : prev?.input || '',
      loading: true,
      error: null,
    }));

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const response = await chatBankPilotCopilot(
        sme.id,
        {
          openingDate: params.openingDate,
          openingAmount: params.openingAmount,
          currency: params.currency,
          endDate: params.endDate,
          model: selectedModel,
          messages: requestMessages,
        },
        controller.signal,
      );

      if (controller.signal.aborted) {
        return;
      }

      const assistantMsg = {
        id: `assistant-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        role: 'assistant',
        content: response?.reply || 'No response returned.',
        recommendedNextSteps: Array.isArray(response?.recommendedNextSteps)
          ? response.recommendedNextSteps
          : [],
        citedEvidence: response?.citedEvidence || null,
        engineMode: response?.engineMode || 'DETERMINISTIC_COPILOT',
        advisoryNotice: response?.advisoryNotice || COPILOT_ADVISORY_NOTICE,
      };

      onUpdateState(sme.id, (prev) => ({
        ...(prev || EMPTY_COPILOT_STATE),
        messages: [...(prev?.messages || []), assistantMsg],
        loading: false,
        error: null,
      }));
    } catch (err) {
      if (err?.name === 'AbortError') {
        onUpdateState(sme.id, (prev) => ({
          ...(prev || EMPTY_COPILOT_STATE),
          messages: (prev?.messages || []).filter((m) => m.id !== userMsg.id),
          loading: false,
        }));
        return;
      }
      // Roll back optimistic user bubble on failure and restore unsent prompt so retry stays clean.
      onUpdateState(sme.id, (prev) => ({
        ...(prev || EMPTY_COPILOT_STATE),
        messages: (prev?.messages || []).filter((m) => m.id !== userMsg.id),
        input: prev?.input ? prev.input : priorInput || trimmed,
        loading: false,
        error: err,
      }));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
      }
    }
  };

  const handleClear = () => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    if (!sme?.id) return;
    onUpdateState(sme.id, () => ({ ...EMPTY_COPILOT_STATE }));
  };

  const canSend = Boolean(params) && !loading && Boolean(input.trim());
  const canClear = !loading && (messages.length > 0 || Boolean(error) || Boolean(input));

  return (
    <GlassCard>
      <View style={styles.headerRow}>
        <View style={styles.titleRow}>
          <Ionicons name="sparkles-outline" size={17} color={COLORS.emerald} />
          <Text style={styles.title}>AI Analyst Copilot</Text>
        </View>
        <Badge tone={engineBadge.tone}>{engineBadge.label}</Badge>
      </View>

      <View style={styles.noticeBanner}>
        <Ionicons name="shield-checkmark-outline" size={16} color={COLORS.emerald} />
        <Text style={styles.noticeText}>{advisoryNotice}</Text>
      </View>

      {!params && (
        <View style={styles.prereqBanner}>
          <Ionicons name="alert-circle-outline" size={16} color={COLORS.warning} />
          <Text style={styles.prereqText}>
            Set valid Opening Date, Opening Cash, and End Date for this SME before querying the
            copilot.
          </Text>
        </View>
      )}

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={styles.chipsRow}
      >
        {COPILOT_QUICK_PROMPTS.map((prompt) => {
          const disabled = !params || loading;
          return (
            <Pressable
              key={prompt}
              accessibilityRole="button"
              disabled={disabled}
              onPress={() => sendPrompt(prompt)}
              style={[styles.promptChip, disabled && styles.disabled]}
            >
              <Text style={styles.promptChipText}>{prompt}</Text>
            </Pressable>
          );
        })}
      </ScrollView>

      {messages.length === 0 ? (
        <Text style={styles.emptyHint}>
          Tap a quick prompt or ask a review question grounded in this SME&apos;s ledger and
          conditional forecast.
        </Text>
      ) : (
        <View style={styles.thread}>
          {messages.map((msg) => {
            if (msg.role === 'user') {
              return (
                <View key={msg.id} style={styles.userBubble}>
                  <Text style={styles.userBubbleText}>{msg.content}</Text>
                </View>
              );
            }

            const ev = msg.citedEvidence;
            return (
              <View key={msg.id} style={styles.assistantBubble}>
                <Text style={styles.assistantText}>{msg.content}</Text>

                {Array.isArray(msg.recommendedNextSteps) &&
                  msg.recommendedNextSteps.length > 0 && (
                    <View style={styles.subBlock}>
                      <Text style={styles.subBlockLabel}>Recommended Next Steps</Text>
                      {msg.recommendedNextSteps.map((step, idx) => (
                        <View key={`${msg.id}-step-${idx}`} style={styles.stepRow}>
                          <Text style={styles.stepBullet}>•</Text>
                          <Text style={styles.stepText}>{step}</Text>
                        </View>
                      ))}
                    </View>
                  )}

                {ev && (
                  <View style={styles.evidenceBox}>
                    <Text style={styles.subBlockLabel}>Cited Evidence</Text>
                    <View style={styles.evidenceGrid}>
                      <EvidenceStat
                        label="Ending Cash"
                        value={formatMoneyDisplay(ev.endingCash, currency)}
                      />
                      <EvidenceStat
                        label={ev.minCashDate ? `Min (${ev.minCashDate})` : 'Min Cash'}
                        value={formatMoneyDisplay(ev.minCash, currency)}
                      />
                      <EvidenceStat
                        label="Warnings / Mismatch"
                        value={`${ev.liquidityWarningCount ?? '—'} / ${ev.statusMismatchCount ?? '—'}`}
                      />
                      <EvidenceStat
                        label={`Overdue AR (${ev.overdueReceivablesCount ?? 0})`}
                        value={formatMoneyDisplay(ev.overdueReceivablesAmount, currency)}
                      />
                      <EvidenceStat
                        label={`Overdue AP (${ev.overduePayablesCount ?? 0})`}
                        value={formatMoneyDisplay(ev.overduePayablesAmount, currency)}
                      />
                      <EvidenceStat
                        label={`30d (${ev.forecastModel || selectedModel})`}
                        value={
                          ev.forecast30d != null
                            ? `${formatMoneyDisplay(ev.forecast30d, currency)}${
                                ev.forecast30dLower95 != null
                                  ? ` (L95 ${formatMoneyDisplay(ev.forecast30dLower95, currency)})`
                                  : ''
                              }`
                            : '—'
                        }
                      />
                    </View>

                    {Array.isArray(ev.topOverdueInvoices) && ev.topOverdueInvoices.length > 0 && (
                      <View style={styles.invoiceRefsWrap}>
                        <Text style={styles.invoiceRefsTitle}>Top Overdue Invoices</Text>
                        {ev.topOverdueInvoices.map((inv, idx) => (
                          <View key={`${msg.id}-inv-${idx}`} style={styles.invoiceRefRow}>
                            <Text style={styles.invoiceRefMono} numberOfLines={1}>
                              {inv.reference} · {inv.direction} · {inv.dueDate}
                            </Text>
                            <Text style={styles.invoiceRefAmt}>
                              {formatMoneyDisplay(inv.outstanding, currency)}
                            </Text>
                          </View>
                        ))}
                      </View>
                    )}
                  </View>
                )}
              </View>
            );
          })}
        </View>
      )}

      {loading && (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={COLORS.emerald} />
          <Text style={styles.loadingText}>Reviewing ledger evidence…</Text>
        </View>
      )}

      {error && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorText}>{getFriendlyErrorMessage(error)}</Text>
        </View>
      )}

      <View style={styles.composerRow}>
        <TextInput
          value={input}
          onChangeText={(val) =>
            sme?.id &&
            onUpdateState(sme.id, (prev) => ({
              ...(prev || EMPTY_COPILOT_STATE),
              input: val,
            }))
          }
          editable={Boolean(params) && !loading}
          maxLength={2000}
          placeholder="Ask about ledger evidence, aging, or forecast..."
          placeholderTextColor={COLORS.textCents}
          returnKeyType="send"
          onSubmitEditing={() => sendPrompt(input)}
          style={[styles.input, !params && styles.inputDisabled]}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Send copilot question"
          disabled={!canSend}
          onPress={() => sendPrompt(input)}
          style={[styles.sendBtn, !canSend && styles.disabled]}
        >
          <Ionicons name="send" size={16} color={COLORS.white} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Clear copilot conversation"
          disabled={!canClear}
          onPress={handleClear}
          style={[styles.clearBtn, !canClear && styles.disabled]}
        >
          <Text style={styles.clearBtnText}>Clear</Text>
        </Pressable>
      </View>
    </GlassCard>
  );
}

function EvidenceStat({ label, value }) {
  return (
    <View style={styles.evidenceCell}>
      <Text style={styles.evidenceLabel}>{label}</Text>
      <Text style={styles.evidenceVal}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    marginBottom: SPACING.sm,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  title: {
    ...TYPOGRAPHY.h3,
  },
  noticeBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    padding: SPACING.sm,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.emeraldBorder,
    backgroundColor: COLORS.emeraldSoft,
    marginBottom: SPACING.sm,
  },
  noticeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.textSecondary,
  },
  prereqBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.sm,
    padding: SPACING.sm,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.warningBorder,
    backgroundColor: COLORS.warningSoft,
    marginBottom: SPACING.sm,
  },
  prereqText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.warningInk,
  },
  chipsRow: {
    gap: SPACING.xs,
    paddingVertical: SPACING.xs,
  },
  promptChip: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    justifyContent: 'center',
  },
  promptChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  emptyHint: {
    ...TYPOGRAPHY.caption,
    marginTop: SPACING.sm,
  },
  thread: {
    marginTop: SPACING.sm,
    gap: SPACING.sm,
  },
  userBubble: {
    alignSelf: 'flex-end',
    maxWidth: '88%',
    backgroundColor: COLORS.emerald,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
  },
  userBubbleText: {
    color: COLORS.white,
    fontSize: 13,
    lineHeight: 19,
    fontWeight: '600',
  },
  assistantBubble: {
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  assistantText: {
    ...TYPOGRAPHY.body,
    fontSize: 13,
    lineHeight: 19,
    color: COLORS.textPrimary,
  },
  subBlock: {
    gap: 4,
    paddingTop: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  subBlockLabel: {
    ...TYPOGRAPHY.label,
    marginBottom: 2,
  },
  stepRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  stepBullet: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.emerald,
    fontWeight: '700',
  },
  stepText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 18,
    color: COLORS.textSecondary,
  },
  evidenceBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.sm,
    gap: SPACING.xs,
  },
  evidenceGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs,
  },
  evidenceCell: {
    minWidth: '47%',
    flex: 1,
    backgroundColor: COLORS.surfaceMuted,
    borderRadius: RADII.sm,
    padding: SPACING.xs,
    gap: 2,
  },
  evidenceLabel: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  evidenceVal: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  invoiceRefsWrap: {
    marginTop: 4,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: 3,
  },
  invoiceRefsTitle: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  invoiceRefRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  invoiceRefMono: {
    flex: 1,
    fontFamily: monoFont,
    fontSize: 11,
    color: COLORS.textSecondary,
  },
  invoiceRefAmt: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    marginTop: SPACING.sm,
  },
  loadingText: {
    ...TYPOGRAPHY.caption,
  },
  errorBanner: {
    marginTop: SPACING.sm,
    padding: SPACING.sm,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.dangerBorder,
    backgroundColor: COLORS.dangerSoft,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.danger,
  },
  composerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    marginTop: SPACING.md,
  },
  input: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    color: COLORS.textPrimary,
    fontSize: 13,
  },
  inputDisabled: {
    backgroundColor: COLORS.surfaceMuted,
  },
  sendBtn: {
    minWidth: 44,
    minHeight: 44,
    borderRadius: RADII.sm,
    backgroundColor: COLORS.emerald,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  clearBtn: {
    minHeight: 44,
    borderRadius: RADII.sm,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.md,
  },
  clearBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  disabled: {
    opacity: 0.45,
  },
});

export default BankPilotCopilotCard;
