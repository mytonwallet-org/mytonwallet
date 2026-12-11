import type {
  ApiPerpsAccountPosition, ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation, ApiPerpsQuote,
} from '../../../api/types';
import type { PerpsOperationReceipt } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import {
  buildPerpsActivityItems,
  buildPositionActivityItems,
  buildPositionChartAnnotations,
  getPerpsFillInvested,
  mergeAccountFills,
  readActivityLeverage,
} from './perpsActivity';

function buildFill(fill: Partial<ApiPerpsFill>) {
  return {
    activityId: 'fill', coin: 'BTC', time: 1, eventKind: 'increased', positionSide: 'long', feeToken: 'USDC', ...fill,
  } as ApiPerpsFill;
}

const position = { size: '0.2', side: 'long', raw: { entryPx: '94000' } } as ApiPerpsAccountPosition;

const opening = {
  time: 5, positionOpenedAt: 5, eventKind: 'opened', px: '94000', size: '0.2', sizeAfter: '0.2',
} as const;

describe('buildPositionActivityItems', () => {
  it('lists the trades of the current position when the newest trade left it as it is', () => {
    const fills = [
      buildFill({ activityId: 'old', time: 1, positionOpenedAt: 1 }),
      buildFill({ activityId: 'opened', time: 5, positionOpenedAt: 5 }),
      buildFill({ activityId: 'newest', time: 9, positionOpenedAt: 5, sizeAfter: '0.2' }),
    ];

    const { items, isSinceOpening } = buildPositionActivityItems(fills, position);

    expect(isSinceOpening).toBe(true);
    expect(items.map(({ key }) => key)).toEqual(['newest', 'opened']);
  });

  it('lists the trades of a position that has only been opened', () => {
    const fills = [
      buildFill({ activityId: 'old', time: 1, positionOpenedAt: 1 }),
      buildFill({ activityId: 'opened', ...opening }),
    ];

    const { items, isSinceOpening } = buildPositionActivityItems(fills, position);

    expect(isSinceOpening).toBe(true);
    expect(items.map(({ key }) => key)).toEqual(['opened']);
  });

  it('finds the opening past a failed order placed after the last trade', () => {
    const fills = [
      buildFill({ activityId: 'opened', ...opening }),
      buildFill({ activityId: 'failed', time: 9, status: 'failed' }),
    ];

    const { items, isSinceOpening } = buildPositionActivityItems(fills, position);

    expect(isSinceOpening).toBe(true);
    expect(items.map(({ key }) => key)).toEqual(['opened']);
  });

  it('lists the recent trades of the market when the history ends with the opening of an earlier position', () => {
    const fills = [buildFill({ activityId: 'opened', ...opening, px: '90000' })];

    expect(buildPositionActivityItems(fills, position).isSinceOpening).toBe(false);
  });

  it('finds the opening of a cheap market at the price the history rounds to six decimals', () => {
    const cheapPosition = { ...position, raw: { entryPx: '0.0046985' } } as ApiPerpsAccountPosition;
    const fills = [buildFill({ activityId: 'opened', ...opening, px: '0.004699' })];

    expect(buildPositionActivityItems(fills, cheapPosition).isSinceOpening).toBe(true);
  });

  it('compares the sizes as numbers', () => {
    const fills = [buildFill({ activityId: 'newest', time: 9, positionOpenedAt: 5, sizeAfter: '0.20' })];

    expect(buildPositionActivityItems(fills, position).isSinceOpening).toBe(true);
  });

  it('lists the recent trades of the market when the history lags behind the position', () => {
    const fills = [buildFill({ activityId: 'newest', time: 9, positionOpenedAt: 5, sizeAfter: '0.1' })];

    expect(buildPositionActivityItems(fills, position).isSinceOpening).toBe(false);
  });
});

const HYPE = 'hyperliquid:hl:HYPE';

describe('readActivityLeverage', () => {
  const operations = {
    open: { id: 'open', orderId: 613478991819, assetId: HYPE } as ApiPerpsOperation,
  };
  const receipts = {
    open: { quote: { leverage: 2 } as ApiPerpsQuote } as PerpsOperationReceipt,
  };

  it('uses the reviewed quote when the history fill has no journal leverage', () => {
    const fill = buildFill({ oid: 613478991819, coin: 'HYPE', leverage: undefined });

    expect(readActivityLeverage(fill, HYPE, operations, receipts)).toBe(2);
  });

  it('keeps the leverage the journal wrote on the fill', () => {
    const fill = buildFill({ oid: 613478991819, coin: 'HYPE', leverage: 3 });

    expect(readActivityLeverage(fill, HYPE, operations, receipts)).toBe(3);
  });

  it('ignores a quote for another market', () => {
    const fill = buildFill({ oid: 613478991819, coin: 'HYPE', leverage: undefined });

    expect(readActivityLeverage(fill, 'hyperliquid:hl:BTC', operations, receipts)).toBeUndefined();
  });
});

const BTC = 'hyperliquid:hl:BTC';

describe('mergeAccountFills', () => {
  it('takes the trades of the account in place of their copies in the market history', () => {
    const own = buildFill({
      activityId: 'oid:2', assetId: BTC, time: 2, eventKind: 'reduced', isPartialLiquidation: true,
    });
    const otherMarket = buildFill({ activityId: 'oid:3', assetId: 'hyperliquid:hl:ETH', time: 3 });
    const copy = buildFill({ activityId: 'oid:2', assetId: BTC, time: 2, eventKind: 'liquidated' });
    const older = buildFill({ activityId: 'oid:1', assetId: BTC, time: 1, eventKind: 'opened' });

    expect(mergeAccountFills(BTC, [own, otherMarket], [copy, older])).toEqual([own, older]);
  });
});

describe('buildPositionChartAnnotations', () => {
  const lang = ((key: string) => key) as LangFn;
  const openPosition = {
    size: '0.2', side: 'long', raw: { entryPx: '95000', liquidationPx: '86000' },
  } as ApiPerpsAccountPosition;

  it('marks the buys of a long position as Long and its sells as Short at their time and price', () => {
    const fills = [
      buildFill({ activityId: 'earlier', time: 1_000, positionOpenedAt: 1_000, eventKind: 'closed', px: '90000' }),
      buildFill({ activityId: 'opened', time: 5_000, positionOpenedAt: 5_000, eventKind: 'opened', px: '94000' }),
      buildFill({ activityId: 'reduced', time: 7_000, positionOpenedAt: 5_000, eventKind: 'reduced', px: '97000' }),
      buildFill({
        activityId: 'newest', time: 9_000, positionOpenedAt: 5_000, eventKind: 'increased', px: '96000',
        sizeAfter: '0.2',
      }),
    ];

    const { markers } = buildPositionChartAnnotations(lang, fills, openPosition);

    expect(markers).toHaveLength(3);
    expect(markers).toEqual(expect.arrayContaining([
      { key: 'opened', time: 5, price: 94000, icon: 'icon-trend-up', tone: 'positive' },
      { key: 'reduced', time: 7, price: 97000, icon: 'icon-trend-down', tone: 'negative' },
      { key: 'newest', time: 9, price: 96000, icon: 'icon-trend-up', tone: 'positive' },
    ]));
  });

  it('marks the sells of a short position as Short and its buys as Long', () => {
    const shortPosition = {
      size: '0.2', side: 'short', raw: { entryPx: '95000', liquidationPx: '104000' },
    } as ApiPerpsAccountPosition;
    const fills = [
      buildFill({
        activityId: 'opened', time: 5_000, positionOpenedAt: 5_000, eventKind: 'opened', positionSide: 'short',
        px: '95000', size: '0.3',
      }),
      buildFill({
        activityId: 'reduced', time: 9_000, positionOpenedAt: 5_000, eventKind: 'reduced', positionSide: 'short',
        px: '93000', sizeAfter: '0.2',
      }),
    ];

    expect(buildPositionChartAnnotations(lang, fills, shortPosition).markers).toEqual(expect.arrayContaining([
      { key: 'opened', time: 5, price: 95000, icon: 'icon-trend-down', tone: 'negative' },
      { key: 'reduced', time: 9, price: 93000, icon: 'icon-trend-up', tone: 'positive' },
    ]));
  });

  it('marks a partial liquidation in red', () => {
    const fills = [
      buildFill({
        activityId: 'opened', time: 5_000, positionOpenedAt: 5_000, eventKind: 'opened', px: '94000', size: '0.3',
      }),
      buildFill({
        activityId: 'liquidated', time: 9_000, positionOpenedAt: 5_000, eventKind: 'reduced',
        isPartialLiquidation: true, px: '87000', size: '0.1', sizeAfter: '0.2',
      }),
    ];

    expect(buildPositionChartAnnotations(lang, fills, openPosition).markers).toContainEqual(
      { key: 'liquidated', time: 9, price: 87000, icon: 'icon-exclamation', tone: 'negative' },
    );
  });

  it('leaves out failed trades and trades without a price', () => {
    const fills = [
      buildFill({ activityId: 'opened', time: 5_000, positionOpenedAt: 5_000, eventKind: 'opened', px: '94000' }),
      buildFill({ activityId: 'failed', time: 6_000, positionOpenedAt: 5_000, px: '95000', status: 'failed' }),
      buildFill({ activityId: 'unpriced', time: 7_000, positionOpenedAt: 5_000 }),
      buildFill({ activityId: 'newest', time: 9_000, positionOpenedAt: 5_000, px: '96000', sizeAfter: '0.2' }),
    ];

    const { markers } = buildPositionChartAnnotations(lang, fills, openPosition);

    expect(markers.map(({ key }) => key).sort()).toEqual(['newest', 'opened']);
  });

  it('draws only the entry and liquidation prices while the opening of the position is unknown', () => {
    const fills = [
      buildFill({ activityId: 'newest', time: 9_000, positionOpenedAt: 5_000, px: '96000', sizeAfter: '0.1' }),
    ];

    expect(buildPositionChartAnnotations(lang, fills, openPosition)).toEqual({
      markers: [],
      levels: [
        { key: 'entry', price: 95000, label: '$perps_chart_entry' },
        { key: 'liquidation', price: 86000, label: '$perps_chart_liquidation', tone: 'negative' },
      ],
    });
  });

  it('draws no liquidation line without a liquidation price', () => {
    const position = {
      ...openPosition,
      // eslint-disable-next-line no-null/no-null -- Hyperliquid reports a position that cannot be liquidated with null
      raw: { entryPx: '95000', liquidationPx: null },
    } as ApiPerpsAccountPosition;

    expect(buildPositionChartAnnotations(lang, [], position).levels).toEqual([
      { key: 'entry', price: 95000, label: '$perps_chart_entry' },
    ]);
  });
});

describe('buildPerpsActivityItems', () => {
  it('leaves out trades in markets the loaded catalogue does not list', () => {
    const fills = [buildFill({ activityId: 'btc' }), buildFill({ activityId: 'old', coin: 'OLD' })];
    const assetsByName = { BTC: {} as ApiPerpsMarketAsset };

    expect(buildPerpsActivityItems(fills, assetsByName).map(({ key }) => key)).toEqual(['btc']);
    expect(buildPerpsActivityItems(fills)).toHaveLength(2);
  });
});

describe('getPerpsFillInvested', () => {
  it.each([
    [
      'the collateral an increase added',
      { eventKind: 'increased', collateralBefore: '50', collateralAfter: '80' },
      '30',
    ],
    ['the whole collateral of an open', { eventKind: 'opened', collateralAfter: '25' }, '25'],
    [
      'nothing for an increase without the collateral before',
      { eventKind: 'increased', collateralAfter: '80' },
      undefined,
    ],
    ['nothing without the collateral after', { eventKind: 'increased', collateralBefore: '50' }, undefined],
    [
      'nothing when no collateral was added',
      { eventKind: 'increased', collateralBefore: '50', collateralAfter: '50' },
      undefined,
    ],
  ])('reads %s', (_, collateral, expected) => {
    expect(getPerpsFillInvested({ coin: 'BTC', time: 1, ...collateral } as ApiPerpsFill)).toBe(expected);
  });
});
