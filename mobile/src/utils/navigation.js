import { isDemoUser } from './forecastLimits';
import { isSyntheticSme } from './money';

export const ANALYST_AUDIT_LABEL = 'Assigned SME Audit (Read-Only)';

const FINSIGHT_TABS = [
  { id: 'Overview', label: 'Overview', icon: 'pulse-outline', activeIcon: 'pulse' },
  { id: 'Invoices', label: 'Invoices', icon: 'receipt-outline', activeIcon: 'receipt' },
  { id: 'Scenarios', label: 'Scenarios', icon: 'git-branch-outline', activeIcon: 'git-branch' },
];

const BANKPILOT_TAB = {
  id: 'BankPilot',
  label: 'BankPilot',
  icon: 'shield-checkmark-outline',
  activeIcon: 'shield-checkmark',
};

/**
 * Role-scoped bottom navigation tabs:
 * - BANK_ANALYST: BankPilot-first workspace followed by read-only SME audit tabs.
 * - SME_OWNER (and any non-analyst role): strictly FinSight-only, zero BankPilot UI.
 */
export function getTabsForRole(role) {
  if (role === 'BANK_ANALYST') {
    return [BANKPILOT_TAB, ...FINSIGHT_TABS];
  }
  return [...FINSIGHT_TABS];
}

export function defaultTabForRole(role) {
  return role === 'BANK_ANALYST' ? 'BankPilot' : 'Overview';
}

export function resolveEffectiveTab(activeTab, role) {
  const allowed = getTabsForRole(role);
  if (allowed.some((tab) => tab.id === activeTab)) {
    return activeTab;
  }
  return defaultTabForRole(role);
}

export function canCreateSmeForUser(user) {
  return Boolean(user?.role === 'SME_OWNER' && !isDemoUser(user));
}

export function canWriteSmeForUser(user, sme) {
  return Boolean(
    canCreateSmeForUser(user) &&
      sme &&
      !isSyntheticSme(sme) &&
      !sme.archivedAt,
  );
}

export function isAnalystAuditView(user, activeTab) {
  return Boolean(user?.role === 'BANK_ANALYST' && activeTab !== 'BankPilot');
}
