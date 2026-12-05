import { formatSwapLimit } from './formatSwapLimit';

const TOKEN = { symbol: 'GRAM', precision: 2 };

describe('formatSwapLimit', () => {
  it.each([
    ['0.001234', '0.0013 GRAM'],
    ['0.999', '1 GRAM'],
    ['1.2345', '1.24 GRAM'],
  ])('rounds the minimum %s up to %s', (amount, expected) => {
    expect(formatSwapLimit(TOKEN, amount, true)).toBe(expected);
  });

  it.each([
    ['5.678999', '5.67 GRAM'],
    ['0.001239', '0.0012 GRAM'],
  ])('rounds the maximum %s down to %s', (amount, expected) => {
    expect(formatSwapLimit(TOKEN, amount)).toBe(expected);
  });
});
