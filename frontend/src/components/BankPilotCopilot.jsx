import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Info,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  User,
} from 'lucide-react';
import {
  BANKPILOT_COPILOT_ADVISORY_NOTICE,
  chatBankPilotCopilot,
} from '../api/finsightApi';
import { formatMoneyDisplay } from '../utils/money';
import { ApiErrorAlert, Badge } from './Common';

export const MAX_COPILOT_MESSAGES = 10;
export const MAX_COPILOT_MESSAGE_CHARS = 2000;
export const MAX_COPILOT_TOTAL_CHARS = 8000;

export const QUICK_PROMPTS = [
  'What should I check next for this SME?',
  'Summarize overdue receivables and top invoices',
  'Review liquidity warnings and minimum cash',
  'Inspect 30d forecast and 95% lower bound',
];

/**
 * Builds the backend-compliant user-only message array (<= 10 messages, <= 2000 chars each,
 * <= 8000 combined chars), dropping oldest turns first when a session grows long.
 */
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

function CitedEvidenceStrip({ evidence, currency }) {
  if (!evidence) return null;

  const forecast7dText =
    evidence.forecast7d != null
      ? formatMoneyDisplay(evidence.forecast7d, currency)
      : 'Unavailable';
  const forecast30dText =
    evidence.forecast30d != null
      ? `${formatMoneyDisplay(evidence.forecast30d, currency)}${
          evidence.forecast30dLower95 != null
            ? ` (95% L: ${formatMoneyDisplay(evidence.forecast30dLower95, currency)})`
            : ''
        }`
      : 'Unavailable';
  const topInvoices = Array.isArray(evidence.topOverdueInvoices)
    ? evidence.topOverdueInvoices
    : [];

  return (
    <div className="copilot-evidence-strip" aria-label="Cited Ledger and Forecast Evidence">
      <div className="copilot-evidence-header">
        <span>Cited Evidence</span>
        <span className="mono">
          {evidence.openingDate} → {evidence.endDate}
          {evidence.forecastModel ? ` · ${evidence.forecastModel}` : ''}
        </span>
      </div>

      <div className="copilot-evidence-grid tabular-nums">
        <div className="copilot-evidence-cell">
          <span className="copilot-evidence-label">Ending Cash</span>
          <span className="copilot-evidence-value">
            {evidence.endingCash != null
              ? formatMoneyDisplay(evidence.endingCash, currency)
              : 'Unavailable'}
          </span>
        </div>

        <div className="copilot-evidence-cell">
          <span className="copilot-evidence-label">Min Cash</span>
          <span className="copilot-evidence-value">
            {evidence.minCash != null
              ? `${formatMoneyDisplay(evidence.minCash, currency)}${
                  evidence.minCashDate ? ` · ${evidence.minCashDate}` : ''
                }`
              : 'Unavailable'}
          </span>
        </div>

        <div className="copilot-evidence-cell">
          <span className="copilot-evidence-label">Overdue AR / AP</span>
          <span className="copilot-evidence-value">
            {formatMoneyDisplay(evidence.overdueReceivablesAmount ?? '0.00', currency)} (
            {evidence.overdueReceivablesCount ?? 0}) /{' '}
            {formatMoneyDisplay(evidence.overduePayablesAmount ?? '0.00', currency)} (
            {evidence.overduePayablesCount ?? 0})
          </span>
        </div>

        <div className="copilot-evidence-cell">
          <span className="copilot-evidence-label">Warnings / Mismatches</span>
          <span className="copilot-evidence-value">
            {evidence.liquidityWarningCount ?? 0} warn · {evidence.statusMismatchCount ?? 0}{' '}
            mismatch
          </span>
        </div>

        <div className="copilot-evidence-cell">
          <span className="copilot-evidence-label">7d Forecast</span>
          <span className="copilot-evidence-value">{forecast7dText}</span>
        </div>

        <div className="copilot-evidence-cell">
          <span className="copilot-evidence-label">30d Forecast</span>
          <span className="copilot-evidence-value">{forecast30dText}</span>
        </div>
      </div>

      {topInvoices.length > 0 && (
        <div className="copilot-top-invoices">
          <span className="copilot-evidence-label">Top Overdue Invoices:</span>
          <div className="copilot-invoice-chips">
            {topInvoices.map((inv, idx) => (
              <span
                key={`${inv.reference || 'inv'}-${idx}`}
                className="copilot-invoice-chip mono tabular-nums"
              >
                {inv.reference} ({inv.direction === 'INFLOW' ? 'AR' : 'AP'} ·{' '}
                {formatMoneyDisplay(inv.outstanding, currency)} · due {inv.dueDate})
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function BankPilotCopilot({
  sme,
  params = null,
  model = 'ensemble_ml',
  conversation = [],
  onUpdateConversation,
}) {
  const [inputText, setInputText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [pendingPrompt, setPendingPrompt] = useState(null);
  const abortRef = useRef(null);
  const threadEndRef = useRef(null);

  useEffect(() => {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setBusy(false);
    setError(null);
    setPendingPrompt(null);
    setInputText('');
  }, [sme?.id]);

  useEffect(() => {
    return () => {
      if (abortRef.current) {
        abortRef.current.abort();
      }
    };
  }, []);

  useEffect(() => {
    if (threadEndRef.current && typeof threadEndRef.current.scrollIntoView === 'function') {
      threadEndRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [conversation.length, pendingPrompt, busy]);

  const latestAssistantMessage = useMemo(() => {
    for (let i = conversation.length - 1; i >= 0; i -= 1) {
      if (conversation[i]?.role === 'assistant') {
        return conversation[i];
      }
    }
    return null;
  }, [conversation]);

  const latestEngineMode = latestAssistantMessage?.engineMode || null;
  const advisoryNotice =
    latestAssistantMessage?.advisoryNotice || BANKPILOT_COPILOT_ADVISORY_NOTICE;
  const hasParams = Boolean(params);

  const sendMessage = async (rawText, { clearInput = false } = {}) => {
    const trimmed = String(rawText ?? '').trim();
    if (!trimmed || !hasParams || busy || !sme?.id) {
      return;
    }

    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    const userMsg = {
      id: `user-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      role: 'user',
      content: trimmed,
    };

    const requestMessages = buildCopilotRequestMessages(conversation, trimmed);

    setError(null);
    setBusy(true);
    setPendingPrompt(trimmed);
    if (clearInput) {
      setInputText('');
    }

    try {
      const response = await chatBankPilotCopilot(
        sme.id,
        {
          openingDate: params.openingDate,
          openingAmount: params.openingAmount,
          currency: params.currency,
          endDate: params.endDate,
          model,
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
        content: response?.reply || '',
        recommendedNextSteps: Array.isArray(response?.recommendedNextSteps)
          ? response.recommendedNextSteps
          : [],
        citedEvidence: response?.citedEvidence || null,
        engineMode: response?.engineMode || 'DETERMINISTIC_COPILOT',
        advisoryNotice: response?.advisoryNotice || BANKPILOT_COPILOT_ADVISORY_NOTICE,
        currency: response?.currency || params.currency || sme.currency,
      };

      onUpdateConversation?.((prev) => [...prev, userMsg, assistantMsg]);
    } catch (err) {
      if (err?.name === 'AbortError') {
        return;
      }
      setError(err);
      if (clearInput) {
        setInputText(trimmed);
      }
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setBusy(false);
        setPendingPrompt(null);
      }
    }
  };

  const handleFormSubmit = (e) => {
    e.preventDefault();
    sendMessage(inputText, { clearInput: true });
  };

  const handleClear = () => {
    if (busy) return;
    setError(null);
    onUpdateConversation?.(() => []);
  };

  return (
    <details open className="dossier-disclosure copilot-disclosure">
      <summary className="dossier-disclosure-summary">
        <span className="copilot-summary-left">
          <Sparkles size={15} color="var(--accent-primary)" aria-hidden="true" />
          <span>AI Analyst Copilot</span>
        </span>
        <span className="copilot-summary-badges">
          <Badge tone="indigo">{sme?.currency || 'USD'}</Badge>
          {latestEngineMode && (
            <Badge tone={latestEngineMode === 'GEMINI_AI' ? 'teal' : 'neutral'}>
              {latestEngineMode === 'GEMINI_AI' ? 'Gemini AI' : 'Deterministic Copilot'}
            </Badge>
          )}
        </span>
      </summary>

      <div className="dossier-disclosure-body">
        <div className="copilot-advisory-banner" role="note">
          <ShieldCheck size={16} className="copilot-advisory-icon" aria-hidden="true" />
          <span>{advisoryNotice}</span>
        </div>

        {!hasParams && (
          <div className="copilot-empty-notice" role="status">
            <Info size={16} className="copilot-empty-icon" aria-hidden="true" />
            <span>
              Confirm explicit opening date, opening amount, and cutoff date (or populate FS1
              presets) for <strong>{sme?.name}</strong> before asking the AI Analyst Copilot.
            </span>
          </div>
        )}

        <div className="copilot-quick-prompts" role="group" aria-label="Copilot quick prompts">
          {QUICK_PROMPTS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className="copilot-prompt-chip"
              disabled={!hasParams || busy}
              onClick={() => sendMessage(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>

        {(conversation.length > 0 || pendingPrompt) && (
          <div className="copilot-thread" aria-live="polite">
            {conversation.map((msg) => {
              const isUser = msg.role === 'user';
              if (isUser) {
                return (
                  <div key={msg.id} className="copilot-msg-row copilot-msg-row-user">
                    <div className="copilot-bubble copilot-bubble-user">
                      <div className="copilot-bubble-meta">
                        <User size={12} aria-hidden="true" />
                        <span>Analyst</span>
                      </div>
                      <p className="copilot-bubble-text">{msg.content}</p>
                    </div>
                  </div>
                );
              }

              const steps = Array.isArray(msg.recommendedNextSteps)
                ? msg.recommendedNextSteps
                : [];
              const msgCurrency = msg.currency || params?.currency || sme?.currency || 'USD';

              return (
                <div key={msg.id} className="copilot-msg-row copilot-msg-row-assistant">
                  <div className="copilot-bubble copilot-bubble-assistant">
                    <div className="copilot-bubble-meta">
                      <Bot size={13} color="var(--accent-primary)" aria-hidden="true" />
                      <span>BankPilot Copilot</span>
                      {msg.engineMode && (
                        <Badge tone={msg.engineMode === 'GEMINI_AI' ? 'teal' : 'neutral'}>
                          {msg.engineMode === 'GEMINI_AI'
                            ? 'Gemini AI'
                            : 'Deterministic Copilot'}
                        </Badge>
                      )}
                    </div>

                    <p className="copilot-bubble-text">{msg.content}</p>

                    {steps.length > 0 && (
                      <div className="copilot-next-steps">
                        <span className="copilot-next-steps-title">Recommended Next Steps</span>
                        <ul className="copilot-next-steps-list">
                          {steps.map((step, idx) => (
                            <li key={idx} className="copilot-next-step-item">
                              <ArrowRight
                                size={13}
                                className="copilot-next-step-icon"
                                aria-hidden="true"
                              />
                              <span>{step}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    <CitedEvidenceStrip evidence={msg.citedEvidence} currency={msgCurrency} />
                  </div>
                </div>
              );
            })}

            {pendingPrompt && (
              <>
                <div className="copilot-msg-row copilot-msg-row-user">
                  <div className="copilot-bubble copilot-bubble-user">
                    <div className="copilot-bubble-meta">
                      <User size={12} aria-hidden="true" />
                      <span>Analyst</span>
                    </div>
                    <p className="copilot-bubble-text">{pendingPrompt}</p>
                  </div>
                </div>
                <div className="copilot-msg-row copilot-msg-row-assistant">
                  <div className="copilot-bubble copilot-bubble-assistant copilot-bubble-loading">
                    <Bot size={13} color="var(--accent-primary)" aria-hidden="true" />
                    <span>Reviewing verified ledger &amp; forecast evidence…</span>
                  </div>
                </div>
              </>
            )}

            <div ref={threadEndRef} />
          </div>
        )}

        {error && <ApiErrorAlert error={error} title="Copilot Request Failed" />}

        <form className="copilot-composer no-print" onSubmit={handleFormSubmit}>
          <input
            type="text"
            className="input copilot-input"
            aria-label="Ask BankPilot AI Analyst Copilot"
            placeholder={
              hasParams
                ? 'Ask about overdue invoices, cash lows, warnings, or forecast sensitivity…'
                : 'Confirm opening balance & dates above to enable the copilot…'
            }
            value={inputText}
            maxLength={2000}
            onChange={(e) => setInputText(e.target.value)}
            disabled={!hasParams || busy}
          />
          <button
            type="submit"
            className="btn btn-primary btn-sm"
            disabled={!hasParams || busy || !inputText.trim()}
          >
            <Send size={13} aria-hidden="true" />
            {busy ? 'Sending…' : 'Send'}
          </button>
          {conversation.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleClear}
              disabled={busy}
            >
              <RotateCcw size={13} aria-hidden="true" />
              Clear
            </button>
          )}
        </form>
      </div>
    </details>
  );
}
