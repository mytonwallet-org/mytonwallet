import type {
  ApiPerpsAccountPosition, ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation, ApiPerpsQuote,
} from '../../../api/types';
import type { PerpsOpenedTrade, PerpsOperationReceipt } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { PlotAnnotations, PlotLevel, PlotMarker } from '../../tokenInfo/sections/Plot';

import { Big } from '../../../lib/big.js';
import { getPerpsFillKey, isPerpsNumber } from '../../../global/helpers/perps';
import { SECOND } from '../../../util/dateFormat';

export type PerpsActivityListItem = PerpsOpenedTrade & { key: string };

const ENTRY_PRICE_TOLERANCE = 0.0001;
const HISTORY_PRICE_STEP = 0.000001;

/**
 * The trades of the history, newest first. A trade in a market the loaded catalogue does not list cannot open its
 * market, so it is left out, as on iOS.
 */
export function buildPerpsActivityItems(
  fills: ApiPerpsFill[],
  assetsByName?: Record<string, ApiPerpsMarketAsset>,
): PerpsActivityListItem[] {
  return fills
    .filter(({ eventKind, coin }) => eventKind !== undefined && (!assetsByName || assetsByName[coin]))
    .map((fill) => ({ fill, key: getPerpsFillKey(fill) }));
}

export function buildPositionChartAnnotations(
  lang: LangFn,
  fills: ApiPerpsFill[],
  position: ApiPerpsAccountPosition,
): PlotAnnotations {
  const { items, isSinceOpening } = buildPositionActivityItems(fills, position);
  const markers: PlotMarker[] = isSinceOpening
    ? items
      .filter(({ fill }) => fill.status !== 'failed' && isPerpsNumber(fill.px))
      .map(({ fill, key }) => ({
        key,
        time: fill.time / SECOND,
        price: Number(fill.px),
        ...getChartMarkerAppearance(fill),
      }))
    : [];

  const { entryPx, liquidationPx } = position.raw;
  const levels: PlotLevel[] = [];
  if (isPerpsNumber(entryPx ?? undefined)) {
    levels.push({ key: 'entry', price: Number(entryPx), label: lang('$perps_chart_entry') });
  }
  if (isPerpsNumber(liquidationPx ?? undefined)) {
    levels.push({
      key: 'liquidation', price: Number(liquidationPx), label: lang('$perps_chart_liquidation'), tone: 'negative',
    });
  }

  return { markers, levels };
}

/** The trades of a market, the account's own in place of their copies in the market history */
export function mergeAccountFills(assetId: string, accountFills?: ApiPerpsFill[], marketFills?: ApiPerpsFill[]) {
  const ownFills = accountFills?.filter((fill) => fill.assetId === assetId) ?? [];
  const ownKeys = new Set(ownFills.map(getPerpsFillKey));

  return ownFills.concat(marketFills?.filter((fill) => !ownKeys.has(getPerpsFillKey(fill))) ?? []);
}

/**
 * The trades of one market since its current position opened. The newest trade tells when the position opened only
 * when it left the position as it is now, so otherwise the list shows the recent trades of the market. An opening
 * also has to be at the entry price, up to the six decimals the history keeps, since a history that lags behind may
 * end with the opening of a closed position of the same size.
 */
export function buildPositionActivityItems(fills: ApiPerpsFill[], position?: ApiPerpsAccountPosition) {
  const newest = fills.reduce<ApiPerpsFill | undefined>((found, fill) => (
    fill.status !== 'failed' && (!found || fill.time > found.time) ? fill : found
  ), undefined);
  const openedAt = position && newest && isPositionSizeEqual(position.size, newest.sizeAfter)
    && newest.positionSide === position.side
    && (newest.eventKind !== 'opened' || isEntryPrice(newest.px, position.raw.entryPx ?? undefined))
    ? newest.positionOpenedAt
    : undefined;
  const items: PerpsActivityListItem[] = fills
    .filter(({ eventKind, positionOpenedAt }) => (
      eventKind !== undefined && (openedAt === undefined || positionOpenedAt === openedAt)
    ))
    .map((fill) => ({ fill, key: getPerpsFillKey(fill) }))
    .sort((a, b) => b.fill.time - a.fill.time);

  return { items, isSinceOpening: openedAt !== undefined };
}

/**
 * The operation this app submitted for a history trade. The receipt and the list both match it by the venue order
 * and the market, so a fill without a journal row still finds the quote the user reviewed.
 */
export function findSubmittedPerpsOperation(
  fill: ApiPerpsFill,
  assetId: string | undefined,
  operations?: Record<string, ApiPerpsOperation>,
): ApiPerpsOperation | undefined {
  if (fill.oid === undefined || assetId === undefined || !operations) return undefined;

  return Object.values(operations).find((operation) => (
    operation.orderId === fill.oid && operation.assetId === assetId
  ));
}

/**
 * Leverage for a history row. The journal writes it onto the fill. Until that match exists, the row uses the
 * leverage of the quote this app submitted, which the receipt already shows.
 */
export function readActivityLeverage(
  fill: ApiPerpsFill,
  assetId: string | undefined,
  operations?: Record<string, ApiPerpsOperation>,
  receipts?: Record<string, PerpsOperationReceipt>,
): number | undefined {
  if (fill.leverage !== undefined) return fill.leverage;

  const operation = findSubmittedPerpsOperation(fill, assetId, operations);
  return operation ? receipts?.[operation.id]?.quote.leverage : undefined;
}

// The history keeps the size as the backend writes it, and the SDK writes the size of the position on its own, so the
// same size may come as `0.20` and `0.2`
function isPositionSizeEqual(positionSize: string, fillSize?: string) {
  return isPerpsNumber(fillSize) && Big(fillSize).abs().eq(positionSize);
}

export function getPerpsFillInvested({ eventKind, collateralBefore, collateralAfter }: ApiPerpsFill) {
  return getCollateralAdded(collateralAfter, collateralBefore, eventKind === 'opened');
}

export function getPerpsQuoteInvested({ kind, estimatedCollateral, previousCollateral }: ApiPerpsQuote) {
  if (kind !== 'open' && kind !== 'increase') return undefined;

  return getCollateralAdded(estimatedCollateral, previousCollateral, kind === 'open');
}

function getCollateralAdded(after: string | undefined, before: string | undefined, isOpen: boolean) {
  if (!isPerpsNumber(after) || (!isOpen && !isPerpsNumber(before))) return undefined;

  const added = Big(after).minus(isPerpsNumber(before) ? before : 0);

  return added.gt(0) ? added.toFixed() : undefined;
}

function isEntryPrice(price?: string, entryPrice?: string) {
  return isPerpsNumber(price) && isPerpsNumber(entryPrice)
    && Big(price).minus(entryPrice).abs().lte(
      Big(entryPrice).abs().times(ENTRY_PRICE_TOLERANCE).plus(HISTORY_PRICE_STEP),
    );
}

function getChartMarkerAppearance({
  eventKind, isPartialLiquidation, positionSide,
}: ApiPerpsFill): Pick<PlotMarker, 'icon' | 'tone'> {
  if (eventKind === 'liquidated' || isPartialLiquidation) return { icon: 'icon-exclamation', tone: 'negative' };

  const isBuy = (eventKind === 'opened' || eventKind === 'increased') === (positionSide === 'long');
  return isBuy ? { icon: 'icon-trend-up', tone: 'positive' } : { icon: 'icon-trend-down', tone: 'negative' };
}
