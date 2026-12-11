import React from 'react';
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, RADII, SHADOWS, SPACING, TYPOGRAPHY, tabularNums } from '../theme';
import GlassCard from '../components/GlassCard';
import Badge from '../components/Badge';

const HIGHLIGHTS = [
  {
    id: 'cm2',
    accent: 'emerald',
    badge: '-52.32%',
    badgeTone: 'emerald',
    icon: 'trending-up-outline',
    title: '30-Day CM2 ML Accuracy',
    subtitle: 'Invoice-aware ensemble reduces 30d cash forecast error by 52.32% over baseline.',
  },
  {
    id: 'conformal',
    accent: 'cobalt',
    badge: '80% / 95%',
    badgeTone: 'cobalt',
    icon: 'analytics-outline',
    title: 'Conformal Intervals & Scenarios',
    subtitle: 'Calibrated uncertainty bounds paired with deterministic baseline vs. what-if simulations.',
  },
  {
    id: 'bankpilot',
    accent: 'warning',
    badge: 'Human-Governed',
    badgeTone: 'warning',
    icon: 'shield-checkmark-outline',
    title: 'Governed BankPilot',
    subtitle: 'Audited cash-flow indicators and aging dossier with zero automated credit scores.',
  },
];

const ACCENT_ICON_MAP = {
  emerald: {
    bg: COLORS.emeraldSoft,
    border: COLORS.emeraldBorder,
    icon: COLORS.emerald,
  },
  cobalt: {
    bg: COLORS.cobaltSoft,
    border: COLORS.cobaltBorder,
    icon: COLORS.cobalt,
  },
  warning: {
    bg: COLORS.warningSoft,
    border: COLORS.warningBorder,
    icon: COLORS.warning,
  },
};

export function WelcomeScreen({
  onSignIn,
  onCreateAccount,
  onTryDemo,
  demoLoading = false,
  demoError = null,
}) {
  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heroHeader}>
          <Badge label="FinSight + BankPilot" tone="cobalt" />
          <Text style={styles.heroTitle}>
            Deterministic cash clarity, calibrated to the cent.
          </Text>
          <Text style={styles.heroSubtitle}>
            Explicit opening-balance roll-forwards, invoice-aware ML horizons, and governed analyst dossiers.
          </Text>
        </View>

        <View style={styles.cardsStack}>
          {HIGHLIGHTS.map((item) => {
            const iconStyle = ACCENT_ICON_MAP[item.accent] || ACCENT_ICON_MAP.cobalt;
            return (
              <GlassCard key={item.id} tone="default" padding={16}>
                <View style={styles.highlightRow}>
                  <View
                    style={[
                      styles.iconBox,
                      {
                        backgroundColor: iconStyle.bg,
                        borderColor: iconStyle.border,
                      },
                    ]}
                  >
                    <Ionicons name={item.icon} size={18} color={iconStyle.icon} />
                  </View>
                  <View style={styles.highlightLeft}>
                    <View style={styles.highlightTop}>
                      <Text style={styles.highlightTitle}>{item.title}</Text>
                      <Badge
                        label={item.badge}
                        tone={item.badgeTone}
                        style={styles.metricBadge}
                      />
                    </View>
                    <Text style={styles.highlightSubtitle}>{item.subtitle}</Text>
                  </View>
                </View>
              </GlassCard>
            );
          })}
        </View>

        {demoError ? (
          <GlassCard tone="danger" padding={12}>
            <Text style={styles.errorText}>{demoError}</Text>
          </GlassCard>
        ) : null}

        <View style={styles.ctaGroup}>
          <TouchableOpacity
            style={styles.primaryCta}
            onPress={onSignIn}
            activeOpacity={0.85}
            disabled={demoLoading}
            accessibilityRole="button"
          >
            <Text style={styles.primaryCtaText}>Sign In</Text>
            <Ionicons name="arrow-forward" size={18} color={COLORS.white} />
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.secondaryCta}
            onPress={onCreateAccount}
            activeOpacity={0.82}
            disabled={demoLoading}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryCtaText}>Create Account</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.demoCta}
            onPress={onTryDemo}
            activeOpacity={0.82}
            disabled={demoLoading}
            accessibilityRole="button"
          >
            {demoLoading ? (
              <ActivityIndicator size="small" color={COLORS.cobalt} />
            ) : (
              <>
                <Ionicons name="flash-outline" size={17} color={COLORS.cobalt} />
                <Text style={styles.demoCtaText}>Try Demo (SME Owner)</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    flexGrow: 1,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.xl,
    paddingBottom: SPACING.xxl,
    justifyContent: 'space-between',
    gap: SPACING.xl,
  },
  heroHeader: {
    gap: SPACING.md,
    paddingTop: SPACING.sm,
  },
  heroTitle: {
    fontSize: 28,
    lineHeight: 34,
    fontWeight: '700',
    letterSpacing: -0.6,
    color: COLORS.textPrimary,
  },
  heroSubtitle: {
    ...TYPOGRAPHY.body,
    color: COLORS.textMuted,
  },
  cardsStack: {
    gap: SPACING.md,
  },
  highlightRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: SPACING.md,
  },
  iconBox: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  highlightLeft: {
    flex: 1,
    gap: 5,
  },
  highlightTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  highlightTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  highlightSubtitle: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.textSecondary,
  },
  metricBadge: {
    ...tabularNums,
  },
  errorText: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.danger,
  },
  ctaGroup: {
    gap: SPACING.md,
    marginTop: SPACING.xs,
  },
  primaryCta: {
    minHeight: 52,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.cobalt,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    ...SHADOWS.subtle,
  },
  primaryCtaText: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.white,
  },
  secondaryCta: {
    minHeight: 50,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    alignItems: 'center',
    justifyContent: 'center',
    ...SHADOWS.subtle,
  },
  secondaryCtaText: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  demoCta: {
    minHeight: 50,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.cobaltSoft,
    borderWidth: 1,
    borderColor: COLORS.cobaltBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  demoCtaText: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.cobalt,
  },
});

export default WelcomeScreen;
