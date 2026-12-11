import type { ApiPerpsMarketAsset, ApiPerpsOperation } from '../../../api/types';
import type { PerpsCurrency, PerpsTradeState, SuccessToastType } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import { ARBITRUM_USDC_MAINNET, SENSITIVE_DATA_MASK } from '../../../config';
import { Big } from '../../../lib/big.js';
import { isPerpsNumber, isPerpsTradeFilled } from '../../../global/helpers/perps';
import { buildPerpsToken } from './buildPerpsSections';
import {
  formatLeverage, formatPerpsFeedbackMoney, formatPerpsUsdc, formatPositionLabel, getSideLabel,
} from './formatPerps';

const TITLES = {
  open: 'Position Opened',
  increase: 'Position Increased',
  reduce: 'Position Reduced',
  close: 'Position Closed',
} as const;
const STARTED_TITLES = {
  open: '$perps_toast_opening',
  increase: '$perps_toast_increasing',
  reduce: '$perps_toast_reducing',
  close: '$perps_toast_closing',
} as const;

export default function buildPerpsSuccessToast(
  lang: LangFn,
  trade: PerpsTradeState,
  operation: ApiPerpsOperation,
  asset: ApiPerpsMarketAsset | undefined,
  currency: PerpsCurrency,
  isSensitiveDataHidden?: boolean,
): SuccessToastType {
  const target = { type: 'perpsOperation', operationId: operation.id } as const;

  if (operation.kind === 'withdraw') {
    const amount = trade.balanceWithdrawal?.receiveAmount ?? operation.withdrawalAmount;
    const amountText = isSensitiveDataHidden ? SENSITIVE_DATA_MASK : formatPerpsUsdc(amount);

    return {
      tone: 'green',
      title: lang('$perps_withdrawing', { amount: amountText }) as string,
      detail: amountText,
      assets: [{ type: 'token', token: ARBITRUM_USDC_MAINNET }],
      target,
    };
  }

  const { kind, side, leverage, funding } = trade.quote!;
  const isClose = kind === 'close';
  const isOpening = kind === 'open' || kind === 'increase';
  const amount = isClose ? trade.quote!.profitLoss : trade.quote!.estimatedCollateral ?? trade.quote!.collateral;
  const amountText = isSensitiveDataHidden
    ? SENSITIVE_DATA_MASK
    : isPerpsNumber(amount) ? formatPerpsFeedbackMoney(amount, currency, isClose) : undefined;
  const symbol = asset?.symbol ?? operation.assetId;
  const label = formatPositionLabel(lang, symbol, leverage, side);
  const isStarted = !isOpening || funding !== 'balance' || !isPerpsTradeFilled(operation);
  const title = isStarted
    ? lang(STARTED_TITLES[kind as keyof typeof STARTED_TITLES], {
      position: lang('$perps_feedback_position', {
        asset: symbol,
        direction: getSideLabel(lang, side),
        leverage: formatLeverage(leverage),
      }),
    }) as string
    : lang(TITLES[kind as keyof typeof TITLES]);

  return {
    tone: isOpening
      ? (side === 'short' ? 'red' : 'green')
      : (isPerpsNumber(trade.quote!.profitLoss) && Big(trade.quote!.profitLoss).lt(0) ? 'red' : 'green'),
    title,
    detail: buildDetail(label, amountText, isStarted),
    assets: asset ? [{ type: 'token', token: buildPerpsToken(asset) }] : [],
    target,
  };
}

function buildDetail(label: string, amountText: string | undefined, isStarted: boolean) {
  if (!amountText) return label;

  return isStarted ? amountText : `${label} · ${amountText}`;
}
