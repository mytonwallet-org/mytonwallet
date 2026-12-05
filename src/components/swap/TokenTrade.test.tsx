// Imports schedule layout work, so they must share the test clock.
import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { GlobalState, UserSwapToken } from '../../global/types';
import { SwapInputSource, SwapState, SwapType } from '../../global/types';

import { ETH, ETH_USDT_MAINNET, TRC20_USDT_MAINNET } from '../../config';
import { INITIAL_STATE } from '../../global/initialState';
import { fromDecimal, toDecimal } from '../../util/decimals';

import useOffRampMaxAmount from './hooks/useOffRampMaxAmount';

import Button from '../ui/Button';
import FeeLine from '../ui/FeeLine';
import RichNumberInput from '../ui/RichNumberInput';
import SwapSubmitButton from './components/SwapSubmitButton';
import SwapProviderTermsDialog from './SwapProviderTermsDialog';
import TokenTrade from './TokenTrade';
import TokenTradeMenu from './TokenTradeMenu';

const mockActions: Record<string, jest.Mock> = {};

jest.mock('../../global', () => {
  const getActions = () => new Proxy(mockActions, {
    get: (actions, name: string) => (actions[name] ??= jest.fn()),
  });

  return {
    ...jest.requireActual('../../global'),
    getActions,
    withGlobal: () => (Component: unknown) => Component,
  };
});
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string, values?: Record<string, string>) => (
    (key === '$swap_better_rate_minimum' ? 'Better rate is available starting from %value%.' : key)
      .replace(/%(\w+)%/g, (placeholder, name: string) => values?.[name] ?? placeholder)
  ), { code: 'en', isRtl: false }),
}));
jest.mock('./hooks/useOffRampMaxAmount', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('./hooks/useSwapEstimatePolling', () => ({ __esModule: true, default: () => undefined }));
jest.mock('./components/SwapSubmitButton', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('../common/AccountSwitcherPill', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../common/FiatCurrencyIcon', () => ({ __esModule: true, default: () => undefined }));
jest.mock('./SwapProviderTermsDialog', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('../common/TokenIcon', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../ui/Button', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('../ui/FeeLine', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('../ui/Modal', () => ({
  __esModule: true,
  default: ({ isOpen, children }: { isOpen: boolean; children: unknown }) => (isOpen ? children : undefined),
}));
jest.mock('../ui/RichNumberInput', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('./TokenTradeMenu', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('./TokenTradeSlippageModal', () => ({ __esModule: true, default: () => undefined }));

const TokenTradeWithState = TokenTrade as unknown as (props: Record<string, unknown>) => ReturnType<typeof TokenTrade>;

const BALANCE = fromDecimal('24.12', ETH.decimals);
const CARD_MAX = BALANCE - fromDecimal('0.00001', ETH.decimals);
const TOKENS = [
  { ...ETH, amount: BALANCE, priceUsd: 2267.93, isPopular: true },
  { ...ETH_USDT_MAINNET, amount: 0n, isPopular: true },
] as unknown as UserSwapToken[];

describe('TokenTrade selling for a card', () => {
  let root: HTMLDivElement;

  beforeAll(async () => {
    await import('../../../tests/initGlobal');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockActions).forEach((name) => delete mockActions[name]);
    jest.mocked(useOffRampMaxAmount).mockReturnValue({ amount: CARD_MAX, isLoading: false });
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  it('cuts 100% chosen for a token down to the card maximum instead of reporting a short balance', async () => {
    await renderTrade({ tradeAmount: toDecimal(BALANCE, ETH.decimals), isMaxAmount: true });

    const cardMaxAmount = toDecimal(CARD_MAX, ETH.decimals);
    expect(mockActions.setTradeAmount).toHaveBeenCalledWith({ amount: cardMaxAmount, isMaxAmount: true });
    expect(jest.mocked(SwapSubmitButton).mock.calls.map(([props]) => props.errorText)).not.toContain(
      'Insufficient Balance',
    );
    expect(getButtonProps()).toMatchObject({ errorText: undefined, canSubmit: true, isEstimating: false });

    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    expect(mockActions.openOffRampWidgetModal).toHaveBeenCalledWith({
      chain: ETH.chain,
      currency: 'EUR',
      amount: cardMaxAmount,
    });

    mockActions.setTradeAmount.mockClear();
    await renderTrade({ tradeAmount: cardMaxAmount, isMaxAmount: true });

    expect(mockActions.setTradeAmount).not.toHaveBeenCalled();
  });

  it('keeps an amount typed over the card maximum chosen by 100%', async () => {
    await renderTrade({
      tradeAmount: toDecimal(CARD_MAX, ETH.decimals),
      isMaxAmount: true,
      isTradeAmountInToken: true,
    });

    jest.mocked(RichNumberInput).mock.calls.at(-1)![0].onChange!('10');
    await jest.advanceTimersByTimeAsync(100);

    expect(mockActions.setTradeAmount).not.toHaveBeenCalled();
    expect(getButtonProps()).toMatchObject({ errorText: undefined, canSubmit: true });

    await jest.advanceTimersByTimeAsync(500);

    expect(mockActions.setTradeAmount).toHaveBeenCalledTimes(1);
    expect(mockActions.setTradeAmount).toHaveBeenCalledWith({ amount: '10' });
  });

  it('holds the submission while the card maximum is unknown', async () => {
    jest.mocked(useOffRampMaxAmount).mockReturnValue({ isLoading: true });
    await renderTrade({ tradeAmount: toDecimal(BALANCE, ETH.decimals), isMaxAmount: true });

    expect(mockActions.setTradeAmount).not.toHaveBeenCalled();
    expect(getButtonProps()).toMatchObject({ errorText: undefined, canSubmit: false, isEstimating: true });
  });

  it.each([
    [{ type: 'betterRate', additionalAmount: '0.01', symbol: 'ETH' },
      'Better rate is available if you add 0.01 ETH for network fee.'],
    [{ type: 'betterRateMinimum', minimumAmount: '30.000001', symbol: 'ETH' },
      'Better rate is available starting from 30.000001 ETH.'],
  ] as const)('shows %j on a successful swap quote and removes it when the quote changes', async (hint, text) => {
    const swap = { tradeCardCurrency: undefined, tradeAmount: '1', amountIn: '1', amountOut: '2' };
    await renderTrade({ ...swap, swapQuoteHint: hint });
    expect(root.textContent).toContain(text);

    await renderTrade(swap);
    expect(root.textContent).not.toContain(text);
  });

  it('keeps a typed amount above the card maximum as a short balance', async () => {
    await renderTrade({ tradeAmount: toDecimal(BALANCE, ETH.decimals), isMaxAmount: false });

    expect(mockActions.setTradeAmount).not.toHaveBeenCalled();
    expect(getButtonProps()).toMatchObject({ errorText: 'Insufficient Balance', canSubmit: false });
  });

  it('marks 100% of the card maximum as the maximum, for a token chosen later to recount it', async () => {
    await renderTrade({});

    getPercentButton('100%').click();
    await jest.advanceTimersByTimeAsync(100);

    expect(mockActions.setTradeAmount).toHaveBeenCalledWith({
      amount: toDecimal(CARD_MAX, ETH.decimals),
      isMaxAmount: true,
    });

    getPercentButton('50%').click();
    await jest.advanceTimersByTimeAsync(100);

    expect(mockActions.setTradeAmount).toHaveBeenLastCalledWith({
      amount: toDecimal(CARD_MAX / 2n, ETH.decimals),
      isMaxAmount: false,
    });
  });

  it('names the card provider in the details menu', async () => {
    await renderTrade({});

    expect(jest.mocked(TokenTradeMenu).mock.calls.at(-1)![0]).toMatchObject({ mode: 'card', providerName: 'MoonPay' });
  });

  async function renderTrade(swap: Partial<GlobalState['currentSwap']>) {
    const currentSwap: GlobalState['currentSwap'] = {
      state: SwapState.Initial,
      slippage: 5,
      tradeDirection: 'sell',
      tradeCardCurrency: 'EUR',
      tokenInId: ETH.tokenId,
      tokenOutId: ETH_USDT_MAINNET.tokenId,
      inputSource: SwapInputSource.In,
      ...swap,
    };

    TeactDOM.render(
      <TokenTradeWithState
        isActive
        currentSwap={currentSwap}
        tokens={TOKENS}
        swapType={SwapType.OnChain}
        baseCurrency="USD"
        currencyRates={INITIAL_STATE.currencyRates}
        cardCurrencies={['EUR']}
        accountId="0-mainnet"
      />,
      root,
    );
    await jest.advanceTimersByTimeAsync(100);
  }

  function getButtonProps() {
    return jest.mocked(SwapSubmitButton).mock.calls.at(-1)![0];
  }

  function getPercentButton(text: string) {
    return Array.from(root.querySelectorAll('button')).find((button) => button.textContent === text)!;
  }
});

describe('TokenTrade selling a token whose send path costs more than the swap call', () => {
  // The fee of the swap call alone, and of the batch the wallet really sends
  const SWAP_CALL_FEE = '0.0000072';
  const SEND_PATH_FEE = '0.0000516';
  let root: HTMLDivElement;

  beforeAll(async () => {
    await import('../../../tests/initGlobal');
  });

  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockActions).forEach((name) => delete mockActions[name]);
    jest.mocked(useOffRampMaxAmount).mockReturnValue({ isLoading: false });
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  it('warns on the form with the fee the wallet lacks when it covers only the swap call', async () => {
    await renderTokenSale('0.00001149');

    expect(jest.mocked(FeeLine).mock.calls.at(-1)![0]).toMatchObject({
      terms: { native: SEND_PATH_FEE },
      precision: 'lessThan',
      isError: true,
    });
    expect(jest.mocked(SwapSubmitButton).mock.calls.at(-1)![0]).toMatchObject({
      hasInsufficientFeeError: true,
      canSubmit: false,
    });
  });

  it('shows the expected fee to a wallet that covers the send path', async () => {
    await renderTokenSale('0.0001');

    expect(jest.mocked(FeeLine).mock.calls.at(-1)![0]).toMatchObject({
      terms: { native: SWAP_CALL_FEE },
      precision: 'approximate',
      isError: false,
    });
    expect(jest.mocked(SwapSubmitButton).mock.calls.at(-1)![0]).toMatchObject({
      hasInsufficientFeeError: false,
      canSubmit: true,
    });
  });

  async function renderTokenSale(nativeBalance: string) {
    const currentSwap: GlobalState['currentSwap'] = {
      state: SwapState.Initial,
      slippage: 5,
      tradeDirection: 'sell',
      tokenInId: ETH_USDT_MAINNET.tokenId,
      tokenOutId: ETH.tokenId,
      inputSource: SwapInputSource.In,
      route: 'dex',
      tradeAmount: '2.65',
      isTradeAmountInToken: true,
      amountIn: '2.65',
      amountOut: '0.001',
      networkFee: SEND_PATH_FEE,
      realNetworkFee: SWAP_CALL_FEE,
      dieselStatus: 'not-available',
    };

    TeactDOM.render(
      <TokenTradeWithState
        isActive
        currentSwap={currentSwap}
        tokens={[
          { ...ETH, amount: fromDecimal(nativeBalance, ETH.decimals), priceUsd: 2267.93, isPopular: true },
          { ...ETH_USDT_MAINNET, amount: fromDecimal('2.65', ETH_USDT_MAINNET.decimals), isPopular: true },
        ] as unknown as UserSwapToken[]}
        swapType={SwapType.OnChain}
        baseCurrency="USD"
        currencyRates={INITIAL_STATE.currencyRates}
        cardCurrencies={[]}
        accountId="0-mainnet"
      />,
      root,
    );
    await jest.advanceTimersByTimeAsync(100);
  }
});

describe('TokenTrade selling through a cross-chain provider', () => {
  let root: HTMLDivElement;

  beforeAll(async () => {
    await import('../../../tests/initGlobal');
  });

  afterAll(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    Object.keys(mockActions).forEach((name) => delete mockActions[name]);
    jest.mocked(useOffRampMaxAmount).mockReturnValue({ isLoading: false });
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  it('asks for the provider terms before the swap goes on', async () => {
    await renderCrosschainTrade(false);

    submit();
    await jest.advanceTimersByTimeAsync(100);

    expect(getDialogProps().isOpen).toBe(true);
    expect(mockActions.setSwapScreen).not.toHaveBeenCalled();

    getDialogProps().onContinue();

    expect(mockActions.setSwapScreen).toHaveBeenCalledWith({ state: SwapState.Blockchain });
  });

  it('stays on the form when an estimate makes it invalid while the terms are open', async () => {
    await renderCrosschainTrade(false);

    submit();
    await jest.advanceTimersByTimeAsync(100);
    await renderCrosschainTrade(false, { isEstimating: true });

    getDialogProps().onContinue();

    expect(mockActions.setSwapScreen).not.toHaveBeenCalled();
  });

  it('goes on at once when the terms are already accepted', async () => {
    await renderCrosschainTrade(true);

    submit();
    await jest.advanceTimersByTimeAsync(100);

    expect(mockActions.setSwapScreen).toHaveBeenCalledWith({ state: SwapState.Blockchain });
    expect(jest.mocked(SwapProviderTermsDialog).mock.calls.every(([props]) => !props.isOpen)).toBe(true);
  });

  it('asks for the provider terms after the price impact warning once an estimate picks the provider', async () => {
    const sameChainSwap = { tokenOutId: ETH_USDT_MAINNET.tokenId, route: 'dex', priceImpact: 50 } as const;
    await renderCrosschainTrade(false, sameChainSwap, { swapType: SwapType.OnChain, cexProviderName: undefined });

    submit();
    await jest.advanceTimersByTimeAsync(100);
    await renderCrosschainTrade(false, { ...sameChainSwap, route: 'cex' }, { swapType: SwapType.OnChain });

    getPriceImpactTradeButtonProps().onClick!();
    await jest.advanceTimersByTimeAsync(100);

    expect(getDialogProps().isOpen).toBe(true);
    expect(mockActions.setSwapScreen).not.toHaveBeenCalled();
  });

  async function renderCrosschainTrade(
    areProviderTermsAccepted: boolean,
    swapOverrides: Partial<GlobalState['currentSwap']> = {},
    props: Record<string, unknown> = {},
  ) {
    const currentSwap: GlobalState['currentSwap'] = {
      state: SwapState.Initial,
      slippage: 5,
      tradeDirection: 'sell',
      tokenInId: ETH.tokenId,
      tokenOutId: TRC20_USDT_MAINNET.tokenId,
      inputSource: SwapInputSource.In,
      route: 'cex',
      tradeAmount: '1',
      amountIn: '1',
      amountOut: '2000',
      networkFee: '0.001',
      realNetworkFee: '0.001',
      currentCexLabel: 'changelly',
      currentCexProviderName: 'Changelly',
      currentCexTermsOfUseUrl: 'https://changelly.com/terms-of-use',
      currentCexPrivacyPolicyUrl: 'https://changelly.com/privacy-policy',
      currentCexAmlKycPolicyUrl: 'https://changelly.com/aml-kyc',
      ...swapOverrides,
    };

    TeactDOM.render(
      <TokenTradeWithState
        isActive
        currentSwap={currentSwap}
        tokens={[...TOKENS, { ...TRC20_USDT_MAINNET, amount: 0n, isPopular: true }]}
        swapType={SwapType.CrosschainFromWallet}
        baseCurrency="USD"
        currencyRates={INITIAL_STATE.currencyRates}
        cardCurrencies={['EUR']}
        accountId="0-mainnet"
        areProviderTermsAccepted={areProviderTermsAccepted}
        cexProviderName="Changelly"
        {...props}
      />,
      root,
    );
    await jest.advanceTimersByTimeAsync(100);
  }

  function submit() {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }

  function getDialogProps() {
    return jest.mocked(SwapProviderTermsDialog).mock.calls.at(-1)![0];
  }

  function getPriceImpactTradeButtonProps() {
    return jest.mocked(Button).mock.calls.filter(([props]) => props.isDestructive).at(-1)![0];
  }
});
