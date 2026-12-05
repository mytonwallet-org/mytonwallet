import type { ApiMwCardBorderShineType, ApiNft } from '../api/types';

import buildClassName from '../util/buildClassName';
import { getCardNftImageUrl } from '../util/url';

interface CardCustomizationResult {
  backgroundImageUrl?: string;
  withTextGradient: boolean;
  classNames: string;
  borderShineType?: ApiMwCardBorderShineType;
}

export default function useCardCustomization(
  cardNft?: ApiNft,
): CardCustomizationResult {
  const { mtwCardType, mtwCardTextType, mtwCardBorderShineType } = cardNft?.metadata || {};
  const withTextGradient = !!mtwCardType && mtwCardType !== 'standard';
  const mwCardTextTypeClass = mtwCardType !== 'standard'
    ? undefined
    : (mtwCardTextType === 'dark' ? 'MwCard__darkText' : 'MwCard__lightText');

  const backgroundImageUrl = cardNft ? getCardNftImageUrl(cardNft) : undefined;

  return {
    backgroundImageUrl,
    withTextGradient,
    classNames: buildClassName(mtwCardType && `MwCard__${mtwCardType}`, mwCardTextTypeClass),
    borderShineType: mtwCardBorderShineType,
  };
}
