import React, { useState } from 'react';
import {
  ArrowRight,
  Building2,
  Landmark,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { demoLogin } from '../api/finsightApi';
import { ApiErrorAlert } from './Common';

/**
 * Public Porcelain & Institutional Cobalt/Emerald landing page introducing FinSight and BankPilot.
 */
export function WelcomePage({ onOpenAuth, onAuthSuccess }) {
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState(null);

  const handleInteractiveDemo = async () => {
    setDemoLoading(true);
    setDemoError(null);
    try {
      const result = await demoLogin('SME_OWNER');
      onAuthSuccess?.(result);
    } catch (err) {
      setDemoError(err);
    } finally {
      setDemoLoading(false);
    }
  };

  return (
    <div className="welcome-shell">
      <header className="welcome-nav">
        <div className="welcome-nav-inner">
          <div className="welcome-brand">
            <span className="welcome-brand-icon" aria-hidden="true">
              <Landmark size={18} />
            </span>
            <span>FinSight + BankPilot</span>
          </div>

          <nav className="welcome-nav-links" aria-label="Welcome Navigation">
            <a className="welcome-nav-link" href="#overview">
              Overview
            </a>
            <a className="welcome-nav-link" href="#how-it-works">
              How It Works
            </a>
          </nav>

          <div className="welcome-nav-actions">
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => onOpenAuth?.('login')}
            >
              Sign In
            </button>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onOpenAuth?.('register')}
            >
              Get Started
            </button>
          </div>
        </div>
      </header>

      <main className="welcome-main">
        <section className="welcome-hero" id="overview" aria-label="Platform Overview">
          <div className="welcome-hero-copy">
            <h1 className="welcome-headline">See cash gaps before they happen.</h1>
            <p className="welcome-value-prop">
              FinSight pairs exact BigDecimal ledger roll-forwards with invoice-aware conformal
              forecasting, while BankPilot gives banking analysts an audited, human-governed review
              dossier—with zero opaque credit scoring.
            </p>

            {demoError && (
              <ApiErrorAlert
                error={demoError}
                title="Unable to start interactive demo"
                onRetry={handleInteractiveDemo}
              />
            )}

            <div className="welcome-cta-row">
              <button
                type="button"
                className="btn btn-primary welcome-btn-hero"
                onClick={() => onOpenAuth?.('login')}
              >
                Sign In to Platform
                <ArrowRight size={16} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="btn btn-secondary welcome-btn-hero"
                onClick={handleInteractiveDemo}
                disabled={demoLoading}
              >
                {demoLoading ? 'Starting Demo…' : 'Try Interactive Demo'}
              </button>
            </div>
          </div>

          <aside className="welcome-preview-card" aria-label="Verified Platform Metrics Preview">
            <div className="welcome-preview-header">
              <h2 className="welcome-preview-title">CM2 Invoice-Aware Conformal Trajectory</h2>
              <span className="welcome-preview-tag">Verified Metrics</span>
            </div>

            <div className="welcome-svg-wrap">
              <svg
                viewBox="0 0 360 120"
                width="100%"
                height="120"
                role="img"
                aria-label="Cash balance conformal forecast preview trajectory"
              >
                <defs>
                  <linearGradient id="welcomeObservedArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="rgba(29, 78, 216, 0.12)" />
                    <stop offset="100%" stopColor="rgba(29, 78, 216, 0.0)" />
                  </linearGradient>
                </defs>
                <line
                  x1="12"
                  y1="98"
                  x2="348"
                  y2="98"
                  stroke="#e2e8f0"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <line
                  x1="12"
                  y1="58"
                  x2="348"
                  y2="58"
                  stroke="#e2e8f0"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <line
                  x1="12"
                  y1="22"
                  x2="348"
                  y2="22"
                  stroke="#e2e8f0"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
                <polygon
                  points="16,86 64,74 108,82 152,66 190,70 190,98 16,98"
                  fill="url(#welcomeObservedArea)"
                />
                <polygon
                  points="190,62 245,42 300,26 346,16 346,74 300,78 245,82 190,78"
                  fill="rgba(13, 148, 136, 0.14)"
                />
                <polyline
                  points="16,86 64,74 108,82 152,66 190,70"
                  fill="none"
                  stroke="#1d4ed8"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
                <polyline
                  points="190,70 245,60 300,50 346,42"
                  fill="none"
                  stroke="#0d9488"
                  strokeWidth="2.6"
                  strokeDasharray="5 4"
                  strokeLinecap="round"
                />
                <circle
                  cx="190"
                  cy="70"
                  r="4.5"
                  fill="#1d4ed8"
                  stroke="#ffffff"
                  strokeWidth="2"
                />
                <circle
                  cx="346"
                  cy="42"
                  r="4.5"
                  fill="#0d9488"
                  stroke="#ffffff"
                  strokeWidth="2"
                />
              </svg>

              <div className="welcome-svg-legend">
                <div className="welcome-svg-legend-items">
                  <span className="welcome-legend-item">
                    <span className="welcome-legend-swatch observed" aria-hidden="true" />
                    Observed Ledger
                  </span>
                  <span className="welcome-legend-item">
                    <span className="welcome-legend-swatch forecast" aria-hidden="true" />
                    CM2 Median
                  </span>
                  <span className="welcome-legend-item">
                    <span className="welcome-legend-swatch band" aria-hidden="true" />
                    Conformal Band
                  </span>
                </div>
                <span>+30d horizon</span>
              </div>
            </div>

            <div className="welcome-metrics-grid">
              <div className="welcome-metric-tile">
                <span className="welcome-metric-value emerald">-52.32%</span>
                <span className="welcome-metric-label">30-day ML error vs. naïve</span>
              </div>
              <div className="welcome-metric-tile">
                <span className="welcome-metric-value cobalt">80% / 95%</span>
                <span className="welcome-metric-label">Split conformal intervals</span>
              </div>
              <div className="welcome-metric-tile">
                <span className="welcome-metric-value">BigDecimal</span>
                <span className="welcome-metric-label">Deterministic scenarios</span>
              </div>
            </div>
          </aside>
        </section>

        <section aria-label="Workspace Perspectives">
          <h2 className="welcome-section-heading">Two Governance-Aligned Workspaces</h2>
          <div className="welcome-perspectives-grid">
            <article className="welcome-perspective-card finsight">
              <div className="welcome-perspective-head">
                <span className="welcome-perspective-icon cobalt" aria-hidden="true">
                  <TrendingUp size={19} />
                </span>
                <h3 className="welcome-perspective-title">FinSight for SME Owners</h3>
              </div>
              <p className="welcome-perspective-desc">
                Monitor daily closing cash from an explicit opening balance, inspect overdue invoice
                aging, and test what-if timing or expense shocks without mutating your ledger.
              </p>
              <ul className="welcome-bullet-list">
                <li>Exact 2-decimal BigDecimal cash-flow roll-forward</li>
                <li>Invoice-aware CM2 ensemble forecasts (+7d / +30d)</li>
                <li>Late payment, expense shock, and revenue scenarios</li>
              </ul>
            </article>

            <article className="welcome-perspective-card bankpilot">
              <div className="welcome-perspective-head">
                <span className="welcome-perspective-icon emerald" aria-hidden="true">
                  <Building2 size={19} />
                </span>
                <h3 className="welcome-perspective-title">BankPilot for Banking Analysts</h3>
              </div>
              <p className="welcome-perspective-desc">
                Compare multiple SME cash trajectories side-by-side and generate human-governed
                review dossiers with full provenance and exportable Markdown briefs.
              </p>
              <ul className="welcome-bullet-list">
                <li>Multi-SME portfolio comparison with explicit openings</li>
                <li>Audited synthetic provenance &amp; disclaimer checks</li>
                <li>Zero automated credit scores, grades, or loan decisions</li>
              </ul>
            </article>
          </div>
        </section>

        <section id="how-it-works" aria-label="How It Works">
          <h2 className="welcome-section-heading">How It Works</h2>
          <div className="welcome-steps-grid">
            <div className="welcome-step-card">
              <span className="welcome-step-num">1</span>
              <h3 className="welcome-step-title">Provide Explicit Opening Cash</h3>
              <p className="welcome-step-desc">
                Select an SME and enter an exact 2-decimal opening balance and date window—balances
                are never silently defaulted to zero.
              </p>
            </div>
            <div className="welcome-step-card">
              <span className="welcome-step-num">2</span>
              <h3 className="welcome-step-title">Inspect Roll-Forward &amp; Intervals</h3>
              <p className="welcome-step-desc">
                Review daily cash movements, overdue receivables/payables, and +7d / +30d split
                conformal forecast bands.
              </p>
            </div>
            <div className="welcome-step-card">
              <span className="welcome-step-num">3</span>
              <h3 className="welcome-step-title">Simulate &amp; Document Review</h3>
              <p className="welcome-step-desc">
                Stress-test payment delays in FinSight or assemble a human-governed analyst dossier
                in BankPilot.
              </p>
            </div>
          </div>
        </section>
      </main>

      <footer className="welcome-footer">
        <div className="welcome-footer-inner">
          <span className="welcome-footer-badge">
            <ShieldCheck size={15} aria-hidden="true" />
            Human-Governed Decision Support
          </span>
          <span>
            Academic transparency: deterministic arithmetic and conformal intervals only — zero
            automated credit scores, risk grades, or loan approvals.
          </span>
        </div>
      </footer>
    </div>
  );
}
