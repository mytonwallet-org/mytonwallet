import type { ApiCardInfo } from '../../api/types';

import { getTokenInfo } from '../../util/chain';
import { buildMintCardPayment } from '../../util/mintCardPayment';

const MY_ADDRESS = 'EQCFVNlRb-NHHDQfv3Q9xvDXBLJlay855_xREsq5ZDX6KN-w';
const MY_TESTNET_ID_ADDRESS = 'EQAWlxpEbwhCDFX9gp824ee2xVBhAh5VRSGWfbNFDddAbbGa';
const USDT_ADDRESS = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
// The testnet USD₮ master as the backend names it, in the form of its token id
const USDT_TESTNET_ID_ADDRESS = 'EQD0GKBM8ZbryVk2aESmzfU6b9b_8era_IkvBSELujFZPnc4';
const USDT_TESTNET_TOKEN_ID = `ton:${USDT_TESTNET_ID_ADDRESS}`;
const USDT_TESTNET_ADDRESS = 'kQD0GKBM8ZbryVk2aESmzfU6b9b_8era_IkvBSELujFZPsyy';
const USDE_ADDRESS = 'EQAIb6KmdfdDR7CN1GBqVJuP25iCnLKCvBlJ07Evuu2dzP5f';

const USDT_TIER: ApiCardInfo = { all: 100, notMinted: 10, price: 19.99, tokenAddress: USDT_ADDRESS };

// The account config is untyped JSON, so a tier may carry any value in place of an address
function buildTier(tokenAddress: unknown): ApiCardInfo {
  return { ...USDT_TIER, tokenAddress } as ApiCardInfo;
}

describe('buildMintCardPayment', () => {
  const tokensById = getTokenInfo();

  it('pays an explicit GRAM price in nano on mainnet only', () => {
    const tier: ApiCardInfo = { all: 10, notMinted: 4, price: 1.234567891, paymentTokenId: 'ton:native' };
    expect(buildMintCardPayment(tier, 'testnet', tokensById)).toBeUndefined();
    expect(buildMintCardPayment(tier, 'mainnet', tokensById)).toStrictEqual({
      tokenId: 'ton:native', amount: 1_234_567_891n,
    });
  });

  it.each([
    { paymentTokenId: 'ton:native', tokenAddress: USDT_ADDRESS },
    { paymentTokenId: 'ton:native', tokenAddress: '' },
    { paymentTokenId: 'ton:native', tokenAddress: JSON.parse('null') },
    { paymentTokenId: 'tron:native' },
    { paymentTokenId: 'tron:native', tokenAddress: USDT_ADDRESS },
    { paymentTokenId: JSON.parse('null'), tokenAddress: USDT_ADDRESS },
    { paymentTokenId: `ton:${USDT_ADDRESS}`, tokenAddress: USDT_ADDRESS },
  ])('rejects an ambiguous or unsupported payment designation %j', (fields) => {
    const tier = { all: 10, notMinted: 4, price: 1, ...fields } as ApiCardInfo;
    expect(buildMintCardPayment(tier, 'mainnet', tokensById)).toBeUndefined();
  });

  it.each([
    { decimals: 6 }, { tokenId: 'tron:native' }, { chain: 'tron' as const }, { tokenAddress: USDT_ADDRESS },
  ])('rejects inconsistent GRAM metadata %j', (fields) => {
    const tier: ApiCardInfo = { all: 10, notMinted: 4, price: 1, paymentTokenId: 'ton:native' };
    const tokens = { 'ton:native': { ...tokensById['ton:native'], ...fields } };
    expect(buildMintCardPayment(tier, 'mainnet', tokens)).toBeUndefined();
  });

  it('sends USD₮ by the address of the network', () => {
    expect(buildMintCardPayment(USDT_TIER, 'mainnet', tokensById)).toEqual({
      tokenId: `ton:${USDT_ADDRESS}`,
      tokenAddress: USDT_ADDRESS,
      amount: 19_990_000n,
    });
    expect(buildMintCardPayment(buildTier(USDT_TESTNET_ID_ADDRESS), 'testnet', tokensById)).toEqual({
      tokenId: USDT_TESTNET_TOKEN_ID,
      tokenAddress: USDT_TESTNET_ADDRESS,
      amount: 19_990_000n,
    });
  });

  it.each([
    ['no token', undefined],
    // eslint-disable-next-line no-null/no-null -- the backend may send null for a tier that names no token
    ['null', null],
    ['MY', MY_ADDRESS],
    ['an empty string', ''],
    ['a number', 42],
    ['an object', { address: USDT_ADDRESS }],
    ['another jetton', USDE_ADDRESS],
    ['native TON', 'native'],
    ['the non-bounceable form', 'UQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_p0p'],
    ['the raw form', '0:b113a994b5024a16719f69139328eb759596c38a25f59028b146fecdc3621dfe'],
    ['the testnet form', 'kQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_ntm'],
  ])('builds no payment for a tier that names %s', (_, tokenAddress) => {
    expect(buildMintCardPayment(buildTier(tokenAddress), 'mainnet', tokensById)).toBeUndefined();
  });

  it('builds no payment for a testnet tier that names no token or MY', () => {
    expect(buildMintCardPayment(buildTier(undefined), 'testnet', tokensById)).toBeUndefined();
    expect(buildMintCardPayment(buildTier(MY_TESTNET_ID_ADDRESS), 'testnet', tokensById)).toBeUndefined();
  });

  it('builds no payment for a mainnet token on testnet', () => {
    expect(buildMintCardPayment(USDT_TIER, 'testnet', tokensById)).toBeUndefined();
  });

  it.each([
    [19.99, 19_990_000n],
    [29.99, 29_990_000n],
    [0.29, 290_000n],
    [1799, 1_799_000_000n],
    [16.99, 16_990_000n],
  ])('converts %s to %s USD₮ units', (price, usdtAmount) => {
    expect(buildMintCardPayment({ ...USDT_TIER, price }, 'mainnet', tokensById)?.amount).toBe(usdtAmount);
  });

  it('rounds the digits past the token decimals half up', () => {
    expect(buildMintCardPayment({ ...USDT_TIER, price: 1.0000005 }, 'mainnet', tokensById)?.amount).toBe(1_000_001n);
    expect(buildMintCardPayment({ ...USDT_TIER, price: 1.0000004 }, 'mainnet', tokensById)?.amount).toBe(1_000_000n);
  });

  it('builds no payment for a token missing from the store or an unusable price', () => {
    expect(buildMintCardPayment(USDT_TIER, 'mainnet', {})).toBeUndefined();
    expect(buildMintCardPayment({ ...USDT_TIER, price: 0 }, 'mainnet', tokensById)).toBeUndefined();
    expect(buildMintCardPayment({ ...USDT_TIER, price: '19.99' as unknown as number }, 'mainnet', tokensById))
      .toBeUndefined();
  });

  it('builds no payment for a price below the token\'s smallest unit', () => {
    expect(buildMintCardPayment({ ...USDT_TIER, price: 0.0000001 }, 'mainnet', tokensById)).toBeUndefined();
  });
});
