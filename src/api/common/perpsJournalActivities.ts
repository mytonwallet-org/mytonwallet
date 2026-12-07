import type { ApiPerpsActivityContext, ApiPerpsAssetActivity } from '../types';

import { formatHyperliquidUsdcAmount } from './hyperliquidInfo';
import { PERPS_CCTP_FORWARD_FEE_USDC } from './perps';

const CCTP_DEPOSIT_CHAIN = 'arbitrum';

type ActivityDeposit = NonNullable<ApiPerpsAssetActivity['deposit']>;
type ActivityWithdrawal = NonNullable<ApiPerpsAssetActivity['withdrawal']>;
type ActivityFees = NonNullable<ApiPerpsAssetActivity['fees']>;

/**
 * CCTP burns USDC on Arbitrum. A bridge deposit that has not named a chain yet still did.
 * A withdrawal context is not a deposit, so it keeps its own chain.
 */
function withBridgeDepositChain(context: ApiPerpsActivityContext): ApiPerpsActivityContext {
  if (
    context.fundingSource !== 'bridge'
    || context.depositChain
    || context.withdrawAmount
    || !context.depositAmount
  ) return context;
  return { ...context, depositChain: CCTP_DEPOSIT_CHAIN };
}

function mergeFees(
  existing: ActivityFees | undefined,
  fromContext: ActivityFees | undefined,
): ActivityFees | undefined {
  if (!fromContext) return existing;
  const merged: ActivityFees = {
    ...existing,
    ...(fromContext.trading ? { trading: fromContext.trading } : {}),
    ...(fromContext.builder ? { builder: fromContext.builder } : {}),
    ...(fromContext.bridge ? { bridge: fromContext.bridge } : {}),
  };
  return Object.keys(merged).length > 0 ? merged : existing;
}

/** Near Intents credits the quoted amount in full. The 0.2 USDC figure is only the CCTP forward fee. */
function journalBridgeFeeUsdc(context: ApiPerpsActivityContext): number {
  return context.fundingSource === 'nearIntents' ? 0 : PERPS_CCTP_FORWARD_FEE_USDC;
}

function enrichDeposit(
  existing: ActivityDeposit | undefined,
  context: ApiPerpsActivityContext,
): ActivityDeposit | undefined {
  const gross = context.depositAmount || undefined;
  const credited = context.creditedAmount || undefined;
  const txHash = context.depositTxHash || existing?.txHash;
  const chain = withBridgeDepositChain(context).depositChain || existing?.chain;

  if (!gross && !credited && !txHash) return existing;

  const bridgeFeeUsdc = journalBridgeFeeUsdc(context);
  const grossAmount = gross
    ?? existing?.grossAmount
    ?? (credited ? formatHyperliquidUsdcAmount(Number(credited) + bridgeFeeUsdc) : undefined);
  const creditedAmount = credited
    ?? existing?.creditedAmount
    ?? (gross ? formatHyperliquidUsdcAmount(Number(gross) - bridgeFeeUsdc) : undefined);
  if (!grossAmount || !creditedAmount) return existing;

  return {
    grossAmount,
    bridgeFee: existing?.bridgeFee ?? formatHyperliquidUsdcAmount(bridgeFeeUsdc),
    creditedAmount,
    ...(chain ? { chain } : {}),
    ...(txHash ? { txHash } : {}),
    ...(context.correlationId ? { correlationId: context.correlationId } : {}),
    ...(context.depositAddress ? { depositAddress: context.depositAddress } : {}),
    ...(context.depositMemo ? { depositMemo: context.depositMemo } : {}),
  };
}

function enrichWithdrawal(
  existing: ActivityWithdrawal | undefined,
  context: ApiPerpsActivityContext,
): ActivityWithdrawal | undefined {
  const amount = context.withdrawAmount || existing?.amount;
  const txHash = context.withdrawTxHash || existing?.txHash;
  const status = context.withdrawStatus ?? existing?.status;

  if (!amount && !txHash && !status) return existing;
  if (!amount) return existing;

  const bridgeFeeUsdc = journalBridgeFeeUsdc(context);
  const bridgeFee = existing?.bridgeFee ?? formatHyperliquidUsdcAmount(bridgeFeeUsdc);
  const receivedAmount = existing?.receivedAmount
    ?? formatHyperliquidUsdcAmount(Math.max(0, Number(amount) - bridgeFeeUsdc));

  return {
    amount,
    bridgeFee,
    receivedAmount,
    status: status ?? 'completed',
    ...(txHash ? { txHash } : {}),
  };
}

/**
 * Overlays one journal `context` onto a Hyperliquid-built activity.
 * Fields Hyperliquid already set stay, unless the journal has a stronger value (the deposit hash).
 * `depositAmount` on a reduce is margin the position released: only an open or an increase becomes a deposit.
 */
export function applyJournalContextToActivity(
  activity: ApiPerpsAssetActivity,
  context: ApiPerpsActivityContext,
): ApiPerpsAssetActivity {
  const leverage = context.leverage
    ?? context.leverageAfter
    ?? context.toLeverage
    ?? activity.leverage;
  const isCross = typeof context.isCross === 'boolean' ? context.isCross : activity.isCross;
  const deposit = activity.kind === 'open' || activity.kind === 'increase'
    ? enrichDeposit(activity.deposit, context)
    : activity.deposit;
  const withdrawal = enrichWithdrawal(activity.withdrawal, context);
  const collateralAfter = activity.collateralAfter
    ?? context.collateralAfter
    ?? (activity.kind === 'open' ? context.marginAmount : undefined);
  const transferredAmount = activity.transferredAmount
    ?? (activity.kind === 'increase' || activity.kind === 'open'
      ? context.creditedAmount || context.depositAmount || undefined
      : undefined)
    ?? (activity.kind === 'reduce' || activity.kind === 'close'
      ? context.withdrawAmount || context.releasedMargin || undefined
      : undefined);

  return {
    ...activity,
    ...(leverage !== undefined ? { leverage } : {}),
    ...(isCross !== undefined ? { isCross } : {}),
    ...(context.sizeBefore ? { positionSizeBefore: context.sizeBefore } : {}),
    ...(context.sizeAfter ? { positionSizeAfter: context.sizeAfter } : {}),
    ...(context.liquidationPrice ? { liquidationPrice: context.liquidationPrice } : {}),
    ...(context.liquidationPriceBefore ? { liquidationPriceBefore: context.liquidationPriceBefore } : {}),
    ...(context.liquidationPriceAfter ? { liquidationPriceAfter: context.liquidationPriceAfter } : {}),
    ...(context.collateralBefore !== undefined && activity.collateralBefore === undefined
      ? { collateralBefore: context.collateralBefore }
      : {}),
    ...(collateralAfter !== undefined && activity.collateralAfter === undefined ? { collateralAfter } : {}),
    ...(context.notional ? { notional: context.notional } : {}),
    ...(transferredAmount ? { transferredAmount } : {}),
    ...(deposit ? { deposit } : {}),
    ...(withdrawal ? { withdrawal } : {}),
    fees: mergeFees(activity.fees, context.fees),
  };
}

/** `contexts` come newest first, so the newest row of an order wins */
export function mergeJournalActivities(
  activities: ApiPerpsAssetActivity[],
  contexts: ReadonlyArray<{ orderId?: number; context: ApiPerpsActivityContext }>,
): ApiPerpsAssetActivity[] {
  const byOrderId = new Map<number, ApiPerpsActivityContext>();
  for (const { orderId, context } of contexts) {
    if (orderId !== undefined && !byOrderId.has(orderId)) byOrderId.set(orderId, context);
  }

  return activities.map((activity) => {
    const context = activity.orderId !== undefined ? byOrderId.get(activity.orderId) : undefined;
    return context ? applyJournalContextToActivity(activity, context) : activity;
  });
}
