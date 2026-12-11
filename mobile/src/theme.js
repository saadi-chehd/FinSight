import { Platform } from 'react-native';

export const COLORS = {
  // Porcelain & Pure White Surfaces
  bg: '#F8F9FB',
  bgSubtle: '#F1F5F9',
  surface: '#FFFFFF',
  surfaceMuted: '#F8FAFC',
  white: '#FFFFFF',
  border: '#E2E8F0',
  borderStrong: '#CBD5E1',
  inputBorder: '#CBD5E1',
  backdrop: 'rgba(15, 23, 42, 0.42)',

  // High-Contrast Ink
  textPrimary: '#0F172A',
  textSecondary: '#334155',
  textMuted: '#64748B',
  textCents: '#94A3B8',

  // FinSight Cobalt Accent
  cobalt: '#1D4ED8',
  cobaltHover: '#1E40AF',
  cobaltSoft: '#EFF6FF',
  cobaltBorder: '#BFDBFE',

  // BankPilot Forest Emerald Accent
  emerald: '#047857',
  emeraldHover: '#065F46',
  emeraldSoft: '#ECFDF5',
  emeraldBorder: '#A7F3D0',

  // Semantic Status
  positive: '#059669',
  positiveSoft: '#ECFDF5',
  positiveBorder: '#A7F3D0',

  warning: '#B45309',
  warningAccent: '#D97706',
  warningInk: '#92400E',
  warningSoft: '#FFFBEB',
  warningBorder: '#FDE68A',

  danger: '#BE123C',
  dangerAccent: '#E11D48',
  dangerInk: '#9F1239',
  dangerSoft: '#FFF1F2',
  dangerBorder: '#FECDD3',

  // Chart Palette on White Canvas
  chartLine: '#1D4ED8',
  chartFill: '#2563EB',
  chartForecast: '#0D9488',
  chartBuffer: '#D97706',
  chartGrid: '#E2E8F0',

  // Legacy Token Aliases (WCAG-AA Light Equivalents)
  bgDeep: '#FFFFFF',
  bgElevated: '#FFFFFF',
  glassBg: '#FFFFFF',
  glassStrong: '#F1F5F9',
  glassInset: '#F8FAFC',
  glassBorder: '#E2E8F0',
  glassBorderStrong: '#CBD5E1',

  mint: '#047857',
  mintSoft: '#ECFDF5',
  mintBorder: '#A7F3D0',

  indigo: '#1D4ED8',
  violet: '#1D4ED8',
  violetLight: '#1D4ED8',
  indigoSoft: '#EFF6FF',
  indigoBorder: '#BFDBFE',

  amber: '#D97706',
  amberLight: '#B45309',
  amberSoft: '#FFFBEB',
  amberBorder: '#FDE68A',

  rose: '#E11D48',
  roseLight: '#BE123C',
  roseSoft: '#FFF1F2',
  roseBorder: '#FECDD3',

  green: '#059669',
  greenSoft: '#ECFDF5',
  greenBorder: '#A7F3D0',
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
};

export const RADII = {
  sm: 8,
  md: 12,
  lg: 14,
  card: 16,
  pill: 999,
};

export const SHADOWS = {
  card: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.05,
    shadowRadius: 8,
    elevation: 2,
  },
  subtle: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.04,
    shadowRadius: 3,
    elevation: 1,
  },
  sheet: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: -4 },
    shadowOpacity: 0.08,
    shadowRadius: 16,
    elevation: 8,
  },
  tabBar: {
    shadowColor: '#0F172A',
    shadowOffset: { width: 0, height: -2 },
    shadowOpacity: 0.04,
    shadowRadius: 6,
    elevation: 4,
  },
};

export const monoFont = Platform.select({
  ios: 'Menlo',
  android: 'monospace',
  default: 'monospace',
});

export const tabularNums = {
  fontVariant: ['tabular-nums'],
};

export const TYPOGRAPHY = {
  heroAmount: {
    fontSize: 34,
    fontWeight: '700',
    color: COLORS.textPrimary,
    letterSpacing: -0.8,
    ...tabularNums,
  },
  heroCents: {
    fontSize: 22,
    fontWeight: '600',
    color: COLORS.textCents,
    ...tabularNums,
  },
  h1: {
    fontSize: 24,
    fontWeight: '700',
    color: COLORS.textPrimary,
    letterSpacing: -0.4,
  },
  h2: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.textPrimary,
    letterSpacing: -0.2,
  },
  h3: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  body: {
    fontSize: 14,
    lineHeight: 20,
    color: COLORS.textSecondary,
  },
  caption: {
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.textMuted,
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
    letterSpacing: 0.6,
    textTransform: 'uppercase',
    color: COLORS.textMuted,
  },
};

export const TONE_STYLES = {
  default: {
    bg: COLORS.surface,
    border: COLORS.border,
    text: COLORS.textSecondary,
  },
  neutral: {
    bg: COLORS.bgSubtle,
    border: COLORS.border,
    text: '#475569',
  },
  inset: {
    bg: COLORS.surfaceMuted,
    border: COLORS.border,
    text: COLORS.textSecondary,
  },
  cobalt: {
    bg: COLORS.cobaltSoft,
    border: COLORS.cobaltBorder,
    text: COLORS.cobalt,
  },
  indigo: {
    bg: COLORS.cobaltSoft,
    border: COLORS.cobaltBorder,
    text: COLORS.cobalt,
  },
  violet: {
    bg: COLORS.cobaltSoft,
    border: COLORS.cobaltBorder,
    text: COLORS.cobalt,
  },
  emerald: {
    bg: COLORS.emeraldSoft,
    border: COLORS.emeraldBorder,
    text: COLORS.emerald,
  },
  mint: {
    bg: COLORS.emeraldSoft,
    border: COLORS.emeraldBorder,
    text: COLORS.emerald,
  },
  teal: {
    bg: COLORS.emeraldSoft,
    border: COLORS.emeraldBorder,
    text: COLORS.emerald,
  },
  green: {
    bg: COLORS.positiveSoft,
    border: COLORS.positiveBorder,
    text: COLORS.positive,
  },
  positive: {
    bg: COLORS.positiveSoft,
    border: COLORS.positiveBorder,
    text: COLORS.positive,
  },
  amber: {
    bg: COLORS.warningSoft,
    border: COLORS.warningBorder,
    text: COLORS.warning,
  },
  warning: {
    bg: COLORS.warningSoft,
    border: COLORS.warningBorder,
    text: COLORS.warning,
  },
  rose: {
    bg: COLORS.dangerSoft,
    border: COLORS.dangerBorder,
    text: COLORS.danger,
  },
  red: {
    bg: COLORS.dangerSoft,
    border: COLORS.dangerBorder,
    text: COLORS.danger,
  },
  danger: {
    bg: COLORS.dangerSoft,
    border: COLORS.dangerBorder,
    text: COLORS.danger,
  },
};
