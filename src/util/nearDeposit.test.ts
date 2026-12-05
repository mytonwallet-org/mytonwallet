import { findNearDepositBalance, getNearDepositTokenIds } from './nearDeposit';

const CATALOGUE_USDC = 'arbitrum:0xaf88d065e77c8cc2239327c5edb3a432268e5831';
const WALLET_USDC = 'arbitrum:0xaf88d065e77c8cC2239327C5EDb3A432268e5831';
const CATALOGUE_DEPOSIT = { tokenId: CATALOGUE_USDC, blockchain: 'arbitrum' };

describe('findNearDepositBalance', () => {
  it('finds the balance the wallet keeps under the canonical id of the contract', () => {
    expect(findNearDepositBalance({ [WALLET_USDC]: 5n }, CATALOGUE_DEPOSIT)).toBe(5n);
  });

  it('finds the balance of a native token the catalogue names by another id', () => {
    expect(findNearDepositBalance({ 'ton:native': 7n }, { tokenId: 'ton', blockchain: 'ton' })).toBe(7n);
  });

  it('prefers the balance under the catalogue id', () => {
    expect(findNearDepositBalance({ [CATALOGUE_USDC]: 3n, [WALLET_USDC]: 5n }, CATALOGUE_DEPOSIT)).toBe(3n);
  });

  it('reads no balance as zero', () => {
    expect(findNearDepositBalance({}, CATALOGUE_DEPOSIT)).toBe(0n);
  });
});

describe('getNearDepositTokenIds', () => {
  it('names the wallet id of a contract the catalogue spells in lower case', () => {
    expect(getNearDepositTokenIds(CATALOGUE_DEPOSIT)).toContain(WALLET_USDC);
  });
});
