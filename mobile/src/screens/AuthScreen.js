import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import {
  clearCustomApiBaseUrl,
  demoLogin,
  getApiBaseUrl,
  getBackendHealth,
  getCustomApiBaseUrl,
  getDefaultApiBaseUrl,
  getFriendlyErrorMessage,
  loginUser,
  registerUser,
  setAuthToken,
  setCustomApiBaseUrl,
} from '../api/mobileApi';
import { COLORS, RADII, SHADOWS, SPACING, TYPOGRAPHY, monoFont } from '../theme';
import Badge from '../components/Badge';
import GlassCard from '../components/GlassCard';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function AuthScreen({ initialMode = 'signin', onAuthenticated, onBack }) {
  const [mode, setMode] = useState(initialMode === 'register' ? 'register' : 'signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [fullName, setFullName] = useState('');
  const [role, setRole] = useState('SME_OWNER');

  const [fieldErrors, setFieldErrors] = useState({});
  const [apiError, setApiError] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [demoBusyRole, setDemoBusyRole] = useState(null);

  // Collapsible Backend Server URL state
  const [urlExpanded, setUrlExpanded] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => getCustomApiBaseUrl() || getApiBaseUrl());
  const [activeApiUrl, setActiveApiUrl] = useState(() => getApiBaseUrl());
  const [urlFeedback, setUrlFeedback] = useState(null);
  const [testingHealth, setTestingHealth] = useState(false);

  const defaultApiUrl = getDefaultApiBaseUrl();

  useEffect(() => {
    setMode(initialMode === 'register' ? 'register' : 'signin');
  }, [initialMode]);

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setFieldErrors({});
    setApiError(null);
  };

  const clearFieldError = (key) => {
    setFieldErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  };

  const validateForm = () => {
    const errors = {};
    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !EMAIL_REGEX.test(trimmedEmail)) {
      errors.email = 'Enter a valid email address.';
    }
    if (!password || !password.trim()) {
      errors.password = 'Password is required.';
    } else if (mode === 'register' && (password.length < 8 || password.length > 128)) {
      errors.password = 'Password must be between 8 and 128 characters.';
    }
    if (mode === 'register') {
      const trimmedName = fullName.trim();
      if (!trimmedName) {
        errors.fullName = 'Full name is required.';
      } else if (trimmedName.length > 200) {
        errors.fullName = 'Full name must be at most 200 characters.';
      }
      if (role !== 'SME_OWNER' && role !== 'BANK_ANALYST') {
        errors.role = 'Choose SME Owner or BankPilot Analyst.';
      }
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  };

  const completeAuth = async (authResponse) => {
    if (authResponse?.token) {
      await setAuthToken(authResponse.token);
    }
    onAuthenticated?.(authResponse);
  };

  const handleSubmit = async () => {
    setApiError(null);
    if (!validateForm()) return;

    setSubmitting(true);
    try {
      const trimmedEmail = email.trim().toLowerCase();
      const response =
        mode === 'register'
          ? await registerUser({
              email: trimmedEmail,
              fullName: fullName.trim(),
              password,
              role,
            })
          : await loginUser({
              email: trimmedEmail,
              password,
            });
      await completeAuth(response);
    } catch (err) {
      setApiError(getFriendlyErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemo = async (targetRole) => {
    setApiError(null);
    setDemoBusyRole(targetRole);
    try {
      const response = await demoLogin(targetRole);
      await completeAuth(response);
    } catch (err) {
      setApiError(getFriendlyErrorMessage(err));
    } finally {
      setDemoBusyRole(null);
    }
  };

  const handleSaveServerUrl = async () => {
    const trimmed = serverUrlInput.trim();
    if (!trimmed) {
      setUrlFeedback({ tone: 'danger', text: 'Enter a URL or tap Reset to use the default.' });
      return;
    }
    const saved = await setCustomApiBaseUrl(trimmed);
    const nextUrl = getApiBaseUrl();
    setServerUrlInput(saved || nextUrl);
    setActiveApiUrl(nextUrl);
    setUrlFeedback({ tone: 'positive', text: `Saved server URL: ${nextUrl}` });
  };

  const handleResetServerUrl = async () => {
    await clearCustomApiBaseUrl();
    const nextUrl = getApiBaseUrl();
    setServerUrlInput(nextUrl);
    setActiveApiUrl(nextUrl);
    setUrlFeedback({ tone: 'neutral', text: `Reset to default: ${nextUrl}` });
  };

  const handleTestConnection = async () => {
    setTestingHealth(true);
    setUrlFeedback(null);
    try {
      const health = await getBackendHealth();
      const statusLabel = health?.status ? String(health.status) : 'OK';
      setUrlFeedback({
        tone: 'positive',
        text: `Connected (${statusLabel}) at ${getApiBaseUrl()}`,
      });
    } catch (err) {
      setUrlFeedback({
        tone: 'danger',
        text: getFriendlyErrorMessage(err),
      });
    } finally {
      setTestingHealth(false);
    }
  };

  const isBusy = submitting || Boolean(demoBusyRole);

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
    >
      <ScrollView
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        <View style={styles.topRow}>
          {onBack ? (
            <TouchableOpacity
              style={styles.backBtn}
              onPress={onBack}
              disabled={isBusy}
              accessibilityRole="button"
            >
              <Ionicons name="chevron-back" size={18} color={COLORS.textSecondary} />
              <Text style={styles.backBtnText}>Welcome</Text>
            </TouchableOpacity>
          ) : (
            <View />
          )}
          <Badge label="FinSight + BankPilot" tone="cobalt" />
        </View>

        <View style={styles.titleBlock}>
          <Text style={TYPOGRAPHY.h1}>
            {mode === 'signin' ? 'Sign In' : 'Create Account'}
          </Text>
          <Text style={TYPOGRAPHY.caption}>
            {mode === 'signin'
              ? 'Access deterministic cash roll-forwards, forecasts, and BankPilot dossiers.'
              : 'Register an SME Owner or BankPilot Analyst profile.'}
          </Text>
        </View>

        <View style={styles.segmented}>
          <TouchableOpacity
            style={[styles.segmentBtn, mode === 'signin' && styles.segmentBtnActive]}
            onPress={() => switchMode('signin')}
            disabled={isBusy}
            accessibilityRole="button"
          >
            <Text
              style={[
                styles.segmentText,
                mode === 'signin' && styles.segmentTextActive,
              ]}
            >
              Sign In
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segmentBtn, mode === 'register' && styles.segmentBtnActive]}
            onPress={() => switchMode('register')}
            disabled={isBusy}
            accessibilityRole="button"
          >
            <Text
              style={[
                styles.segmentText,
                mode === 'register' && styles.segmentTextActive,
              ]}
            >
              Create Account
            </Text>
          </TouchableOpacity>
        </View>

        <GlassCard padding={16} style={styles.formCard}>
          {mode === 'register' ? (
            <View style={styles.fieldGroup}>
              <Text style={TYPOGRAPHY.label}>Full Name</Text>
              <TextInput
                style={[styles.input, fieldErrors.fullName && styles.inputError]}
                value={fullName}
                onChangeText={(val) => {
                  setFullName(val);
                  clearFieldError('fullName');
                }}
                placeholder="Alex Morgan"
                placeholderTextColor={COLORS.textCents}
                autoCapitalize="words"
                editable={!isBusy}
              />
              {fieldErrors.fullName ? (
                <Text style={styles.errorText}>{fieldErrors.fullName}</Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.fieldGroup}>
            <Text style={TYPOGRAPHY.label}>Email</Text>
            <TextInput
              style={[styles.input, fieldErrors.email && styles.inputError]}
              value={email}
              onChangeText={(val) => {
                setEmail(val);
                clearFieldError('email');
              }}
              placeholder="name@company.com"
              placeholderTextColor={COLORS.textCents}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!isBusy}
            />
            {fieldErrors.email ? (
              <Text style={styles.errorText}>{fieldErrors.email}</Text>
            ) : null}
          </View>

          <View style={styles.fieldGroup}>
            <Text style={TYPOGRAPHY.label}>Password</Text>
            <View
              style={[
                styles.passwordWrap,
                fieldErrors.password && styles.inputError,
              ]}
            >
              <TextInput
                style={styles.passwordInput}
                value={password}
                onChangeText={(val) => {
                  setPassword(val);
                  clearFieldError('password');
                }}
                placeholder={mode === 'register' ? 'Minimum 8 characters' : 'Enter password'}
                placeholderTextColor={COLORS.textCents}
                secureTextEntry={!showPassword}
                autoCapitalize="none"
                autoCorrect={false}
                editable={!isBusy}
              />
              <TouchableOpacity
                style={styles.eyeBtn}
                onPress={() => setShowPassword((prev) => !prev)}
                accessibilityRole="button"
                accessibilityLabel={showPassword ? 'Hide password' : 'Show password'}
              >
                <Ionicons
                  name={showPassword ? 'eye-off-outline' : 'eye-outline'}
                  size={18}
                  color={COLORS.textMuted}
                />
              </TouchableOpacity>
            </View>
            {fieldErrors.password ? (
              <Text style={styles.errorText}>{fieldErrors.password}</Text>
            ) : null}
          </View>

          {mode === 'register' ? (
            <View style={styles.fieldGroup}>
              <Text style={TYPOGRAPHY.label}>Role</Text>
              <View style={styles.roleRow}>
                <TouchableOpacity
                  style={[
                    styles.roleChip,
                    role === 'SME_OWNER' && styles.roleChipCobalt,
                  ]}
                  onPress={() => {
                    setRole('SME_OWNER');
                    clearFieldError('role');
                  }}
                  disabled={isBusy}
                  accessibilityRole="button"
                >
                  <Text
                    style={[
                      styles.roleChipText,
                      role === 'SME_OWNER' && styles.roleChipTextCobalt,
                    ]}
                  >
                    SME Owner
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  style={[
                    styles.roleChip,
                    role === 'BANK_ANALYST' && styles.roleChipEmerald,
                  ]}
                  onPress={() => {
                    setRole('BANK_ANALYST');
                    clearFieldError('role');
                  }}
                  disabled={isBusy}
                  accessibilityRole="button"
                >
                  <Text
                    style={[
                      styles.roleChipText,
                      role === 'BANK_ANALYST' && styles.roleChipTextEmerald,
                    ]}
                  >
                    BankPilot Analyst
                  </Text>
                </TouchableOpacity>
              </View>
              {fieldErrors.role ? (
                <Text style={styles.errorText}>{fieldErrors.role}</Text>
              ) : null}
            </View>
          ) : null}

          {apiError ? (
            <GlassCard tone="danger" padding={12}>
              <Text style={styles.errorText}>{apiError}</Text>
            </GlassCard>
          ) : null}

          <TouchableOpacity
            style={[styles.submitBtn, isBusy && styles.btnDisabled]}
            onPress={handleSubmit}
            disabled={isBusy}
            activeOpacity={0.85}
            accessibilityRole="button"
          >
            {submitting ? (
              <ActivityIndicator size="small" color={COLORS.white} />
            ) : (
              <Text style={styles.submitBtnText}>
                {mode === 'signin' ? 'Sign In' : 'Create Account'}
              </Text>
            )}
          </TouchableOpacity>
        </GlassCard>

        <GlassCard tone="default" padding={16} style={styles.demoCard}>
          <View style={styles.demoHeader}>
            <Text style={TYPOGRAPHY.h3}>One-Click Demo Access</Text>
            <Badge label="DEMO" tone="cobalt" />
          </View>
          <Text style={TYPOGRAPHY.caption}>
            Explore live SME cash-flow & BankPilot workspaces immediately.
          </Text>
          <View style={styles.demoButtons}>
            <TouchableOpacity
              style={[styles.demoBtn, styles.demoBtnCobalt]}
              onPress={() => handleDemo('SME_OWNER')}
              disabled={isBusy}
              activeOpacity={0.82}
              accessibilityRole="button"
            >
              {demoBusyRole === 'SME_OWNER' ? (
                <ActivityIndicator size="small" color={COLORS.cobalt} />
              ) : (
                <Text style={styles.demoBtnCobaltText}>Demo SME Owner</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.demoBtn, styles.demoBtnEmerald]}
              onPress={() => handleDemo('BANK_ANALYST')}
              disabled={isBusy}
              activeOpacity={0.82}
              accessibilityRole="button"
            >
              {demoBusyRole === 'BANK_ANALYST' ? (
                <ActivityIndicator size="small" color={COLORS.emerald} />
              ) : (
                <Text style={styles.demoBtnEmeraldText}>Demo BankPilot Analyst</Text>
              )}
            </TouchableOpacity>
          </View>
        </GlassCard>

        <GlassCard tone="inset" padding={14} style={styles.serverCard}>
          <TouchableOpacity
            style={styles.serverToggleRow}
            onPress={() => setUrlExpanded((prev) => !prev)}
            activeOpacity={0.8}
            accessibilityRole="button"
          >
            <View style={styles.serverToggleLeft}>
              <Ionicons name="server-outline" size={16} color={COLORS.textSecondary} />
              <View style={styles.serverTitleWrap}>
                <Text style={TYPOGRAPHY.h3}>Backend Server URL</Text>
                <Text style={styles.serverUrlPreview} numberOfLines={1}>
                  {activeApiUrl}
                </Text>
              </View>
            </View>
            <Ionicons
              name={urlExpanded ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={COLORS.textMuted}
            />
          </TouchableOpacity>

          {urlExpanded ? (
            <View style={styles.serverBody}>
              <Text style={styles.defaultUrlText}>
                Default: {defaultApiUrl}
              </Text>
              <TextInput
                style={[styles.input, styles.monoInput]}
                value={serverUrlInput}
                onChangeText={setServerUrlInput}
                placeholder={defaultApiUrl}
                placeholderTextColor={COLORS.textCents}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
              <View style={styles.serverBtnRow}>
                <TouchableOpacity
                  style={styles.serverActionBtn}
                  onPress={handleSaveServerUrl}
                  accessibilityRole="button"
                >
                  <Text style={styles.serverActionText}>Save</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.serverActionBtn}
                  onPress={handleResetServerUrl}
                  accessibilityRole="button"
                >
                  <Text style={styles.serverActionText}>Reset</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.serverActionBtn, styles.serverTestBtn]}
                  onPress={handleTestConnection}
                  disabled={testingHealth}
                  accessibilityRole="button"
                >
                  {testingHealth ? (
                    <ActivityIndicator size="small" color={COLORS.cobalt} />
                  ) : (
                    <Text style={styles.serverTestText}>Test Connection</Text>
                  )}
                </TouchableOpacity>
              </View>
              {urlFeedback ? (
                <Text
                  style={[
                    styles.urlFeedbackText,
                    urlFeedback.tone === 'positive'
                      ? { color: COLORS.positive }
                      : urlFeedback.tone === 'danger'
                        ? { color: COLORS.danger }
                        : { color: COLORS.textSecondary },
                  ]}
                >
                  {urlFeedback.text}
                </Text>
              ) : null}
            </View>
          ) : null}
        </GlassCard>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    paddingHorizontal: SPACING.xl,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.xxl,
    gap: SPACING.lg,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 44,
    paddingRight: SPACING.md,
    gap: 4,
  },
  backBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  titleBlock: {
    gap: 4,
  },
  segmented: {
    flexDirection: 'row',
    backgroundColor: COLORS.bgSubtle,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADII.lg,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.md,
    justifyContent: 'center',
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    ...SHADOWS.subtle,
  },
  segmentText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  segmentTextActive: {
    color: COLORS.cobalt,
  },
  formCard: {
    gap: SPACING.md,
  },
  fieldGroup: {
    gap: 6,
  },
  input: {
    minHeight: 46,
    borderRadius: RADII.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    paddingHorizontal: SPACING.md,
    color: COLORS.textPrimary,
    fontSize: 15,
  },
  monoInput: {
    fontFamily: monoFont,
    fontSize: 13,
  },
  passwordWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 46,
    borderRadius: RADII.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    paddingLeft: SPACING.md,
  },
  passwordInput: {
    flex: 1,
    color: COLORS.textPrimary,
    fontSize: 15,
    paddingVertical: SPACING.sm,
  },
  eyeBtn: {
    width: 44,
    height: 44,
    justifyContent: 'center',
    alignItems: 'center',
  },
  inputError: {
    borderColor: COLORS.danger,
  },
  errorText: {
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.danger,
  },
  roleRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  roleChip: {
    flex: 1,
    minHeight: 44,
    borderRadius: RADII.md,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    backgroundColor: COLORS.surface,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
  },
  roleChipCobalt: {
    backgroundColor: COLORS.cobaltSoft,
    borderColor: COLORS.cobaltBorder,
  },
  roleChipEmerald: {
    backgroundColor: COLORS.emeraldSoft,
    borderColor: COLORS.emeraldBorder,
  },
  roleChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  roleChipTextCobalt: {
    color: COLORS.cobalt,
  },
  roleChipTextEmerald: {
    color: COLORS.emerald,
  },
  submitBtn: {
    minHeight: 50,
    borderRadius: RADII.md,
    backgroundColor: COLORS.cobalt,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 4,
    ...SHADOWS.subtle,
  },
  submitBtnText: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.white,
  },
  btnDisabled: {
    opacity: 0.7,
  },
  demoCard: {
    gap: SPACING.sm,
  },
  demoHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  demoButtons: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 4,
  },
  demoBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: RADII.md,
    borderWidth: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: SPACING.sm,
  },
  demoBtnCobalt: {
    backgroundColor: COLORS.cobaltSoft,
    borderColor: COLORS.cobaltBorder,
  },
  demoBtnEmerald: {
    backgroundColor: COLORS.emeraldSoft,
    borderColor: COLORS.emeraldBorder,
  },
  demoBtnCobaltText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.cobalt,
    textAlign: 'center',
  },
  demoBtnEmeraldText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.emerald,
    textAlign: 'center',
  },
  serverCard: {
    gap: SPACING.sm,
  },
  serverToggleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: 44,
    gap: SPACING.sm,
  },
  serverToggleLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flex: 1,
  },
  serverTitleWrap: {
    flex: 1,
    gap: 2,
  },
  serverUrlPreview: {
    fontSize: 11,
    fontFamily: monoFont,
    color: COLORS.textMuted,
  },
  serverBody: {
    gap: SPACING.sm,
    paddingTop: SPACING.xs,
  },
  defaultUrlText: {
    fontSize: 11,
    fontFamily: monoFont,
    color: COLORS.textMuted,
  },
  serverBtnRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  serverActionBtn: {
    minHeight: 44,
    paddingHorizontal: SPACING.md,
    borderRadius: RADII.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.inputBorder,
    justifyContent: 'center',
    alignItems: 'center',
  },
  serverTestBtn: {
    flex: 1,
    backgroundColor: COLORS.cobaltSoft,
    borderColor: COLORS.cobaltBorder,
  },
  serverActionText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  serverTestText: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.cobalt,
  },
  urlFeedbackText: {
    fontSize: 12,
    lineHeight: 17,
  },
});

export default AuthScreen;
