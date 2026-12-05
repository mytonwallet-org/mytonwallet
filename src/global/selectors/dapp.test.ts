import type { ApiBaseCurrency, ApiCurrencyRates, ApiDappTransfer, ApiTokenWithPrice } from '../../api/types';
import type { GlobalState } from '../types';

import { STON_PTON_TOKEN_ID, TONCOIN } from '../../config';
import { INITIAL_STATE } from '../initialState';
import { selectNetworkAccounts } from './accounts';
import {
  selectCurrentDappTransferTotals,
  selectDappSignDataNetworkAccounts,
  selectDappTransferTotalInBaseCurrency,
} from './dapp';

const USDT_TOKEN_ID = 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
const ONE_TON = 1_000_000_000n; // 1 TON, 9 decimals
const ONE_USDT = 1_000_000n; // 1 USDT, 6 decimals

const TOKENS_BY_TOKEN_ID = {
  [TONCOIN.tokenId]: { ...TONCOIN, priceUsd: 5, percentChange24h: 0 },
  [USDT_TOKEN_ID]: {
    ...TONCOIN,
    tokenId: USDT_TOKEN_ID,
    symbol: 'USD₮',
    decimals: 6,
    priceUsd: 1,
    percentChange24h: 0,
  },
} as unknown as Record<string, ApiTokenWithPrice>;

const CURRENCY_RATES = { ...INITIAL_STATE.currencyRates, USD: '1', EUR: '0.5' } as ApiCurrencyRates;
const USD: ApiBaseCurrency = 'USD';

describe('selectDappSignDataNetworkAccounts', () => {
  const byId = {
    '0-mainnet': { title: 'Main' },
    '1-testnet': { title: 'Test' },
  } as unknown as NonNullable<GlobalState['accounts']>['byId'];

  function buildGlobal(accountId?: string) {
    return {
      ...INITIAL_STATE,
      settings: { ...INITIAL_STATE.settings, isTestnet: true },
      accounts: { byId },
      currentDappSignData: { ...INITIAL_STATE.currentDappSignData, accountId },
    } as GlobalState;
  }

  it('follows the network of the request, not the current one', () => {
    expect(Object.keys(selectDappSignDataNetworkAccounts(buildGlobal('0-mainnet'))!)).toEqual(['0-mainnet']);
    expect(Object.keys(selectDappSignDataNetworkAccounts(buildGlobal('1-testnet'))!)).toEqual(['1-testnet']);
  });

  it('keeps its result and the one of the current network while the two networks differ', () => {
    const global = buildGlobal('0-mainnet');
    const requestAccounts = selectDappSignDataNetworkAccounts(global);
    const currentAccounts = selectNetworkAccounts(global);

    expect(selectDappSignDataNetworkAccounts(global)).toBe(requestAccounts);
    expect(selectNetworkAccounts(global)).toBe(currentAccounts);
  });

  it('gives nothing without a request', () => {
    expect(selectDappSignDataNetworkAccounts(buildGlobal())).toBeUndefined();
  });
});

describe('selectDappTransferTotalInBaseCurrency', () => {
  it('sums up every token of the request', () => {
    const total = selectDappTransferTotalInBaseCurrency(
      { [TONCOIN.tokenId]: 2n * ONE_TON, [USDT_TOKEN_ID]: 3n * ONE_USDT },
      TOKENS_BY_TOKEN_ID,
      USD,
      CURRENCY_RATES,
    );

    expect(total).toBe('13');
  });

  it('converts the total into the base currency', () => {
    const total = selectDappTransferTotalInBaseCurrency(
      { [TONCOIN.tokenId]: ONE_TON },
      TOKENS_BY_TOKEN_ID,
      'EUR',
      CURRENCY_RATES,
    );

    expect(total).toBe('2.5');
  });

  it('skips tokens with an unknown price', () => {
    const tokensByTokenId = {
      ...TOKENS_BY_TOKEN_ID,
      [USDT_TOKEN_ID]: { ...TOKENS_BY_TOKEN_ID[USDT_TOKEN_ID], priceUsd: undefined },
    } as unknown as Record<string, ApiTokenWithPrice>;

    const total = selectDappTransferTotalInBaseCurrency(
      { [TONCOIN.tokenId]: ONE_TON, [USDT_TOKEN_ID]: 1000n * ONE_USDT },
      tokensByTokenId,
      USD,
      CURRENCY_RATES,
    );

    expect(total).toBe('5');
  });

  it('does not count pTON on top of the Toncoin it wraps', () => {
    const tokensByTokenId = {
      ...TOKENS_BY_TOKEN_ID,
      [STON_PTON_TOKEN_ID]: { ...TOKENS_BY_TOKEN_ID[TONCOIN.tokenId], tokenId: STON_PTON_TOKEN_ID },
    } as unknown as Record<string, ApiTokenWithPrice>;

    const total = selectDappTransferTotalInBaseCurrency(
      { [TONCOIN.tokenId]: ONE_TON, [STON_PTON_TOKEN_ID]: ONE_TON },
      tokensByTokenId,
      USD,
      CURRENCY_RATES,
    );

    expect(total).toBe('5');
  });

  it('returns nothing when the total is not above half a dollar', () => {
    const total = selectDappTransferTotalInBaseCurrency(
      { [TONCOIN.tokenId]: ONE_TON / 10n },
      TOKENS_BY_TOKEN_ID,
      USD,
      CURRENCY_RATES,
    );

    expect(total).toBeUndefined();
  });

  it('returns nothing when no token has a known price', () => {
    const total = selectDappTransferTotalInBaseCurrency({ 'ton-nft': 1n }, TOKENS_BY_TOKEN_ID, USD, CURRENCY_RATES);

    expect(total).toBeUndefined();
  });
});

describe('selectCurrentDappTransferTotals', () => {
  function makeTransfer(overrides: Partial<ApiDappTransfer> = {}): ApiDappTransfer {
    return {
      chain: 'ton',
      toAddress: 'EQ-recipient',
      normalizedAddress: 'EQ-recipient',
      displayedToAddress: 'EQ-recipient',
      amount: ONE_TON,
      networkFee: 0n,
      isDangerous: false,
      ...overrides,
    };
  }

  function selectTotals(transactions: ApiDappTransfer[]) {
    const global = { ...INITIAL_STATE, currentDappTransfer: { transactions } } as unknown as GlobalState;
    return selectCurrentDappTransferTotals(global);
  }

  it('flags a request where any message carries a state init', () => {
    const { hasStateInit, isDangerous } = selectTotals([
      makeTransfer(),
      makeTransfer({ stateInit: 'te6cckEBAQEAAgAAAEysuc0=' }),
    ]);

    expect(hasStateInit).toBe(true);
    expect(isDangerous).toBe(false);
  });

  it('does not flag a request without a state init', () => {
    expect(selectTotals([makeTransfer(), makeTransfer()]).hasStateInit).toBe(false);
  });
});
