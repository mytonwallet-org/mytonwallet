import type { ApiSwapDefaultsRequest, ApiToken } from '../types';

import {
  ETH, ETH_USDC_MAINNET, ETH_USDT_MAINNET, MONAD, ROBINHOOD, SOLANA, SOLANA_USDC_MAINNET, SOLANA_USDT_MAINNET,
  TON_USDT_MAINNET, TON_USDT_TESTNET, TONCOIN,
} from '../../config';
import { resolveSwapDefaults } from './swapDefaults';

const stock: ApiToken = { tokenId: 'solana-nvdax', name: 'NVIDIA', symbol: 'NVDAx', decimals: 6, chain: 'solana' };

function resolve(overrides: Partial<ApiSwapDefaultsRequest> = {}) {
  return resolveSwapDefaults({
    accountChains: ['solana', 'ethereum', 'ton'],
    network: 'mainnet',
    balancesUsdByTokenId: {},
    ...overrides,
  });
}

const priorities: {
  name: string;
  fixed: ApiToken;
  request?: Partial<ApiSwapDefaultsRequest>;
  sellOpposite: ApiToken;
  buyOpposite: ApiToken;
}[] = [
  {
    name: 'native: a tiny same-chain stable balance precedes richer foreign holdings',
    fixed: SOLANA,
    request: { balancesUsdByTokenId: {
      [SOLANA_USDC_MAINNET.tokenId]: 0.000001, [TON_USDT_MAINNET.tokenId]: 1000, [ETH.tokenId]: 2000,
    } },
    sellOpposite: SOLANA_USDC_MAINNET, buyOpposite: SOLANA_USDC_MAINNET,
  },
  {
    name: 'native: foreign stablecoins precede foreign native tokens',
    fixed: SOLANA,
    request: { balancesUsdByTokenId: {
      [TON_USDT_MAINNET.tokenId]: 20, [ETH_USDC_MAINNET.tokenId]: 10, [ETH.tokenId]: 2000,
    } },
    sellOpposite: SOLANA_USDT_MAINNET, buyOpposite: TON_USDT_MAINNET,
  },
  {
    name: 'native: foreign native tokens are the last funded option',
    fixed: SOLANA,
    request: { balancesUsdByTokenId: { [ETH.tokenId]: 2000, [TONCOIN.tokenId]: 2 } },
    sellOpposite: SOLANA_USDT_MAINNET, buyOpposite: ETH,
  },
  {
    name: 'native: owning only the fixed asset still falls back to its stablecoin',
    fixed: SOLANA,
    request: { balancesUsdByTokenId: { [SOLANA.tokenId]: 10000 } },
    sellOpposite: SOLANA_USDT_MAINNET, buyOpposite: SOLANA_USDT_MAINNET,
  },
  {
    name: 'stablecoin: same-chain native comes first',
    fixed: SOLANA_USDC_MAINNET,
    request: { balancesUsdByTokenId: {
      [SOLANA.tokenId]: 1e-7, [TON_USDT_MAINNET.tokenId]: 1000, [ETH.tokenId]: 2000,
    } },
    sellOpposite: SOLANA, buyOpposite: SOLANA,
  },
  {
    name: 'stablecoin: another stablecoin on the same chain is not a candidate',
    fixed: SOLANA_USDC_MAINNET,
    request: { balancesUsdByTokenId: {
      [SOLANA_USDT_MAINNET.tokenId]: 10000, [TON_USDT_MAINNET.tokenId]: 0.000001, [ETH.tokenId]: 2000,
    } },
    sellOpposite: SOLANA, buyOpposite: TON_USDT_MAINNET,
  },
  {
    name: 'stablecoin: foreign native is used when earlier options have no balance',
    fixed: SOLANA_USDC_MAINNET,
    request: { balancesUsdByTokenId: { [ETH.tokenId]: 2e-15 } },
    sellOpposite: SOLANA, buyOpposite: ETH,
  },
  {
    name: 'stablecoin: all-zero balances fall back to same-chain native',
    fixed: SOLANA_USDC_MAINNET,
    sellOpposite: SOLANA, buyOpposite: SOLANA,
  },
  {
    name: 'ordinary token: same-chain stablecoins precede same-chain native',
    fixed: stock,
    request: { balancesUsdByTokenId: { [SOLANA_USDC_MAINNET.tokenId]: 0.000001, [SOLANA.tokenId]: 100 } },
    sellOpposite: SOLANA_USDC_MAINNET, buyOpposite: SOLANA_USDC_MAINNET,
  },
  {
    name: 'ordinary token: same-chain native precedes foreign stablecoins',
    fixed: stock,
    request: { balancesUsdByTokenId: { [SOLANA.tokenId]: 1e-7, [TON_USDT_MAINNET.tokenId]: 1000 } },
    sellOpposite: SOLANA_USDT_MAINNET, buyOpposite: SOLANA,
  },
  {
    name: 'ordinary token: foreign stablecoins precede foreign native',
    fixed: stock,
    request: { balancesUsdByTokenId: { [TON_USDT_MAINNET.tokenId]: 0.000001, [ETH.tokenId]: 2000 } },
    sellOpposite: SOLANA_USDT_MAINNET, buyOpposite: TON_USDT_MAINNET,
  },
  {
    name: 'ordinary token: foreign native is the last funded option',
    fixed: stock,
    request: { balancesUsdByTokenId: { [ETH.tokenId]: 2e-15 } },
    sellOpposite: SOLANA_USDT_MAINNET, buyOpposite: ETH,
  },
  {
    name: 'ordinary token: all-zero balances fall back to same-chain stablecoin',
    fixed: stock,
    sellOpposite: SOLANA_USDT_MAINNET, buyOpposite: SOLANA_USDT_MAINNET,
  },
  {
    name: 'missing local stablecoin: a valid foreign stable precedes a funded foreign native for sales',
    fixed: ROBINHOOD,
    request: { accountChains: ['solana', 'ethereum', 'robinhood'], balancesUsdByTokenId: {
      [ETH.tokenId]: 2000, [SOLANA.tokenId]: 100,
    } },
    sellOpposite: SOLANA_USDT_MAINNET, buyOpposite: ETH,
  },
  {
    name: 'no configured stablecoins: foreign native is valid even with zero balance',
    fixed: ROBINHOOD,
    request: { accountChains: ['robinhood', 'monad'] },
    sellOpposite: MONAD, buyOpposite: MONAD,
  },
];

describe('resolveSwapDefaults', () => {
  describe.each(priorities)('$name', ({ fixed, request, sellOpposite, buyOpposite }) => {
    it('selling picks the first valid candidate', () => {
      const result = resolve({ ...request, tokenIn: fixed });
      expect(result.tokenIn).toEqual(fixed);
      expect(result.tokenOut?.tokenId).toBe(sellOpposite.tokenId);
      expect(result.tokenIn?.tokenId).not.toBe(result.tokenOut?.tokenId);
      expect(Object.keys(result).sort()).toEqual(['tokenIn', 'tokenOut']);
    });

    it('buying picks the first funded candidate or the first candidate if all are zero', () => {
      const result = resolve({ ...request, tokenOut: fixed });
      expect(result.tokenOut).toEqual(fixed);
      expect(result.tokenIn?.tokenId).toBe(buyOpposite.tokenId);
      expect(result.tokenIn?.tokenId).not.toBe(result.tokenOut?.tokenId);
    });
  });

  it('ranks balances by USD value within a priority group', () => {
    const result = resolve({ tokenOut: stock, balancesUsdByTokenId: {
      [ETH.tokenId]: 2000, [TONCOIN.tokenId]: 1000,
    } });
    expect(result.tokenIn?.tokenId).toBe(ETH.tokenId);
  });

  it('ignores ordinary holdings when choosing a destination for native sales', () => {
    const result = resolve({ tokenIn: SOLANA, balancesUsdByTokenId: { [stock.tokenId]: 1e14 } });
    expect(result.tokenOut?.tokenId).toBe(SOLANA_USDT_MAINNET.tokenId);
  });

  it('chooses the two largest basic holdings for an empty form without a chain', () => {
    const result = resolve({ balancesUsdByTokenId: {
      [ETH.tokenId]: 2000, [TON_USDT_MAINNET.tokenId]: 1000, [stock.tokenId]: 1e8,
    } });
    expect(result.tokenIn?.tokenId).toBe(ETH.tokenId);
    expect(result.tokenOut?.tokenId).toBe(TON_USDT_MAINNET.tokenId);
  });

  it('uses a same-chain counterpart when only one basic holding is funded', () => {
    const result = resolve({ balancesUsdByTokenId: { [TON_USDT_MAINNET.tokenId]: 0.000001 } });
    expect(result.tokenIn?.tokenId).toBe(TON_USDT_MAINNET.tokenId);
    expect(result.tokenOut?.tokenId).toBe(TONCOIN.tokenId);
  });

  it('uses UI account order for an empty wallet and ignores ordinary holdings', () => {
    const result = resolve(
      { accountChains: ['ethereum', 'solana'], balancesUsdByTokenId: { [stock.tokenId]: 100000 } },
    );
    expect(result.tokenIn?.tokenId).toBe(ETH.tokenId);
    expect(result.tokenOut?.tokenId).toBe(ETH_USDT_MAINNET.tokenId);
  });

  it('preserves both explicit sides even without balances or an account chain', () => {
    expect(resolve({ tokenIn: ETH, tokenOut: stock, accountChains: [] }))
      .toEqual({ tokenIn: ETH, tokenOut: stock });
  });

  it('does not treat a token with a stablecoin symbol as a configured stablecoin', () => {
    const impostor = { ...stock, tokenId: 'solana-impostor', symbol: 'USDC' };
    const result = resolve({ tokenOut: impostor, balancesUsdByTokenId: { [SOLANA_USDC_MAINNET.tokenId]: 1 } });
    expect(result.tokenIn?.tokenId).toBe(SOLANA_USDC_MAINNET.tokenId);
  });

  it('treats unpriced holdings as zero USD and uses the first valid fallback', () => {
    const result = resolve({ tokenOut: stock, balancesUsdByTokenId: { [ETH.tokenId]: 0 } });
    expect(result.tokenIn?.tokenId).toBe(SOLANA_USDT_MAINNET.tokenId);
  });

  it('ignores balances from chains outside the account', () => {
    const result = resolve(
      { accountChains: ['solana'], tokenOut: stock, balancesUsdByTokenId: { [ETH.tokenId]: 2e-15 } },
    );
    expect(result.tokenIn?.tokenId).toBe(SOLANA_USDT_MAINNET.tokenId);
  });

  it('uses a stablecoin from the selected network', () => {
    const result = resolve({ accountChains: ['ton'], network: 'testnet', tokenIn: TONCOIN });
    expect(result.tokenOut?.tokenId).toBe(TON_USDT_TESTNET.tokenId);
  });

  it('leaves either missing side empty when no distinct configured token exists', () => {
    expect(resolve({ accountChains: ['robinhood'] })).toEqual({ tokenIn: ROBINHOOD, tokenOut: undefined });
    expect(resolve({ accountChains: ['robinhood'], tokenIn: ROBINHOOD }))
      .toEqual({ tokenIn: ROBINHOOD, tokenOut: undefined });
    expect(resolve({ accountChains: ['robinhood'], tokenOut: ROBINHOOD }))
      .toEqual({ tokenIn: undefined, tokenOut: ROBINHOOD });
  });

  it('leaves an empty form empty when no account chain is available', () => {
    expect(resolve({ accountChains: [] })).toEqual({ tokenIn: undefined, tokenOut: undefined });
  });
});
