import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import {
  clearAuthToken,
  demoLogin,
  getCurrentUser,
  getFriendlyErrorMessage,
  hydrateApiConfig,
  listSmes,
  logoutUser,
  setAuthToken,
  setOnUnauthorized,
  updateOpeningBalance,
} from './src/api/mobileApi';
import {
  formatMoneyDisplay,
  getFs1PresetForSme,
  isSyntheticSme,
  validateOpeningParams,
} from './src/utils/money';
import {
  ANALYST_AUDIT_LABEL,
  canCreateSmeForUser,
  canWriteSmeForUser,
  defaultTabForRole,
  getTabsForRole,
  isAnalystAuditView,
  resolveEffectiveTab,
} from './src/utils/navigation';
import { COLORS, RADII, SHADOWS, SPACING, TYPOGRAPHY, monoFont, tabularNums } from './src/theme';
import Badge from './src/components/Badge';
import GlassCard from './src/components/GlassCard';
import OpeningCashSheet from './src/components/OpeningCashSheet';
import CreateSmeModal from './src/components/CreateSmeModal';
import WelcomeScreen from './src/screens/WelcomeScreen';
import AuthScreen from './src/screens/AuthScreen';
import OverviewScreen from './src/screens/OverviewScreen';
import InvoicesScreen from './src/screens/InvoicesScreen';
import ScenariosScreen from './src/screens/ScenariosScreen';
import BankPilotScreen from './src/screens/BankPilotScreen';

export default function App() {
  const [bootstrapping, setBootstrapping] = useState(true);
  const [user, setUser] = useState(null);
  const [unauthView, setUnauthView] = useState('welcome'); // 'welcome' | 'auth'
  const [authMode, setAuthMode] = useState('signin'); // 'signin' | 'register'
  const [sessionNotice, setSessionNotice] = useState(null);
  const [demoLoading, setDemoLoading] = useState(false);
  const [demoError, setDemoError] = useState(null);

  const [smes, setSmes] = useState([]);
  const [smesLoading, setSmesLoading] = useState(false);
  const [smesError, setSmesError] = useState(null);
  const [selectedSmeId, setSelectedSmeId] = useState(null);
  const [paramsBySme, setParamsBySme] = useState({});

  const [activeTab, setActiveTab] = useState('Overview');
  const [openingSheetVisible, setOpeningSheetVisible] = useState(false);
  const [smePickerVisible, setSmePickerVisible] = useState(false);
  const [createSmeVisible, setCreateSmeVisible] = useState(false);
  const [dataRefreshKey, setDataRefreshKey] = useState(0);
  const [manualRefreshKey, setManualRefreshKey] = useState(0);
  const [actionNotice, setActionNotice] = useState(null);

  const resetSessionState = useCallback((notice = null) => {
    setUser(null);
    setSmes([]);
    setSmesError(null);
    setSelectedSmeId(null);
    setParamsBySme({});
    setActiveTab('Overview');
    setSessionNotice(notice);
    setOpeningSheetVisible(false);
    setSmePickerVisible(false);
    setCreateSmeVisible(false);
    setDataRefreshKey(0);
    setManualRefreshKey(0);
    setActionNotice(null);
  }, []);

  const loadSmes = useCallback(async () => {
    setSmesLoading(true);
    setSmesError(null);
    try {
      const result = await listSmes();
      const list = Array.isArray(result) ? result : [];
      setSmes(list);
      setSelectedSmeId((prevId) => {
        if (prevId && list.some((item) => item.id === prevId)) {
          return prevId;
        }
        return list.length > 0 ? list[0].id : null;
      });
    } catch (err) {
      setSmesError(getFriendlyErrorMessage(err));
    } finally {
      setSmesLoading(false);
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized((reason) => {
      resetSessionState(
        reason === 'session_expired' ? 'Your session has expired. Please sign in again.' : null,
      );
      setAuthMode('signin');
      setUnauthView('auth');
    });
    return () => setOnUnauthorized(null);
  }, [resetSessionState]);

  useEffect(() => {
    let active = true;
    async function bootstrap() {
      try {
        const config = await hydrateApiConfig();
        if (!active) return;
        if (config?.token) {
          try {
            const me = await getCurrentUser();
            if (!active) return;
            const profile = me?.user || me;
            if (profile?.id || profile?.email) {
              setUser(profile);
              setActiveTab(defaultTabForRole(profile.role));
              await loadSmes();
            } else {
              await clearAuthToken();
            }
          } catch {
            if (!active) return;
            await clearAuthToken();
            resetSessionState();
          }
        }
      } finally {
        if (active) {
          setBootstrapping(false);
        }
      }
    }
    bootstrap();
    return () => {
      active = false;
    };
  }, [loadSmes, resetSessionState]);

  const handleAuthenticated = useCallback(
    async (authResponse) => {
      const profile = authResponse?.user || authResponse;
      if (!profile) return;
      setDemoError(null);
      setSessionNotice(null);
      setUser(profile);
      setActiveTab(defaultTabForRole(profile.role));
      await loadSmes();
    },
    [loadSmes],
  );

  const handleTryDemo = useCallback(async () => {
    setDemoError(null);
    setDemoLoading(true);
    try {
      const authResponse = await demoLogin('SME_OWNER');
      if (authResponse?.token) {
        await setAuthToken(authResponse.token);
      }
      await handleAuthenticated(authResponse);
    } catch (err) {
      setDemoError(getFriendlyErrorMessage(err));
    } finally {
      setDemoLoading(false);
    }
  }, [handleAuthenticated]);

  const handleSignOut = useCallback(async () => {
    try {
      await logoutUser();
    } catch {
      // Clear local session regardless of network reachability.
    } finally {
      await clearAuthToken();
      resetSessionState();
      setUnauthView('welcome');
    }
  }, [resetSessionState]);

  const handleRefreshAll = useCallback(() => {
    setActionNotice(null);
    loadSmes();
    setManualRefreshKey((k) => k + 1);
  }, [loadSmes]);

  const selectedSme = useMemo(
    () => smes.find((item) => item.id === selectedSmeId) || smes[0] || null,
    [smes, selectedSmeId],
  );

  const fs1Preset = useMemo(() => getFs1PresetForSme(selectedSme), [selectedSme]);

  const committedParams = useMemo(() => {
    if (!selectedSme) return null;
    return paramsBySme[selectedSme.id] || null;
  }, [paramsBySme, selectedSme]);

  const isBankAnalyst = user?.role === 'BANK_ANALYST';
  const isRealOwner = canCreateSmeForUser(user);
  const canWriteSme = canWriteSmeForUser(user, selectedSme);

  const handleApplyOpeningParams = useCallback(
    async (normalized, { persistOpening = false } = {}) => {
      if (!selectedSme) return;
      let persisted = false;
      if (persistOpening && canWriteSme && !isSyntheticSme(selectedSme)) {
        const updated = await updateOpeningBalance(selectedSme.id, {
          openingDate: normalized.openingDate,
          openingAmount: normalized.openingAmount,
          currency: selectedSme.currency,
          note: 'Updated from mobile opening cash sheet',
        });
        setSmes((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
        persisted = true;
      }
      setParamsBySme((prev) => ({
        ...prev,
        [selectedSme.id]: normalized,
      }));
      setOpeningSheetVisible(false);
      setActionNotice(
        persisted
          ? 'Opening cash balance saved and applied.'
          : 'Opening cash window applied.',
      );
      setDataRefreshKey((k) => k + 1);
    },
    [selectedSme, canWriteSme],
  );

  const handleClearOpeningParams = useCallback(() => {
    if (selectedSme) {
      setParamsBySme((prev) => {
        if (!prev[selectedSme.id]) return prev;
        const next = { ...prev };
        delete next[selectedSme.id];
        return next;
      });
    }
    setOpeningSheetVisible(false);
  }, [selectedSme]);

  const handleApplyFs1Preset = useCallback(() => {
    if (!selectedSme || !fs1Preset) return;
    const check = validateOpeningParams({
      openingDate: fs1Preset.openingDate,
      openingAmount: fs1Preset.openingAmount,
      currency: selectedSme.currency || fs1Preset.currency,
      endDate: fs1Preset.endDate,
    });
    if (check.valid) {
      setParamsBySme((prev) => ({
        ...prev,
        [selectedSme.id]: check.normalized,
      }));
    }
  }, [selectedSme, fs1Preset]);

  const visibleTabs = useMemo(() => getTabsForRole(user?.role), [user?.role]);
  const effectiveTab = resolveEffectiveTab(activeTab, user?.role);
  const isFinSightTab =
    effectiveTab === 'Overview' || effectiveTab === 'Invoices' || effectiveTab === 'Scenarios';
  const analystAuditActive = isAnalystAuditView(user, effectiveTab);
  const syntheticSelected = isSyntheticSme(selectedSme);
  const roleLabel = isBankAnalyst ? 'BankPilot Analyst' : 'SME Owner';
  const roleTone = isBankAnalyst ? 'emerald' : 'cobalt';
  const combinedRefreshKey = dataRefreshKey + manualRefreshKey;

  const renderContent = () => {
    if (bootstrapping) {
      return (
        <View style={styles.bootstrapWrap}>
          <ActivityIndicator size="large" color={COLORS.cobalt} />
          <Text style={TYPOGRAPHY.caption}>Restoring FinSight session…</Text>
        </View>
      );
    }

    if (!user) {
      if (unauthView === 'auth') {
        return (
          <AuthScreen
            initialMode={authMode}
            sessionNotice={sessionNotice}
            onAuthenticated={handleAuthenticated}
            onBack={() => {
              setDemoError(null);
              setSessionNotice(null);
              setUnauthView('welcome');
            }}
          />
        );
      }

      return (
        <WelcomeScreen
          onSignIn={() => {
            setDemoError(null);
            setSessionNotice(null);
            setAuthMode('signin');
            setUnauthView('auth');
          }}
          onCreateAccount={() => {
            setDemoError(null);
            setSessionNotice(null);
            setAuthMode('register');
            setUnauthView('auth');
          }}
          onTryDemo={handleTryDemo}
          demoLoading={demoLoading}
          demoError={demoError}
        />
      );
    }

    return (
      <View style={styles.shell}>
        {/* Crisp White Top Header Bar */}
        <View style={styles.topHeader}>
          <View style={styles.roleStrip}>
            <Badge label={roleLabel} tone={roleTone} />
            {analystAuditActive ? (
              <Badge label={ANALYST_AUDIT_LABEL} tone="cobalt" style={styles.auditBadge} />
            ) : null}
          </View>

          <View style={styles.topBar}>
            <TouchableOpacity
              style={styles.smePill}
              onPress={() => setSmePickerVisible(true)}
              activeOpacity={0.82}
              accessibilityRole="button"
              accessibilityLabel="Select SME workspace"
            >
              <View style={styles.smePillTextWrap}>
                <Text style={styles.smePillName} numberOfLines={1}>
                  {selectedSme
                    ? selectedSme.name
                    : smesLoading
                      ? 'Loading SMEs…'
                      : isRealOwner
                        ? 'No SME created yet'
                        : 'No SMEs assigned'}
                </Text>
                <Text style={styles.smePillMeta} numberOfLines={1}>
                  {selectedSme
                    ? `${selectedSme.currency} · ${analystAuditActive ? 'Read-only audit' : 'Tap to switch'}`
                    : smesLoading
                      ? 'Checking authorized access…'
                      : isRealOwner
                        ? 'Tap to create your first SME'
                        : 'Ask an admin to assign SME access'}
                </Text>
              </View>
              <Ionicons name="chevron-down" size={16} color={COLORS.textMuted} />
            </TouchableOpacity>

            <View style={styles.topActions}>
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={handleRefreshAll}
                accessibilityRole="button"
                accessibilityLabel="Refresh SMEs"
              >
                <Ionicons
                  name="refresh-outline"
                  size={19}
                  color={smesLoading ? COLORS.cobalt : COLORS.textSecondary}
                />
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.iconBtn}
                onPress={handleSignOut}
                accessibilityRole="button"
                accessibilityLabel="Sign Out"
              >
                <Ionicons name="log-out-outline" size={19} color={COLORS.textSecondary} />
              </TouchableOpacity>
            </View>
          </View>

          {actionNotice ? (
            <View style={styles.noticeStripWrap}>
              <View style={styles.successBanner}>
                <Ionicons name="checkmark-circle-outline" size={16} color={COLORS.positive} />
                <Text style={styles.successBannerText} numberOfLines={2}>
                  {actionNotice}
                </Text>
                <TouchableOpacity
                  style={styles.dismissNoticeBtn}
                  onPress={() => setActionNotice(null)}
                  accessibilityRole="button"
                  accessibilityLabel="Dismiss notice"
                >
                  <Ionicons name="close" size={16} color={COLORS.positive} />
                </TouchableOpacity>
              </View>
            </View>
          ) : null}

          {/* Calmer Provenance & Opening-Cash Context Strip */}
          {isFinSightTab && (syntheticSelected || selectedSme) ? (
            <View style={styles.contextStripWrap}>
              {syntheticSelected ? (
                <GlassCard tone="amber" padding={9} style={styles.syntheticBanner}>
                  <View style={styles.syntheticRow}>
                    <Badge label="SYNTHETIC" tone="amber" />
                    <Text style={styles.syntheticText} numberOfLines={2}>
                      Synthetic exercise data — not live bank or ledger records.
                    </Text>
                  </View>
                </GlassCard>
              ) : null}

              <TouchableOpacity
                style={[
                  styles.openingStrip,
                  !committedParams && styles.openingStripUnset,
                ]}
                onPress={() => setOpeningSheetVisible(true)}
                activeOpacity={0.82}
                accessibilityRole="button"
              >
                <View style={styles.openingStripLeft}>
                  <Ionicons
                    name={committedParams ? 'wallet-outline' : 'alert-circle-outline'}
                    size={16}
                    color={committedParams ? COLORS.cobalt : COLORS.warning}
                  />
                  {committedParams ? (
                    <Text style={styles.openingStripText} numberOfLines={1}>
                      {formatMoneyDisplay(committedParams.openingAmount, committedParams.currency)}
                      {'  ·  '}
                      {committedParams.openingDate} → {committedParams.endDate}
                    </Text>
                  ) : (
                    <Text style={styles.openingStripPrompt} numberOfLines={1}>
                      Opening cash required — tap to set explicit balance
                    </Text>
                  )}
                </View>
                <Badge
                  label={committedParams ? 'Edit' : 'Set'}
                  tone={committedParams ? 'cobalt' : 'amber'}
                />
              </TouchableOpacity>
            </View>
          ) : null}
        </View>

        {/* Active Screen */}
        <View style={styles.screenArea}>
          {effectiveTab === 'Overview' && (
            <OverviewScreen
              key={`ov-${selectedSme?.id || 'none'}`}
              user={user}
              sme={selectedSme}
              params={committedParams}
              refreshKey={combinedRefreshKey}
              smesLoading={smesLoading}
              smesError={smesError}
              onRefreshSmes={handleRefreshAll}
              canCreateSme={isRealOwner}
              onOpenCreateSme={() => setCreateSmeVisible(true)}
              onOpenOpeningSheet={() => setOpeningSheetVisible(true)}
              onApplyFs1Preset={fs1Preset ? handleApplyFs1Preset : null}
              fs1Preset={fs1Preset}
            />
          )}
          {effectiveTab === 'Invoices' && (
            <InvoicesScreen
              sme={selectedSme}
              params={committedParams}
              canWrite={canWriteSme}
              isAnalystReadOnly={isBankAnalyst}
              canCreateSme={isRealOwner}
              onOpenCreateSme={() => setCreateSmeVisible(true)}
              refreshKey={manualRefreshKey}
              onDataChanged={() => setDataRefreshKey((k) => k + 1)}
            />
          )}
          {effectiveTab === 'Scenarios' && (
            <ScenariosScreen
              user={user}
              sme={selectedSme}
              params={committedParams}
              refreshKey={combinedRefreshKey}
              canCreateSme={isRealOwner}
              onOpenCreateSme={() => setCreateSmeVisible(true)}
              onOpenOpeningSheet={() => setOpeningSheetVisible(true)}
            />
          )}
          {effectiveTab === 'BankPilot' && isBankAnalyst && (
            <BankPilotScreen
              smes={smes}
              smesLoading={smesLoading}
              smesError={smesError}
              onRefreshSmes={handleRefreshAll}
            />
          )}
        </View>

        {/* Crisp White Bottom Role-Scoped Tab Bar */}
        <View style={styles.tabBar}>
          {visibleTabs.map((tab) => {
            const active = effectiveTab === tab.id;
            const isBankPilot = tab.id === 'BankPilot';
            const activeColor = isBankPilot ? COLORS.emerald : COLORS.cobalt;
            const activeBg = isBankPilot ? COLORS.emeraldSoft : COLORS.cobaltSoft;
            return (
              <TouchableOpacity
                key={tab.id}
                style={[
                  styles.tabItem,
                  active && { backgroundColor: activeBg },
                ]}
                onPress={() => setActiveTab(tab.id)}
                activeOpacity={0.8}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
              >
                <Ionicons
                  name={active ? tab.activeIcon : tab.icon}
                  size={20}
                  color={active ? activeColor : COLORS.textMuted}
                />
                <Text
                  style={[
                    styles.tabLabel,
                    active && { color: activeColor, fontWeight: '700' },
                  ]}
                >
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Opening Cash Bottom Sheet */}
        <OpeningCashSheet
          visible={openingSheetVisible}
          sme={selectedSme}
          canPersist={canWriteSme}
          initialParams={committedParams}
          onApply={handleApplyOpeningParams}
          onClear={handleClearOpeningParams}
          onClose={() => setOpeningSheetVisible(false)}
        />

        {/* Create SME Modal */}
        <CreateSmeModal
          visible={createSmeVisible && isRealOwner}
          onClose={() => setCreateSmeVisible(false)}
          onCreated={(created) => {
            setSmes((prev) =>
              prev.some((item) => item.id === created.id)
                ? prev.map((item) => (item.id === created.id ? created : item))
                : [...prev, created],
            );
            setSelectedSmeId(created.id);
            setCreateSmeVisible(false);
            setActionNotice(`Workspace "${created.name}" created.`);
            setDataRefreshKey((k) => k + 1);
          }}
        />

        {/* SME Picker Modal */}
        <Modal
          visible={smePickerVisible}
          transparent
          animationType="fade"
          onRequestClose={() => setSmePickerVisible(false)}
        >
          <View style={styles.pickerOverlay}>
            <Pressable
              style={styles.pickerBackdrop}
              onPress={() => setSmePickerVisible(false)}
            />
            <View style={styles.pickerCard}>
              <View style={styles.pickerHeader}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={TYPOGRAPHY.h2}>Select SME</Text>
                  {isBankAnalyst ? (
                    <Text style={TYPOGRAPHY.caption}>{ANALYST_AUDIT_LABEL}</Text>
                  ) : null}
                </View>
                <View style={styles.topActions}>
                  {isRealOwner && (
                    <TouchableOpacity
                      style={[styles.iconBtn, { width: 'auto', paddingHorizontal: 12 }]}
                      onPress={() => {
                        setSmePickerVisible(false);
                        setCreateSmeVisible(true);
                      }}
                      accessibilityRole="button"
                    >
                      <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.cobalt }}>
                        + New SME
                      </Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    style={styles.iconBtn}
                    onPress={() => setSmePickerVisible(false)}
                    accessibilityRole="button"
                    accessibilityLabel="Close SME selector"
                  >
                    <Ionicons name="close" size={20} color={COLORS.textSecondary} />
                  </TouchableOpacity>
                </View>
              </View>

              {smesError ? (
                <GlassCard tone="rose" padding={12} style={styles.pickerError}>
                  <Text style={styles.pickerErrorText}>{smesError}</Text>
                </GlassCard>
              ) : null}

              <ScrollView
                style={styles.pickerList}
                showsVerticalScrollIndicator={false}
              >
                {smes.length === 0 ? (
                  <View style={styles.pickerEmpty}>
                    <Text style={TYPOGRAPHY.body}>
                      {smesLoading
                        ? 'Loading SMEs…'
                        : isRealOwner
                          ? 'No SME workspaces yet. Create your first SME to start tracking cash flow.'
                          : isBankAnalyst
                            ? 'No assigned SMEs available for read-only audit.'
                            : 'No SMEs available.'}
                    </Text>
                    {!smesLoading && isRealOwner ? (
                      <TouchableOpacity
                        style={styles.pickerCreateBtn}
                        onPress={() => {
                          setSmePickerVisible(false);
                          setCreateSmeVisible(true);
                        }}
                        accessibilityRole="button"
                      >
                        <Text style={styles.pickerCreateBtnText}>+ Create Your First SME</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                ) : (
                  smes.map((item) => {
                    const isSelected = selectedSme?.id === item.id;
                    const itemSynthetic = isSyntheticSme(item);
                    return (
                      <TouchableOpacity
                        key={item.id}
                        style={[
                          styles.pickerItem,
                          isSelected && styles.pickerItemSelected,
                        ]}
                        onPress={() => {
                          setSelectedSmeId(item.id);
                          setSmePickerVisible(false);
                        }}
                        activeOpacity={0.82}
                        accessibilityRole="button"
                      >
                        <View style={styles.pickerItemInfo}>
                          <Text style={styles.pickerItemName}>{item.name}</Text>
                          <View style={styles.pickerBadges}>
                            <Badge label={item.currency} tone="cobalt" />
                            {itemSynthetic ? (
                              <Badge label="SYNTHETIC" tone="amber" />
                            ) : null}
                          </View>
                        </View>
                        {isSelected ? (
                          <Ionicons
                            name="checkmark-circle"
                            size={22}
                            color={COLORS.cobalt}
                          />
                        ) : null}
                      </TouchableOpacity>
                    );
                  })
                )}
              </ScrollView>
            </View>
          </View>
        </Modal>
      </View>
    );
  };

  return (
    <SafeAreaProvider>
      <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
        <StatusBar style="dark" />
        {renderContent()}
      </SafeAreaView>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.surface,
  },
  bootstrapWrap: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: SPACING.md,
    backgroundColor: COLORS.bg,
  },
  shell: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  topHeader: {
    backgroundColor: COLORS.surface,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  roleStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    gap: 6,
  },
  auditBadge: {
    flexShrink: 1,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: 6,
    paddingBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  noticeStripWrap: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  successBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    backgroundColor: COLORS.positiveSoft,
    borderWidth: 1,
    borderColor: COLORS.positiveBorder,
    borderRadius: RADII.md,
    paddingLeft: SPACING.md,
    paddingRight: 4,
    minHeight: 40,
  },
  successBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.positive,
    paddingVertical: 6,
  },
  dismissNoticeBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  smePill: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 6,
    gap: SPACING.sm,
  },
  smePillTextWrap: {
    flex: 1,
    gap: 1,
  },
  smePillName: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  smePillMeta: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  topActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  roleBadge: {
    maxWidth: 118,
  },
  iconBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.md,
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  contextStripWrap: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  syntheticBanner: {
    borderRadius: RADII.md,
  },
  syntheticRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  syntheticText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: COLORS.warningInk,
  },
  openingStrip: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surfaceMuted,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADII.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 6,
    gap: SPACING.sm,
  },
  openingStripUnset: {
    borderColor: COLORS.warningBorder,
    backgroundColor: COLORS.warningSoft,
  },
  openingStripLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  openingStripText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    fontFamily: monoFont,
    color: COLORS.textPrimary,
    ...tabularNums,
  },
  openingStripPrompt: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.warning,
  },
  screenArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  tabBar: {
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.sm,
    paddingTop: 6,
    paddingBottom: 6,
    gap: 6,
    ...SHADOWS.tabBar,
  },
  tabItem: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADII.md,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 3,
  },
  tabLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  pickerOverlay: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
  },
  pickerBackdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.backdrop,
  },
  pickerCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADII.card,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    maxHeight: '72%',
    gap: SPACING.md,
    ...SHADOWS.card,
  },
  pickerHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  pickerError: {
    borderRadius: RADII.md,
  },
  pickerErrorText: {
    fontSize: 12,
    color: COLORS.danger,
  },
  pickerList: {
    flexGrow: 0,
  },
  pickerEmpty: {
    gap: SPACING.md,
    paddingVertical: SPACING.xs,
  },
  pickerCreateBtn: {
    minHeight: 44,
    borderRadius: RADII.md,
    backgroundColor: COLORS.cobalt,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.lg,
  },
  pickerCreateBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.white,
  },
  pickerItem: {
    minHeight: 58,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: SPACING.sm,
    borderRadius: RADII.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    marginBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  pickerItemSelected: {
    borderColor: COLORS.cobaltBorder,
    backgroundColor: COLORS.cobaltSoft,
  },
  pickerItemInfo: {
    flex: 1,
    gap: 6,
  },
  pickerItemName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.textPrimary,
  },
  pickerBadges: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
});
