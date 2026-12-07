import type { ApiWalletWithVersionInfo } from '../../../api/types';
import type { AccountType } from '../../../global/types';
import { SettingsState } from '../../../global/types';

import isViewAccount from '../../../util/isViewAccount';
import { IS_DAPP_SUPPORTED } from '../../../util/windowEnvironment';

export interface SettingsAvailability {
  accountType?: AccountType;
  isTemporaryAccount?: boolean;
  isMultichain?: boolean;
  isViewMode?: boolean;
  hasPassword?: boolean;
  hasConnectedApps?: boolean;
  /** Wallet Versions has a version to list */
  hasWalletVersions?: boolean;
  hasHiddenNfts?: boolean;
}

const ALWAYS_LISTED_WALLET_VERSION = 'W5';

/** Whether a settings screen is offered to the account, both by its item in Settings and by the search */
export function getIsSettingAvailable(state: SettingsState, {
  accountType, isTemporaryAccount, isMultichain, isViewMode, hasPassword, hasConnectedApps, hasWalletVersions,
  hasHiddenNfts,
}: SettingsAvailability) {
  switch (state) {
    // Passcode and auto-lock belong to the profile rather than to one wallet, so this keys off the wallet type
    // instead of the signing gate: a wallet whose secret cannot be read must not lose the only way to reach them
    // when it is the only wallet in the profile.
    case SettingsState.Security:
      return Boolean(hasPassword) && !isViewAccount(accountType);
    case SettingsState.WalletVariants:
      return accountType === 'mnemonic' && Boolean(isMultichain);
    case SettingsState.WalletVersions:
      // The user only looks at a temporary wallet and has not added it.
      // So the app does not offer to add its other versions.
      return (accountType === 'mnemonic' || (accountType === 'view' && !isTemporaryAccount))
        && Boolean(hasWalletVersions);
    case SettingsState.Dapps:
      return IS_DAPP_SUPPORTED && !isViewMode && Boolean(hasConnectedApps);
    case SettingsState.HiddenNfts:
      return Boolean(hasHiddenNfts);
    default:
      return true;
  }
}

/** Until the user asks for all of them, Wallet Versions lists the versions with transactions, and W5 always */
export function getIsWalletVersionListed({ lastTxId, version }: ApiWalletWithVersionInfo) {
  return Boolean(lastTxId) || version === ALWAYS_LISTED_WALLET_VERSION;
}
