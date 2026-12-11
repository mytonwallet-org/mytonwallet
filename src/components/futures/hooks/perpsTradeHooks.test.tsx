import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';
import { getActions } from '../../../global';

import type { PerpsTradeState } from '../../../global/types';

import { pause } from '../../../util/schedulers';
import usePerpsAmountInput from './usePerpsAmountInput';
import usePerpsTradeQuotes from './usePerpsTradeQuotes';

jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getActions: jest.fn(),
}));

const TRADE = {
  id: 'trade-1',
  kind: 'open',
  step: 'form',
  amount: '1000',
  error: 'PerpsInsufficientUsdc',
} as PerpsTradeState;

const loadPerpsTradePreview = jest.fn();

let root: HTMLDivElement;

function TradeQuotes({ trade = TRADE, usdcBalance = 0n, depositBalance = 0n }: {
  trade?: PerpsTradeState;
  usdcBalance?: bigint;
  depositBalance?: bigint;
}) {
  usePerpsTradeQuotes(trade, true, usdcBalance, 0n, depositBalance);

  return undefined;
}

beforeEach(() => {
  jest.mocked(getActions).mockReturnValue({
    loadPerpsTradePreview,
    loadPerpsFundingRequirements: jest.fn(),
  } as unknown as ReturnType<typeof getActions>);
  loadPerpsTradePreview.mockClear();
  // The estimate waits while the window is in the background, which jsdom reports until it gets focus
  window.dispatchEvent(new Event('focus'));
  root = document.createElement('div');
  document.body.appendChild(root);
});

afterEach(() => {
  jest.useRealTimers();
  TeactDOM.render(undefined, root);
  root.remove();
});

it('compounds percentage adjustments before the form renders again', () => {
  const onChange = jest.fn();
  let input!: ReturnType<typeof usePerpsAmountInput>;

  function Amount({ value }: { value: string }) {
    input = usePerpsAmountInput(value, { code: 'USD', rate: '1' }, onChange);
    return undefined;
  }

  TeactDOM.render(<Amount value="29.93" />, root);
  input.adjustAmount(25);
  input.adjustAmount(25);
  expect(onChange.mock.calls).toEqual([['37.41'], ['46.76']]);

  TeactDOM.render(<Amount value="40" />, root);
  input.adjustAmount(-5);
  expect(onChange).toHaveBeenLastCalledWith('38');
});

describe('usePerpsTradeQuotes', () => {
  it('estimates again when the missing funds arrive, since the lack of them stops the refresh', async () => {
    TeactDOM.render(<TradeQuotes usdcBalance={0n} />, root);
    await pause(400);
    loadPerpsTradePreview.mockClear();

    TeactDOM.render(<TradeQuotes usdcBalance={2_000_000_000n} />, root);
    await pause(400);

    expect(loadPerpsTradePreview).toHaveBeenCalledTimes(1);
  });

  it('estimates again when the picked Near Intents token arrives, since its lack stops the refresh', async () => {
    const trade = { ...TRADE, depositTokenId: 'ton-usdt', error: 'PerpsInsufficientDeposit' } as PerpsTradeState;
    TeactDOM.render(<TradeQuotes trade={trade} depositBalance={0n} />, root);
    await pause(400);
    loadPerpsTradePreview.mockClear();

    TeactDOM.render(<TradeQuotes trade={trade} depositBalance={2_000_000n} />, root);
    await pause(400);

    expect(loadPerpsTradePreview).toHaveBeenCalledTimes(1);
  });

  it('does not replace a running estimate with a refresh, and refreshes after it ends', async () => {
    jest.useFakeTimers();
    const idleTrade = { ...TRADE, error: undefined };

    TeactDOM.render(<TradeQuotes trade={{ ...idleTrade, isPreviewLoading: true }} />, root);
    await jest.advanceTimersByTimeAsync(400);
    loadPerpsTradePreview.mockClear();

    await jest.advanceTimersByTimeAsync(25_000);
    expect(loadPerpsTradePreview).not.toHaveBeenCalled();

    TeactDOM.render(<TradeQuotes trade={idleTrade} />, root);
    await jest.advanceTimersByTimeAsync(10_500);
    expect(loadPerpsTradePreview).toHaveBeenCalledTimes(1);
  });

  it('retries when swap routers are unavailable without changing the draft', async () => {
    jest.useFakeTimers();
    const loadingTrade: PerpsTradeState = { ...TRADE, error: undefined, isPreviewLoading: true };

    TeactDOM.render(<TradeQuotes trade={loadingTrade} />, root);
    await jest.advanceTimersByTimeAsync(400);
    loadPerpsTradePreview.mockClear();

    const unavailableTrade: PerpsTradeState = {
      ...loadingTrade, isPreviewLoading: undefined, error: 'Swap routers are unavailable',
    };
    TeactDOM.render(<TradeQuotes trade={unavailableTrade} />, root);
    await jest.advanceTimersByTimeAsync(19_000);
    expect(loadPerpsTradePreview).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(1_500);
    expect(loadPerpsTradePreview).toHaveBeenCalledTimes(1);
  });
});
