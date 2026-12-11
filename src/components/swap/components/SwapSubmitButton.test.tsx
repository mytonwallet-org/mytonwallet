// Imports schedule layout work, so they must share the test clock
import '../../../../tests/initFakeTimers';

import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { UserSwapToken } from '../../../global/types';

import SwapSubmitButton from './SwapSubmitButton';

jest.mock('../../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));
// The button's class names are their own keys here, so that its color shows in them
jest.mock('../../ui/Button.module.scss', () => new Proxy({}, {
  get: (target, key) => (key === '__esModule' ? false : key),
}));

const USDC = { slug: 'solana-usdc', symbol: 'USDC', tokenAddress: 'usdc-mint' } as unknown as UserSwapToken;
const SOL = { slug: 'sol', symbol: 'SOL' } as unknown as UserSwapToken;
const COLOR_CLASSES = ['primary', 'green', 'destructive'];

describe('SwapSubmitButton', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.runAllTimersAsync();
    root.remove();
  });

  it('draws a Buy button disabled by Insufficient Fee grey instead of green', async () => {
    await renderButton({ kind: 'green', hasInsufficientFeeError: true, canSubmit: false });

    const button = getButton();
    expect(button.textContent).toBe('Insufficient Fee');
    expect(button.disabled).toBe(true);
    expect(getColorClasses(button)).toEqual([]);
  });

  it('draws a Sell button disabled by an error grey instead of red', async () => {
    await renderButton({ kind: 'red', errorText: 'Insufficient Balance', canSubmit: false });

    const button = getButton();
    expect(button.textContent).toBe('Insufficient Balance');
    expect(getColorClasses(button)).toEqual([]);
  });

  it('keeps the Buy button green while nothing is wrong', async () => {
    await renderButton({ kind: 'green', canSubmit: true });

    const button = getButton();
    expect(button.disabled).toBe(false);
    expect(getColorClasses(button)).toEqual(['primary', 'green']);
  });

  it('paints the button red on a bad exchange rate while nothing blocks the swap', async () => {
    await renderButton({ isPriceImpactError: true, canSubmit: true });

    const button = getButton();
    expect(button.disabled).toBe(false);
    expect(getColorClasses(button)).toEqual(['primary', 'destructive']);
  });

  async function renderButton(props: Partial<Parameters<typeof SwapSubmitButton>[0]>) {
    TeactDOM.render(
      <SwapSubmitButton tokenIn={USDC} tokenOut={SOL} amountIn="5" amountOut="0.089" label="Buy SOL" {...props} />,
      root,
    );
    await jest.runAllTimersAsync();
  }

  function getButton() {
    const buttons = root.querySelectorAll('button');
    expect(buttons).toHaveLength(1);

    return buttons[0];
  }

  function getColorClasses(button: HTMLButtonElement) {
    return COLOR_CLASSES.filter((className) => button.classList.contains(className));
  }
});
