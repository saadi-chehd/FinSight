import {
  FS1_SYNTHETIC_PRESETS,
  compareMoneyStrings,
  formatMoneyDisplay,
  getFs1PresetForSme,
  isSyntheticSme,
  splitMoneyParts,
  subtractMoneyStrings,
  sumMoneyStrings,
  validateMoneyInput,
  validateOpeningParams,
} from '../src/utils/money';

describe('validateMoneyInput (2-decimal BigInt validation)', () => {
  test('accepts integers, 1-decimal, 2-decimal, negative, and zero values by default', () => {
    expect(validateMoneyInput('5000')).toEqual({
      valid: true,
      normalized: '5000.00',
      error: null,
    });
    expect(validateMoneyInput('5000.5')).toEqual({
      valid: true,
      normalized: '5000.50',
      error: null,
    });
    expect(validateMoneyInput('5000.00')).toEqual({
      valid: true,
      normalized: '5000.00',
      error: null,
    });
    expect(validateMoneyInput('-4.70')).toEqual({
      valid: true,
      normalized: '-4.70',
      error: null,
    });
    expect(validateMoneyInput('0.00')).toEqual({
      valid: true,
      normalized: '0.00',
      error: null,
    });
  });

  test('rejects blank inputs, >2 decimals ("12.345"), and non-numeric strings', () => {
    expect(validateMoneyInput('')).toMatchObject({ valid: false, normalized: null });
    expect(validateMoneyInput('   ')).toMatchObject({ valid: false, normalized: null });
    expect(validateMoneyInput(null)).toMatchObject({ valid: false, normalized: null });

    const tooManyDecimals = validateMoneyInput('12.345');
    expect(tooManyDecimals.valid).toBe(false);
    expect(tooManyDecimals.normalized).toBeNull();
    expect(tooManyDecimals.error).toMatch(/2 decimal places/i);

    expect(validateMoneyInput('abc').valid).toBe(false);
  });

  test('preserves large number precision without floating-point drift', () => {
    expect(validateMoneyInput('99999999999999.99')).toEqual({
      valid: true,
      normalized: '99999999999999.99',
      error: null,
    });
  });

  test('enforces allowNegative and allowZero flags', () => {
    const neg = validateMoneyInput('-1.00', { allowNegative: false });
    expect(neg.valid).toBe(false);
    expect(neg.error).toMatch(/negative/i);

    const zero = validateMoneyInput('0.00', { allowZero: false });
    expect(zero.valid).toBe(false);
    expect(zero.error).toMatch(/greater than 0\.00/i);
  });
});

describe('BigInt monetary arithmetic and display formatting', () => {
  test('sumMoneyStrings, subtractMoneyStrings, and compareMoneyStrings avoid float drift', () => {
    expect(sumMoneyStrings(['0.10', '0.20'])).toBe('0.30');
    expect(sumMoneyStrings(['99999999999999.99', '0.01'])).toBe('100000000000000.00');
    expect(sumMoneyStrings(['5000.00', null, '', '12000.00', '8000.00'])).toBe('25000.00');

    expect(subtractMoneyStrings('0.30', '0.10')).toBe('0.20');
    expect(subtractMoneyStrings('10.00', '14.70')).toBe('-4.70');
    expect(subtractMoneyStrings('99999999999999.99', '0.09')).toBe('99999999999999.90');

    expect(compareMoneyStrings('0.10', '0.20')).toBe(-1);
    expect(compareMoneyStrings('5000', '5000.00')).toBe(0);
    expect(compareMoneyStrings('99999999999999.99', '99999999999999.98')).toBe(1);
    expect(compareMoneyStrings('100.01', '-500.00')).toBe(1);
  });

  test('formatMoneyDisplay and splitMoneyParts format exact 2-decimal amounts', () => {
    expect(formatMoneyDisplay('5000.00', 'USD')).toBe('$5,000.00');
    expect(formatMoneyDisplay('-4.70', 'USD')).toBe('-$4.70');
    expect(formatMoneyDisplay('1250.50', 'EUR', { showSign: true })).toBe('+€1,250.50');
    expect(formatMoneyDisplay('0.00', 'GBP', { showSign: true })).toBe('£0.00');
    expect(formatMoneyDisplay('99999999999999.99', 'USD')).toBe('$99,999,999,999,999.99');
    expect(formatMoneyDisplay('', 'USD')).toBe('—');

    expect(splitMoneyParts('5000.00', 'USD')).toEqual({ main: '$5,000', cents: '.00' });
    expect(splitMoneyParts('-4.70', 'USD')).toEqual({ main: '-$4', cents: '.70' });
    expect(splitMoneyParts('99999999999999.99', 'USD')).toEqual({
      main: '$99,999,999,999,999',
      cents: '.99',
    });
    expect(splitMoneyParts('', 'USD')).toEqual({ main: '—', cents: '' });
  });
});

describe('validateOpeningParams, isSyntheticSme, and FS1 presets', () => {
  test('rejects blank openingAmount, fractional minor units, and invalid date ranges', () => {
    const blankAmount = validateOpeningParams({
      openingDate: '2024-01-01',
      openingAmount: '',
      currency: 'USD',
      endDate: '2025-12-31',
    });
    expect(blankAmount.valid).toBe(false);
    expect(blankAmount.errors.openingAmount).toBeDefined();
    expect(blankAmount.normalized).toBeNull();

    const badDecimals = validateOpeningParams({
      openingDate: '2024-01-01',
      openingAmount: '12.345',
      currency: 'USD',
      endDate: '2025-12-31',
    });
    expect(badDecimals.valid).toBe(false);
    expect(badDecimals.errors.openingAmount).toMatch(/2 decimal places/i);

    const badDateRange = validateOpeningParams({
      openingDate: '2025-12-31',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2024-01-01',
    });
    expect(badDateRange.valid).toBe(false);
    expect(badDateRange.errors.endDate).toBeDefined();

    const valid = validateOpeningParams({
      openingDate: '2024-01-01',
      openingAmount: '5000',
      currency: 'USD',
      endDate: '2025-12-31',
    });
    expect(valid.valid).toBe(true);
    expect(valid.normalized).toEqual({
      openingDate: '2024-01-01',
      openingAmount: '5000.00',
      currency: 'USD',
      endDate: '2025-12-31',
    });
  });

  test('isSyntheticSme and getFs1PresetForSme resolve A: 5000.00, B: 12000.00, C: 8000.00', () => {
    expect(isSyntheticSme({ name: 'SYNTHETIC FS1-20261018-A Alpha' })).toBe(true);
    expect(isSyntheticSme('synthetic dataset')).toBe(true);
    expect(isSyntheticSme({ name: 'Acme Bakery LLC' })).toBe(false);

    expect(FS1_SYNTHETIC_PRESETS['FS1-20261018-A'].openingAmount).toBe('5000.00');
    expect(FS1_SYNTHETIC_PRESETS['FS1-20261018-B'].openingAmount).toBe('12000.00');
    expect(FS1_SYNTHETIC_PRESETS['FS1-20261018-C'].openingAmount).toBe('8000.00');

    expect(getFs1PresetForSme({ name: 'SYNTHETIC FS1-20261018-A Alpha' })?.openingAmount).toBe(
      '5000.00',
    );
    expect(getFs1PresetForSme({ name: 'SYNTHETIC FS1-20261018-B Beta' })?.openingAmount).toBe(
      '12000.00',
    );
    expect(getFs1PresetForSme({ name: 'SYNTHETIC FS1-20261018-C Gamma' })?.openingAmount).toBe(
      '8000.00',
    );
    expect(getFs1PresetForSme({ name: 'Acme Bakery LLC' })).toBeNull();
  });
});
