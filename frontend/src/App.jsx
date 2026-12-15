import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FlaskConical,
  GitBranch,
  Landmark,
  LogOut,
  Menu,
  Pencil,
  Plus,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import {
  clearAuthToken,
  getAuthToken,
  getBackendHealth,
  getCurrentUser,
  getDatabaseHealth,
  listSmes,
  logoutUser,
  setAuthToken,
  setOnUnauthorized,
  updateOpeningBalance,
} from './api/finsightApi';
import {
  ApiErrorAlert,
  Badge,
  EmptyState,
  LoadingSkeleton,
  SuccessAlert,
  SyntheticProvenanceBanner,
} from './components/Common';
import { CashFlowForecastView } from './components/CashFlowForecastView';
import { InvoicesLedgerView } from './components/InvoicesLedgerView';
import { ScenarioSimulatorView } from './components/ScenarioSimulatorView';
import { BankPilotView } from './components/BankPilotView';
import { SmeManagementModal } from './components/SmeManagementModal';
import { WelcomePage } from './components/WelcomePage';
import { AuthPage } from './components/AuthPage';
import { getFs1PresetForSme, isSyntheticSme, SUPPORTED_CURRENCIES, validateOpeningParams } from './utils/money';
import { canViewTechnicalDiagnostics, isDemoUser } from './utils/forecastLimits';

const EMPTY_DRAFT = (currency = 'USD') => ({
  openingDate: '',
  openingAmount: '',
  currency: currency || 'USD',
  endDate: '',
});

function getInitials(fullName) {
  const parts = String(fullName || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'FS';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function App() {
  const [authStatus, setAuthStatus] = useState(() => (getAuthToken() ? 'checking' : 'unauthenticated'));
  const [currentUser, setCurrentUser] = useState(null);
  const [unauthView, setUnauthView] = useState('welcome');
  const [authInitialMode, setAuthInitialMode] = useState('login');

  const [workspace, setWorkspace] = useState('finsight');
  const [activeTab, setActiveTab] = useState('cashflow');
  const [sessionNotice, setSessionNotice] = useState(null);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [healthOpen, setHealthOpen] = useState(false);

  const [health, setHealth] = useState({
    backend: 'checking',
    database: 'checking',
  });

  const [smes, setSmes] = useState([]);
  const [smesLoading, setSmesLoading] = useState(true);
  const [smesError, setSmesError] = useState(null);
  const [selectedSmeId, setSelectedSmeId] = useState('');

  // Per-SME explicit opening cash drafts and committed parameters (never defaulted to 0.00)
  const [draftsBySme, setDraftsBySme] = useState({});
  const [committedBySme, setCommittedBySme] = useState({});
  const [editingOpeningBySme, setEditingOpeningBySme] = useState({});
  const [validationErrors, setValidationErrors] = useState({});
  const [smeModal, setSmeModal] = useState({ open: false, mode: 'create' });
  const [savingOpening, setSavingOpening] = useState(false);
  const [openingSaveError, setOpeningSaveError] = useState(null);
  const [smeNotice, setSmeNotice] = useState(null);
  const [dataRefreshKey, setDataRefreshKey] = useState(0);

  const resetSessionState = useCallback((notice = null) => {
    setCurrentUser(null);
    setAuthStatus('unauthenticated');
    setWorkspace('finsight');
    setActiveTab('cashflow');
    setAuthInitialMode('login');
    setUnauthView(notice ? 'auth' : 'welcome');
    setSessionNotice(notice);
    setSmes([]);
    setSelectedSmeId('');
    setDraftsBySme({});
    setCommittedBySme({});
    setEditingOpeningBySme({});
    setValidationErrors({});
    setSmeModal({ open: false, mode: 'create' });
    setSavingOpening(false);
    setOpeningSaveError(null);
    setSmeNotice(null);
    setSmesError(null);
    setMobileNavOpen(false);
    setHealthOpen(false);
  }, []);

  useEffect(() => {
    setOnUnauthorized((reason) => {
      resetSessionState(
        reason === 'session_expired' ? 'Your session has expired. Please sign in again.' : null,
      );
    });
    return () => setOnUnauthorized(null);
  }, [resetSessionState]);

  useEffect(() => {
    const token = getAuthToken();
    if (!token) {
      setAuthStatus('unauthenticated');
      setCurrentUser(null);
      return undefined;
    }

    const controller = new AbortController();
    setAuthStatus('checking');
    getCurrentUser(controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const user = res?.user ?? res;
        if (!user || !user.role) {
          clearAuthToken();
          resetSessionState();
          return;
        }
        setCurrentUser(user);
        setWorkspace(user.role === 'BANK_ANALYST' ? 'bankpilot' : 'finsight');
        setAuthStatus('authenticated');
      })
      .catch((err) => {
        if (err?.name === 'AbortError' || controller.signal.aborted) return;
        clearAuthToken();
        resetSessionState();
      });

    return () => controller.abort();
  }, [resetSessionState]);

  const refreshHealth = useCallback(async (signal) => {
    setHealth({ backend: 'checking', database: 'checking' });
    const [beRes, dbRes] = await Promise.allSettled([
      getBackendHealth(signal),
      getDatabaseHealth(signal),
    ]);
    if (signal?.aborted) return;
    setHealth({
      backend: beRes.status === 'fulfilled' && beRes.value?.status === 'UP' ? 'up' : 'down',
      database: dbRes.status === 'fulfilled' && dbRes.value?.status === 'UP' ? 'up' : 'down',
    });
  }, []);

  const loadSmes = useCallback(async (signal) => {
    setSmesLoading(true);
    setSmesError(null);
    try {
      const data = await listSmes(signal);
      if (signal?.aborted) return;
      const list = Array.isArray(data) ? data : [];
      setSmes(list);
      if (list.length > 0) {
        setSelectedSmeId((prev) =>
          prev && list.some((s) => String(s.id) === String(prev)) ? prev : String(list[0].id),
        );
        setDraftsBySme((prev) => {
          const next = { ...prev };
          for (const s of list) {
            if (!next[s.id] && s.openingCashDate && s.openingCashAmount) {
              next[s.id] = {
                openingDate: s.openingCashDate,
                openingAmount: s.openingCashAmount,
                currency: s.currency || 'USD',
                endDate: '',
              };
            }
          }
          return next;
        });
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        setSmesError(err);
      }
    } finally {
      if (!signal?.aborted) {
        setSmesLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (authStatus !== 'authenticated') {
      return undefined;
    }
    const controller = new AbortController();
    refreshHealth(controller.signal);
    loadSmes(controller.signal);
    return () => controller.abort();
  }, [authStatus, refreshHealth, loadSmes]);

  const handleAuthSuccess = useCallback((authPayload) => {
    const token = authPayload?.token;
    const user = authPayload?.user ?? null;
    if (token) {
      setAuthToken(token);
    }
    setSessionNotice(null);
    setCurrentUser(user);
    setWorkspace(user?.role === 'BANK_ANALYST' ? 'bankpilot' : 'finsight');
    setActiveTab('cashflow');
    setAuthStatus('authenticated');
  }, []);

  const handleSignOut = async () => {
    try {
      await logoutUser();
    } catch {
      // Clear local session regardless of backend logout response.
    } finally {
      clearAuthToken();
      resetSessionState();
    }
  };

  const selectedSme = useMemo(
    () => smes.find((s) => String(s.id) === String(selectedSmeId)) || null,
    [smes, selectedSmeId],
  );

  const currentDraft = useMemo(() => {
    if (!selectedSme) return EMPTY_DRAFT('USD');
    return draftsBySme[selectedSme.id] || EMPTY_DRAFT(selectedSme.currency);
  }, [selectedSme, draftsBySme]);

  const committedParams = useMemo(() => {
    if (!selectedSme) return null;
    return committedBySme[selectedSme.id] || null;
  }, [selectedSme, committedBySme]);

  const editingOpening = selectedSme ? Boolean(editingOpeningBySme[selectedSme.id]) : false;
  const isCompactOpening = Boolean(committedParams && !editingOpening);

  const fs1Preset = useMemo(() => getFs1PresetForSme(selectedSme), [selectedSme]);

  const setEditingForSelectedSme = (isEditing) => {
    if (!selectedSme) return;
    setEditingOpeningBySme((prev) => ({
      ...prev,
      [selectedSme.id]: isEditing,
    }));
  };

  const updateDraftField = (field, value) => {
    if (!selectedSme) return;
    setDraftsBySme((prev) => ({
      ...prev,
      [selectedSme.id]: {
        ...(prev[selectedSme.id] || EMPTY_DRAFT(selectedSme.currency)),
        currency: selectedSme.currency,
        [field]: value,
      },
    }));
    setValidationErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleApplyOpening = (e) => {
    e.preventDefault();
    if (!selectedSme) return;
    setOpeningSaveError(null);
    const candidate = {
      ...currentDraft,
      currency: selectedSme.currency,
    };
    const check = validateOpeningParams(candidate);
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    setValidationErrors({});
    setDraftsBySme((prev) => ({
      ...prev,
      [selectedSme.id]: check.normalized,
    }));
    setCommittedBySme((prev) => ({
      ...prev,
      [selectedSme.id]: check.normalized,
    }));
    setEditingForSelectedSme(false);
  };

  const handleSaveAndApplyOpening = async () => {
    if (!selectedSme) return;
    setOpeningSaveError(null);
    const candidate = {
      ...currentDraft,
      currency: selectedSme.currency,
    };
    const check = validateOpeningParams(candidate);
    if (!check.valid) {
      setValidationErrors(check.errors);
      return;
    }
    setValidationErrors({});
    setSavingOpening(true);
    try {
      const updated = await updateOpeningBalance(selectedSme.id, {
        openingDate: check.normalized.openingDate,
        openingAmount: check.normalized.openingAmount,
        currency: selectedSme.currency,
        note: 'Updated from opening cash workspace',
      });
      setSmes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setDraftsBySme((prev) => ({ ...prev, [selectedSme.id]: check.normalized }));
      setCommittedBySme((prev) => ({ ...prev, [selectedSme.id]: check.normalized }));
      setEditingForSelectedSme(false);
      setSmeNotice(
        `Audited opening balance saved (${check.normalized.openingAmount} ${selectedSme.currency} as of ${check.normalized.openingDate}).`,
      );
      setDataRefreshKey((k) => k + 1);
    } catch (err) {
      setOpeningSaveError(err);
    } finally {
      setSavingOpening(false);
    }
  };

  const handleApplyFs1Preset = () => {
    if (!selectedSme || !fs1Preset) return;
    const presetParams = {
      openingDate: fs1Preset.openingDate,
      openingAmount: fs1Preset.openingAmount,
      currency: selectedSme.currency,
      endDate: fs1Preset.endDate,
    };
    setValidationErrors({});
    setDraftsBySme((prev) => ({
      ...prev,
      [selectedSme.id]: presetParams,
    }));
    setCommittedBySme((prev) => ({
      ...prev,
      [selectedSme.id]: presetParams,
    }));
    setEditingForSelectedSme(false);
  };

  const handleClearOpening = () => {
    if (!selectedSme) return;
    setValidationErrors({});
    setDraftsBySme((prev) => ({
      ...prev,
      [selectedSme.id]: EMPTY_DRAFT(selectedSme.currency),
    }));
    setCommittedBySme((prev) => {
      const next = { ...prev };
      delete next[selectedSme.id];
      return next;
    });
    setEditingForSelectedSme(false);
  };

  const handleRefreshAll = () => {
    refreshHealth();
    loadSmes();
  };

  const renderSmeSelector = () => (
    <div className="field">
      <label className="field-label" htmlFor="sme-select">
        Selected SME
      </label>
      <select
        id="sme-select"
        className="select"
        value={selectedSmeId}
        disabled={smesLoading || smes.length === 0}
        onChange={(e) => {
          setSelectedSmeId(e.target.value);
          setValidationErrors({});
          setOpeningSaveError(null);
          setSmeNotice(null);
        }}
      >
        {smes.length === 0 ? (
          <option value="">{smesLoading ? 'Loading SMEs…' : 'No SMEs available'}</option>
        ) : (
          smes.map((sme) => (
            <option key={sme.id} value={sme.id}>
              #{sme.id} — {sme.name} ({sme.currency})
            </option>
          ))
        )}
      </select>
    </div>
  );

  if (authStatus === 'checking') {
    return (
      <div className="auth-shell-centered">
        <div className="auth-loading-shell card" role="status" aria-live="polite">
          <div className="brand-mark" aria-hidden="true">
            <Landmark size={18} />
          </div>
          <div>
            <p className="card-title" style={{ margin: 0 }}>
              Verifying session…
            </p>
            <p className="card-subtitle" style={{ margin: '4px 0 0' }}>
              Restoring your FinSight workspace securely.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (authStatus === 'unauthenticated') {
    if (unauthView === 'auth') {
      return (
        <AuthPage
          initialMode={authInitialMode}
          sessionNotice={sessionNotice}
          onBack={() => {
            setSessionNotice(null);
            setUnauthView('welcome');
          }}
          onAuthSuccess={handleAuthSuccess}
        />
      );
    }
    return (
      <WelcomePage
        onOpenAuth={(mode = 'login') => {
          setSessionNotice(null);
          setAuthInitialMode(mode);
          setUnauthView('auth');
        }}
        onAuthSuccess={handleAuthSuccess}
      />
    );
  }

  const isBankAnalyst = currentUser?.role === 'BANK_ANALYST';
  const isRealOwner = currentUser?.role === 'SME_OWNER' && !isDemoUser(currentUser);
  const canWriteSme = Boolean(
    isRealOwner && selectedSme && !isSyntheticSme(selectedSme) && !selectedSme.archivedAt,
  );
  const effectiveWorkspace = workspace === 'bankpilot' && isBankAnalyst ? 'bankpilot' : 'finsight';
  const roleLabel = isBankAnalyst ? 'BankPilot Analyst' : 'SME Owner';

  const overallHealthState =
    health.backend === 'down' || health.database === 'down'
      ? 'down'
      : health.backend === 'checking' || health.database === 'checking'
        ? 'checking'
        : 'up';

  const overallHealthLabel =
    overallHealthState === 'up'
      ? 'System Online'
      : overallHealthState === 'down'
        ? 'Service Attention'
        : 'Checking System…';

  const pageMeta =
    effectiveWorkspace === 'bankpilot'
      ? {
          title: 'BankPilot Portfolio Review',
          subtitle: 'Human-governed multi-SME liquidity review, audited provenance & exportable briefs',
        }
      : activeTab === 'invoices'
        ? {
            title: 'Invoices & Ledger',
            subtitle: 'Gross receivables/payables settlement aging and immutable recorded transactions',
          }
        : activeTab === 'scenarios'
          ? {
              title: 'Scenario Simulator',
              subtitle: 'Non-mutating BigDecimal timing and contract shock comparisons',
            }
          : {
              title: 'Cash Flow & Forecast Overview',
              subtitle: canViewTechnicalDiagnostics(currentUser)
                ? 'Deterministic daily closing cash roll-forward & CM2 conformal forecast intervals'
                : 'Daily closing cash roll-forward & forward cash-flow outlook',
            };

  return (
    <div className="app-shell" data-workspace={effectiveWorkspace}>
      {mobileNavOpen && (
        <div
          className="sidebar-backdrop no-print"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Crisp Labeled Left Sidebar */}
      <aside
        className={`sidebar no-print ${mobileNavOpen ? 'mobile-open' : ''}`}
        aria-label="Primary Navigation"
      >
        <div className="sidebar-top">
          <div className="sidebar-brand-row">
            <button
              type="button"
              className="sidebar-brand"
              onClick={() => {
                if (isBankAnalyst) {
                  setWorkspace('bankpilot');
                } else {
                  setWorkspace('finsight');
                  setActiveTab('cashflow');
                }
                setMobileNavOpen(false);
              }}
              aria-label={isBankAnalyst ? 'BankPilot Home' : 'FinSight Home'}
            >
              <span className="brand-mark" aria-hidden="true">
                <Landmark size={17} />
              </span>
              <span>
                <span className="sidebar-brand-name">FinSight</span>
                <span className="sidebar-brand-sub">
                  {isBankAnalyst ? '+ BankPilot' : 'SME Cash Flow'}
                </span>
              </span>
            </button>

            <button
              type="button"
              className="icon-btn-light sidebar-close-btn"
              onClick={() => setMobileNavOpen(false)}
              aria-label="Close navigation menu"
            >
              <X size={15} />
            </button>
          </div>

          {isBankAnalyst && (
            <div className="sidebar-group">
              <span className="sidebar-section-label">Governance Review</span>
              <div className="sidebar-nav" role="navigation" aria-label="Governance Workspace">
                <button
                  type="button"
                  className={`sidebar-item ${effectiveWorkspace === 'bankpilot' ? 'active-bankpilot' : ''}`}
                  onClick={() => {
                    setWorkspace('bankpilot');
                    setMobileNavOpen(false);
                  }}
                >
                  <Building2 size={17} aria-hidden="true" />
                  <span className="sidebar-item-label">BankPilot Review</span>
                </button>
              </div>
            </div>
          )}

          <div className="sidebar-group">
            <span className="sidebar-section-label">
              {isBankAnalyst ? 'Assigned SME Audit (Read-Only)' : 'FinSight SME'}
            </span>
            <div
              className="sidebar-nav"
              role="tablist"
              aria-label={isBankAnalyst ? 'Assigned SME Audit Views' : 'FinSight Views'}
            >
              <button
                type="button"
                role="tab"
                aria-selected={effectiveWorkspace === 'finsight' && activeTab === 'cashflow'}
                aria-label="Cash Flow & Forecast"
                className={`sidebar-item ${effectiveWorkspace === 'finsight' && activeTab === 'cashflow' ? 'active' : ''}`}
                onClick={() => {
                  setWorkspace('finsight');
                  setActiveTab('cashflow');
                  setMobileNavOpen(false);
                }}
              >
                <Activity size={17} aria-hidden="true" />
                <span className="sidebar-item-label">Overview</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={effectiveWorkspace === 'finsight' && activeTab === 'invoices'}
                aria-label="Invoices & Ledger"
                className={`sidebar-item ${effectiveWorkspace === 'finsight' && activeTab === 'invoices' ? 'active' : ''}`}
                onClick={() => {
                  setWorkspace('finsight');
                  setActiveTab('invoices');
                  setMobileNavOpen(false);
                }}
              >
                <FileSpreadsheet size={17} aria-hidden="true" />
                <span className="sidebar-item-label">Invoices &amp; Ledger</span>
              </button>

              <button
                type="button"
                role="tab"
                aria-selected={effectiveWorkspace === 'finsight' && activeTab === 'scenarios'}
                aria-label="Scenario Simulator"
                className={`sidebar-item ${effectiveWorkspace === 'finsight' && activeTab === 'scenarios' ? 'active' : ''}`}
                onClick={() => {
                  setWorkspace('finsight');
                  setActiveTab('scenarios');
                  setMobileNavOpen(false);
                }}
              >
                <GitBranch size={17} aria-hidden="true" />
                <span className="sidebar-item-label">Scenarios</span>
              </button>
            </div>
          </div>
        </div>

        <div className="sidebar-footer">
          <div className="sidebar-health-box">
            <button
              type="button"
              className="sidebar-health-toggle"
              aria-expanded={healthOpen}
              onClick={() => setHealthOpen((prev) => !prev)}
            >
              <span className="sidebar-health-summary">
                <span className={`health-dot ${overallHealthState}`} aria-hidden="true" />
                <span>{overallHealthLabel}</span>
              </span>
              {healthOpen ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
            </button>

            {healthOpen && (
              <div className="sidebar-health-details" aria-label="System Health">
                <div className="sidebar-health-row">
                  <span className="sidebar-health-name">
                    <span className={`health-dot ${health.backend}`} />
                    Backend
                  </span>
                  <span className="mono">{health.backend.toUpperCase()}</span>
                </div>
                <div className="sidebar-health-row">
                  <span className="sidebar-health-name">
                    <span className={`health-dot ${health.database}`} />
                    Database
                  </span>
                  <span className="mono">{health.database.toUpperCase()}</span>
                </div>
                <button
                  type="button"
                  className="icon-btn-light"
                  onClick={handleRefreshAll}
                  aria-label="Refresh system health and SMEs"
                >
                  <RefreshCw size={12} aria-hidden="true" />
                  Refresh Registry &amp; Health
                </button>
              </div>
            )}
          </div>

          {currentUser && (
            <div className="sidebar-user-card" aria-label="Signed-in user">
              <div className="sidebar-user-row">
                <span className="sidebar-avatar" aria-hidden="true">
                  {getInitials(currentUser.fullName)}
                </span>
                <div className="sidebar-user-meta">
                  <span className="sidebar-user-name">{currentUser.fullName}</span>
                  <div>
                    <Badge tone={currentUser.role === 'BANK_ANALYST' ? 'teal' : 'indigo'}>
                      {roleLabel}
                    </Badge>
                  </div>
                </div>
              </div>
              <button type="button" className="signout-btn" onClick={handleSignOut}>
                <LogOut size={13} aria-hidden="true" />
                Sign Out
              </button>
            </div>
          )}
        </div>
      </aside>

      <div className="workspace-column">
        <header className="topbar no-print">
          <div className="topbar-inner">
            <div className="topbar-title-area">
              <button
                type="button"
                className="mobile-menu-btn"
                onClick={() => setMobileNavOpen(true)}
                aria-label="Open navigation menu"
              >
                <Menu size={18} />
              </button>
              <div style={{ minWidth: 0 }}>
                <h1 className="brand-title">{pageMeta.title}</h1>
                <p className="brand-subtitle">{pageMeta.subtitle}</p>
              </div>
            </div>

            <div className="topbar-right">
              <Badge
                tone={
                  effectiveWorkspace === 'bankpilot'
                    ? 'teal'
                    : isBankAnalyst
                      ? 'neutral'
                      : 'indigo'
                }
              >
                {effectiveWorkspace === 'bankpilot'
                  ? 'BankPilot Governance'
                  : isBankAnalyst
                    ? 'Assigned SME Audit (Read-Only)'
                    : 'FinSight SME'}
              </Badge>
            </div>
          </div>
        </header>

        <main className="main-container">
          {smesError && effectiveWorkspace === 'finsight' && (
            <ApiErrorAlert
              error={smesError}
              title="Unable to load SME registry"
              onRetry={() => loadSmes()}
            />
          )}

          {smeNotice && effectiveWorkspace === 'finsight' && (
            <SuccessAlert message={smeNotice} onDismiss={() => setSmeNotice(null)} />
          )}

          {effectiveWorkspace === 'finsight' ? (
            <>
              {(selectedSme || smesLoading) && (
              <section
                className={`control-card no-print ${!isCompactOpening && !committedParams ? 'control-card-onboarding' : ''}`}
                aria-label="SME and Explicit Opening Cash Controls"
              >
                {isCompactOpening ? (
                  <div className="compact-opening-bar">
                    <div className="compact-opening-sme">{renderSmeSelector()}</div>
                    <div className="compact-opening-summary">
                      <Badge tone="green">
                        Opening {committedParams.openingAmount} {committedParams.currency} ·{' '}
                        {committedParams.openingDate} → {committedParams.endDate}
                      </Badge>
                      {isBankAnalyst && <Badge tone="neutral">Read-Only Audit</Badge>}
                    </div>
                    <div className="btn-row">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => setEditingForSelectedSme(true)}
                      >
                        <Pencil size={13} aria-hidden="true" />
                        Edit
                      </button>
                      {selectedSme && fs1Preset && (
                        <button
                          type="button"
                          className="btn btn-preset btn-sm"
                          onClick={handleApplyFs1Preset}
                          title="Populate documented synthetic FS1 opening inputs (FS1-20261018-A: 5000.00, B: 12000.00, C: 8000.00)"
                        >
                          <FlaskConical size={14} />
                          Load FS1 Synthetic Preset ({fs1Preset.key}: {fs1Preset.openingAmount})
                        </button>
                      )}
                      {isRealOwner && (
                        <>
                          {selectedSme && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setSmeModal({ open: true, mode: 'manage' })}
                            >
                              <Settings size={13} aria-hidden="true" />
                              Manage SME
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            onClick={() => setSmeModal({ open: true, mode: 'create' })}
                          >
                            <Plus size={13} aria-hidden="true" />
                            New SME
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="control-header">
                    <div>
                      <div className="control-title-group">
                        <SlidersHorizontal size={16} color="var(--accent-primary)" aria-hidden="true" />
                        <h2 className="control-title">SME Context &amp; Explicit Opening Cash Input</h2>
                        {isBankAnalyst && <Badge tone="neutral">Read-Only Audit</Badge>}
                        {selectedSme && <Badge tone="indigo">Currency: {selectedSme.currency}</Badge>}
                        {committedParams ? (
                          <Badge tone="green">
                            Active: {committedParams.openingAmount} {committedParams.currency} (
                            {committedParams.openingDate} → {committedParams.endDate})
                          </Badge>
                        ) : (
                          <Badge tone="amber">Opening cash required (never defaulted to 0.00)</Badge>
                        )}
                      </div>
                      {!committedParams && (
                        <p className="control-onboarding-sub">
                          {isRealOwner
                            ? 'Create or select your SME and enter an exact 2-decimal opening balance and date range.'
                            : 'Select an SME and enter an exact 2-decimal opening balance and date range, or load a verified FS1 synthetic preset.'}
                        </p>
                      )}
                    </div>

                    <div className="btn-row">
                      {selectedSme && fs1Preset && (
                        <button
                          type="button"
                          className="btn btn-preset btn-sm"
                          onClick={handleApplyFs1Preset}
                          title="Populate documented synthetic FS1 opening inputs (FS1-20261018-A: 5000.00, B: 12000.00, C: 8000.00)"
                        >
                          <FlaskConical size={14} />
                          Load FS1 Synthetic Preset ({fs1Preset.key}: {fs1Preset.openingAmount})
                        </button>
                      )}
                      {isRealOwner && (
                        <>
                          {selectedSme && (
                            <button
                              type="button"
                              className="btn btn-secondary btn-sm"
                              onClick={() => setSmeModal({ open: true, mode: 'manage' })}
                            >
                              <Settings size={13} aria-hidden="true" />
                              Manage SME
                            </button>
                          )}
                          <button
                            type="button"
                            className="btn btn-primary btn-sm"
                            onClick={() => setSmeModal({ open: true, mode: 'create' })}
                          >
                            <Plus size={13} aria-hidden="true" />
                            New SME
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                )}

                {openingSaveError && (
                  <ApiErrorAlert error={openingSaveError} title="Unable to save opening balance" />
                )}

                <form onSubmit={handleApplyOpening} noValidate hidden={isCompactOpening}>
                  <div className="control-grid">
                    {!isCompactOpening && renderSmeSelector()}

                    <div className="field">
                      <label className="field-label" htmlFor="opening-date">
                        Opening Date
                      </label>
                      <input
                        id="opening-date"
                        type="date"
                        className={`input ${validationErrors.openingDate ? 'input-error' : ''}`}
                        value={currentDraft.openingDate}
                        onChange={(e) => updateDraftField('openingDate', e.target.value)}
                      />
                      {validationErrors.openingDate && (
                        <span className="field-error">{validationErrors.openingDate}</span>
                      )}
                    </div>

                    <div className="field">
                      <label className="field-label" htmlFor="opening-amount">
                        Opening Balance (Exact 2 Decimals)
                      </label>
                      <input
                        id="opening-amount"
                        type="text"
                        inputMode="decimal"
                        placeholder="e.g. 5000.00"
                        className={`input tabular-nums ${validationErrors.openingAmount ? 'input-error' : ''}`}
                        value={currentDraft.openingAmount}
                        onChange={(e) => updateDraftField('openingAmount', e.target.value)}
                      />
                      {validationErrors.openingAmount && (
                        <span className="field-error">{validationErrors.openingAmount}</span>
                      )}
                    </div>

                    <div className="field">
                      <label className="field-label" htmlFor="opening-currency">
                        Currency
                      </label>
                      <select
                        id="opening-currency"
                        className="select"
                        value={selectedSme?.currency || currentDraft.currency}
                        disabled
                        title="Currency must match the selected SME currency"
                      >
                        {SUPPORTED_CURRENCIES.map((c) => (
                          <option key={c} value={c}>
                            {c}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="field">
                      <label className="field-label" htmlFor="end-date">
                        End / Cutoff Date
                      </label>
                      <input
                        id="end-date"
                        type="date"
                        className={`input ${validationErrors.endDate ? 'input-error' : ''}`}
                        value={currentDraft.endDate}
                        onChange={(e) => updateDraftField('endDate', e.target.value)}
                      />
                      {validationErrors.endDate && <span className="field-error">{validationErrors.endDate}</span>}
                    </div>

                    <div className="btn-row">
                      <button type="submit" className="btn btn-primary" disabled={!selectedSme || savingOpening}>
                        Apply Opening Cash
                      </button>
                      {canWriteSme && (
                        <button
                          type="button"
                          className="btn btn-secondary"
                          disabled={savingOpening}
                          onClick={handleSaveAndApplyOpening}
                        >
                          {savingOpening ? 'Saving…' : 'Save Audited Balance'}
                        </button>
                      )}
                      {committedParams && (
                        <button type="button" className="btn btn-secondary" onClick={handleClearOpening}>
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </form>
              </section>
              )}

              <SyntheticProvenanceBanner sme={selectedSme} />

              {smesLoading && !selectedSme ? (
                <LoadingSkeleton rows={4} />
              ) : !selectedSme && !smesLoading ? (
                isRealOwner ? (
                  <EmptyState
                    icon={Building2}
                    title="Welcome to your FinSight workspace"
                    description="Your workspace starts completely empty and isolated from synthetic demo data. Create your business workspace (SME) to enter your opening cash balance, issue invoices, and record payments."
                    action={
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => setSmeModal({ open: true, mode: 'create' })}
                      >
                        <Plus size={15} aria-hidden="true" />
                        Create Your First SME
                      </button>
                    }
                  />
                ) : (
                  <EmptyState
                    title="No SMEs assigned to your account"
                    description="Only explicitly authorized SMEs are visible for your account. Ask an administrator to assign SME access via the provisioning CLI."
                  />
                )
              ) : (
                <>
                  {activeTab === 'cashflow' && (
                    <CashFlowForecastView
                      key={`cf-${selectedSme?.id || 'none'}-${dataRefreshKey}`}
                      sme={selectedSme}
                      params={committedParams}
                      user={currentUser}
                      onNavigateTab={setActiveTab}
                      onApplyFs1Preset={fs1Preset ? handleApplyFs1Preset : null}
                      fs1Preset={fs1Preset}
                    />
                  )}
                  {activeTab === 'invoices' && (
                    <InvoicesLedgerView
                      sme={selectedSme}
                      canWrite={canWriteSme}
                      defaultAsOfDate={committedParams?.endDate || ''}
                      defaultFrom={committedParams?.openingDate || ''}
                      defaultTo={committedParams?.endDate || ''}
                      onDataChanged={() => setDataRefreshKey((k) => k + 1)}
                    />
                  )}
                  {activeTab === 'scenarios' && (
                    <ScenarioSimulatorView sme={selectedSme} params={committedParams} user={currentUser} />
                  )}
                </>
              )}
            </>
          ) : (
            <BankPilotView
              smes={smes}
              smesLoading={smesLoading}
              smesError={smesError}
              onRetrySmes={() => loadSmes()}
            />
          )}
        </main>
      </div>

      <SmeManagementModal
        open={smeModal.open}
        mode={smeModal.mode}
        sme={selectedSme}
        onClose={() => setSmeModal((prev) => ({ ...prev, open: false }))}
        onSaved={(savedSme, meta) => {
          setSmes((prev) => {
            const exists = prev.some((s) => s.id === savedSme.id);
            return exists ? prev.map((s) => (s.id === savedSme.id ? savedSme : s)) : [...prev, savedSme];
          });
          if (meta?.mode === 'create') {
            setSelectedSmeId(String(savedSme.id));
            setSmeModal({ open: false, mode: 'create' });
            setSmeNotice(`Created SME "${savedSme.name}" (${savedSme.currency}).`);
          } else if (meta?.mode === 'update') {
            setSmeModal({ open: false, mode: 'manage' });
            setSmeNotice(`Updated SME profile for "${savedSme.name}" (${savedSme.currency}).`);
          } else if (meta?.mode === 'opening_balance') {
            setSmeNotice(
              `Saved audited opening balance for "${savedSme.name}" (${savedSme.openingCashAmount} ${savedSme.currency}).`,
            );
          }

          setDraftsBySme((prev) => {
            const existing = prev[savedSme.id] || EMPTY_DRAFT(savedSme.currency);
            return {
              ...prev,
              [savedSme.id]: {
                ...existing,
                currency: savedSme.currency,
                ...(savedSme.openingCashDate && savedSme.openingCashAmount
                  ? {
                      openingDate: savedSme.openingCashDate,
                      openingAmount: savedSme.openingCashAmount,
                    }
                  : {}),
              },
            };
          });

          setCommittedBySme((prev) => {
            const existing = prev[savedSme.id];
            if (!existing) return prev;
            if (meta?.mode === 'opening_balance' && savedSme.openingCashDate && savedSme.openingCashAmount) {
              if (existing.endDate && existing.endDate < savedSme.openingCashDate) {
                const next = { ...prev };
                delete next[savedSme.id];
                return next;
              }
              return {
                ...prev,
                [savedSme.id]: {
                  ...existing,
                  openingDate: savedSme.openingCashDate,
                  openingAmount: savedSme.openingCashAmount,
                  currency: savedSme.currency,
                },
              };
            }
            if (meta?.mode === 'update' && existing.currency !== savedSme.currency) {
              return {
                ...prev,
                [savedSme.id]: {
                  ...existing,
                  currency: savedSme.currency,
                },
              };
            }
            return prev;
          });

          setDataRefreshKey((k) => k + 1);
        }}
        onArchived={(archivedSme) => {
          setSmes((prev) => {
            const remaining = prev.filter((s) => s.id !== archivedSme.id);
            setSelectedSmeId(remaining.length > 0 ? String(remaining[0].id) : '');
            return remaining;
          });
          setDraftsBySme((prev) => {
            const next = { ...prev };
            delete next[archivedSme.id];
            return next;
          });
          setCommittedBySme((prev) => {
            const next = { ...prev };
            delete next[archivedSme.id];
            return next;
          });
          setEditingOpeningBySme((prev) => {
            const next = { ...prev };
            delete next[archivedSme.id];
            return next;
          });
          setValidationErrors({});
          setOpeningSaveError(null);
          setSmeNotice(`Archived SME "${archivedSme.name}". Historical records remain preserved.`);
          setSmeModal({ open: false, mode: 'create' });
          setDataRefreshKey((k) => k + 1);
        }}
      />
    </div>
  );
}

export default App;
