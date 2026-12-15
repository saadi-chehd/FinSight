import fs from 'fs';
import path from 'path';
import {
  ANALYST_AUDIT_LABEL,
  canCreateSmeForUser,
  canWriteSmeForUser,
  defaultTabForRole,
  getTabsForRole,
  isAnalystAuditView,
  resolveEffectiveTab,
} from '../src/utils/navigation';

describe('Role-specific navigation, write boundaries, and analyst audit mode', () => {
  test('SME_OWNER gets strictly FinSight-only tabs with zero BankPilot tab', () => {
    const tabs = getTabsForRole('SME_OWNER');
    expect(tabs.map((t) => t.id)).toEqual(['Overview', 'Invoices', 'Scenarios']);
    expect(tabs.some((t) => t.id === 'BankPilot')).toBe(false);
    expect(defaultTabForRole('SME_OWNER')).toBe('Overview');
    expect(resolveEffectiveTab('BankPilot', 'SME_OWNER')).toBe('Overview');
    expect(resolveEffectiveTab('Invoices', 'SME_OWNER')).toBe('Invoices');
    expect(resolveEffectiveTab('NonExistent', 'SME_OWNER')).toBe('Overview');
  });

  test('BANK_ANALYST gets BankPilot-first tab ordering followed by read-only SME audit tabs', () => {
    const tabs = getTabsForRole('BANK_ANALYST');
    expect(tabs.map((t) => t.id)).toEqual(['BankPilot', 'Overview', 'Invoices', 'Scenarios']);
    expect(defaultTabForRole('BANK_ANALYST')).toBe('BankPilot');
    expect(resolveEffectiveTab('BankPilot', 'BANK_ANALYST')).toBe('BankPilot');
    expect(resolveEffectiveTab('Scenarios', 'BANK_ANALYST')).toBe('Scenarios');
    expect(resolveEffectiveTab('NonExistent', 'BANK_ANALYST')).toBe('BankPilot');
  });

  test('canCreateSmeForUser and canWriteSmeForUser enforce strict read-only boundaries for analysts, demo users, synthetic SMEs, and archived SMEs', () => {
    const realOwner = { id: 10, email: 'owner@horizon.example', role: 'SME_OWNER' };
    const demoOwner = { id: 1, email: 'sme@finsight.local', role: 'SME_OWNER' };
    const realAnalyst = { id: 20, email: 'analyst@bank.example', role: 'BANK_ANALYST' };
    const demoAnalyst = { id: 2, email: 'analyst@bankpilot.local', role: 'BANK_ANALYST' };

    const realActiveSme = { id: 100, name: 'Horizon Bakery Co', isSynthetic: false, archivedAt: null };
    const archivedSme = { id: 101, name: 'Old Co', isSynthetic: false, archivedAt: '2026-01-10T00:00:00Z' };
    const syntheticSme = { id: 1, name: 'SYNTHETIC FS1-20261018-A', isSynthetic: true, archivedAt: null };

    expect(canCreateSmeForUser(realOwner)).toBe(true);
    expect(canCreateSmeForUser(demoOwner)).toBe(false);
    expect(canCreateSmeForUser(realAnalyst)).toBe(false);
    expect(canCreateSmeForUser(demoAnalyst)).toBe(false);
    expect(canCreateSmeForUser(null)).toBe(false);

    expect(canWriteSmeForUser(realOwner, realActiveSme)).toBe(true);
    expect(canWriteSmeForUser(realOwner, archivedSme)).toBe(false);
    expect(canWriteSmeForUser(realOwner, syntheticSme)).toBe(false);
    expect(canWriteSmeForUser(realOwner, null)).toBe(false);

    expect(canWriteSmeForUser(demoOwner, realActiveSme)).toBe(false);
    expect(canWriteSmeForUser(realAnalyst, realActiveSme)).toBe(false);
    expect(canWriteSmeForUser(demoAnalyst, realActiveSme)).toBe(false);
  });

  test('isAnalystAuditView identifies read-only FinSight inspection tabs for BANK_ANALYST only', () => {
    const analyst = { email: 'analyst@bank.example', role: 'BANK_ANALYST' };
    const owner = { email: 'owner@horizon.example', role: 'SME_OWNER' };

    expect(ANALYST_AUDIT_LABEL).toBe('Assigned SME Audit (Read-Only)');
    expect(isAnalystAuditView(analyst, 'BankPilot')).toBe(false);
    expect(isAnalystAuditView(analyst, 'Overview')).toBe(true);
    expect(isAnalystAuditView(analyst, 'Invoices')).toBe(true);
    expect(isAnalystAuditView(analyst, 'Scenarios')).toBe(true);

    expect(isAnalystAuditView(owner, 'Overview')).toBe(false);
    expect(isAnalystAuditView(owner, 'Invoices')).toBe(false);
    expect(isAnalystAuditView(owner, 'Scenarios')).toBe(false);
  });
});

describe('Mobile UI ergonomics, hook safety, and refresh regressions', () => {
  const readMobileFile = (relPath) =>
    fs.readFileSync(path.resolve(__dirname, relPath), 'utf8');

  test('InvoicesScreen invokes zero React hooks after its early if (!sme) return', () => {
    const source = readMobileFile('../src/screens/InvoicesScreen.js');
    const earlyReturnIdx = source.indexOf('if (!sme) {');
    const stylesIdx = source.indexOf('const styles = StyleSheet.create');
    expect(earlyReturnIdx).toBeGreaterThan(-1);
    expect(stylesIdx).toBeGreaterThan(earlyReturnIdx);

    const afterEarlyReturn = source.slice(earlyReturnIdx, stylesIdx);
    expect(afterEarlyReturn).not.toMatch(/\buse(State|Effect|Memo|Callback|Ref)\s*\(/);
  });

  test('InvoicesScreen modals use KeyboardAvoidingView, 44pt close targets, and 44pt void button', () => {
    const source = readMobileFile('../src/screens/InvoicesScreen.js');
    expect(source).toContain('KeyboardAvoidingView');
    expect(source).toMatch(/modalCloseBtn:\s*\{[\s\S]*?width:\s*44,[\s\S]*?height:\s*44/);
    expect(source).toMatch(/voidBtn:\s*\{[\s\S]*?minHeight:\s*44/);
    expect(source).toMatch(/modalChipRow:\s*\{[\s\S]*?flexWrap:\s*'wrap'/);
  });

  test('BankPilotScreen dossier modal uses KeyboardAvoidingView and portfolio scroll supports RefreshControl', () => {
    const source = readMobileFile('../src/screens/BankPilotScreen.js');
    expect(source).toContain('KeyboardAvoidingView');
    expect(source).toContain('RefreshControl');
  });

  test('CreateSmeModal currency chips and OpeningCashSheet error formatting meet UX standards', () => {
    const createSmeSource = readMobileFile('../src/components/CreateSmeModal.js');
    expect(createSmeSource).toMatch(/currencyChip:\s*\{[\s\S]*?minHeight:\s*44/);

    const openingSource = readMobileFile('../src/components/OpeningCashSheet.js');
    expect(openingSource).toContain('getFriendlyErrorMessage(err)');
  });

  test('App.js resets CreateSmeModal state on logout, passes refreshKey to screens, and gates BankPilot & CreateSme by role', () => {
    const appSource = readMobileFile('../App.js');
    expect(appSource).toContain('setCreateSmeVisible(false)');
    expect(appSource).toContain('getTabsForRole');
    expect(appSource).toContain('ANALYST_AUDIT_LABEL');
    expect(appSource).toContain('visible={createSmeVisible && isRealOwner}');
    expect(appSource).toContain("effectiveTab === 'BankPilot' && isBankAnalyst");
    expect(appSource).toContain('setManualRefreshKey((k) => k + 1)');
  });
});
