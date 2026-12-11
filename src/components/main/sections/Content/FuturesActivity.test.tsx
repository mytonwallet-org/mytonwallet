import React from '../../../../lib/teact/teact';
import TeactDOM from '../../../../lib/teact/teact-dom';

import type { ApiFuturesActivity, ApiPerpsMarketAsset, ApiTokenWithPrice } from '../../../../api/types';
import type { PerpsCurrency } from '../../../../global/types';

import { ARBITRUM_USDC_MAINNET } from '../../../../config';
import { pause } from '../../../../util/schedulers';

import FuturesActivity from './FuturesActivity';

jest.mock('../../../../lib/tlottie/TLottie.async', () => {
  const animation = {
    changeData: jest.fn(),
    goToFirstFrame: jest.fn(),
    isPlaying: jest.fn(() => false),
    pause: jest.fn(),
    play: jest.fn(),
    playSegment: jest.fn(),
    removeView: jest.fn(),
    setColor: jest.fn(),
    setNoLoop: jest.fn(),
    setSharedCanvasCoords: jest.fn(),
    setSpeed: jest.fn(),
  };

  return {
    ensureTLottie: jest.fn(() => Promise.resolve({ init: jest.fn(() => animation) })),
    getTLottie: jest.fn(() => ({ init: jest.fn(() => animation) })),
  };
});

const TOKEN: ApiTokenWithPrice = {
  ...ARBITRUM_USDC_MAINNET,
  priceUsd: 1,
  percentChange24h: 0,
};

const USD: PerpsCurrency = { code: 'USD', rate: '1' };

function makeFuturesActivity(patch: Partial<ApiFuturesActivity> = {}): ApiFuturesActivity {
  return {
    kind: 'perps',
    id: 'journal-1::backend-perps',
    timestamp: 1_800_000_000_000,
    status: 'pendingTrusted',
    direction: 'deposit',
    stage: 'pending',
    source: 'bridge',
    tokenId: TOKEN.tokenId,
    amount: '99.8',
    hashes: ['0xburn'],
    operation: {
      kind: 'open', positionId: 'position-1', assetId: 'hyperliquid:hl:BTC', side: 'long', leverage: 5,
    },
    ...patch,
  } as ApiFuturesActivity;
}

function makeClosedFuturesActivity(realizedPnl?: string) {
  return makeFuturesActivity({
    status: 'completed',
    direction: 'withdraw',
    stage: 'withdrawn',
    amount: '119.8',
    operation: {
      kind: 'close', positionId: 'position-1', assetId: 'hyperliquid:hl:BTC', side: 'long', leverage: 5, realizedPnl,
    },
  } as Partial<ApiFuturesActivity>);
}

describe('FuturesActivity', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  async function render(
    row: ApiFuturesActivity,
    perpsAssetsById?: Record<string, ApiPerpsMarketAsset>,
    perpsCurrency = USD,
  ) {
    TeactDOM.render(
      <FuturesActivity
        activity={row}
        tokensByTokenId={{ [TOKEN.tokenId]: TOKEN }}
        perpsAssetsById={perpsAssetsById}
        perpsCurrency={perpsCurrency}
        appTheme="light"
      />,
      root,
    );
    await pause(0);

    return root.textContent ?? '';
  }

  it('reads as the operation the user asked for while the deposit is on its way', async () => {
    const text = await render(makeFuturesActivity());

    expect(text).toContain('Open Position');
    // A pending activity is marked by the clock on its icon, with no words
    expect(text).not.toContain('In Progress');
    expect(text).toContain('99.8');
    expect(text).toContain('USDC');
    expect(text).toContain('BTC');
    expect(text).toContain('Long');
  });

  it('shows what the wallet receives for a close with its withdrawal', async () => {
    const text = await render(makeFuturesActivity({
      status: 'completed',
      direction: 'withdraw',
      stage: 'withdrawn',
      amount: '119.8',
      operation: { kind: 'close', positionId: 'position-1', assetId: 'hyperliquid:hl:BTC', side: 'short' },
    } as Partial<ApiFuturesActivity>));

    expect(text).toContain('Close Position');
    expect(text).toContain('119.8');
    expect(text).toContain('Short');
    expect(text).not.toContain('In Progress');
  });

  it('shows no amount for an order that brought the wallet nothing', async () => {
    const text = await render(makeFuturesActivity({
      status: 'completed',
      direction: 'withdraw',
      stage: 'executed',
      amount: '119.8',
      operation: { kind: 'close', positionId: 'position-1', assetId: 'hyperliquid:hl:BTC', side: 'long' },
    } as Partial<ApiFuturesActivity>));

    expect(text).toContain('Close Position');
    expect(text).not.toContain('119.8');
  });

  it('names what a close realized as a profit or as a loss', async () => {
    const profit = await render(makeClosedFuturesActivity('12.34'));
    expect(profit).toContain('Profit');
    expect(profit).toContain('12.34');
    expect(profit).not.toContain('Loss');

    const loss = await render(makeClosedFuturesActivity('-5.1'));
    expect(loss).toContain('Loss');
    expect(loss).toContain('5.1');
    expect(loss).not.toContain('-5.1');
    expect(loss).not.toContain('Profit');
  });

  it('shows what a close realized in the base currency of the user, as the Futures screens do', async () => {
    const text = await render(makeClosedFuturesActivity('12.34'), undefined, { code: 'EUR', rate: '0.5' });

    expect(text).toContain('Profit');
    expect(text).toContain('6.17');
    expect(text).not.toContain('12.34');
  });

  it('names no profit or loss where the trade realized none, or none is known', async () => {
    for (const row of [makeClosedFuturesActivity(), makeClosedFuturesActivity('0'), makeFuturesActivity()]) {
      const text = await render(row);

      expect(text).not.toContain('Profit');
      expect(text).not.toContain('Loss');
    }
  });

  it('shows the icon of the market once the perps catalogue has it', async () => {
    const asset = {
      id: 'hyperliquid:hl:BTC', symbol: 'BTC', chain: 'hyperliquid', image: 'https://example.test/btc.svg',
    } as ApiPerpsMarketAsset;

    await render(makeFuturesActivity(), { [asset.id]: asset });
    expect(root.querySelector('img[src="https://example.test/btc.svg"]')).not.toBeNull();

    // Without the catalogue the row still names the market, by the ticker of its id
    await render(makeFuturesActivity());
    expect(root.querySelector('img[src="https://example.test/btc.svg"]')).toBeNull();
    expect(root.textContent).toContain('BTC');
  });

  it('names a transfer that belongs to no trade', async () => {
    const text = await render(makeFuturesActivity({ operation: undefined }));

    expect(text).toContain('Futures Deposit');
  });
});
