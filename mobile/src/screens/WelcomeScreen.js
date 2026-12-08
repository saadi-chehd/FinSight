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
import { COLORS, RADII, SPACING, TYPOGRAPHY, tabularNums } from '../theme';
import GlassCard from '../components/GlassCard';
import Badge from '../components/Badge';

const HIGHLIGHTS = [
  {
    id: 'cm2',
    tone: 'mint',
    badge: '-52.32%',
    badgeTone: 'mint',
    icon: 'trending-up-outline',
    title: '30-Day CM2 ML Accuracy',
    subtitle: 'Invoice-aware ensemble reduces 30d cash forecast error by 52.32% over baseline.',
  },
  {
    id: 'conformal',
    tone: 'indigo',
    badge: '80% / 95%',
    badgeTone: 'indigo',
    icon: 'analytics-outline',
    title: 'Conformal Intervals & Scenarios',
    subtitle: 'Calibrated uncertainty bounds paired with deterministic baseline vs. what-if simulations.',
  },
  {
    id: 'bankpilot',
    tone: 'amber',
    badge: 'Human-Governed',
    badgeTone: 'amber',
    icon: 'shield-checkmark-outline',
    title: 'Governed BankPilot',
    subtitle: 'Audited cash-flow indicators and aging dossier with zero automated credit scores.',
  },
];

export function WelcomeScreen({
  onSignIn,
  onCreateAccount,
  onTryDemo,
  demoLoading = false,
  demoError = null,
}) {
  return (
    <View style={styles.root}>
      <View style={styles.glowMint} pointerEvents="none" />
      <View style={styles.glowIndigo} pointerEvents="none" />

      <ScrollView
        contentContainerStyle={styles.content}
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.heroHeader}>
          <Badge label="FinSight + BankPilot" tone="mint" />
          <Text style={styles.heroTitle}>
            Deterministic cash clarity, calibrated to the cent.
          </Text>
          <Text style={styles.heroSubtitle}>
            Explicit opening-balance roll-forwards, invoice-aware ML horizons, and governed analyst dossiers.
          </Text>
        </View>

        <View style={styles.cardsStack}>
          {HIGHLIGHTS.map((item) => (
            <GlassCard key={item.id} tone={item.tone} padding={16}>
              <View style={styles.highlightRow}>
                <View style={styles.highlightLeft}>
                  <View style={styles.highlightTop}>
                    <Ionicons
                      name={item.icon}
                      size={16}
                      color={
                        item.tone === 'mint'
                          ? COLORS.mint
                          : item.tone === 'indigo'
                            ? COLORS.violetLight
                            : COLORS.amberLight
                      }
                    />
                    <Text style={styles.highlightTitle}>{item.title}</Text>
                  </View>
                  <Text style={styles.highlightSubtitle}>{item.subtitle}</Text>
                </View>
                <Badge
                  label={item.badge}
                  tone={item.badgeTone}
                  style={styles.metricBadge}
                />
              </View>
            </GlassCard>
          ))}
        </View>

        {demoError ? (
          <GlassCard tone="rose" padding={12}>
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
            <Ionicons name="arrow-forward" size={18} color="#042F2E" />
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
              <ActivityIndicator size="small" color={COLORS.violetLight} />
            ) : (
              <>
                <Ionicons name="flash-outline" size={17} color={COLORS.violetLight} />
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
  glowMint: {
    position: 'absolute',
    top: -80,
    left: -60,
    width: 240,
    height: 240,
    borderRadius: 120,
    backgroundColor: 'rgba(45, 212, 191, 0.08)',
  },
  glowIndigo: {
    position: 'absolute',
    top: 120,
    right: -90,
    width: 260,
    height: 260,
    borderRadius: 130,
    backgroundColor: 'rgba(99, 102, 241, 0.09)',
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
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  highlightLeft: {
    flex: 1,
    gap: 6,
  },
  highlightTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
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
    color: COLORS.roseLight,
  },
  ctaGroup: {
    gap: SPACING.md,
    marginTop: SPACING.xs,
  },
  primaryCta: {
    minHeight: 52,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.mint,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryCtaText: {
    fontSize: 16,
    fontWeight: '700',
    color: '#042F2E',
  },
  secondaryCta: {
    minHeight: 50,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.glassStrong,
    borderWidth: 1,
    borderColor: COLORS.glassBorderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  secondaryCtaText: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  demoCta: {
    minHeight: 50,
    borderRadius: RADII.lg,
    backgroundColor: COLORS.indigoSoft,
    borderWidth: 1,
    borderColor: COLORS.indigoBorder,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  demoCtaText: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.violetLight,
  },
});

export default WelcomeScreen;
