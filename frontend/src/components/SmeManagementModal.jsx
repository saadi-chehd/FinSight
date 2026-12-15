import React, { useEffect, useState } from 'react';
import { Archive, Building2, History, X } from 'lucide-react';
import {
  archiveSme,
  createSme,
  getOpeningBalanceAudit,
  updateOpeningBalance,
  updateSme,
} from '../api/finsightApi';
import {
  formatMoneyDisplay,
  isValidIsoDate,
  SUPPORTED_CURRENCIES,
  validateMoneyInput,
} from '../utils/money';
import { ApiErrorAlert, Badge, SuccessAlert } from './Common';

export function SmeManagementModal({
  open,
  mode = 'create',
  sme = null,
  onClose,
  onSaved,
  onArchived,
}) {
  const isCreate = mode === 'create';

  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [openingDate, setOpeningDate] = useState('');
  const [openingAmount, setOpeningAmount] = useState('');
  const [note, setNote] = useState('');
  const [formErrors, setFormErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [saveSuccess, setSaveSuccess] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  const [auditEntries, setAuditEntries] = useState([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFormErrors({});
    setSubmitError(null);
    setSaveSuccess(null);
    setConfirmArchive(false);
    setNote('');
    if (isCreate) {
      setAuditEntries([]);
    }
  }, [open, isCreate, sme?.id]);

  useEffect(() => {
    if (!open) return;
    if (isCreate) {
      setName('');
      setCurrency('USD');
      setOpeningDate('');
      setOpeningAmount('');
    } else if (sme) {
      setName(sme.name || '');
      setCurrency(sme.currency || 'USD');
      setOpeningDate(sme.openingCashDate || '');
      setOpeningAmount(sme.openingCashAmount || '');
    }
  }, [open, isCreate, sme]);

  useEffect(() => {
    if (!open) return undefined;
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !submitting) {
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, submitting, onClose]);

  useEffect(() => {
    if (!open || isCreate || !sme?.id) return undefined;
    const controller = new AbortController();
    setAuditLoading(true);
    getOpeningBalanceAudit(sme.id, controller.signal)
      .then((list) => {
        if (!controller.signal.aborted) {
          setAuditEntries(Array.isArray(list) ? list : []);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setAuditEntries([]);
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setAuditLoading(false);
        }
      });
    return () => controller.abort();
  }, [open, isCreate, sme?.id]);

  if (!open) return null;

  const handleSubmitCreate = async (e) => {
    e.preventDefault();
    const errors = {};
    const cleanName = name.trim();
    if (!cleanName) {
      errors.name = 'Business name is required.';
    }
    if (!SUPPORTED_CURRENCIES.includes(currency)) {
      errors.currency = 'Select a supported reporting currency.';
    }
    const hasDate = Boolean(openingDate.trim());
    const hasAmount = Boolean(openingAmount.trim());
    if (hasDate !== hasAmount) {
      errors.openingDate = 'Provide both opening balance date and amount, or leave both blank.';
      errors.openingAmount = 'Provide both opening balance date and amount, or leave both blank.';
    } else if (hasDate && hasAmount) {
      if (!isValidIsoDate(openingDate.trim())) {
        errors.openingDate = 'Valid YYYY-MM-DD date is required.';
      }
      const amtCheck = validateMoneyInput(openingAmount, { allowNegative: true, allowZero: true });
      if (!amtCheck.valid) {
        errors.openingAmount = amtCheck.error;
      }
    }

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload = {
        name: cleanName,
        currency,
      };
      if (hasDate && hasAmount) {
        const amtCheck = validateMoneyInput(openingAmount, { allowNegative: true, allowZero: true });
        payload.openingCashDate = openingDate.trim();
        payload.openingCashAmount = amtCheck.normalized;
        if (note.trim()) payload.openingBalanceNote = note.trim();
      }
      const created = await createSme(payload);
      onSaved?.(created, { mode: 'create' });
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveDetails = async (e) => {
    e.preventDefault();
    if (!sme?.id) return;
    const errors = {};
    const cleanName = name.trim();
    if (!cleanName) {
      errors.name = 'Business name is required.';
    }
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const updated = await updateSme(sme.id, { name: cleanName, currency });
      onSaved?.(updated, { mode: 'update' });
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleSaveOpeningBalance = async (e) => {
    e.preventDefault();
    if (!sme?.id) return;
    const errors = {};
    if (!isValidIsoDate(openingDate.trim())) {
      errors.openingDate = 'Valid YYYY-MM-DD date is required.';
    }
    const amtCheck = validateMoneyInput(openingAmount, { allowNegative: true, allowZero: true });
    if (!amtCheck.valid) {
      errors.openingAmount = amtCheck.error;
    }
    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setSaveSuccess(null);
    try {
      const updated = await updateOpeningBalance(sme.id, {
        openingDate: openingDate.trim(),
        openingAmount: amtCheck.normalized,
        currency: sme.currency,
        note: note.trim() || null,
      });
      const latestAudit = await getOpeningBalanceAudit(sme.id).catch(() => null);
      if (Array.isArray(latestAudit)) {
        setAuditEntries(latestAudit);
      }
      setNote('');
      setSaveSuccess(
        `Audited opening balance saved (${formatMoneyDisplay(amtCheck.normalized, sme.currency)} as of ${openingDate.trim()}).`,
      );
      onSaved?.(updated, { mode: 'opening_balance' });
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleArchive = async () => {
    if (!sme?.id) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const archived = await archiveSme(sme.id);
      onArchived?.(archived);
    } catch (err) {
      setSubmitError(err);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="sme-modal-title">
      <div className="modal-dialog">
        <div className="card-header" style={{ marginBottom: 0 }}>
          <div>
            <h3 id="sme-modal-title" className="card-title">
              <Building2 size={18} color="var(--accent-primary)" />
              {isCreate ? 'Create Business Workspace (SME)' : `Manage SME — ${sme?.name || ''}`}
            </h3>
            <p className="card-subtitle">
              {isCreate
                ? 'Starts with an empty financial ledger isolated to your account.'
                : 'Update SME profile, audited opening cash balance, or archive non-destructively.'}
            </p>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={onClose}
            aria-label="Close SME modal"
          >
            <X size={15} />
          </button>
        </div>

        {submitError && <ApiErrorAlert error={submitError} title="SME operation failed" />}
        {saveSuccess && <SuccessAlert message={saveSuccess} onDismiss={() => setSaveSuccess(null)} />}

        {isCreate ? (
          <form onSubmit={handleSubmitCreate} className="section-stack" noValidate>
            <div className="form-grid-2">
              <div className="field">
                <label className="field-label" htmlFor="create-sme-name">
                  Business Name
                </label>
                <input
                  id="create-sme-name"
                  type="text"
                  className={`input ${formErrors.name ? 'input-error' : ''}`}
                  placeholder="e.g. Cedar Valley Bakery LLC"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (formErrors.name) setFormErrors((p) => ({ ...p, name: undefined }));
                  }}
                />
                {formErrors.name && <span className="field-error">{formErrors.name}</span>}
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-sme-currency">
                  Reporting Currency
                </label>
                <select
                  id="create-sme-currency"
                  className="select"
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  {SUPPORTED_CURRENCIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="sub-card section-stack" style={{ gap: 10 }}>
              <span className="field-label" style={{ margin: 0 }}>
                Optional Opening Cash Balance (Audited)
              </span>
              <div className="form-grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="create-sme-open-date">
                    Opening Date
                  </label>
                  <input
                    id="create-sme-open-date"
                    type="date"
                    className={`input ${formErrors.openingDate ? 'input-error' : ''}`}
                    value={openingDate}
                    onChange={(e) => {
                      setOpeningDate(e.target.value);
                      if (formErrors.openingDate) {
                        setFormErrors((p) => ({ ...p, openingDate: undefined }));
                      }
                    }}
                  />
                  {formErrors.openingDate && (
                    <span className="field-error">{formErrors.openingDate}</span>
                  )}
                </div>

                <div className="field">
                  <label className="field-label" htmlFor="create-sme-open-amount">
                    Opening Balance ({currency})
                  </label>
                  <input
                    id="create-sme-open-amount"
                    type="text"
                    inputMode="decimal"
                    className={`input tabular-nums ${formErrors.openingAmount ? 'input-error' : ''}`}
                    placeholder="e.g. 5000.00"
                    value={openingAmount}
                    onChange={(e) => {
                      setOpeningAmount(e.target.value);
                      if (formErrors.openingAmount) {
                        setFormErrors((p) => ({ ...p, openingAmount: undefined }));
                      }
                    }}
                  />
                  {formErrors.openingAmount && (
                    <span className="field-error">{formErrors.openingAmount}</span>
                  )}
                </div>
              </div>

              <div className="field">
                <label className="field-label" htmlFor="create-sme-open-note">
                  Opening Balance Provenance Note (Optional)
                </label>
                <input
                  id="create-sme-open-note"
                  type="text"
                  className="input"
                  placeholder="e.g. Verified bank statement balance"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
            </div>

            <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
              <button type="button" className="btn btn-secondary" onClick={onClose} disabled={submitting}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={submitting}>
                {submitting ? 'Creating SME…' : 'Create SME'}
              </button>
            </div>
          </form>
        ) : (
          <div className="section-stack" style={{ gap: 14 }}>
            <form onSubmit={handleSaveDetails} className="sub-card section-stack" style={{ gap: 10 }} noValidate>
              <span className="field-label" style={{ margin: 0 }}>
                SME Profile Details
              </span>
              <div className="form-grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="edit-sme-name">
                    Business Name
                  </label>
                  <input
                    id="edit-sme-name"
                    type="text"
                    className={`input ${formErrors.name ? 'input-error' : ''}`}
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      if (formErrors.name) setFormErrors((p) => ({ ...p, name: undefined }));
                    }}
                  />
                  {formErrors.name && <span className="field-error">{formErrors.name}</span>}
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="edit-sme-currency">
                    Reporting Currency
                  </label>
                  <select
                    id="edit-sme-currency"
                    className="select"
                    value={currency}
                    onChange={(e) => setCurrency(e.target.value)}
                  >
                    {SUPPORTED_CURRENCIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-secondary btn-sm" disabled={submitting}>
                  Save Profile
                </button>
              </div>
            </form>

            <form
              onSubmit={handleSaveOpeningBalance}
              className="sub-card section-stack"
              style={{ gap: 10 }}
              noValidate
            >
              <span className="field-label" style={{ margin: 0 }}>
                Audited Opening Cash Balance ({sme?.currency})
              </span>
              <div className="form-grid-2">
                <div className="field">
                  <label className="field-label" htmlFor="audit-open-date">
                    Opening Date
                  </label>
                  <input
                    id="audit-open-date"
                    type="date"
                    className={`input ${formErrors.openingDate ? 'input-error' : ''}`}
                    value={openingDate}
                    onChange={(e) => {
                      setOpeningDate(e.target.value);
                      if (formErrors.openingDate) {
                        setFormErrors((p) => ({ ...p, openingDate: undefined }));
                      }
                    }}
                  />
                  {formErrors.openingDate && (
                    <span className="field-error">{formErrors.openingDate}</span>
                  )}
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="audit-open-amount">
                    Opening Amount ({sme?.currency})
                  </label>
                  <input
                    id="audit-open-amount"
                    type="text"
                    inputMode="decimal"
                    className={`input tabular-nums ${formErrors.openingAmount ? 'input-error' : ''}`}
                    value={openingAmount}
                    onChange={(e) => {
                      setOpeningAmount(e.target.value);
                      if (formErrors.openingAmount) {
                        setFormErrors((p) => ({ ...p, openingAmount: undefined }));
                      }
                    }}
                  />
                  {formErrors.openingAmount && (
                    <span className="field-error">{formErrors.openingAmount}</span>
                  )}
                </div>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="audit-open-note">
                  Audit Note
                </label>
                <input
                  id="audit-open-note"
                  type="text"
                  className="input"
                  placeholder="Reason for opening balance entry or revision"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              <div className="btn-row" style={{ justifyContent: 'flex-end' }}>
                <button type="submit" className="btn btn-primary btn-sm" disabled={submitting}>
                  Save Audited Opening Balance
                </button>
              </div>
            </form>

            <div className="sub-card section-stack" style={{ gap: 8 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <History size={14} color="var(--text-muted)" />
                <span className="field-label" style={{ margin: 0 }}>
                  Opening Balance Audit History ({auditEntries.length})
                </span>
              </div>
              {auditLoading ? (
                <p className="card-subtitle" style={{ margin: 0 }}>
                  Loading audit log…
                </p>
              ) : auditEntries.length === 0 ? (
                <p className="card-subtitle" style={{ margin: 0 }}>
                  No opening balance changes recorded yet.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 140, overflowY: 'auto' }}>
                  {auditEntries.map((entry) => (
                    <div
                      key={entry.id}
                      style={{
                        fontSize: 12,
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 8,
                        borderBottom: '1px solid var(--border-subtle, #e2e8f0)',
                        paddingBottom: 4,
                      }}
                    >
                      <span>
                        <strong>
                          {formatMoneyDisplay(entry.newAmount, entry.currency)}
                        </strong>{' '}
                        ({entry.newDate})
                        {entry.note ? ` — ${entry.note}` : ''}
                      </span>
                      <Badge tone="neutral">
                        {entry.previousAmount
                          ? `from ${formatMoneyDisplay(entry.previousAmount, entry.currency)}`
                          : 'initial'}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div
              className="sub-card"
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
              }}
            >
              <div>
                <p className="field-label" style={{ margin: 0 }}>
                  Archive SME (Non-Destructive)
                </p>
                <p className="card-subtitle" style={{ margin: 0 }}>
                  Hides SME from active selection and blocks new writes while keeping historical records.
                </p>
              </div>
              {confirmArchive ? (
                <div className="btn-row">
                  <button
                    type="button"
                    className="btn btn-secondary btn-sm"
                    onClick={() => setConfirmArchive(false)}
                    disabled={submitting}
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    className="btn btn-danger btn-sm"
                    onClick={handleArchive}
                    disabled={submitting}
                  >
                    Confirm Archive
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary btn-sm"
                  onClick={() => setConfirmArchive(true)}
                  disabled={submitting}
                >
                  <Archive size={14} />
                  Archive SME
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default SmeManagementModal;
