import type { ApiToken } from '../../../api/types';
import type { SuccessToastTone, SuccessToastType } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import formatSuccessToastAmount from '../../successToast/helpers/formatSuccessToastAmount';

type StakingSuccessMode = 'stake' | 'unstakeRequest' | 'unstake' | 'claim';

const TOASTS: Record<StakingSuccessMode, { title: string; tone: SuccessToastTone }> = {
  stake: { title: 'Staked', tone: 'indigo' },
  unstakeRequest: { title: 'Unstake Requested', tone: 'green' },
  unstake: { title: 'Unstaked', tone: 'green' },
  claim: { title: 'Received', tone: 'green' },
};

export default function buildStakingSuccessToast(
  lang: LangFn, mode: StakingSuccessMode, token: ApiToken, amount: bigint, isSensitiveDataHidden?: boolean,
): SuccessToastType {
  const { title, tone } = TOASTS[mode];

  return {
    tone,
    title: lang(title),
    detail: formatSuccessToastAmount(token, amount, isSensitiveDataHidden),
    assets: [{ type: 'token', token }],
    target: { type: 'staking' },
  };
}
