import { formatPriceImpact } from './priceImpact';

describe('formatPriceImpact', () => {
  it.each([
    [2.41, '2.41%'],
    [0, '0%'],
    [-1, '—'],
    [undefined, undefined],
  ])('formats %p as %p', (priceImpact, expected) => {
    expect(formatPriceImpact(priceImpact)).toBe(expected);
  });
});
