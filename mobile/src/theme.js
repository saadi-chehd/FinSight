import { Platform } from 'react-native';

export const COLORS = {
  bg: '#080B14',
  bgDeep: '#0D1120',
  bgElevated: '#111729',

  glassBg: 'rgba(255, 255, 255, 0.05)',
  glassStrong: 'rgba(255, 255, 255, 0.085)',
  glassInset: 'rgba(8, 11, 20, 0.65)',
  glassBorder: 'rgba(255, 255, 255, 0.11)',
  glassBorderStrong: 'rgba(255, 255, 255, 0.20)',

  textPrimary: '#F8FAFC',
  textSecondary: '#CBD5E1',
  textMuted: '#94A3B8',
  textCents: 'rgba(248, 250, 252, 0.56)',

  mint: '#2DD4BF',
  mintSoft: 'rgba(45, 212, 191, 0.15)',
  mintBorder: 'rgba(45, 212, 191, 0.34)',

  indigo: '#6366F1',
  violet: '#8B5CF6',
  violetLight: '#A78BFA',
  indigoSoft: 'rgba(99, 102, 241, 0.16)',
  indigoBorder: 'rgba(129, 140, 248, 0.36)',

  amber: '#F59E0B',
  amberLight: '#FCD34D',
  amberSoft: 'rgba(245, 158, 11, 0.15)',
  amberBorder: 'rgba(245, 158, 11, 0.36)',

  rose: '#F43F5E',
  roseLight: '#FDA4AF',
  roseSoft: 'rgba(244, 63, 94, 0.15)',
  roseBorder: 'rgba(244, 63, 94, 0.38)',

  green: '#34D399',
  greenSoft: 'rgba(52, 211, 153, 0.15)',
  greenBorder: 'rgba(52, 211, 153, 0.34)',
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
  sm: 10,
  md: 14,
  lg: 18,
  card: 22,
  pill: 999,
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
    bg: COLORS.glassBg,
    border: COLORS.glassBorder,
    text: COLORS.textSecondary,
  },
  neutral: {
    bg: COLORS.glassBg,
    border: COLORS.glassBorder,
    text: COLORS.textSecondary,
  },
  inset: {
    bg: COLORS.glassInset,
    border: COLORS.glassBorder,
    text: COLORS.textSecondary,
  },
  mint: {
    bg: COLORS.mintSoft,
    border: COLORS.mintBorder,
    text: COLORS.mint,
  },
  teal: {
    bg: COLORS.mintSoft,
    border: COLORS.mintBorder,
    text: COLORS.mint,
  },
  indigo: {
    bg: COLORS.indigoSoft,
    border: COLORS.indigoBorder,
    text: COLORS.violetLight,
  },
  violet: {
    bg: COLORS.indigoSoft,
    border: COLORS.indigoBorder,
    text: COLORS.violetLight,
  },
  amber: {
    bg: COLORS.amberSoft,
    border: COLORS.amberBorder,
    text: COLORS.amberLight,
  },
  rose: {
    bg: COLORS.roseSoft,
    border: COLORS.roseBorder,
    text: COLORS.roseLight,
  },
  red: {
    bg: COLORS.roseSoft,
    border: COLORS.roseBorder,
    text: COLORS.roseLight,
  },
  green: {
    bg: COLORS.greenSoft,
    border: COLORS.greenBorder,
    text: COLORS.green,
  },
};
