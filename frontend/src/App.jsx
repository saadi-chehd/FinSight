import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  Building2,
  FileSpreadsheet,
  FlaskConical,
  GitBranch,
  Landmark,
  LogOut,
  Pencil,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  TrendingUp,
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
} from './api/finsightApi';
import { ApiErrorAlert, Badge, EmptyState, SyntheticProvenanceBanner } from './components/Common';
import { CashFlowForecastView } from './components/CashFlowForecastView';
import { InvoicesLedgerView } from './components/InvoicesLedgerView';
import { ScenarioSimulatorView } from './components/ScenarioSimulatorView';
import { BankPilotView } from './components/BankPilotView';
import { WelcomePage } from './components/WelcomePage';
import { AuthPage } from './components/AuthPage';
import { getFs1PresetForSme, SUPPORTED_CURRENCIES, validateOpeningParams } from './utils/money';

const EMPTY_DRAFT = (currency = 'USD') => ({
  openingDate: '',
  openingAmount: '',
  currency: currency || 'USD',
  endDate: '',
});

export function App() {
  const [authStatus, setAuthStatus] = useState(() => (getAuthToken() ? 'checking' : 'unauthenticated'));
  const [currentUser, setCurrentUser] = useState(null);
  const [unauthView, setUnauthView] = useState('welcome');
  const [authInitialMode, setAuthInitialMode] = useState('login');

  const [workspace, setWorkspace] = useState('finsight');
  const [activeTab, setActiveTab] = useState('cashflow');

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

  const resetSessionState = useCallback(() => {
    setCurrentUser(null);
    setAuthStatus('unauthenticated');
    setUnauthView('welcome');
    setSmes([]);
    setSelectedSmeId('');
    setDraftsBySme({});
    setCommittedBySme({});
    setEditingOpeningBySme({});
    setValidationErrors({});
    setSmesError(null);
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      resetSessionState();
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
      <div className="auth-shell">
        <div className="auth-loading-shell card" role="status" aria-live="polite">
          <div className="brand-mark" aria-hidden="true">
            <Landmark size={19} />
          </div>
          <div>
            <p className="card-title" style={{ margin: 0 }}>
              Verifying session…
            </p>
            <p className="card-subtitle" style={{ margin: '4px 0 0' }}>
              Restoring your FinSight + BankPilot workspace securely.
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
          onBack={() => setUnauthView('welcome')}
          onAuthSuccess={handleAuthSuccess}
        />
      );
    }
    return (
      <WelcomePage
        onOpenAuth={(mode = 'login') => {
          setAuthInitialMode(mode);
          setUnauthView('auth');
        }}
        onAuthSuccess={handleAuthSuccess}
      />
    );
  }

  const roleLabel = currentUser?.role === 'BANK_ANALYST' ? 'BankPilot Analyst' : 'SME Owner';

  return (
    <div className="app-shell" data-workspace={workspace}>
      {/* Floating Left Glass Navigation Rail */}
      <aside className="left-rail no-print" aria-label="Primary Navigation">
        <button
          type="button"
          className="rail-brand"
          onClick={() => {
            setWorkspace('finsight');
            setActiveTab('cashflow');
          }}
          title="FinSight + BankPilot"
          aria-label="FinSight Home"
        >
          <Sparkles size={20} />
        </button>

        <nav className="rail-nav" aria-label="Workspace Sections">
          <button
            type="button"
            className={`rail-btn ${workspace === 'finsight' && activeTab === 'cashflow' ? 'active' : ''}`}
            data-tooltip="Cash Flow & Forecast"
            aria-label="Cash Flow & Forecast"
            onClick={() => {
              setWorkspace('finsight');
              setActiveTab('cashflow');
            }}
          >
            <Activity size={19} />
          </button>

          <button
            type="button"
            className={`rail-btn ${workspace === 'finsight' && activeTab === 'invoices' ? 'active' : ''}`}
            data-tooltip="Invoices & Ledger"
            aria-label="Invoices & Ledger"
            onClick={() => {
              setWorkspace('finsight');
              setActiveTab('invoices');
            }}
          >
            <FileSpreadsheet size={19} />
          </button>

          <button
            type="button"
            className={`rail-btn ${workspace === 'finsight' && activeTab === 'scenarios' ? 'active' : ''}`}
            data-tooltip="Scenario Simulator"
            aria-label="Scenario Simulator"
            onClick={() => {
              setWorkspace('finsight');
              setActiveTab('scenarios');
            }}
          >
            <GitBranch size={19} />
          </button>

          <button
            type="button"
            className={`rail-btn ${workspace === 'bankpilot' ? 'active' : ''}`}
            data-tooltip="BankPilot Review"
            aria-label="BankPilot Review"
            onClick={() => setWorkspace('bankpilot')}
          >
            <Building2 size={19} />
          </button>
        </nav>

        <div className="rail-footer">
          <div className="rail-status-stack" title={`Backend: ${health.backend.toUpperCase()} · DB: ${health.database.toUpperCase()}`}>
            <span className={`health-dot ${health.backend}`} aria-label={`Backend ${health.backend}`} />
            <span className={`health-dot ${health.database}`} aria-label={`Database ${health.database}`} />
          </div>
          <button
            type="button"
            className="icon-btn-dark"
            onClick={handleRefreshAll}
            title="Refresh system health and SMEs"
            aria-label="Rail refresh system health and SMEs"
          >
            <RefreshCw size={14} />
          </button>
          <button
            type="button"
            className="icon-btn-dark"
            onClick={handleSignOut}
            title="Sign Out"
            aria-label="End session"
          >
            <LogOut size={14} />
          </button>
        </div>
      </aside>

      <div className="workspace-column">
        <header className="topbar">
          <div className="topbar-inner">
            <div className="brand-group">
              <div className="brand-mark" aria-hidden="true">
                <Landmark size={19} />
              </div>
              <div>
                <h1 className="brand-title">FinSight + BankPilot</h1>
                <p className="brand-subtitle">
                  {workspace === 'bankpilot'
                    ? 'Human-Governed Multi-SME Portfolio Review & Audited Provenance'
                    : 'Deterministic Liquidity Analytics, Scenario Simulation & Conformal Forecasting'}
                </p>
              </div>
            </div>

            <div className="topbar-right">
              <nav className="mode-switcher" aria-label="Workspace Mode">
                <button
                  type="button"
                  className={`mode-btn ${workspace === 'finsight' ? 'active-finsight' : ''}`}
                  onClick={() => setWorkspace('finsight')}
                >
                  <TrendingUp size={15} />
                  FinSight SME Workspace
                </button>
                <button
                  type="button"
                  className={`mode-btn ${workspace === 'bankpilot' ? 'active-bankpilot' : ''}`}
                  onClick={() => setWorkspace('bankpilot')}
                >
                  <Building2 size={15} />
                  BankPilot Analyst Review
                </button>
              </nav>

              <div className="health-cluster" aria-label="System Health">
                <span className="health-pill" title="Java Spring Backend (/api/health)">
                  <span className={`health-dot ${health.backend}`} />
                  Backend: {health.backend.toUpperCase()}
                </span>
                <span className="health-pill" title="PostgreSQL Database (/api/health/database)">
                  <span className={`health-dot ${health.database}`} />
                  Database: {health.database.toUpperCase()}
                </span>
                <button
                  type="button"
                  className="icon-btn-dark"
                  onClick={handleRefreshAll}
                  title="Refresh system health and SMEs"
                  aria-label="Refresh system health and SMEs"
                >
                  <RefreshCw size={14} />
                </button>
              </div>

              {currentUser && (
                <div className="user-pill" aria-label="Signed-in user">
                  <span className="user-pill-name">{currentUser.fullName}</span>
                  <Badge tone={currentUser.role === 'BANK_ANALYST' ? 'teal' : 'indigo'}>
                    {roleLabel}
                  </Badge>
                  <button
                    type="button"
                    className="signout-btn"
                    onClick={handleSignOut}
                  >
                    <LogOut size={13} aria-hidden="true" />
                    Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="main-container">
          {smesError && (
            <ApiErrorAlert
              error={smesError}
              title="Unable to load SME registry"
              onRetry={() => loadSmes()}
            />
          )}

          {workspace === 'finsight' ? (
            <>
              <section className="control-card no-print" aria-label="SME and Explicit Opening Cash Controls">
                {isCompactOpening ? (
                  <div className="compact-opening-bar">
                    {renderSmeSelector()}
                    <div className="compact-opening-summary">
                      <Badge tone="green">
                        Opening {committedParams.openingAmount} {committedParams.currency} ·{' '}
                        {committedParams.openingDate} → {committedParams.endDate}
                      </Badge>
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
                    </div>
                  </div>
                ) : (
                  <div className="control-header">
                    <div className="control-title-group">
                      <SlidersHorizontal size={16} color="var(--mint-400)" />
                      <h2 className="control-title">SME Context &amp; Explicit Opening Cash Input</h2>
                      {selectedSme && <Badge tone="indigo">Currency: {selectedSme.currency}</Badge>}
                      {committedParams ? (
                        <Badge tone="green">
                          Active: {committedParams.openingAmount} {committedParams.currency} ({committedParams.openingDate} →{' '}
                          {committedParams.endDate})
                        </Badge>
                      ) : (
                        <Badge tone="amber">Opening cash required (never defaulted to 0.00)</Badge>
                      )}
                    </div>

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
                  </div>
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
                      <button type="submit" className="btn btn-primary" disabled={!selectedSme}>
                        Apply Opening Cash
                      </button>
                      {committedParams && (
                        <button type="button" className="btn btn-secondary" onClick={handleClearOpening}>
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                </form>
              </section>

              <SyntheticProvenanceBanner smeName={selectedSme?.name} />

              <div className="tabs-bar no-print" role="tablist" aria-label="FinSight Views">
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'cashflow'}
                  className={`tab-btn ${activeTab === 'cashflow' ? 'active' : ''}`}
                  onClick={() => setActiveTab('cashflow')}
                >
                  <Activity size={15} />
                  Cash Flow &amp; Forecast
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'invoices'}
                  className={`tab-btn ${activeTab === 'invoices' ? 'active' : ''}`}
                  onClick={() => setActiveTab('invoices')}
                >
                  <FileSpreadsheet size={15} />
                  Invoices &amp; Ledger
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'scenarios'}
                  className={`tab-btn ${activeTab === 'scenarios' ? 'active' : ''}`}
                  onClick={() => setActiveTab('scenarios')}
                >
                  <GitBranch size={15} />
                  Scenario Simulator
                </button>
              </div>

              {!selectedSme && !smesLoading ? (
                <EmptyState
                  title="No SME records found"
                  description="Load SME data into PostgreSQL (for example via the manual FS1 synthetic data CLI) and click refresh in the top bar."
                />
              ) : (
                <>
                  {activeTab === 'cashflow' && (
                    <CashFlowForecastView
                      sme={selectedSme}
                      params={committedParams}
                      onNavigateTab={setActiveTab}
                      onApplyFs1Preset={fs1Preset ? handleApplyFs1Preset : null}
                      fs1Preset={fs1Preset}
                    />
                  )}
                  {activeTab === 'invoices' && (
                    <InvoicesLedgerView
                      sme={selectedSme}
                      defaultAsOfDate={committedParams?.endDate || ''}
                      defaultFrom={committedParams?.openingDate || ''}
                      defaultTo={committedParams?.endDate || ''}
                    />
                  )}
                  {activeTab === 'scenarios' && <ScenarioSimulatorView sme={selectedSme} params={committedParams} />}
                </>
              )}
            </>
          ) : (
            <BankPilotView smes={smes} smesLoading={smesLoading} smesError={smesError} />
          )}
        </main>
      </div>
    </div>
  );
}

export default App;
