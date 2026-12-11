import { SwapType } from '../swap/types';

import { ETH_USDT_MAINNET, SOLANA_USDC_MAINNET, TON_USDT_MAINNET, TRC20_USDT_MAINNET } from '../../config';
import { fromDecimal } from '../decimals';
import { explainSwapFee, getMaxSwapAmount, isBalanceSufficientForSwap, shouldSwapBeGasless } from './swapFee';

describe('getMaxSwapAmount diesel reserve', () => {
  it('keeps a TON backend Max that already includes diesel inside fromAmount', () => {
    // 5 USDT gross quote with 0.2 USDT diesel taken from inside fromAmount
    expect(getMaxSwapAmount({
      swapType: SwapType.OnChain,
      route: 'dex',
      tokenInBalance: fromDecimal('5', TON_USDT_MAINNET.decimals),
      tokenIn: TON_USDT_MAINNET,
      fullNetworkFee: { token: '0.2', native: '0' },
      maxAmountFromBackend: fromDecimal('5', TON_USDT_MAINNET.decimals),
    })).toBe(fromDecimal('5', TON_USDT_MAINNET.decimals));
  });

  it('does not shrink a TON wallet Max by diesel that the route takes from fromAmount', () => {
    expect(getMaxSwapAmount({
      swapType: SwapType.OnChain,
      route: 'dex',
      tokenInBalance: fromDecimal('5', TON_USDT_MAINNET.decimals),
      tokenIn: TON_USDT_MAINNET,
      fullNetworkFee: { token: '0.2', native: '0' },
      maxAmountFromBackend: undefined,
    })).toBe(fromDecimal('5', TON_USDT_MAINNET.decimals));
  });

  it('leaves EVM paymaster diesel outside the quoted fromAmount', () => {
    expect(getMaxSwapAmount({
      swapType: SwapType.OnChain,
      route: 'dex',
      tokenInBalance: fromDecimal('5', ETH_USDT_MAINNET.decimals),
      tokenIn: ETH_USDT_MAINNET,
      fullNetworkFee: { token: '0.2', native: '0' },
      maxAmountFromBackend: fromDecimal('5', ETH_USDT_MAINNET.decimals),
    })).toBe(fromDecimal('4.8', ETH_USDT_MAINNET.decimals));
  });
});

describe('explainSwapFee with a diesel', () => {
  const BNB_USDT_TOKEN_ID = 'bnb:0x55d398326f99059fF775485246999027B3197955';
  const gasless = {
    swapType: SwapType.CrosschainFromWallet,
    route: 'dex' as const,
    dieselStatus: 'available' as const,
    dieselFee: '0.026',
  };

  it('takes the whole EVM network fee in the token, leaving the native balance untouched', () => {
    // 0.00706 BNB on the wallet, less than the 0.0105 BNB fee, so a paymaster pays it in USDT
    expect(explainSwapFee({
      ...gasless,
      tokenInId: BNB_USDT_TOKEN_ID,
      networkFee: '0.0105',
      realNetworkFee: '0.0105',
      nativeTokenInBalance: 7_060_987_237_971_386n,
    })).toEqual({
      isGasless: true,
      fullFee: { precision: 'lessThan', terms: { token: '0.026' }, networkTerms: { token: '0.026' } },
      realFee: { precision: 'lessThan', terms: { token: '0.026' }, networkTerms: { token: '0.026' } },
    });
  });

  it('pays only the missing part of a TON network fee with the diesel', () => {
    const { fullFee } = explainSwapFee({
      ...gasless,
      swapType: SwapType.OnChain,
      tokenInId: TON_USDT_MAINNET.tokenId,
      networkFee: '0.3',
      realNetworkFee: '0.3',
      dieselFee: '0.5',
      nativeTokenInBalance: fromDecimal('0.1', 9),
    });

    expect(fullFee?.terms).toEqual({ token: '0.5', native: '0.1' });
  });
});

describe('a swap whose send path costs more than the swap call', () => {
  // The fee of the swap call alone against the batch that really goes out
  const swap = {
    swapType: SwapType.OnChain,
    route: 'dex' as const,
    dieselStatus: 'not-available' as const,
    tokenInId: ETH_USDT_MAINNET.tokenId,
    networkFee: '0.0000516',
    realNetworkFee: '0.0000072',
  };

  function isSufficient(nativeTokenInBalance: bigint) {
    const { fullFee } = explainSwapFee({ ...swap, nativeTokenInBalance });

    return isBalanceSufficientForSwap({
      swapType: swap.swapType,
      route: swap.route,
      amountIn: '2.65',
      tokenIn: ETH_USDT_MAINNET,
      tokenInBalance: fromDecimal('2.65', ETH_USDT_MAINNET.decimals),
      nativeTokenInBalance,
      fullNetworkFee: fullFee?.networkTerms,
      maxAmountFromBackend: undefined,
    });
  }

  it('refuses a wallet that covers the swap call but not the batch', () => {
    expect(isSufficient(fromDecimal('0.00001149', 18))).toBe(false);
  });

  it('accepts a wallet that covers the batch', () => {
    expect(isSufficient(fromDecimal('0.0000516', 18))).toBe(true);
  });

  it('shows the fee the swap is expected to cost and what the wallet must hold for it', () => {
    expect(explainSwapFee({ ...swap, nativeTokenInBalance: fromDecimal('0.0001', 18) })).toMatchObject({
      isGasless: false,
      fullFee: { precision: 'lessThan', networkTerms: { native: '0.0000516' } },
      realFee: { precision: 'approximate', networkTerms: { native: '0.0000072' } },
      excessFee: '0.0000444',
    });
  });
});

describe('a CEX deposit from a wallet without the native token', () => {
  // 356.218776 USDC and no SOL, against a 0.005 SOL transfer fee that the relayer takes as 0.35 USDC
  const balance = fromDecimal('356.218776', SOLANA_USDC_MAINNET.decimals);
  const deposit = {
    swapType: SwapType.OnChain,
    route: 'cex' as const,
    tokenInId: SOLANA_USDC_MAINNET.tokenId,
    networkFee: '0.005',
    realNetworkFee: '0.005',
    nativeTokenInBalance: 0n,
  };

  function isSufficient(amountIn: string, swap: Parameters<typeof explainSwapFee>[0]) {
    const { fullFee } = explainSwapFee(swap);

    return isBalanceSufficientForSwap({
      swapType: swap.swapType,
      route: swap.route,
      amountIn,
      tokenIn: SOLANA_USDC_MAINNET,
      tokenInBalance: balance,
      nativeTokenInBalance: swap.nativeTokenInBalance,
      fullNetworkFee: fullFee?.networkTerms,
      maxAmountFromBackend: undefined,
    });
  }

  it('asks for the native fee when the relayer has no quote', () => {
    const swap = { ...deposit, dieselStatus: 'not-available' as const };

    expect(shouldSwapBeGasless(swap)).toBe(false);
    expect(isSufficient('356.218776', swap)).toBe(false);
  });

  it('pays the whole Solana fee in the token on top of the deposit', () => {
    const swap = { ...deposit, dieselStatus: 'available' as const, dieselFee: '0.35' };

    expect(explainSwapFee(swap)).toEqual({
      isGasless: true,
      fullFee: { precision: 'lessThan', terms: { token: '0.35' }, networkTerms: { token: '0.35' } },
      realFee: { precision: 'lessThan', terms: { token: '0.35' }, networkTerms: { token: '0.35' } },
    });
    expect(isSufficient('355.868776', swap)).toBe(true);
    expect(isSufficient('356.218776', swap)).toBe(false);
  });

  it('takes the diesel of a deposit the developer prefers gasless whatever the native balance', () => {
    const swap = {
      ...deposit, nativeTokenInBalance: fromDecimal('1', 9), dieselStatus: 'available' as const, dieselFee: '0.35',
    };

    expect(shouldSwapBeGasless(swap)).toBe(false);
    expect(shouldSwapBeGasless({ ...swap, isGaslessPreferred: true })).toBe(true);
  });

  it('leaves a deposit on other chains to the native fee', () => {
    expect(shouldSwapBeGasless({
      ...deposit,
      tokenInId: TRC20_USDT_MAINNET.tokenId,
      networkFee: '5',
      dieselStatus: 'available',
    })).toBe(false);
  });
});
