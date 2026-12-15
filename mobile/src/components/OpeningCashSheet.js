import React, { useEffect, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getFriendlyErrorMessage } from '../api/mobileApi';
import { COLORS, RADII, SHADOWS, SPACING, TYPOGRAPHY, monoFont, tabularNums } from '../theme';
import { getFs1PresetForSme, isSyntheticSme, validateOpeningParams } from '../utils/money';
import Badge from './Badge';
import GlassCard from './GlassCard';

export function OpeningCashSheet({
  visible,
  sme,
  canPersist = false,
  initialParams,
  onApply,
  onClear,
  onClose,
}) {
  const [openingDate, setOpeningDate] = useState('');
  const [openingAmount, setOpeningAmount] = useState('');
  const [endDate, setEndDate] = useState('');
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [saving, setSaving] = useState(false);

  const smeCurrency = sme?.currency || initialParams?.currency || 'USD';
  const fs1Preset = getFs1PresetForSme(sme);
  const synthetic = isSyntheticSme(sme);

  useEffect(() => {
    if (!visible) return;
    if (initialParams) {
      setOpeningDate(initialParams.openingDate || '');
      setOpeningAmount(initialParams.openingAmount || '');
      setEndDate(initialParams.endDate || '');
    } else if (sme?.openingCashDate && sme?.openingCashAmount) {
      setOpeningDate(sme.openingCashDate);
      setOpeningAmount(sme.openingCashAmount);
      setEndDate('');
    } else {
      // Never silently default openingAmount to 0.00
      setOpeningDate('');
      setOpeningAmount('');
      setEndDate('');
    }
    setErrors({});
    setSubmitError(null);
  }, [visible, initialParams, sme?.id, sme?.openingCashDate, sme?.openingCashAmount]);

  const clearFieldError = (field) => {
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const handleApply = async (persistOpening = false) => {
    setSubmitError(null);
    const check = validateOpeningParams({
      openingDate: openingDate.trim(),
      openingAmount: openingAmount.trim(),
      currency: smeCurrency,
      endDate: endDate.trim(),
    });
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await onApply?.(check.normalized, { persistOpening });
    } catch (err) {
      setSubmitError(getFriendlyErrorMessage(err));
    } finally {
      setSaving(false);
    }
  };

  const handleLoadFs1Preset = () => {
    if (!fs1Preset) return;
    setOpeningDate(fs1Preset.openingDate);
    setOpeningAmount(fs1Preset.openingAmount);
    setEndDate(fs1Preset.endDate);
    setErrors({});

    const check = validateOpeningParams({
      openingDate: fs1Preset.openingDate,
      openingAmount: fs1Preset.openingAmount,
      currency: smeCurrency,
      endDate: fs1Preset.endDate,
    });
    if (check.valid) {
      onApply?.(check.normalized);
    } else {
      setErrors(check.errors);
    }
  };

  const handleClear = () => {
    setOpeningDate('');
    setOpeningAmount('');
    setEndDate('');
    setErrors({});
    onClear?.();
  };

  return (
    <Modal
      visible={Boolean(visible)}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />

          <View style={styles.headerRow}>
            <View style={styles.headerTextWrap}>
              <Text style={TYPOGRAPHY.h2}>Opening Cash Basis</Text>
              <Text style={TYPOGRAPHY.caption} numberOfLines={1}>
                {sme ? sme.name : 'Select an SME'} · Explicit balance required
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close opening cash sheet"
            >
              <Ionicons name="close" size={20} color={COLORS.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.scrollContent}
          >
            {synthetic && (
              <GlassCard tone="amber" padding={12} style={styles.bannerCard}>
                <View style={styles.bannerRow}>
                  <Badge label="SYNTHETIC" tone="amber" />
                  <Text style={styles.bannerText}>
                    Exercise data only. Opening balance must be supplied explicitly.
                  </Text>
                </View>
              </GlassCard>
            )}

            {fs1Preset && (
              <TouchableOpacity
                style={styles.presetButton}
                onPress={handleLoadFs1Preset}
                activeOpacity={0.82}
                accessibilityRole="button"
              >
                <View style={styles.presetTop}>
                  <View style={styles.presetTitleRow}>
                    <Ionicons name="flask-outline" size={16} color={COLORS.warning} />
                    <Text style={styles.presetTitle}>Load FS1 Synthetic Preset</Text>
                  </View>
                  <Badge label={fs1Preset.key} tone="amber" />
                </View>
                <Text style={styles.presetMeta}>
                  {fs1Preset.openingAmount} {smeCurrency} · {fs1Preset.openingDate} → {fs1Preset.endDate}
                </Text>
              </TouchableOpacity>
            )}

            <View style={styles.fieldGroup}>
              <View style={styles.labelRow}>
                <Text style={TYPOGRAPHY.label}>Opening Amount</Text>
                <Badge label={`${smeCurrency} · Read-only`} tone="cobalt" />
              </View>
              <View
                style={[
                  styles.amountInputWrap,
                  errors.openingAmount ? styles.inputErrorBorder : null,
                ]}
              >
                <Text style={styles.currencyPrefix}>{smeCurrency}</Text>
                <TextInput
                  style={styles.amountInput}
                  value={openingAmount}
                  onChangeText={(val) => {
                    setOpeningAmount(val);
                    clearFieldError('openingAmount');
                  }}
                  placeholder="Enter exact amount (e.g. 5000.00)"
                  placeholderTextColor={COLORS.textCents}
                  keyboardType="decimal-pad"
                  autoCorrect={false}
                  autoCapitalize="none"
                  returnKeyType="next"
                />
              </View>
              {errors.openingAmount ? (
                <Text style={styles.errorText}>{errors.openingAmount}</Text>
              ) : (
                <Text style={TYPOGRAPHY.caption}>
                  Exact 2-decimal precision required; never defaulted to 0.00.
                </Text>
              )}
              {errors.currency ? <Text style={styles.errorText}>{errors.currency}</Text> : null}
            </View>

            <View style={styles.dateGrid}>
              <View style={styles.dateCol}>
                <Text style={TYPOGRAPHY.label}>Opening Date</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.monoInput,
                    errors.openingDate ? styles.inputErrorBorder : null,
                  ]}
                  value={openingDate}
                  onChangeText={(val) => {
                    setOpeningDate(val);
                    clearFieldError('openingDate');
                  }}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={COLORS.textCents}
                  autoCorrect={false}
                  autoCapitalize="none"
                />
                {errors.openingDate ? (
                  <Text style={styles.errorText}>{errors.openingDate}</Text>
                ) : null}
              </View>

              <View style={styles.dateCol}>
                <Text style={TYPOGRAPHY.label}>End Date</Text>
                <TextInput
                  style={[
                    styles.input,
                    styles.monoInput,
                    errors.endDate ? styles.inputErrorBorder : null,
                  ]}
                  value={endDate}
                  onChangeText={(val) => {
                    setEndDate(val);
                    clearFieldError('endDate');
                  }}
                  placeholder="YYYY-MM-DD"
                  placeholderTextColor={COLORS.textCents}
                  autoCorrect={false}
                  autoCapitalize="none"
                />
                {errors.endDate ? (
                  <Text style={styles.errorText}>{errors.endDate}</Text>
                ) : null}
              </View>
            </View>

            {!canPersist && !synthetic ? (
              <Text style={TYPOGRAPHY.caption}>
                Read-only inspection window: applying updates this session&apos;s view without modifying stored SME records.
              </Text>
            ) : null}

            {submitError ? <Text style={styles.errorText}>{submitError}</Text> : null}

            <View style={styles.actionsRow}>
              <TouchableOpacity
                style={styles.clearButton}
                onPress={handleClear}
                activeOpacity={0.8}
                disabled={saving}
                accessibilityRole="button"
              >
                <Text style={styles.clearButtonText}>Clear</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={styles.applyButton}
                onPress={() => handleApply(canPersist)}
                activeOpacity={0.85}
                disabled={saving}
                accessibilityRole="button"
              >
                <Text style={styles.applyButtonText}>
                  {saving ? 'Saving…' : canPersist ? 'Save & Apply' : 'Apply'}
                </Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: COLORS.backdrop,
  },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderRightWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xxl,
    maxHeight: '88%',
    ...SHADOWS.sheet,
  },
  handle: {
    alignSelf: 'center',
    width: 40,
    height: 4,
    borderRadius: 99,
    backgroundColor: COLORS.borderStrong,
    marginBottom: SPACING.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.md,
    gap: SPACING.md,
  },
  headerTextWrap: {
    flex: 1,
    gap: 2,
  },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: RADII.pill,
    backgroundColor: COLORS.bgSubtle,
    borderWidth: 1,
    borderColor: COLORS.border,
    justifyContent: 'center',
    alignItems: 'center',
  },
  scrollContent: {
    gap: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  bannerCard: {
    borderRadius: RADII.md,
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  bannerText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.warningInk,
  },
  presetButton: {
    backgroundColor: COLORS.warningSoft,
    borderColor: COLORS.warningBorder,
    borderWidth: 1,
    borderRadius: RADII.lg,
    padding: SPACING.md,
    minHeight: 58,
    justifyContent: 'center',
    gap: 6,
  },
  presetTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  presetTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flex: 1,
  },
  presetTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.warning,
  },
  presetMeta: {
    fontSize: 12,
    fontFamily: monoFont,
    color: COLORS.textSecondary,
    ...tabularNums,
  },
  fieldGroup: {
    gap: SPACING.xs + 2,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  amountInputWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    borderRadius: RADII.md,
    minHeight: 50,
    paddingHorizontal: SPACING.md,
    gap: SPACING.sm,
  },
  currencyPrefix: {
    fontSize: 13,
    fontWeight: '700',
    fontFamily: monoFont,
    color: COLORS.cobalt,
  },
  amountInput: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '600',
    fontFamily: monoFont,
    paddingVertical: SPACING.sm,
    ...tabularNums,
  },
  dateGrid: {
    flexDirection: 'row',
    gap: SPACING.md,
  },
  dateCol: {
    flex: 1,
    gap: SPACING.xs + 2,
  },
  input: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    borderRadius: RADII.md,
    minHeight: 46,
    paddingHorizontal: SPACING.md,
    color: COLORS.textPrimary,
    fontSize: 14,
  },
  monoInput: {
    fontFamily: monoFont,
    ...tabularNums,
  },
  inputErrorBorder: {
    borderColor: COLORS.dangerAccent,
    backgroundColor: COLORS.dangerSoft,
  },
  errorText: {
    fontSize: 12,
    color: COLORS.danger,
    lineHeight: 16,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: SPACING.md,
    marginTop: SPACING.xs,
  },
  clearButton: {
    flex: 1,
    minHeight: 48,
    borderRadius: RADII.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    justifyContent: 'center',
    alignItems: 'center',
  },
  clearButtonText: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  applyButton: {
    flex: 2,
    minHeight: 48,
    borderRadius: RADII.md,
    backgroundColor: COLORS.cobalt,
    justifyContent: 'center',
    alignItems: 'center',
  },
  applyButtonText: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.white,
  },
});

export default OpeningCashSheet;
