import type { GlobalState, SearchResultScreen } from '../types';
import {
  SettingsState, StakingState, SwapState, TransferState,
} from '../types';

import { getUiAddon } from '../../addons';
import { selectCurrentAccountState } from './accounts';

// The screens that a result may open in place of its own, as an NFT opens its collection. The Agent is a section
// rather than a screen, so its chat is left out.
const SEARCH_RESULT_SCREENS: SearchResultScreen[] = [
  'token', 'nft', 'collection', 'browser', 'settings', 'viewWallet', 'futuresMarket', 'addon', 'receive', 'transfer',
  'swap', 'staking', 'onRamp',
];

/**
 * The screen that a search result opened is still shown. The Agent keeps its open chat in its own state, so for
 * `agentChat` this is only the Agent being open.
 */
export function selectIsSearchResultScreenOpen(global: GlobalState, screen: SearchResultScreen) {
  const accountState = selectCurrentAccountState(global);

  switch (screen) {
    case 'token':
      return Boolean(accountState?.currentTokenId);
    case 'nft':
      return Boolean(accountState?.currentNftForAttributes);
    case 'collection':
      return Boolean(accountState?.nfts?.currentCollection);
    case 'browser':
      return Boolean(global.currentBrowserOptions);
    case 'settings':
      return Boolean(global.areSettingsOpen) && global.settings.state !== SettingsState.Initial;
    case 'agentChat':
      return Boolean(global.isAgentOpen);
    case 'viewWallet':
      return Boolean(global.currentTemporaryViewAccountId);
    case 'futuresMarket': {
      const { screen } = global.perps.navigation;

      return Boolean(global.isFuturesOpen) && (screen === 'market' || screen === 'position');
    }
    case 'addon':
      return Boolean(getUiAddon()?.search?.selectIsItemOpen(global));
    case 'receive':
      return Boolean(global.isReceiveModalOpen);
    case 'transfer':
      return global.currentTransfer.state !== TransferState.None;
    case 'swap':
      return global.currentSwap.state !== SwapState.None;
    case 'staking':
      return Boolean(global.isStakingInfoModalOpen) || global.currentStaking.state !== StakingState.None;
    case 'onRamp':
      return Boolean(global.onRampWidgetModal);
  }
}

/** How many screens that search results open are shown, apart from `screen` */
export function selectOtherSearchResultScreenCount(global: GlobalState, screen: SearchResultScreen) {
  let count = 0;
  for (const otherScreen of SEARCH_RESULT_SCREENS) {
    if (otherScreen !== screen && selectIsSearchResultScreenOpen(global, otherScreen)) count += 1;
  }

  return count;
}
