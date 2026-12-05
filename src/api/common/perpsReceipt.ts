import type { ApiPerpsAccountPosition, ApiPerpsFill, ApiPerpsOperation, ApiPerpsQuote,
  ApiPerpsReceiptDetails } from '../types/perpsTrading';

import { Big } from '../../lib/big.js';
import { PERPS_CCTP_FORWARD_FEE_USDC } from './perps';
import { isPerpsQuoteBuying } from './perpsPresentation';

export function getPerpsResultingPositionSize(quote: ApiPerpsQuote, filledSize?: string) {
  if (!filledSize
    || quote.kind === 'leverage'
    || quote.kind === 'unchanged'
    || (quote.kind !== 'open' && quote.previousSize === undefined)
  ) {
    return undefined;
  }
  const filled = Big(filledSize);

  if (filled.lte(0)) return undefined;

  const size = Big(quote.previousSize ?? 0)
    .plus(filled.mul(['reduce', 'close']
      .includes(quote.kind) ? -1 : 1));

  return size.gte(0) ? size.toFixed() : undefined;
}

export function getPerpsReceiptDetails({ quote, operation, position, fill }: {
  quote: ApiPerpsQuote;
  operation: ApiPerpsOperation;
  position?: ApiPerpsAccountPosition;
  fill?: ApiPerpsFill;
}): ApiPerpsReceiptDetails {
  if (quote.accountId !== operation.accountId
    || quote.assetId !== operation.assetId
    || quote.kind !== operation.kind
    || (fill && (
      operation.orderId === undefined
      || fill.oid !== operation.orderId
      || (fill.assetId !== undefined && fill.assetId !== operation.assetId)
    ))
  ) {
    return {};
  }

  // A rejected withdrawal left the money on the HyperCore balance, so its amount was never received.
  const withdrawalAmount = operation.error?.startsWith('PerpsWithdrawalRejected')
    ? undefined : operation.withdrawalAmount;

  // A balance-funded order bridges nothing, so it has no deposit fee or unallocated deposit.
  const depositing = quote.funding !== 'balance' && (['open', 'increase'].includes(operation.kind)
    || (operation.kind === 'leverage' && Big(quote.paymentAmount).gt(0)));

  const bridge = fill?.receiptFees?.bridge ?? fill?.bridgeFee ?? fill?.deposit?.bridgeFee
    ?? (fill?.withdrawal?.status === 'completed' ? fill.withdrawal.bridgeFee : undefined)
    ?? (depositing ? (operation.depositTxHash ? quote.bridgeFee : undefined)
      : !fill?.withdrawal && withdrawalAmount && operation.state === 'completed'
        ? String(PERPS_CCTP_FORWARD_FEE_USDC) : undefined);

  const details: ApiPerpsReceiptDetails = {};

  if (fill?.withdrawal?.status === 'completed') {
    details.receiveAmount = fill.withdrawal.receivedAmount;
  } else if (!fill?.withdrawal && !depositing && bridge !== undefined && withdrawalAmount !== undefined) {
    const received = Big(withdrawalAmount).minus(bridge);

    if (received.gte(0)) details.receiveAmount = received.toFixed();
  }

  if (fill?.receiptFees) {
    details.fees = { ...fill.receiptFees };

    if (details.fees.bridge === undefined && bridge !== undefined) {
      details.fees.bridge = bridge;
      details.fees.total = Big(details.fees.trading).plus(bridge).toFixed();
    }
  }

  Object.assign(details, getPerpsReceiptSlippage(quote, fill?.px ?? operation.averagePrice));

  if (operation.kind === 'leverage' && operation.state === 'completed' && !details.fees) {
    if (!depositing || bridge !== undefined) {
      details.fees = {
        exchange: '0',
        service: '0',
        trading: '0',
        bridge: bridge ?? '0',
        total: bridge ?? '0',
      };
    }

    return details;
  }
  const trading = fill?.receiptFees?.trading;

  if (!fill || trading === undefined || fill.feeToken !== 'USDC') return details;

  const positionSize = operation.positionSize ?? fill.sizeAfter
    ?? getPerpsResultingPositionSize(quote, operation.filledSize ?? fill.sizeAfter);

  if (
    depositing
    && bridge !== undefined
    && position?.id === `${operation.accountId}/${operation.assetId}`
    && position.side === quote.side && position.size === positionSize
    && (operation.kind === 'open' || quote.previousFunding !== undefined)
    && position.funding !== undefined
  ) {
    const funding = Big(position.funding).minus(quote.previousFunding ?? 0);

    const collateralChange = Big(fill.collateralAfter ?? position.collateral)
      .minus(fill.collateralBefore ?? quote.previousCollateral ?? 0);
    const remainder = Big(fill.deposit?.grossAmount ?? quote.paymentAmount).minus(bridge)
      .minus(collateralChange).minus(trading).plus(funding);

    // A negative value can indicate other account activity; do not present it as available funds.
    if (remainder.gte(0)) details.remainingCollateral = remainder.round(6, Big.roundDown).toFixed();
  }

  return details;
}

/** A fill closer to the reviewed price than this is shown as the reviewed price itself. */
export const PERPS_SLIPPAGE_SHOWN_FROM = '0.0005';

/** How far the fill went from the reviewed price, with negative worse for the user, once it is worth showing. */
function getPerpsReceiptSlippage(quote: ApiPerpsQuote, filledPrice?: string): ApiPerpsReceiptDetails {
  if (quote.slippage === undefined || !filledPrice) return {};
  const reviewed = Big(quote.markPrice);
  const filled = Big(filledPrice);
  if (reviewed.lte(0) || filled.lte(0)) return {};
  const change = filled.div(reviewed).minus(1);
  if (change.abs().lt(PERPS_SLIPPAGE_SHOWN_FROM)) return {};
  const slippage = isPerpsQuoteBuying(quote) ? change.neg() : change;
  return { slippage: slippage.round(6).toFixed(), reviewedPrice: quote.markPrice };
}
