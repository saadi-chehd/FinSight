import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { RADII, TONE_STYLES } from '../theme';

export function Badge({ children, label, tone = 'neutral', style }) {
  const palette = TONE_STYLES[tone] || TONE_STYLES.neutral;
  const content = children ?? label;
  const isPrimitive = typeof content === 'string' || typeof content === 'number';

  return (
    <View
      style={[
        styles.badge,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
        },
        style,
      ]}
    >
      {isPrimitive ? (
        <Text style={[styles.text, { color: palette.text }]} numberOfLines={1}>
          {content}
        </Text>
      ) : (
        content
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    alignSelf: 'flex-start',
    borderRadius: RADII.pill,
    borderWidth: 1,
    paddingHorizontal: 10,
    paddingVertical: 4,
    justifyContent: 'center',
    alignItems: 'center',
  },
  text: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.4,
  },
});

export default Badge;
