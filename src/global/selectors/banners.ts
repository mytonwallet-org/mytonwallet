import type { ApiForeignStakingPromotion, ApiInfoBannerPromotion } from '../../api/types';
import type { AccountState, GlobalState } from '../types';

import { getReserveKeyChain } from '../../util/chain';
import { hasMintCardTiers, isSupportedHomeBanner } from '../../util/homeBanner';
import memoize from '../../util/memoize';
import { getNativeToken } from '../../util/tokens';
import { RESERVE_KEY_MIN_BALANCE } from '../../api/chains/ton/constants';
import { RESERVE_KEY_BANNER_ID } from '../helpers/reserveKey';
import {
  selectCurrentAccount,
  selectCurrentAccountSettings,
  selectCurrentAccountState,
  selectIsCurrentAccountReadOnly,
  selectIsCurrentAccountViewMode,
  selectIsMultisigAccount,
} from './accounts';
import { selectIsStakingDisabled } from './staking';
import { selectCurrentAccountTokenBalance } from './tokens';

/** The address of a wallet that can publish reserve keys, once the SDK has said so for that address */
export function selectReserveKeyAddress(global: GlobalState) {
  const account = selectCurrentAccount(global);
  const wallet = account?.byChain[getReserveKeyChain()];
  const support = selectCurrentAccountState(global)?.reserveKeySupport;
  if (!wallet || support?.address !== wallet.address || !support.isSupported || account.isRecoveryRequired) {
    return undefined;
  }
  // The record is a transfer, so a wallet that cannot send while its 2FA is being removed cannot publish it either
  if (selectIsCurrentAccountReadOnly(global)) return undefined;
  // A wallet under the multisig scam warning is not invited to pay for anything
  if (selectIsMultisigAccount(global, global.currentAccountId!)) return undefined;

  return wallet.address;
}

/** The record saved on this device for the address that can publish it */
export function selectReserveKeyPublication(global: GlobalState) {
  const address = selectReserveKeyAddress(global);
  const publication = selectCurrentAccountSettings(global)?.reserveKeyRegistration;

  return address && publication?.address === address ? publication : undefined;
}

/**
 * The invitation is for a wallet that can pay for the record, has not sent it, has not closed the invitation, and that
 * the SDK has found without a record, so an invitation never shows up only to be taken away
 */
export function selectReserveKeyWarningAddress(global: GlobalState) {
  const address = selectReserveKeyAddress(global);
  if (!address) return undefined;
  const record = selectCurrentAccountState(global)?.reserveKeyRecord;
  if (record?.address !== address || record.hasRecord) return undefined;

  const settings = selectCurrentAccountSettings(global);
  const publication = settings?.reserveKeyRegistration;
  if (publication?.address === address && (publication.txHash || publication.submittedAt)) return undefined;
  if (settings?.dismissedHomeBannerIds?.includes(RESERVE_KEY_BANNER_ID)) return undefined;

  const balance = selectCurrentAccountTokenBalance(global, getNativeToken(getReserveKeyChain()).tokenId);
  return balance >= RESERVE_KEY_MIN_BALANCE ? address : undefined;
}

const selectUnstakeableStakingBannersMemoized = memoize((
  stakingBanners: ApiForeignStakingPromotion[],
  submittedIds?: string[],
) => stakingBanners.filter(({ id }) => !submittedIds?.includes(id)));

const selectVisibleHomeBannersMemoized = memoize((
  homeBanners: ApiInfoBannerPromotion[],
  stakingBanners: ApiForeignStakingPromotion[],
  unstakeableStakingBanners: ApiForeignStakingPromotion[],
  canOpenMint: boolean,
  dismissedIds?: string[],
) => {
  const banners = homeBanners.filter((banner) => (
    !dismissedIds?.includes(banner.id)
    && isSupportedHomeBanner(banner, false, canOpenMint)
    && !getHasNothingToUnstake(banner.id, stakingBanners, unstakeableStakingBanners)
  ));

  return banners.length ? banners : undefined;
});

export function selectCurrentAccountHomeBanners(global: GlobalState) {
  const accountState = selectCurrentAccountState(global);
  if (!accountState?.banners || selectIsCurrentAccountViewMode(global) || selectIsStakingDisabled(global)) {
    return undefined;
  }

  const canOpenMint = !global.restrictions.isNftBuyingDisabled && !selectIsCurrentAccountReadOnly(global)
    && hasMintCardTiers(accountState.config?.cardsInfo);
  return selectVisibleHomeBannersMemoized(
    accountState.banners.home,
    accountState.banners.staking,
    getUnstakeableStakingBanners(accountState),
    canOpenMint,
    selectCurrentAccountSettings(global)?.dismissedHomeBannerIds,
  );
}

export function selectCurrentAccountStakingBanners(global: GlobalState) {
  const accountState = selectCurrentAccountState(global);
  if (!accountState?.banners) return undefined;

  return getUnstakeableStakingBanners(accountState);
}

function getUnstakeableStakingBanners(accountState: AccountState) {
  return selectUnstakeableStakingBannersMemoized(
    accountState.banners!.staking,
    accountState.submittedForeignStakingIds,
  );
}

// A Home banner that leads to staking banners hides once all of them are unstaked, as nothing is left to unstake
function getHasNothingToUnstake(
  id: string,
  stakingBanners: ApiForeignStakingPromotion[],
  unstakeableStakingBanners: ApiForeignStakingPromotion[],
) {
  return stakingBanners.some(({ linkedBannerId }) => linkedBannerId === id)
    && !unstakeableStakingBanners.some(({ linkedBannerId }) => linkedBannerId === id);
}
