import type { ApiNft, ApiToken } from '../../../api/types';
import type { SuccessToastType } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import formatSuccessToastAmount from '../../successToast/helpers/formatSuccessToastAmount';

interface Options {
  token?: ApiToken;
  amount?: bigint;
  nfts?: Pick<ApiNft, 'name' | 'thumbnail'>[];
  recipient?: string;
  isBurning?: boolean;
  activityId?: string;
  isSensitiveDataHidden?: boolean;
}

export default function buildTransferSuccessToast(lang: LangFn, {
  token, amount, nfts, recipient, isBurning, activityId, isSensitiveDataHidden,
}: Options): SuccessToastType {
  let subject;
  if (nfts?.length) {
    subject = nfts.length === 1 ? nfts[0].name || lang('NFT') : lang('%amount% NFTs', nfts.length, 'i');
  } else {
    subject = formatSuccessToastAmount(token!, amount!, isSensitiveDataHidden);
  }

  return {
    tone: isBurning ? 'red' : 'blue',
    title: lang(isBurning ? 'Burned' : 'Sent'),
    detail: recipient ? lang('%amount% to %address%', [subject, recipient]) as string : subject,
    assets: nfts?.length
      ? nfts.map(({ thumbnail }) => ({ type: 'image', url: thumbnail }))
      : [{ type: 'token', token: token! }],
    target: activityId ? { type: 'activity', id: activityId } : undefined,
  };
}
