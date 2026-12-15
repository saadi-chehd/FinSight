jest.mock('expo/virtual/env', () => ({ env: process.env }), { virtual: true });

jest.mock(
  'expo-secure-store',
  () => ({
    getItemAsync: jest.fn(async () => null),
    setItemAsync: jest.fn(async () => {}),
    deleteItemAsync: jest.fn(async () => {}),
  }),
  { virtual: true },
);

jest.mock('@react-native-async-storage/async-storage', () => ({
  __esModule: true,
  default: {
    getItem: jest.fn(async () => null),
    setItem: jest.fn(async () => {}),
    removeItem: jest.fn(async () => {}),
  },
}));

jest.mock('expo-constants', () => ({
  __esModule: true,
  default: { expoConfig: { hostUri: '127.0.0.1:8081' } },
}));

import fs from 'fs';
import path from 'path';
import {
  ANALYST_CHECKLIST_ITEMS,
  BANKPILOT_GOVERNANCE_STATEMENT,
  CASH_FLOW_DISCLAIMER,
  FORECAST_MODELS,
  PROHIBITED_BANKPILOT_PATTERNS,
  SCENARIO_DISCLAIMER,
} from '../src/api/mobileApi';
import { buildMarkdownBrief, computePortfolioIndicators } from '../src/utils/brief';

describe('FinSight & BankPilot Mobile Governance Guardrails', () => {
  test('exports required governance statement, disclaimers, 6 forecast models, and 5 checklist items', () => {
    expect(BANKPILOT_GOVERNANCE_STATEMENT).toMatch(/Human-Governed Review Boundary/i);
    expect(BANKPILOT_GOVERNANCE_STATEMENT).toMatch(/never computes an automated credit score/i);

    expect(CASH_FLOW_DISCLAIMER).toMatch(/caller-supplied opening balance/i);
    expect(CASH_FLOW_DISCLAIMER).toMatch(/solvency proof/i);

    expect(SCENARIO_DISCLAIMER).toMatch(/without mutating recorded ledger or invoice data/i);

    expect(FORECAST_MODELS).toHaveLength(6);
    expect(FORECAST_MODELS[0].id).toBe('ensemble_ml');
    expect(FORECAST_MODELS.map((m) => m.id)).toEqual([
      'ensemble_ml',
      'invoice_aware_ml',
      'gbdt_direct',
      'drift_calendar',
      'ridge_lag_calendar',
      'naive',
    ]);

    expect(ANALYST_CHECKLIST_ITEMS).toHaveLength(5);
    expect(ANALYST_CHECKLIST_ITEMS.map((item) => item.id)).toEqual([
      'opening_provenance',
      'status_mismatches',
      'liquidity_warnings',
      'conformal_bounds',
      'data_classification',
    ]);
  });

  test('buildMarkdownBrief includes governance boundary, synthetic flag, provenance, 5-item checklist, disclaimers, and zero prohibited scoring UI text', () => {
    const sme = {
      id: 1,
      name: 'SYNTHETIC FS1-20261018-A Alpha Services',
      currency: 'USD',
    };
    const draft = {
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      endDate: '2025-12-31',
    };
    const analysis = {
      params: { ...draft, currency: 'USD' },
      cashFlow: {
        opening: { date: '2024-01-01', currency: 'USD', amount: '5000.00' },
        endDate: '2025-12-31',
        warningThreshold: '0.00',
        days: [
          { date: '2024-01-01', closingBalance: '5150.00' },
          { date: '2024-01-02', closingBalance: '4900.00' },
          { date: '2024-01-03', closingBalance: '5250.00' },
        ],
        warnings: [
          {
            date: '2024-01-02',
            kind: 'BELOW_CONFIGURED_BUFFER',
            closingBalance: '4900.00',
          },
        ],
      },
      invoiceSummary: {
        buckets: [
          { direction: 'INFLOW', overdueCount: 1, overdueOutstanding: '200.00' },
          { direction: 'OUTFLOW', overdueCount: 1, overdueOutstanding: '150.00' },
        ],
        invoices: [{ id: 10, statusMismatch: true }],
      },
      forecast: {
        historyDays: 730,
        disclaimer: 'Conditional statistical forecast — not a solvency guarantee.',
        model: {
          name: 'ensemble_ml',
          version: 'CM2',
          intervalMethod: 'split_conformal_past_rolling_residuals',
          usesOpenInvoices: true,
          openInvoiceCount: 3,
          activeMembers: ['invoice_aware_ml', 'drift_calendar'],
          ensembleWeights: {
            7: { invoice_aware_ml: 0.7, drift_calendar: 0.3 },
            30: { invoice_aware_ml: 0.8, drift_calendar: 0.2 },
          },
        },
        forecasts: [
          {
            horizonDays: 7,
            predictedClosingBalance: '5400.00',
            interval95: { lower: '5100.00', upper: '5700.00' },
          },
          {
            horizonDays: 30,
            predictedClosingBalance: '6100.00',
            interval95: { lower: '5500.00', upper: '6700.00' },
          },
        ],
      },
    };

    const indicators = computePortfolioIndicators(analysis);
    const checklist = {
      opening_provenance: true,
      data_classification: true,
    };
    const notes = 'Verified statement opening balance against Q1 bank PDF.';

    const markdown = buildMarkdownBrief({
      sme,
      draft,
      analysis,
      indicators,
      checklist,
      notes,
      selectedModel: 'ensemble_ml',
    });

    expect(markdown).toContain(BANKPILOT_GOVERNANCE_STATEMENT);
    expect(markdown).toContain('Synthetic Data Provenance (FS1)');
    expect(markdown).toContain('YES (FS1 Synthetic)');
    expect(markdown).toContain('$5,250.00');
    expect(markdown).toContain('$4,900.00');
    expect(markdown).toContain('$200.00 (1 overdue)');
    expect(markdown).toContain('$150.00 (1 overdue)');
    expect(markdown).toContain('- [x] Verified external bank statement opening cash provenance');
    expect(markdown).toContain('- [ ] Reviewed status-mismatch invoices');
    expect(markdown).toContain('- [x] Confirmed synthetic/real data classification');
    expect(markdown).toContain(notes);
    expect(markdown).toContain(CASH_FLOW_DISCLAIMER);
    expect(markdown).toContain('Conditional statistical forecast — not a solvency guarantee.');

    // Verify sections outside the explicit governance boundary quote contain zero prohibited phrases
    const bodyWithoutBoundary = markdown.replace(BANKPILOT_GOVERNANCE_STATEMENT, '');
    for (const pattern of PROHIBITED_BANKPILOT_PATTERNS) {
      expect(bodyWithoutBoundary).not.toMatch(pattern);
    }
  });

  test('BankPilotScreen and BankPilotCopilotCard source code contain zero prohibited credit-scoring phrases', () => {
    const files = [
      '../src/screens/BankPilotScreen.js',
      '../src/components/BankPilotCopilotCard.js',
    ];
    for (const relPath of files) {
      const source = fs.readFileSync(path.resolve(__dirname, relPath), 'utf8');
      for (const pattern of [...PROHIBITED_BANKPILOT_PATTERNS, /creditworthiness/i]) {
        expect(source).not.toMatch(pattern);
      }
    }
  });
});
