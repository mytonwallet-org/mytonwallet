import type { ApiBaseCurrency, ApiChain, ApiTokenWithPrice } from '../../api/types';
import type { GlobalState } from '../types';

import {
  BASE,
  BITCOIN,
  BITCOINCASH,
  ETH,
  SOLANA,
  SOLANA_USDT_MAINNET,
  TON_USDT_MAINNET,
  TONCOIN,
  TRC20_USDT_MAINNET,
  TRX,
} from '../../config';
import { CHAIN_ORDER, getChainConfig } from '../../util/chain';
import { INITIAL_STATE } from '../initialState';
import {
  selectDefaultOnRampChain,
  selectIsOffRampAllowed,
  selectIsOnRampAllowed,
  selectTokenMatchingCurrentTransferAddressSlow,
} from './transfer';

const ACCOUNT_ID = 'test-account';
const TON_ADDRESS = 'EQAIsixsrb93f9kDyplo_bK5OdgW5r0WCcIJZdGOUG1B282S';
const TRON_ADDRESS = 'TBvwz11CKdgBymTtF7Q6UfhGWQyEqNrodT';
const SOL_ADDRESS = '35YT7tt9edJbroEKaC3T3XY4cLNWKtVzmyTEfW8LHPEA';
const EVM_ADDRESS = '0x742d35Cc6634C0532925a3b844Bc454e4438f44e';
const BITCOIN_LEGACY_ADDRESS = '1BoatSLRHtKNngkdXEeobR76b53LETtpyT';
const BITCOIN_SEGWIT_ADDRESS = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq';
const TRON_ORDINARY_TOKEN_ID = 'tron:TOrdinaryToken';
const TON_18_DECIMALS_TOKEN_ID = 'ton:EQ18DecimalsToken';

const TOKEN_INFO: Record<string, Partial<ApiTokenWithPrice>> = {
  [BASE.tokenId]: { ...BASE, priceUsd: 3000, percentChange24h: 0 },
  [BITCOIN.tokenId]: { ...BITCOIN, priceUsd: 60_000, percentChange24h: 0 },
  [BITCOINCASH.tokenId]: { ...BITCOINCASH, priceUsd: 400, percentChange24h: 0 },
  [ETH.tokenId]: { ...ETH, priceUsd: 3000, percentChange24h: 0 },
  [TONCOIN.tokenId]: { ...TONCOIN, priceUsd: 5, percentChange24h: 0 },
  [TON_USDT_MAINNET.tokenId]: { ...TON_USDT_MAINNET, priceUsd: 1, percentChange24h: 0 },
  [TRX.tokenId]: { ...TRX, priceUsd: 0.1, percentChange24h: 0 },
  [TRC20_USDT_MAINNET.tokenId]: { ...TRC20_USDT_MAINNET, priceUsd: 1, percentChange24h: 0 },
  [SOLANA.tokenId]: { ...SOLANA, priceUsd: 150, percentChange24h: 0 },
  [SOLANA_USDT_MAINNET.tokenId]: { ...SOLANA_USDT_MAINNET, priceUsd: 1, percentChange24h: 0 },
  [TRON_ORDINARY_TOKEN_ID]: {
    tokenId: TRON_ORDINARY_TOKEN_ID, chain: 'tron', decimals: 6, priceUsd: 1, percentChange24h: 0,
  },
  [TON_18_DECIMALS_TOKEN_ID]: {
    tokenId: TON_18_DECIMALS_TOKEN_ID, chain: 'ton', decimals: 18, priceUsd: 4000, percentChange24h: 0,
  },
};

/**
 * Builds a minimal GlobalState for testing selectTokenMatchingCurrentTransferAddressSlow.
 *
 * The set of chains available in the account is derived automatically from the
 * `chain` field of each token tokenId present in `balances`.
 */
function buildGlobal(
  tokenId: string,
  toAddress: string | undefined,
  balances: Record<string, bigint>,
): GlobalState {
  const byChain: Record<string, unknown> = {};
  for (const tokenId of Object.keys(balances)) {
    const info = TOKEN_INFO[tokenId];
    if (info?.chain) byChain[info.chain] = { address: getChainConfig(info.chain).feeCheckAddress };
  }

  const tokenInfoByTokenId = Object.fromEntries(
    Object.keys(balances)
      .filter((tokenId) => tokenId in TOKEN_INFO)
      .map((tokenId) => [tokenId, TOKEN_INFO[tokenId]]),
  );

  return {
    ...INITIAL_STATE,
    currentAccountId: ACCOUNT_ID,
    currentTransfer: {
      ...INITIAL_STATE.currentTransfer,
      tokenId,
      toAddress,
    },
    accounts: {
      byId: { [ACCOUNT_ID]: { title: 'Test', type: 'mnemonic', byChain } },
    } as GlobalState['accounts'],
    tokenInfo: { byTokenId: tokenInfoByTokenId } as GlobalState['tokenInfo'],
    byAccountId: {
      [ACCOUNT_ID]: {
        balances: { byTokenId: balances },
        nfts: { byAddress: {} },
      } as GlobalState['byAccountId'][string],
    },
    settings: {
      ...INITIAL_STATE.settings,
      isTestnet: false,
      byAccountId: { [ACCOUNT_ID]: {} },
    },
  };
}

describe('selectTokenMatchingCurrentTransferAddressSlow', () => {
  describe('no-op conditions', () => {
    it('returns the current token when toAddress is empty', () => {
      const global = buildGlobal(TONCOIN.tokenId, undefined, {
        [TONCOIN.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TONCOIN.tokenId);
    });

    it('returns the current token when the address belongs to the current chain (TON → TON)', () => {
      const global = buildGlobal(TONCOIN.tokenId, TON_ADDRESS, {
        [TONCOIN.tokenId]: 1_000_000_000n,
        [TRX.tokenId]: 1_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TONCOIN.tokenId);
    });

    it('returns the current token when the address belongs to the current chain (TRON → TRON)', () => {
      const global = buildGlobal(TRX.tokenId, TRON_ADDRESS, {
        [TRX.tokenId]: 1_000_000n,
        [TONCOIN.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TRX.tokenId);
    });

    it('keeps Base when pasting an address shared with Ethereum', () => {
      const global = buildGlobal(BASE.tokenId, EVM_ADDRESS, {
        [BASE.tokenId]: 1_000_000_000_000_000_000n,
        [ETH.tokenId]: 1_000_000_000_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(BASE.tokenId);
    });

    it('keeps BCH when pasting a legacy address shared with Bitcoin', () => {
      const global = buildGlobal(BITCOINCASH.tokenId, BITCOIN_LEGACY_ADDRESS, {
        [BITCOINCASH.tokenId]: 100_000_000n,
        [BITCOIN.tokenId]: 100_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(BITCOINCASH.tokenId);
    });

    it('keeps Base while entering a shared address prefix', () => {
      // The account has TON because TON is checked first and the start of an EVM address also fits the TON format
      const global = buildGlobal(BASE.tokenId, EVM_ADDRESS.slice(0, 8), {
        [BASE.tokenId]: 1_000_000_000_000_000_000n,
        [ETH.tokenId]: 1_000_000_000_000_000_000n,
        [TONCOIN.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(BASE.tokenId);
    });
  });

  it('selects BTC from BCH when the address format is exclusive to Bitcoin', () => {
    const global = buildGlobal(BITCOINCASH.tokenId, BITCOIN_SEGWIT_ADDRESS, {
      [BITCOINCASH.tokenId]: 100_000_000n,
      [BITCOIN.tokenId]: 100_000_000n,
    });

    expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(BITCOIN.tokenId);
  });

  describe('chain switching from TON', () => {
    it('selects TRX when pasting a TRON address while Toncoin is current', () => {
      const global = buildGlobal(TONCOIN.tokenId, TRON_ADDRESS, {
        [TONCOIN.tokenId]: 1_000_000_000n,
        [TRX.tokenId]: 1_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TRX.tokenId);
    });

    it('selects SOL when pasting a Solana address while Toncoin is current', () => {
      const global = buildGlobal(TONCOIN.tokenId, SOL_ADDRESS, {
        [TONCOIN.tokenId]: 1_000_000_000n,
        [SOLANA.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(SOLANA.tokenId);
    });
  });

  describe('chain switching from Solana (Bug 1: TRON address overlaps Solana regex)', () => {
    it('selects BTC when a legacy Bitcoin address also matches the Solana format', () => {
      const global = buildGlobal(SOLANA.tokenId, BITCOIN_LEGACY_ADDRESS, {
        [SOLANA.tokenId]: 1_000_000_000n,
        [BITCOIN.tokenId]: 100_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(BITCOIN.tokenId);
    });

    it('selects TRX when pasting a TRON address while SOL is current', () => {
      const global = buildGlobal(SOLANA.tokenId, TRON_ADDRESS, {
        [SOLANA.tokenId]: 1_000_000_000n,
        [TRX.tokenId]: 1_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TRX.tokenId);
    });

    it('selects Toncoin when pasting a TON address while SOL is current', () => {
      const global = buildGlobal(SOLANA.tokenId, TON_ADDRESS, {
        [SOLANA.tokenId]: 1_000_000_000n,
        [TONCOIN.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TONCOIN.tokenId);
    });
  });

  describe('native → native token preference', () => {
    it('prefers Toncoin (native) over TON USDT when TRX is current', () => {
      const global = buildGlobal(TRX.tokenId, TON_ADDRESS, {
        [TRX.tokenId]: 1_000_000n,
        [TONCOIN.tokenId]: 100_000_000n,
        [TON_USDT_MAINNET.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TONCOIN.tokenId);
    });

    it('prefers Toncoin (native) over TON USDT when SOL is current', () => {
      const global = buildGlobal(SOLANA.tokenId, TON_ADDRESS, {
        [SOLANA.tokenId]: 1_000_000_000n,
        [TONCOIN.tokenId]: 100_000_000n,
        [TON_USDT_MAINNET.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TONCOIN.tokenId);
    });

    it('prefers TRX (native) over TRON USDT when Toncoin is current', () => {
      const global = buildGlobal(TONCOIN.tokenId, TRON_ADDRESS, {
        [TONCOIN.tokenId]: 1_000_000_000n,
        [TRX.tokenId]: 1_000_000n,
        [TRC20_USDT_MAINNET.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TRX.tokenId);
    });
  });

  describe('USDT cross-chain preference (Bug 2)', () => {
    it('prefers TRON USDT over TRX when TON USDT is current', () => {
      const global = buildGlobal(TON_USDT_MAINNET.tokenId, TRON_ADDRESS, {
        [TON_USDT_MAINNET.tokenId]: 1_000_000n,
        [TRC20_USDT_MAINNET.tokenId]: 1_000_000n,
        [TRX.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TRC20_USDT_MAINNET.tokenId);
    });

    it('prefers Solana USDT over SOL when TON USDT is current', () => {
      const global = buildGlobal(TON_USDT_MAINNET.tokenId, SOL_ADDRESS, {
        [TON_USDT_MAINNET.tokenId]: 1_000_000n,
        [SOLANA_USDT_MAINNET.tokenId]: 1_000_000n,
        [SOLANA.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(SOLANA_USDT_MAINNET.tokenId);
    });

    it('falls back to the max-balance token when the target chain has no USDT in the account', () => {
      const global = buildGlobal(TON_USDT_MAINNET.tokenId, SOL_ADDRESS, {
        [TON_USDT_MAINNET.tokenId]: 1_000_000n,
        [SOLANA.tokenId]: 1_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(SOLANA.tokenId);
    });
  });

  describe('max-balance fallback', () => {
    it('compares the token values rather than the amounts in the smallest units', () => {
      const global = buildGlobal(TRON_ORDINARY_TOKEN_ID, TON_ADDRESS, {
        [TRON_ORDINARY_TOKEN_ID]: 1_000_000n,
        [TON_18_DECIMALS_TOKEN_ID]: 1_800_000_000_000_000n,
        [TONCOIN.tokenId]: 1_000_000_000_000n,
      });

      expect(selectTokenMatchingCurrentTransferAddressSlow(global)).toBe(TONCOIN.tokenId);
    });
  });
});

describe('ramp availability by allowed currencies', () => {
  function buildRestrictedGlobal(allowedOnOffRampCurrencies?: ApiBaseCurrency[]): GlobalState {
    return {
      ...INITIAL_STATE,
      restrictions: { ...INITIAL_STATE.restrictions, allowedOnOffRampCurrencies },
    };
  }

  it('allows both ramps when the server list is absent', () => {
    const global = buildRestrictedGlobal(undefined);

    expect(selectIsOnRampAllowed(global, 'ton')).toBe(true);
    expect(selectIsOffRampAllowed(global, 'ton')).toBe(true);
  });

  it('hides both ramps when the server list is empty', () => {
    const global = buildRestrictedGlobal([]);

    expect(selectIsOnRampAllowed(global, 'ton')).toBe(false);
    expect(selectIsOffRampAllowed(global, 'ton')).toBe(false);
  });

  it('keeps the on-ramp when only off-ramp currencies are gone', () => {
    const global = buildRestrictedGlobal(['USD']);

    expect(selectIsOnRampAllowed(global, 'ton')).toBe(true);
    expect(selectIsOffRampAllowed(global, 'ton')).toBe(false);
  });

  it('hides the off-ramp outside TON when RUB is the only allowed currency', () => {
    const global = buildRestrictedGlobal(['RUB']);

    expect(selectIsOffRampAllowed(global, 'tron')).toBe(false);
    expect(selectIsOffRampAllowed(global, 'ton')).toBe(true);
  });

  it('hides the on-ramp on Tron when RUB is the only allowed currency', () => {
    const global = buildRestrictedGlobal(['RUB']);

    expect(selectIsOnRampAllowed(global, 'tron')).toBe(false);
    expect(selectIsOnRampAllowed(global, 'ton')).toBe(true);
  });

  function buildAccountGlobal(chains: ApiChain[], allowedOnOffRampCurrencies?: ApiBaseCurrency[]): GlobalState {
    const byChain = Object.fromEntries(chains.map((chain) => [chain, { address: TON_ADDRESS }]));

    return {
      ...buildRestrictedGlobal(allowedOnOffRampCurrencies),
      currentAccountId: ACCOUNT_ID,
      accounts: { byId: { [ACCOUNT_ID]: { title: 'Test', type: 'mnemonic', byChain } } } as GlobalState['accounts'],
    };
  }

  describe('selectDefaultOnRampChain', () => {
    it('skips a leading chain the ramp does not serve', () => {
      expect(selectDefaultOnRampChain(buildAccountGlobal(['monad', 'robinhood']))).toBe('robinhood');
    });

    it('keeps the account order among the chains it does serve', () => {
      expect(selectDefaultOnRampChain(buildAccountGlobal(['solana', 'ton']))).toBe('ton');
    });

    it('answers nothing when the account has nothing to buy on', () => {
      expect(selectDefaultOnRampChain(buildAccountGlobal(['monad']))).toBeUndefined();
    });

    // The Buy button reads this and nothing else, so an answer the ramp then refuses would be a button
    // whose own click declines
    it('never answers with a chain the on-ramp refuses', () => {
      const allowedLists: (ApiBaseCurrency[] | undefined)[] = [undefined, [], ['USD'], ['RUB']];

      for (const allowed of allowedLists) {
        const global = buildAccountGlobal(CHAIN_ORDER, allowed);
        const chain = selectDefaultOnRampChain(global);

        expect(chain === undefined || selectIsOnRampAllowed(global, chain)).toBe(true);
      }
    });
  });

  // Both selectors are the choke point their entry points dispatch through, so a chain the ramp does
  // not serve has to be refused there and not only in whichever component happens to remember
  it('refuses both ramps on a chain that does not support them', () => {
    const global = buildRestrictedGlobal(undefined);

    for (const chain of CHAIN_ORDER) {
      expect(selectIsOnRampAllowed(global, chain)).toBe(getChainConfig(chain).isOnRampSupported);
      expect(selectIsOffRampAllowed(global, chain)).toBe(getChainConfig(chain).isOffRampSupported);
    }
  });
});
