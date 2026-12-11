jest.mock('react-native', () => ({
  Platform: {
    select: (obj) => obj.ios ?? obj.default,
  },
}));

import fs from 'fs';
import path from 'path';
import { COLORS, RADII } from '../src/theme';

describe('Porcelain & Institutional Cobalt/Emerald Light Theme Regression', () => {
  test('exports expected light theme color and radius tokens', () => {
    expect(COLORS.bg).toBe('#F8F9FB');
    expect(COLORS.surface).toBe('#FFFFFF');
    expect(COLORS.cobalt).toBe('#1D4ED8');
    expect(COLORS.emerald).toBe('#047857');
    expect(RADII.card).toBe(16);
  });

  test('App.js configures dark StatusBar style for light canvas', () => {
    const appSource = fs.readFileSync(path.resolve(__dirname, '../App.js'), 'utf8');
    expect(appSource).toMatch(/<StatusBar[^>]*style="dark"/);
  });

  test('app.json configures light userInterfaceStyle and porcelain backgroundColor', () => {
    const appJson = JSON.parse(
      fs.readFileSync(path.resolve(__dirname, '../app.json'), 'utf8'),
    );
    expect(appJson.expo.userInterfaceStyle).toBe('light');
    expect(appJson.expo.backgroundColor).toBe('#F8F9FB');
  });
});
