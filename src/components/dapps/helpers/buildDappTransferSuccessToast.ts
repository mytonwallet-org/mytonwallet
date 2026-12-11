import type { SuccessToastAsset, SuccessToastType } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { ConfirmationAsset } from '../../common/helpers/confirmationHeader';

import formatSuccessToastAmount from '../../successToast/helpers/formatSuccessToastAmount';

interface Options {
  assets: ConfirmationAsset[];
  dappName: string;
  dappIconUrl?: string;
  isSensitiveDataHidden?: boolean;
}

export default function buildDappTransferSuccessToast(lang: LangFn, {
  assets, dappName, dappIconUrl, isSensitiveDataHidden,
}: Options): SuccessToastType {
  let subject;
  if (assets.length === 1) {
    const [asset] = assets;
    subject = asset.type === 'token'
      ? formatSuccessToastAmount(asset.token, asset.amount, isSensitiveDataHidden)
      : asset.name || lang('NFT');
  } else {
    subject = assets.length ? lang('$many_transactions', assets.length, 'i') : lang('Unknown Transfer');
  }

  return {
    tone: 'blue',
    title: lang('Sent'),
    detail: `${subject} · ${dappName}`,
    assets: assets.length ? assets.map(convertAsset) : [{ type: 'image', url: dappIconUrl }],
  };
}

function convertAsset(asset: ConfirmationAsset): SuccessToastAsset {
  return asset.type === 'token' ? { type: 'token', token: asset.token } : { type: 'image', url: asset.thumbnail };
}
