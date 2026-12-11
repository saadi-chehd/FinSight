import React from 'react';
import { StyleSheet, View } from 'react-native';
import { RADII, SHADOWS, TONE_STYLES } from '../theme';

export function GlassCard({
  children,
  style,
  tone = 'default',
  padding = 16,
  elevated = tone === 'default',
}) {
  const palette = TONE_STYLES[tone] || TONE_STYLES.default;

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          padding,
        },
        elevated && SHADOWS.card,
        style,
      ]}
    >
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: RADII.card,
    borderWidth: 1,
  },
});

export default GlassCard;
