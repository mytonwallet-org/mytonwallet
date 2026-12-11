import type { ApiToken } from '../../../api/types';
import type { SuccessToastType, UserSwapToken } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import formatSuccessToastAmount from '../../successToast/helpers/formatSuccessToastAmount';

interface Options {
  tokenIn: UserSwapToken | ApiToken;
  tokenOut: UserSwapToken | ApiToken;
  amountIn: string;
  amountOut: string;
  isOnChain: boolean;
  activityId?: string;
  isSensitiveDataHidden?: boolean;
}

export default function buildSwapSuccessToast(lang: LangFn, {
  tokenIn, tokenOut, amountIn, amountOut, isOnChain, activityId, isSensitiveDataHidden,
}: Options): SuccessToastType {
  const from = formatSuccessToastAmount(tokenIn, amountIn, isSensitiveDataHidden);
  const to = formatSuccessToastAmount(tokenOut, amountOut, isSensitiveDataHidden);

  return {
    tone: 'blue',
    title: lang(isOnChain ? 'Swapped' : 'Swap Placed'),
    detail: `${from} → ${to}`,
    assets: [{ type: 'token', token: tokenIn }, { type: 'token', token: tokenOut }],
    target: activityId ? { type: 'activity', id: activityId } : undefined,
  };
}
