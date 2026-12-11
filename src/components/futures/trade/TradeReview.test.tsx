import '../../../../tests/initFakeTimers';
import '../../../global/actions/ui/misc';
import '../../../global/actions/api/perps';

import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';
import { getGlobal, setGlobal, withGlobal } from '../../../global';

import type { ApiPerpsMarketAsset, ApiPerpsQuote } from '../../../api/types';

import { INITIAL_STATE } from '../../../global/initialState';
import { updatePerpsMarket, updatePerpsSnapshot, updatePerpsTrade } from '../../../global/reducers/perps';
import Deferred from '../../../util/Deferred';
import { buildPerpsMarketFixture } from '../../../../tests/helpers/perpsMarket';
import { callApiWithThrow } from '../../../api';

import TradeReview from './TradeReview';

jest.mock('../../../api', () => ({ callApi: jest.fn(), callApiWithThrow: jest.fn() }));

const ACCOUNT_ID = '0-mainnet';
const ASSET_ID = 'hyperliquid:hl:BTC';
const ASSET = { id: ASSET_ID, symbol: 'BTC', tradingAvailability: { isAvailable: true } } as ApiPerpsMarketAsset;

const Review = withGlobal((global) => ({
  trade: global.perps.trade!,
  isActive: global.perps.trade?.step === 'review',
}))(TradeReview);

describe('Futures review', () => {
  let root: HTMLDivElement;
  let portals: HTMLDivElement;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.mocked(callApiWithThrow).mockReset();
    root = document.createElement('div');
    portals = document.createElement('div');
    portals.id = 'portals';
    document.body.append(root, portals);
    window.dispatchEvent(new Event('focus'));
    setReview();
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(1000);
    root.remove();
    portals.remove();
  });

  it('requires both acknowledgments before saving consent and authorizing the trade', async () => {
    TeactDOM.render(<Review />, root);
    await flushUi();

    getButton('Confirm', root).click();
    await flushUi();

    const continueButton = getButton('Continue', portals);
    expect(continueButton.disabled).toBe(true);
    const checkboxes = portals.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(checkboxes).toHaveLength(2);
    expect(getGlobal().perps.trade?.step).toBe('review');

    checkboxes[0].click();
    await flushUi();
    expect(continueButton.disabled).toBe(true);

    checkboxes[1].click();
    await flushUi();
    expect(continueButton.disabled).toBe(false);
    checkboxes[0].click();
    await flushUi();
    expect(continueButton.disabled).toBe(true);
    checkboxes[0].click();
    await flushUi();
    continueButton.click();
    await flushUi();

    expect(getGlobal().settings.acceptedTermsVersions).toEqual({ futures: 1 });
    expect(getGlobal().perps.trade?.step).toBe('password');
  });

  it('pauses quote refresh while reading the risks and reviews expired prices after consent', async () => {
    const reply = new Deferred<ApiPerpsQuote>();
    jest.mocked(callApiWithThrow).mockReturnValue(reply.promise);
    TeactDOM.render(<Review />, root);
    await flushUi();
    getButton('Confirm', root).click();
    await flushUi();

    await jest.advanceTimersByTimeAsync(60_000);
    expect(callApiWithThrow).not.toHaveBeenCalled();
    expect(getGlobal().perps.trade?.step).toBe('review');

    const checkboxes = portals.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    checkboxes[0].click();
    checkboxes[1].click();
    await flushUi();
    getButton('Continue', portals).click();
    await flushUi();

    expect(callApiWithThrow).toHaveBeenCalledTimes(1);
    expect(getGlobal().perps.trade).toMatchObject({ step: 'review', isPreparing: true });

    reply.resolve({ ...buildQuote(), id: 'refreshed-quote', markPrice: '101' });
    await flushUi();
    expect(getGlobal().perps.trade).toMatchObject({
      step: 'review', reviewNotice: 'PerpsReviewUpdated', quote: { id: 'refreshed-quote' },
    });
    getButton('Confirm', root).click();
    await flushUi();
    expect(getGlobal().perps.trade?.step).toBe('password');
  });

  it.each(['close button', 'Escape'])('discards consent through %s and resets the reopened sheet', async (method) => {
    TeactDOM.render(<Review />, root);
    await flushUi();
    getButton('Confirm', root).click();
    await flushUi();
    portals.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((checkbox) => checkbox.click());
    await flushUi();
    expect(getButton('Continue', portals).disabled).toBe(false);

    if (method === 'Escape') {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    } else {
      portals.querySelector<HTMLButtonElement>('button[aria-label="Close"]')!.click();
    }
    await jest.advanceTimersByTimeAsync(1000);

    expect(getGlobal().settings.acceptedTermsVersions).toBeUndefined();
    expect(getGlobal().perps.trade?.step).toBe('review');
    expect(portals.querySelector('input[type="checkbox"]')).toBeNull();

    getButton('Confirm', root).click();
    await flushUi();
    const checkboxes = Array.from(portals.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'));
    expect(checkboxes.map((checkbox) => checkbox.checked)).toEqual([false, false]);
    expect(getButton('Continue', portals).disabled).toBe(true);
  });

  it('asks to confirm again when the quote changes while the risks are open', async () => {
    TeactDOM.render(<Review />, root);
    await flushUi();
    getButton('Confirm', root).click();
    await flushUi();
    setGlobal(updatePerpsTrade(getGlobal(), { quote: { ...buildQuote(), id: 'latest-quote', markPrice: '101' } }));
    await flushUi();

    portals.querySelectorAll<HTMLInputElement>('input[type="checkbox"]').forEach((checkbox) => checkbox.click());
    await flushUi();
    getButton('Continue', portals).click();
    await flushUi();

    expect(getGlobal().settings.acceptedTermsVersions).toEqual({ futures: 1 });
    expect(getGlobal().perps.trade).toMatchObject({ step: 'review', quote: { id: 'latest-quote' } });

    getButton('Confirm', root).click();
    await flushUi();
    expect(getGlobal().perps.trade).toMatchObject({ step: 'password', quote: { id: 'latest-quote' } });
  });

  it('shows the slippage of the order and reviews it again with another one', async () => {
    setGlobal(updatePerpsTrade(getGlobal(), { quote: { ...buildQuote(), slippage: 0.02 } }));
    TeactDOM.render(<Review asset={ASSET} />, root);
    await flushUi();

    expect(getSlippageButton(root).textContent).toBe('2%');

    getSlippageButton(root).click();
    await flushUi();
    jest.mocked(callApiWithThrow).mockResolvedValueOnce({ ...buildQuote(), id: 'wider-quote', slippage: 0.05 });
    // The menu renders outside the review, in `document.body`
    getButton('5%', document.body).click();
    // The menu delays renders while it animates
    await jest.advanceTimersByTimeAsync(1000);

    expect(callApiWithThrow).toHaveBeenCalledWith(
      'perpsPrepareOrder', ACCOUNT_ID, expect.objectContaining({ slippage: 0.05 }),
    );
    expect(getGlobal().perps).toMatchObject({ slippage: 0.05, trade: { quote: { id: 'wider-quote' } } });
    expect(getGlobal().perps.trade?.reviewNotice).toBeUndefined();
    expect(getSlippageButton(root).textContent).toBe('5%');
  });

  it('shows no slippage for a leverage change, which places no order', async () => {
    setGlobal(updatePerpsTrade(getGlobal(), { quote: { ...buildQuote(), kind: 'leverage' } }));
    TeactDOM.render(<Review asset={ASSET} />, root);
    await flushUi();

    expect(root.textContent).not.toContain('Max. Slippage');
  });

  it('offers to refresh a review whose quote failed to update', async () => {
    jest.mocked(callApiWithThrow).mockRejectedValueOnce(new Error('PerpsUnavailable'));
    TeactDOM.render(<Review />, root);
    await flushUi();

    await jest.advanceTimersByTimeAsync(61_000);
    expect(callApiWithThrow).toHaveBeenCalledTimes(1);
    expect(getGlobal().perps.trade?.error).toBe('PerpsUnavailable');
    const refreshButton = getButton('Refresh', root);
    expect(refreshButton.disabled).toBe(false);

    jest.mocked(callApiWithThrow).mockResolvedValueOnce({ ...buildQuote(), id: 'refreshed-quote' });
    refreshButton.click();
    await flushUi();

    expect(getGlobal().perps.trade).toMatchObject({ error: undefined, quote: { id: 'refreshed-quote' } });
    expect(getButton('Confirm', root).disabled).toBe(false);
  });

  it.each(['open', 'close', 'reduce'] as const)('authorizes %s directly when consent is not needed', async (kind) => {
    const global = getGlobal();
    setGlobal(updatePerpsTrade({
      ...global,
      settings: { ...global.settings, acceptedTermsVersions: kind === 'open' ? { futures: 1 } : undefined },
    }, { quote: { ...buildQuote(), kind } }));
    TeactDOM.render(<Review />, root);
    await flushUi();

    getButton('Confirm', root).click();
    await flushUi();

    expect(getGlobal().perps.trade?.step).toBe('password');
    expect(portals.querySelector('input[type="checkbox"]')).toBeNull();
  });

  it.each([
    [
      'counts the trading fee in a payment from the balance',
      { estimatedFees: { trading: '0.05', total: '0.05' }, estimatedBalanceCharge: '100.05' },
      '100.05 USDC',
    ],
    ['shows the margin of a payment from the balance without a fee estimate', {}, '100 USDC'],
  ])('%s', async (_, fields, payment) => {
    setGlobal(updatePerpsTrade(getGlobal(), { quote: { ...buildQuote(), funding: 'balance', ...fields } }));
    TeactDOM.render(<Review />, root);
    await flushUi();

    expect(root.textContent).toContain(payment);
    expect(root.textContent).not.toContain('≈');
  });

  function setReview() {
    const global = updatePerpsSnapshot(updatePerpsMarket({
      ...INITIAL_STATE,
      settings: { ...INITIAL_STATE.settings, animationLevel: 0 },
      isFuturesEnabled: true,
      currentAccountId: ACCOUNT_ID,
      accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { arbitrum: { address: '0x1' } } } } },
    }, buildPerpsMarketFixture([
      { id: ASSET_ID, tradingAvailability: { isAvailable: true } } as ApiPerpsMarketAsset,
    ])), ACCOUNT_ID, {
      ...buildPerpsMarketFixture(),
      positions: [],
      totalEquity: '0',
      totalPnl: '0',
      timestamp: Date.now(),
      unavailableDexs: [],
      tradingAvailability: { isAvailable: true },
    });

    setGlobal({
      ...global,
      perps: {
        ...global.perps,
        trade: {
          id: 'trade-1', accountId: ACCOUNT_ID, assetId: ASSET_ID,
          step: 'review', kind: 'open', side: 'long', amount: '100', leverage: 2,
          quote: buildQuote(),
        },
      },
    });
  }
});

describe('Futures review amounts', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.append(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(1000);
    root.remove();
  });

  it('shows the amounts of an open in whole dollars and the prices and the payment exactly, without "≈"', async () => {
    setAmountsReview({
      ...buildQuote(),
      collateral: '11.69',
      estimatedCollateral: '11.69',
      notional: '23.38',
      markPrice: '100.37',
      estimatedLiquidationPrice: '52.49',
      paymentAmount: '11.91',
      estimatedRemainingCollateral: '0.021',
      estimatedFees: { trading: '0.02', total: '0.22' },
    });
    TeactDOM.render(<Review asset={ASSET} />, root);
    await flushUi();

    expect(getSummaryAmount(root)).toBe('$12');
    expect(getRowValue(root, 'Position Size')).toBe('$23');
    expect(getRowValue(root, 'BTC Price')).toBe('$100.37');
    expect(getRowValue(root, 'Liquidation Price')).toBe('$52.49');
    expect(getRowValue(root, 'You Pay')).toBe('11.91 USDC');
    expect(getRowValue(root, 'Unallocated Collateral')).toBe('0.021 USDC');
    expect(root.textContent).not.toContain('≈');
  });

  it('leaves the fee to the payment and shows no fee above the confirmation', async () => {
    setAmountsReview({ ...buildQuote(), estimatedFees: { trading: '0.02', total: '0.22' } });
    TeactDOM.render(<Review asset={ASSET} />, root);
    await flushUi();

    expect(root.textContent).not.toContain('Fee: ');
    expect(getButton('Confirm', root)).toBeDefined();
  });

  it('shows the amounts before and after an increase the same way', async () => {
    setAmountsReview({
      ...buildQuote(),
      kind: 'increase',
      previousCollateral: '20.37',
      estimatedCollateral: '31.69',
      previousNotional: '40.74',
      notional: '63.38',
      liquidationPrice: '51.1',
      estimatedLiquidationPrice: '52.49',
    });
    TeactDOM.render(<Review asset={ASSET} />, root);
    await flushUi();

    expect(getSummaryAmount(root)).toBe('$20→$32');
    expect(getRowValue(root, 'Position Size')).toBe('$41→$63');
    expect(getRowValue(root, 'Liquidation Price')).toBe('$51.1→$52.49');
    expect(root.textContent).not.toContain('≈');
  });

  it('shows an amount that rounds to the same value once, without an arrow', async () => {
    setAmountsReview({
      ...buildQuote(),
      kind: 'increase',
      previousCollateral: '20.37',
      estimatedCollateral: '20.45',
      previousNotional: '40.74',
      notional: '40.9',
      liquidationPrice: '51.1',
      estimatedLiquidationPrice: '52.49',
    });
    TeactDOM.render(<Review asset={ASSET} />, root);
    await flushUi();

    expect(getSummaryAmount(root)).toBe('$20');
    expect(getRowValue(root, 'Position Size')).toBe('$41');
    expect(getRowValue(root, 'Liquidation Price')).toBe('$51.1→$52.49');
  });

  it('shows the result of a close in whole dollars and the prices with cents', async () => {
    setAmountsReview({
      ...buildQuote(),
      kind: 'close',
      previousCollateral: '10.4',
      equity: '15.78',
      profitLoss: '5.38',
      entryPrice: '100.37',
      markPrice: '101.52',
      estimatedReceiveAmount: '15.31',
    });
    TeactDOM.render(<Review asset={ASSET} />, root);
    await flushUi();

    expect(getSummaryAmount(root)).toBe('+\u202F$5');
    expect(getRowValue(root, 'Invested')).toBe('$10');
    expect(getRowValue(root, 'Current Value')).toBe('$16');
    expect(getRowValue(root, 'BTC Price when Opened')).toBe('$100.37');
    expect(getRowValue(root, 'BTC Price Now')).toBe('$101.52');
    expect(getRowValue(root, 'You Receive')).toBe('15 USDC');
    expect(root.textContent).not.toContain('≈');
  });
});

function setAmountsReview(quote = buildQuote()) {
  const global = updatePerpsSnapshot(updatePerpsMarket({
    ...INITIAL_STATE,
    settings: { ...INITIAL_STATE.settings, animationLevel: 0 },
    isFuturesEnabled: true,
    currentAccountId: ACCOUNT_ID,
    accounts: { byId: { [ACCOUNT_ID]: { type: 'mnemonic', byChain: { arbitrum: { address: '0x1' } } } } },
  }, buildPerpsMarketFixture([ASSET])), ACCOUNT_ID, {
    ...buildPerpsMarketFixture(),
    positions: [],
    totalEquity: '0',
    totalPnl: '0',
    timestamp: Date.now(),
    unavailableDexs: [],
    tradingAvailability: { isAvailable: true },
  });

  setGlobal({
    ...global,
    perps: {
      ...global.perps,
      trade: {
        id: 'trade-1', accountId: ACCOUNT_ID, assetId: ASSET_ID,
        step: 'review', kind: 'open', side: 'long', amount: '100', leverage: 2,
        quote,
      },
    },
  });
}

function buildQuote(): ApiPerpsQuote {
  return {
    id: 'quote-1', accountId: ACCOUNT_ID, assetId: ASSET_ID,
    kind: 'open', side: 'long', leverage: 2, isCross: false,
    inputAmount: '100', collateral: '100', notional: '200', markPrice: '100',
    size: '2', paymentAmount: '100', bridgeFee: '0', createdAt: Date.now(),
    expiresAt: Date.now() + 60_000,
  };
}

function getButton(text: string, container: HTMLElement) {
  return Array.from(container.querySelectorAll('button')).find((button) => button.textContent === text)!;
}

function getSummaryAmount(container: HTMLElement) {
  return container.querySelector('.rounded-font')!.textContent;
}

function getRowValue(container: HTMLElement, label: string) {
  const labelElement = Array.from(container.querySelectorAll('span'))
    .find((span) => span.firstChild?.textContent === label);

  return labelElement?.nextElementSibling?.textContent;
}

function getSlippageButton(container: HTMLElement) {
  const label = Array.from(container.querySelectorAll('span'))
    .find((span) => span.firstChild?.textContent === 'Max. Slippage');

  return label!.nextElementSibling!.querySelector('button')!;
}

async function flushUi() {
  await jest.advanceTimersByTimeAsync(100);
}
