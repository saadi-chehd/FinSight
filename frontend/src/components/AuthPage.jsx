import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Landmark,
  TrendingUp,
} from 'lucide-react';
import {
  demoLogin,
  getFriendlyErrorMessage,
  loginUser,
  registerUser,
} from '../api/finsightApi';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const utf8ByteLength = (str) => new TextEncoder().encode(str).length;

const TRUST_HIGHLIGHTS = [
  'Exact BigDecimal roll-forward',
  'Conformal 80%/95% intervals',
  'Zero automated credit scoring',
];

/**
 * Split-screen sign-in, SME Owner registration, and optional demo access view.
 */
export function AuthPage({ initialMode = 'login', sessionNotice = null, onBack, onAuthSuccess }) {
  const [mode, setMode] = useState(initialMode === 'register' ? 'register' : 'login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');

  const [fieldErrors, setFieldErrors] = useState({});
  const [serverError, setServerError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoSubmittingRole, setDemoSubmittingRole] = useState(null);

  useEffect(() => {
    setMode(initialMode === 'register' ? 'register' : 'login');
    setFieldErrors({});
    setServerError(null);
  }, [initialMode]);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setFieldErrors({});
    setServerError(null);
  };

  const validateForm = () => {
    const errors = {};
    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      errors.email = 'Email address is required.';
    } else if (!EMAIL_REGEX.test(trimmedEmail)) {
      errors.email = 'Enter a valid email address.';
    }

    if (!password) {
      errors.password = 'Password is required.';
    } else if (mode === 'register') {
      const bytes = utf8ByteLength(password);
      if (bytes < 8 || bytes > 72) {
        errors.password = 'Password must be between 8 and 72 bytes.';
      }
    }

    if (mode === 'register') {
      const trimmedName = fullName.trim();
      if (!trimmedName) {
        errors.fullName = 'Full name is required.';
      } else if (trimmedName.length > 200) {
        errors.fullName = 'Full name must be at most 200 characters.';
      }
    }

    return errors;
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setServerError(null);
    const errors = validateForm();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);
    try {
      const payload =
        mode === 'register'
          ? await registerUser({
              email: email.trim(),
              fullName: fullName.trim(),
              password,
              role: 'SME_OWNER',
            })
          : await loginUser({
              email: email.trim(),
              password,
            });
      onAuthSuccess?.(payload);
    } catch (err) {
      setServerError(err);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemo = async (demoRole) => {
    setServerError(null);
    setDemoSubmittingRole(demoRole);
    try {
      const payload = await demoLogin(demoRole);
      onAuthSuccess?.(payload);
    } catch (err) {
      setServerError(err);
    } finally {
      setDemoSubmittingRole(null);
    }
  };

  const isBusy = submitting || demoSubmittingRole !== null;

  return (
    <div className="auth-shell">
      <aside className="auth-brand-panel" aria-label="Platform Governance Highlights">
        <div className="auth-brand-lockup">
          <span className="auth-brand-mark" aria-hidden="true">
            <Landmark size={18} />
          </span>
          <span>FinSight + BankPilot</span>
        </div>

        <div className="auth-brand-body">
          <span className="auth-emerald-pill">
            <span className="auth-emerald-dot" aria-hidden="true" />
            Human-Governed Liquidity Analytics
          </span>
          <h2 className="auth-brand-heading">
            Deterministic cash clarity for SMEs and banking teams.
          </h2>
          <p className="auth-brand-copy">
            Every ledger movement is computed to exact 2-decimal precision alongside calibrated
            conformal forecast intervals—with complete provenance and zero black-box credit scores.
          </p>

          <ul className="auth-trust-list">
            {TRUST_HIGHLIGHTS.map((item) => (
              <li key={item} className="auth-trust-item">
                <span className="auth-trust-icon" aria-hidden="true">
                  <Check size={14} />
                </span>
                <span>{item}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="auth-brand-footer">
          Academic decision-support workspace: transparent arithmetic and conformal bands only.
        </div>
      </aside>

      <main className="auth-form-panel">
        <div className="auth-container">
          <div className="auth-back-row">
            <button type="button" className="btn btn-secondary btn-sm" onClick={onBack}>
              <ArrowLeft size={14} aria-hidden="true" />
              Back to Welcome
            </button>
          </div>

          <section className="auth-card" aria-label="Authentication">
            <div className="auth-header">
              <h1 className="auth-title">
                {mode === 'login' ? 'Sign in to FinSight + BankPilot' : 'Create your account'}
              </h1>
              <p className="auth-subtitle">
                {mode === 'login'
                  ? 'Access deterministic cash-flow analytics and authorized SME workspaces.'
                  : 'Create an SME Owner account. BankPilot Analyst accounts are provisioned by an administrator.'}
              </p>
            </div>

            {sessionNotice && (
              <div className="banner banner-warning" role="status" style={{ marginBottom: 14 }}>
                <div className="banner-content">
                  <p className="banner-title">Session Expired</p>
                  <p className="banner-text">{sessionNotice}</p>
                </div>
              </div>
            )}

            <div className="auth-mode-toggle" role="tablist" aria-label="Authentication Mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={`auth-mode-btn ${mode === 'login' ? 'active' : ''}`}
                onClick={() => switchMode('login')}
              >
                Sign In
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={`auth-mode-btn ${mode === 'register' ? 'active' : ''}`}
                onClick={() => switchMode('register')}
              >
                Create Account
              </button>
            </div>

            {serverError && (
              <div className="banner banner-error" role="alert">
                <div className="banner-content">
                  <p className="banner-title">Authentication Error</p>
                  <p className="banner-text">{getFriendlyErrorMessage(serverError)}</p>
                </div>
              </div>
            )}

            <form className="auth-form" onSubmit={handleSubmit} noValidate>
              {mode === 'register' && (
                <div className="field">
                  <label className="field-label" htmlFor="auth-full-name">
                    Full Name
                  </label>
                  <input
                    id="auth-full-name"
                    type="text"
                    autoComplete="name"
                    placeholder="e.g. Alex Rivera"
                    className={`input ${fieldErrors.fullName ? 'input-error' : ''}`}
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      if (fieldErrors.fullName) {
                        setFieldErrors((prev) => ({ ...prev, fullName: undefined }));
                      }
                    }}
                  />
                  {fieldErrors.fullName && <span className="field-error">{fieldErrors.fullName}</span>}
                </div>
              )}

              <div className="field">
                <label className="field-label" htmlFor="auth-email">
                  Email
                </label>
                <input
                  id="auth-email"
                  type="email"
                  autoComplete="email"
                  placeholder="you@company.com"
                  className={`input ${fieldErrors.email ? 'input-error' : ''}`}
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    if (fieldErrors.email) {
                      setFieldErrors((prev) => ({ ...prev, email: undefined }));
                    }
                  }}
                />
                {fieldErrors.email && <span className="field-error">{fieldErrors.email}</span>}
              </div>

              <div className="field">
                <label className="field-label" htmlFor="auth-password">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  placeholder="Minimum 8 characters"
                  className={`input ${fieldErrors.password ? 'input-error' : ''}`}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (fieldErrors.password) {
                      setFieldErrors((prev) => ({ ...prev, password: undefined }));
                    }
                  }}
                />
                {fieldErrors.password && <span className="field-error">{fieldErrors.password}</span>}
              </div>

              {mode === 'register' && (
                <div className="field">
                  <span className="field-label" id="auth-role-label">
                    Account Role
                  </span>
                  <div className="auth-role-grid" aria-labelledby="auth-role-label" style={{ gridTemplateColumns: '1fr' }}>
                    <div className="auth-role-option selected" aria-label="SME Owner role">
                      <TrendingUp size={14} aria-hidden="true" />
                      SME Owner (Standard Registration)
                    </div>
                  </div>
                  <span className="field-hint">
                    BankPilot Analyst access and SME assignments are provisioned administratively.
                  </span>
                </div>
              )}

              <button type="submit" className="btn btn-primary auth-submit-btn" disabled={isBusy}>
                {submitting
                  ? mode === 'login'
                    ? 'Signing In…'
                    : 'Creating Account…'
                  : mode === 'login'
                    ? 'Sign In'
                    : 'Create Account'}
              </button>
            </form>

            <div className="auth-divider">One-Click Interactive Demo</div>

            <div className="auth-demo-grid">
              <button
                type="button"
                className="btn btn-secondary auth-demo-btn"
                onClick={() => handleDemo('SME_OWNER')}
                disabled={isBusy}
              >
                {demoSubmittingRole === 'SME_OWNER' ? 'Loading…' : 'Demo as SME Owner'}
              </button>
              <button
                type="button"
                className="btn btn-secondary auth-demo-btn"
                onClick={() => handleDemo('BANK_ANALYST')}
                disabled={isBusy}
              >
                {demoSubmittingRole === 'BANK_ANALYST' ? 'Loading…' : 'Demo as BankPilot Analyst'}
              </button>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
