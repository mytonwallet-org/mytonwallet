import type { ApiBalanceByTokenId, ApiCurrencyRates, ApiStakingState } from '../api/types';
import type { AccountSettings, GlobalState } from '../global/types';

import { DEFAULT_STAKING_STATE, STAKED_TON_TOKEN_ID, TONCOIN } from '../config';
import { INITIAL_STATE } from '../global/initialState';
import { selectAccountTokensMemoizedFor } from '../global/selectors/tokens';
import { calculateFullBalance, calculateTotalBalanceValue } from './calculateFullBalance';

const ACCOUNT_ID = 'mainnet-0';
const ONE_TON = 1_000_000_000n; // 9 decimals
const ONE_USDT = 1_000_000n; // 6 decimals
const RATE = '0.9';

const USDT_TOKEN_ID = 'ton-usdt';
const DELETED_TOKEN_ID = 'ton-deleted';
const UNKNOWN_TOKEN_ID = 'ton-unknown'; // present in balances, absent from `tokenInfo`
const PRICELESS_TOKEN_ID = 'ton-priceless';

const TOKEN_INFO = {
  byTokenId: {
    [TONCOIN.tokenId]: { ...TONCOIN, priceUsd: 5, percentChange24h: 1 },
    [STAKED_TON_TOKEN_ID]: {
      ...TONCOIN,
      tokenId: STAKED_TON_TOKEN_ID,
      symbol: 'STAKED',
      priceUsd: 5,
      percentChange24h: 1,
    },
    [USDT_TOKEN_ID]: {
      ...TONCOIN,
      tokenId: USDT_TOKEN_ID,
      symbol: 'USDT',
      decimals: 6,
      priceUsd: 1,
      percentChange24h: 0,
    },
    [DELETED_TOKEN_ID]: { ...TONCOIN, tokenId: DELETED_TOKEN_ID, symbol: 'DEL', priceUsd: 3, percentChange24h: -2 },
    [PRICELESS_TOKEN_ID]: { ...TONCOIN, tokenId: PRICELESS_TOKEN_ID, symbol: 'ZERO', priceUsd: 0, percentChange24h: 0 },
  },
} as unknown as GlobalState['tokenInfo'];

const BALANCES: ApiBalanceByTokenId = {
  [TONCOIN.tokenId]: 3n * ONE_TON / 2n, // 1.5 TON -> $7.5
  [STAKED_TON_TOKEN_ID]: 2n * ONE_TON, // ignored: the staked jetton is counted via the staking state
  [USDT_TOKEN_ID]: 1234n * ONE_USDT / 100n, // 12.34 USDT -> $12.34
  [DELETED_TOKEN_ID]: ONE_TON, // ignored: deleted by the user
  [UNKNOWN_TOKEN_ID]: 5n * ONE_TON, // ignored: no token info
  [PRICELESS_TOKEN_ID]: 7n * ONE_TON, // $0
};

const STAKING_STATES: ApiStakingState[] = [
  { ...DEFAULT_STAKING_STATE, balance: 2n * ONE_TON }, // 2 TON staked -> $10
];

const SETTINGS: AccountSettings = { deletedTokenIds: [DELETED_TOKEN_ID] };
const CURRENCY_RATES = { ...INITIAL_STATE.currencyRates, USD: RATE } as ApiCurrencyRates;

describe('calculateFullBalance 24-hour change', () => {
  it.each([
    { price: 11, change: 10, expectedChange: 9, expectedPercent: 10 },
    { price: 9, change: -10, expectedChange: -9, expectedPercent: -10 },
    { price: 10, change: 0, expectedChange: 0, expectedPercent: 0 },
  ])('uses the same liquid and staked holdings at a $price price', ({
    price, change, expectedChange, expectedPercent,
  }) => {
    const info = {
      byTokenId: {
        [TONCOIN.tokenId]: { ...TONCOIN, priceUsd: price, percentChange24h: change },
        [STAKED_TON_TOKEN_ID]: {
          ...TONCOIN, tokenId: STAKED_TON_TOKEN_ID, priceUsd: 100, percentChange24h: 50,
        },
      },
    };
    const balances = { [TONCOIN.tokenId]: 2n * ONE_TON, [STAKED_TON_TOKEN_ID]: 7n * ONE_TON };
    const states = [
      { ...DEFAULT_STAKING_STATE, balance: 3n * ONE_TON, loyaltyBalance: ONE_TON },
      { ...DEFAULT_STAKING_STATE, id: 'other-pool', balance: 4n * ONE_TON },
    ];
    const tokens = selectAccountTokensMemoizedFor(ACCOUNT_ID)(
      balances, info, {}, false, 'USD', CURRENCY_RATES, true,
    );
    const actual = calculateFullBalance(tokens, states, RATE);

    expect(Number(actual.primaryValue)).toBeCloseTo(10 * price * Number(RATE));
    expect(actual.changeValue).toBe(expectedChange);
    expect(actual.changePercent).toBe(expectedPercent);
    expect(actual.changePrefix).toBe(change > 0 ? 'up' : change < 0 ? 'down' : undefined);
  });
});

describe('calculateTotalBalanceValue', () => {
  it('matches `calculateFullBalance` over the account token list', () => {
    const tokens = selectAccountTokensMemoizedFor(ACCOUNT_ID)(
      BALANCES, TOKEN_INFO, SETTINGS, false, 'USD', CURRENCY_RATES, true,
    );
    const expected = calculateFullBalance(tokens, STAKING_STATES, RATE);
    const actual = calculateTotalBalanceValue(BALANCES, TOKEN_INFO, SETTINGS.deletedTokenIds, STAKING_STATES, RATE);

    expect(actual).toEqual({
      primaryValue: expected.primaryValue,
      primaryWholePart: expected.primaryWholePart,
      primaryFractionPart: expected.primaryFractionPart,
    });
    // (7.5 + 10 + 12.34) * 0.9
    expect(actual.primaryValue).toBe('26.856');
  });

  it('yields zero without balances', () => {
    expect(calculateTotalBalanceValue(undefined, TOKEN_INFO, undefined).primaryValue).toBe('0');
    expect(calculateFullBalance(undefined).primaryValue).toBe('0');
  });
});
