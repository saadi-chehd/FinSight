import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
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
import { createSme, getFriendlyErrorMessage } from '../api/mobileApi';
import { COLORS, RADII, SHADOWS, SPACING, TYPOGRAPHY, monoFont, tabularNums } from '../theme';
import { isValidIsoDate, SUPPORTED_CURRENCIES, validateMoneyInput } from '../utils/money';

export function CreateSmeModal({ visible, onClose, onCreated }) {
  const [name, setName] = useState('');
  const [currency, setCurrency] = useState('USD');
  const [openingDate, setOpeningDate] = useState('');
  const [openingAmount, setOpeningAmount] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const [submitError, setSubmitError] = useState(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!visible) return;
    setName('');
    setCurrency('USD');
    setOpeningDate('');
    setOpeningAmount('');
    setNote('');
    setErrors({});
    setSubmitError(null);
  }, [visible]);

  const handleSubmit = async () => {
    const nextErrors = {};
    const cleanName = name.trim();
    if (!cleanName) nextErrors.name = 'Business name is required.';

    const hasDate = Boolean(openingDate.trim());
    const hasAmt = Boolean(openingAmount.trim());
    if (hasDate !== hasAmt) {
      nextErrors.openingDate = 'Provide both date and amount, or leave both empty.';
      nextErrors.openingAmount = 'Provide both date and amount, or leave both empty.';
    } else if (hasDate && hasAmt) {
      if (!isValidIsoDate(openingDate.trim())) {
        nextErrors.openingDate = 'Valid YYYY-MM-DD date required.';
      }
      const amtCheck = validateMoneyInput(openingAmount, { allowNegative: true, allowZero: true });
      if (!amtCheck.valid) nextErrors.openingAmount = amtCheck.error;
    }

    if (Object.keys(nextErrors).length > 0) {
      setErrors(nextErrors);
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      const payload = { name: cleanName, currency };
      if (hasDate && hasAmt) {
        const amtCheck = validateMoneyInput(openingAmount, { allowNegative: true, allowZero: true });
        payload.openingCashDate = openingDate.trim();
        payload.openingCashAmount = amtCheck.normalized;
        if (note.trim()) payload.openingBalanceNote = note.trim();
      }
      const created = await createSme(payload);
      onCreated?.(created);
    } catch (err) {
      setSubmitError(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal visible={Boolean(visible)} transparent animationType="slide" onRequestClose={onClose}>
      <KeyboardAvoidingView
        style={styles.overlay}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Pressable style={styles.backdrop} onPress={onClose} />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <View style={{ flex: 1 }}>
              <Text style={TYPOGRAPHY.h2}>Create SME Workspace</Text>
              <Text style={TYPOGRAPHY.caption}>
                Starts empty and strictly isolated to your account.
              </Text>
            </View>
            <TouchableOpacity
              style={styles.closeBtn}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close create SME modal"
            >
              <Ionicons name="close" size={20} color={COLORS.textSecondary} />
            </TouchableOpacity>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={styles.scrollContent}>
            {submitError ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{submitError}</Text>
              </View>
            ) : null}

            <View style={styles.field}>
              <Text style={TYPOGRAPHY.label}>Business Name</Text>
              <TextInput
                style={[styles.input, errors.name && styles.inputError]}
                value={name}
                onChangeText={(v) => {
                  setName(v);
                  setErrors((p) => ({ ...p, name: undefined }));
                }}
                placeholder="e.g. Horizon Bakery Co"
                placeholderTextColor={COLORS.textCents}
              />
              {errors.name ? <Text style={styles.errorText}>{errors.name}</Text> : null}
            </View>

            <View style={styles.field}>
              <Text style={TYPOGRAPHY.label}>Reporting Currency</Text>
              <View style={styles.currencyRow}>
                {SUPPORTED_CURRENCIES.map((c) => {
                  const active = currency === c;
                  return (
                    <Pressable
                      key={c}
                      style={[styles.currencyChip, active && styles.currencyChipActive]}
                      onPress={() => setCurrency(c)}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Text style={[styles.currencyText, active && styles.currencyTextActive]}>{c}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <View style={styles.field}>
              <Text style={TYPOGRAPHY.label}>Optional Opening Balance Date (YYYY-MM-DD)</Text>
              <TextInput
                style={[styles.input, styles.mono, errors.openingDate && styles.inputError]}
                value={openingDate}
                onChangeText={(v) => {
                  setOpeningDate(v);
                  setErrors((p) => ({ ...p, openingDate: undefined }));
                }}
                placeholder="2026-01-01"
                placeholderTextColor={COLORS.textCents}
                autoCapitalize="none"
                autoCorrect={false}
              />
              {errors.openingDate ? <Text style={styles.errorText}>{errors.openingDate}</Text> : null}
            </View>

            <View style={styles.field}>
              <Text style={TYPOGRAPHY.label}>Optional Opening Amount ({currency})</Text>
              <TextInput
                style={[styles.input, styles.mono, errors.openingAmount && styles.inputError]}
                value={openingAmount}
                onChangeText={(v) => {
                  setOpeningAmount(v);
                  setErrors((p) => ({ ...p, openingAmount: undefined }));
                }}
                placeholder="5000.00"
                placeholderTextColor={COLORS.textCents}
                keyboardType="decimal-pad"
              />
              {errors.openingAmount ? <Text style={styles.errorText}>{errors.openingAmount}</Text> : null}
            </View>

            <View style={styles.field}>
              <Text style={TYPOGRAPHY.label}>Note (Optional)</Text>
              <TextInput
                style={styles.input}
                value={note}
                onChangeText={setNote}
                placeholder="e.g. Verified opening cash"
                placeholderTextColor={COLORS.textCents}
              />
            </View>

            <TouchableOpacity
              style={styles.submitBtn}
              onPress={handleSubmit}
              disabled={submitting}
              accessibilityRole="button"
            >
              {submitting ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <Text style={styles.submitBtnText}>Create SME</Text>
              )}
            </TouchableOpacity>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: COLORS.backdrop },
  sheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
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
  scrollContent: { gap: SPACING.md, paddingBottom: SPACING.md },
  field: { gap: 6 },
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
  mono: { fontFamily: monoFont, ...tabularNums },
  inputError: { borderColor: COLORS.dangerAccent, backgroundColor: COLORS.dangerSoft },
  errorBox: {
    padding: SPACING.md,
    borderRadius: RADII.md,
    backgroundColor: COLORS.dangerSoft,
    borderWidth: 1,
    borderColor: COLORS.dangerAccent,
  },
  errorText: { fontSize: 12, color: COLORS.danger },
  currencyRow: { flexDirection: 'row', gap: 8 },
  currencyChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  currencyChipActive: { borderColor: COLORS.cobaltBorder, backgroundColor: COLORS.cobaltSoft },
  currencyText: { fontSize: 13, fontWeight: '600', color: COLORS.textSecondary },
  currencyTextActive: { color: COLORS.cobalt },
  submitBtn: {
    minHeight: 48,
    borderRadius: RADII.md,
    backgroundColor: COLORS.cobalt,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: SPACING.sm,
  },
  submitBtnText: { fontSize: 15, fontWeight: '700', color: COLORS.white },
});

export default CreateSmeModal;
