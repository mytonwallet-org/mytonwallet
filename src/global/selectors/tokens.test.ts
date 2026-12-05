import type { ApiTokenWithPrice } from '../../api/types';
import type { GlobalState } from '../types';

import {
  BASE,
  ETH,
  ETH_USDT_MAINNET,
  TONCOIN,
} from '../../config';
import { mapValues } from '../../util/iteratees';
import { INITIAL_STATE } from '../initialState';
import { selectAvailableUserForSwapTokens } from './swap';
import { selectAccountTokens, selectTokenInfoUserTokens, selectUserTokenMemoized } from './tokens';

const ACCOUNT_ID = 'mainnet-0';

function buildGlobal(): GlobalState {
  return {
    ...INITIAL_STATE,
    currentAccountId: ACCOUNT_ID,
    accounts: {
      byId: {
        [ACCOUNT_ID]: {
          title: 'Test',
          type: 'mnemonic',
          byChain: {
            ton: { address: 'ton-address' },
            ethereum: { address: '0x0000000000000000000000000000000000000000' },
            base: { address: '0x0000000000000000000000000000000000000000' },
          },
        },
      },
    },
    byAccountId: {
      [ACCOUNT_ID]: {
        balances: {
          byTokenId: {
            [TONCOIN.tokenId]: 1_000_000_000n,
            [ETH.tokenId]: 2_000_000_000_000_000_000n,
          },
        },
      },
    },
    tokenInfo: {
      byTokenId: {
        [TONCOIN.tokenId]: { ...TONCOIN, priceUsd: 5, percentChange24h: 0 },
        [ETH.tokenId]: { ...ETH, priceUsd: 3000, percentChange24h: 100 },
        [BASE.tokenId]: { ...BASE, priceUsd: 3000, percentChange24h: 100 },
        [ETH_USDT_MAINNET.tokenId]: { ...ETH_USDT_MAINNET, priceUsd: 1, percentChange24h: 0 },
      },
    },
    swapTokenInfo: {
      byTokenId: {
        [TONCOIN.tokenId]: { ...TONCOIN, isPopular: true },
      },
    },
  } as GlobalState;
}

describe('selectTokenInfoUserTokens', () => {
  it('uses tokenInfo, not swapTokenInfo, so Settings asset search can find EVM assets', () => {
    const global = buildGlobal();
    const tokens = selectTokenInfoUserTokens(global)!;
    const tokensByTokenId = Object.fromEntries(tokens.map((token) => [token.tokenId, token]));

    expect(Object.keys(tokensByTokenId)).toEqual(expect.arrayContaining([
      TONCOIN.tokenId,
      ETH.tokenId,
      BASE.tokenId,
      ETH_USDT_MAINNET.tokenId,
    ]));
    expect(tokensByTokenId[BASE.tokenId].chain).toBe('base');
    expect(tokensByTokenId[BASE.tokenId].amount).toBe(0n);
    expect(tokensByTokenId[ETH.tokenId].amount).toBe(2_000_000_000_000_000_000n);
    expect(tokensByTokenId[ETH.tokenId].price).toBe(3000);
    expect(tokensByTokenId[ETH.tokenId].change24h).toBe(1);
  });

  it('memoizes the list across unrelated global changes', () => {
    const global = buildGlobal();

    expect(selectTokenInfoUserTokens({
      ...global,
      isBackupWalletModalOpen: true,
    })).toBe(selectTokenInfoUserTokens(global));
  });

  it('keeps the order and picks up the new prices on a price tick', () => {
    const global = buildGlobal();
    const before = selectTokenInfoUserTokens(global)!;
    const tickedGlobal = {
      ...global,
      tokenInfo: {
        byTokenId: mapValues(global.tokenInfo.byTokenId, (token) => ({ ...token, priceUsd: token.priceUsd + 1 })),
      },
    } as GlobalState;
    const after = selectTokenInfoUserTokens(tickedGlobal)!;

    expect(after.map((token) => token.tokenId)).toEqual(before.map((token) => token.tokenId));
    expect(after.find((token) => token.tokenId === ETH.tokenId)!.price).toBe(3001);
  });

  it('re-sorts once a token is added', () => {
    const global = buildGlobal();
    selectTokenInfoUserTokens(global);
    const newToken = { ...TONCOIN, tokenId: 'ton-aaa', name: 'AAA', symbol: 'AAA', priceUsd: 1, percentChange24h: 0 };
    const extendedGlobal = {
      ...global,
      tokenInfo: { byTokenId: { ...global.tokenInfo.byTokenId, [newToken.tokenId]: newToken } },
    } as GlobalState;

    expect(selectTokenInfoUserTokens(extendedGlobal)![0].tokenId).toBe(newToken.tokenId);
  });
});

describe('selectAccountTokens', () => {
  function tick(global: GlobalState, tokenId: string, patch: Partial<ApiTokenWithPrice>) {
    return {
      ...global,
      tokenInfo: {
        byTokenId: { ...global.tokenInfo.byTokenId, [tokenId]: { ...global.tokenInfo.byTokenId[tokenId], ...patch } },
      },
    } as GlobalState;
  }

  it('keeps the list when a price tick leaves the account tokens untouched', () => {
    const global = buildGlobal();
    const first = selectAccountTokens(global, ACCOUNT_ID)!;

    // BASE is not held by the account, so its new price must not rebuild the list
    expect(selectAccountTokens(tick(global, BASE.tokenId, { priceUsd: 1 }), ACCOUNT_ID)).toBe(first);

    const second = selectAccountTokens(tick(global, ETH.tokenId, { priceUsd: 1 }), ACCOUNT_ID)!;
    expect(second).not.toBe(first);
    expect(second.find((token) => token.tokenId === ETH.tokenId)!.priceUsd).toBe(1);
  });

  it('keeps the unrounded 24-hour change next to the rounded one', () => {
    const global = tick(buildGlobal(), ETH.tokenId, { percentChange24h: 1.996 });

    const eth = selectAccountTokens(global, ACCOUNT_ID)!.find((token) => token.tokenId === ETH.tokenId)!;

    expect(eth.change24h).toBe(0.02);
    expect(eth.percentChange24h).toBe(1.996);
  });
});

describe('selectAvailableUserForSwapTokens', () => {
  it('keeps the list of an account without settings across unrelated global changes', () => {
    const global = buildGlobal();

    expect(selectAvailableUserForSwapTokens({ ...global, isBackupWalletModalOpen: true }))
      .toBe(selectAvailableUserForSwapTokens(global));
  });
});

describe('selectUserTokenMemoized', () => {
  it('keeps the token across unrelated global changes', () => {
    const global = buildGlobal();

    expect(selectUserTokenMemoized({ ...global, isBackupWalletModalOpen: true }, ETH.tokenId))
      .toBe(selectUserTokenMemoized(global, ETH.tokenId));
  });
});
