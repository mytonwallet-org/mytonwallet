import type { ApiCardsInfo, ApiInfoBannerPromotion, ApiMwCardType } from '../api/types';

import { IFRAME_WHITELIST, IS_GRAM_WALLET } from '../config';
import { safeParseUrl } from './url';

const OFFICE_ID = /^office-[a-z0-9][a-z0-9_-]{0,63}$/;
const INVALID_TEXT = /[<>[\]{}*`\p{Cc}\p{Cs}]|https?:\/\/|www\.|%\w+%/iu;
const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const CARD_TIERS: ApiMwCardType[] = ['standard', 'silver', 'gold', 'platinum', 'black'];

export function isSupportedHomeBanner(
  banner: ApiInfoBannerPromotion,
  canOpenStore: boolean,
  canOpenMint: boolean,
) {
  if (banner?.kind !== 'infoBanner' || typeof banner.id !== 'string' || !banner.id) return false;
  const { title, description, actionButton, textValues } = banner.infoBanner ?? {};
  if (typeof title !== 'string' || typeof description !== 'string' || typeof actionButton?.title !== 'string') {
    return false;
  }
  if (actionButton.onClickAction === 'openEarn') return !banner.id.startsWith('office-');
  if (IS_GRAM_WALLET || !OFFICE_ID.test(banner.id) || textValues !== undefined
    || !isPlainText(title, 80) || !isPlainText(description, 220) || !isPlainText(actionButton.title, 40)) {
    return false;
  }

  if (actionButton.onClickAction === 'openInAppBrowser') return isHomeBannerUrl(actionButton.url);
  if ('url' in actionButton) return false;
  return (actionButton.onClickAction === 'openAppStore' && canOpenStore)
    || (actionButton.onClickAction === 'openMintCardModal' && canOpenMint);
}

export function hasMintCardTiers(cardsInfo?: ApiCardsInfo) {
  return CARD_TIERS.some((type) => {
    const tier = cardsInfo?.[type];
    if (!tier || !Number.isInteger(tier.notMinted)) return false;
    return tier.notMinted > 0
      || (tier.notMinted === 0 && typeof tier.startsAt === 'string' && Number.isFinite(Date.parse(tier.startsAt)));
  });
}

function isPlainText(value: string, limit: number) {
  return value.length > 0 && value.length <= limit && value.trim() === value && !INVALID_TEXT.test(value);
}

function isHomeBannerUrl(url: string) {
  if (typeof url !== 'string' || url.length > 1024 || /[^!-~]|\\/.test(url)) return false;

  // Check the raw authority too, since URL normalizes an explicit :443 and empty credentials away.
  const host = /^https:\/\/([^/?#]+)/.exec(url)?.[1];
  if (!host || host.length > 253 || !host.split('.').every((label) => DNS_LABEL.test(label))) return false;
  return safeParseUrl(url)?.hostname === host
    && (host.endsWith('.mywallet.io') || IFRAME_WHITELIST.includes(`https://${host}`));
}
