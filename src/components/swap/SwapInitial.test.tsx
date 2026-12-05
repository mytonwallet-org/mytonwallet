// Imports schedule layout work, so they must share the test clock
import '../../../tests/initFakeTimers';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { GlobalState, UserSwapToken } from '../../global/types';
import { SwapInputSource, SwapState, SwapType } from '../../global/types';

import { ETH, TRC20_USDT_MAINNET } from '../../config';
import { fromDecimal } from '../../util/decimals';

import SwapInitial from './SwapInitial';
import SwapProviderTermsDialog from './SwapProviderTermsDialog';

const mockActions: Record<string, jest.Mock> = {};

jest.mock('../../global', () => {
  function getActions() {
    return new Proxy(mockActions, {
      get: (actions, name: string) => (actions[name] ??= jest.fn()),
    });
  }

  return {
    ...jest.requireActual('../../global'),
    getActions,
    withGlobal: () => (Component: unknown) => Component,
  };
});
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));
jest.mock('./hooks/useSwapEstimatePolling', () => ({ __esModule: true, default: () => undefined }));
jest.mock('./components/SwapSubmitButton', () => ({ __esModule: true, default: () => undefined }));
jest.mock('./SwapProviderTermsDialog', () => ({ __esModule: true, default: jest.fn(() => undefined) }));
jest.mock('./SwapSettingsModal', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../common/FeeDetailsModal', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../common/SelectTokenButton', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../ui/AmountInputMaxButton', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../ui/AnimatedIconWithPreview', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../ui/FeeLine', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../ui/RichNumberInput', () => ({ __esModule: true, default: () => undefined }));

const SwapInitialWithState = SwapInitial as unknown as (
  props: Record<string, unknown>,
) => ReturnType<typeof SwapInitial>;

const TOKENS = [
  { ...ETH, amount: fromDecimal('24.12', ETH.decimals), priceUsd: 2267.93, isPopular: true },
  { ...TRC20_USDT_MAINNET, amount: 0n, isPopular: true },
] as unknown as UserSwapToken[];

describe('SwapInitial', () => {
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
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  it('updates the expandable hint with the quote and permits a swap at the market rate', async () => {
    const offer = {
      type: 'oneToOneOffer',
      title: 'Доступен курс 1:1',
      description: 'Первый абзац.\n\nВторой абзац.',
    } as const;
    const unavailable = {
      type: 'oneToOneUnavailable',
      title: 'Курс временно недоступен',
      description: 'Доступен обмен по рыночному курсу.',
    } as const;

    await renderSwap(true, { swapQuoteHint: offer });
    const getBanner = () => root.querySelector('details')!;
    expect(getBanner().querySelector('summary')!.textContent).toBe(offer.title);
    expect(getBanner().open).toBe(false);
    getBanner().querySelector('summary')!.click();
    expect(getBanner().open).toBe(true);
    expect(getBanner().textContent).toContain(offer.description);
    await renderSwap(true, { swapQuoteHint: { ...offer } });
    expect(getBanner().open).toBe(true);

    await renderSwap(true, { swapQuoteHint: unavailable });
    expect(getBanner().open).toBe(false);
    expect(root.textContent).not.toContain(offer.description);
    getBanner().querySelector('summary')!.click();
    expect(getBanner().open).toBe(true);
    expect(getBanner().textContent).toContain(unavailable.description);
    getBanner().querySelector('summary')!.click();
    expect(getBanner().open).toBe(false);
    await submit();
    expect(mockActions.setSwapScreen).toHaveBeenCalledWith({ state: SwapState.Blockchain });

    await renderSwap(true);
    expect(getBanner()).toBeNull();
    expect(root.textContent).not.toContain(unavailable.title);
    await renderSwap(true, { swapQuoteHint: { type: 'oneToOne', minimumAmount: '30' } });
    expect(root.textContent).toContain('$swap_one_to_one');
  });

  it('asks for the provider terms before the swap goes on', async () => {
    await renderSwap(false);

    await submit();

    expect(getDialogProps().isOpen).toBe(true);
    expect(mockActions.setSwapScreen).not.toHaveBeenCalled();

    getDialogProps().onContinue();

    expect(mockActions.setSwapScreen).toHaveBeenCalledWith({ state: SwapState.Blockchain });
  });

  it('stays on the form when an estimate makes it invalid while the terms are open', async () => {
    await renderSwap(false);

    await submit();
    await renderSwap(false, { isEstimating: true });

    getDialogProps().onContinue();

    expect(mockActions.setSwapScreen).not.toHaveBeenCalled();
  });

  it('goes on at once when the terms are already accepted', async () => {
    await renderSwap(true);

    await submit();

    expect(mockActions.setSwapScreen).toHaveBeenCalledWith({ state: SwapState.Blockchain });
    expect(jest.mocked(SwapProviderTermsDialog).mock.calls.every(([props]) => !props.isOpen)).toBe(true);
  });

  it('goes on without asking when no third-party provider performs the swap', async () => {
    await renderSwap(
      false,
      { route: 'dex', currentCexLabel: undefined, currentCexProviderName: undefined },
      { swapType: SwapType.OnChain, cexProviderName: undefined },
    );

    await submit();

    expect(mockActions.setSwapScreen).toHaveBeenCalledWith({ state: SwapState.Password });
    expect(jest.mocked(SwapProviderTermsDialog).mock.calls.every(([props]) => !props.isOpen)).toBe(true);
  });

  async function renderSwap(
    areProviderTermsAccepted: boolean,
    swapOverrides: Partial<GlobalState['currentSwap']> = {},
    { swapType, cexProviderName }: { swapType: SwapType; cexProviderName?: string } = {
      swapType: SwapType.CrosschainFromWallet,
      cexProviderName: 'Changelly',
    },
  ) {
    const currentSwap: GlobalState['currentSwap'] = {
      state: SwapState.Initial,
      slippage: 5,
      tokenInId: ETH.tokenId,
      tokenOutId: TRC20_USDT_MAINNET.tokenId,
      inputSource: SwapInputSource.In,
      route: 'cex',
      amountIn: '1',
      amountOut: '2000',
      networkFee: '0.001',
      realNetworkFee: '0.001',
      currentCexLabel: 'changelly',
      currentCexProviderName: 'Changelly',
      ...swapOverrides,
    };

    TeactDOM.render(
      <SwapInitialWithState
        isActive
        currentSwap={currentSwap}
        tokens={TOKENS}
        swapType={swapType}
        areProviderTermsAccepted={areProviderTermsAccepted}
        cexProviderName={cexProviderName}
      />,
      root,
    );
    await jest.advanceTimersByTimeAsync(100);
  }

  async function submit() {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await jest.advanceTimersByTimeAsync(100);
  }

  function getDialogProps() {
    return jest.mocked(SwapProviderTermsDialog).mock.calls.at(-1)![0];
  }
});
