import { normalizeAddress } from './address';

describe('normalizeAddress', () => {
  const USDT_CONTRACT = 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';

  it('turns the hex form into the base58 address of the same account', () => {
    expect(normalizeAddress('41a614f803b6fd780986a42c78ec9c7f77e6ded13c')).toBe(USDT_CONTRACT);
    expect(normalizeAddress('41A614F803B6FD780986A42C78EC9C7F77E6DED13C')).toBe(USDT_CONTRACT);
  });

  it('keeps a base58 address as it is', () => {
    expect(normalizeAddress(USDT_CONTRACT)).toBe(USDT_CONTRACT);
  });
});
