import { getActions, getGlobal } from '../../../global';

import type { AgentOpenRequest, GlobalState, SearchResultScreen } from '../../../global/types';
import type { SearchActionId, SearchResult } from '../types';
import { SettingsState } from '../../../global/types';

import {
  selectCurrentAccountId,
  selectDefaultOnRampChain,
  selectIsWalletTabActive,
} from '../../../global/selectors';
import { processSelfDeeplink } from '../../../util/deeplink';
import { getHasSecretPhrase, getHasSentSecret } from '../../../util/secretPhrase';
import { openSite, openWebSearch } from '../../../util/sites';
import { getUiAddon } from '../../../addons';

import { getIsHomeToolbarHidden } from '../../../hooks/useHideHomeToolbar';

/**
 * Opens the screen of a search result and returns it. Returns nothing when the app has no screen to come back from:
 * an own wallet, a page in a new tab, a link whose target is known only after it is parsed, or the Agent itself.
 * What happens to the search is up to the caller, except for `addonSearch`, which opens the search of the addon in its
 * place.
 *
 * A secret never leaves the device and is never stored, so a typed link or a web search that holds one, as
 * `getHasSentSecret` finds it, opens nothing. The stored browser history may already hold a link with a whole phrase,
 * so its sites are checked as well, for the whole phrase only: a page seen before may name a few wordlist words in a
 * row.
 */
export function openSearchResult(result: SearchResult): SearchResultScreen | undefined {
  if (getHasOutgoingSecretPhrase(result)) return undefined;

  const global = getGlobal();
  const actions = getActions();

  switch (result.kind) {
    case 'token':
      actions.addSwapTokenInfo({ tokenId: result.token.tokenId });
      openToken(result.token.tokenId);
      return 'token';
    case 'nft':
      actions.openNftAttributesModal({ nft: result.nft });
      return 'nft';
    case 'collection':
      // A collection shows only over the wallet
      showWallet(global);
      actions.openNftCollection({ chain: result.collection.chain, address: result.collection.address });
      return 'collection';
    case 'app':
      return openSite(result.url, result.isExternal, result.name) ? 'browser' : undefined;
    case 'futuresMarket':
      openFuturesMarket(result.asset.id);
      return 'futuresMarket';
    case 'addonItem':
      getUiAddon()?.search?.openItem(result.item.data);
      return 'addon';
    case 'addonSearch':
      getUiAddon()?.search?.openSearch(result.query);
      return undefined;
    case 'wallet':
      showWallet(global);
      if (result.accountId !== selectCurrentAccountId(global)) {
        actions.switchAccount({ accountId: result.accountId });
      }
      return undefined;
    case 'externalWallet':
      // A view wallet shows over the wallet, as a token does. `openTemporaryViewAccount` closes Settings, and in
      // portrait any section, only once the wallet loads, and the search would take that for leaving the result.
      showWallet(global);
      actions.openTemporaryViewAccount({ addressByChain: { [result.chain]: result.address } });
      // A view wallet in place of another one closes the shown one first, which would read as the return
      return global.currentTemporaryViewAccountId ? undefined : 'viewWallet';
    case 'action':
      return openAction(result.entry.id);
    case 'setting':
      // Settings refreshes the connected apps before it opens their list
      if (result.entry.state === SettingsState.Dapps) actions.getDapps();
      actions.openSettingsWithState({ state: result.entry.state });
      return 'settings';
    case 'site':
      return openSite(result.url, result.isExternal, result.title) ? 'browser' : undefined;
    case 'recentSearch':
    case 'searchWeb':
      actions.addSearchHistoryQuery({ query: result.query });
      return openWebSearch(result.query) ? 'browser' : undefined;
    case 'chat':
      return openAgentChat({ threadId: result.item.thread.id });
    case 'askAgent':
      if (result.query) return openAgentChat({ message: result.query, hintEntryPoint: result.hintEntryPoint });

      actions.switchToAgent();
      return undefined;
    case 'openWebsite':
      return openSite(result.url) ? 'browser' : undefined;
    case 'openInApp':
      void processSelfDeeplink(result.url);
      return undefined;
  }
}

// The text that opening the result sends out of the app or into the search or browser history. An app deeplink may
// carry it further, as the comment of a transfer.
function getHasOutgoingSecretPhrase(result: SearchResult) {
  switch (result.kind) {
    case 'app':
    case 'site':
      return getHasSecretPhrase(result.url);
    case 'openWebsite':
    case 'openInApp':
      return getHasSentSecret(result.url);
    case 'recentSearch':
    case 'searchWeb':
    case 'addonSearch':
      return getHasSentSecret(result.query);
    default:
      return false;
  }
}

// A token screen shows over Market or over the wallet, so another section gives way to the wallet
function openToken(tokenId: string) {
  const global = getGlobal();
  const actions = getActions();

  if (global.isMarketOpen) {
    actions.openMarketToken({ tokenId });
    return;
  }

  showWallet(global);
  actions.showTokenActivity({ tokenId });
}

// A market opened over the wallet belongs to it, so Back from the market switches to the wallet, and the suspended
// search closes as the section changes. So Futures opens first: Back from a market inside it keeps Futures open, and
// the search comes back. `switchToFutures` also drops a screen that an earlier visit opened from the wallet.
function openFuturesMarket(assetId: string) {
  const actions = getActions();

  actions.switchToFutures();
  actions.openFuturesMarket({ assetId });
}

// `switchToWallet` over the wallet itself would return it to its home tab, so only another section is closed
function showWallet(global: GlobalState) {
  if (!selectIsWalletTabActive(global)) getActions().switchToWallet();
}

function openAgentChat(request: AgentOpenRequest): SearchResultScreen | undefined {
  // The Agent keeps its open chat to itself, and the chat is told by the toolbar it hides. Another screen that
  // hides the toolbar now would hide the closing of the chat.
  const isChatTrackable = !getIsHomeToolbarHidden();

  const actions = getActions();
  actions.switchToAgent();
  actions.openAgent(request);

  return isChatTrackable ? 'agentChat' : undefined;
}

function openAction(id: SearchActionId): SearchResultScreen {
  const actions = getActions();

  switch (id) {
    case 'fund':
      actions.openReceiveModal();
      return 'receive';
    case 'send':
      actions.startTransfer();
      return 'transfer';
    case 'swap':
      actions.startSwap();
      return 'swap';
    case 'earn':
      actions.openStakingInfoOrStart();
      return 'staking';
    case 'buyWithCard':
      // The action is offered only while the account has a chain to buy on
      actions.openOnRampWidgetModal({ chain: selectDefaultOnRampChain(getGlobal())! });
      return 'onRamp';
  }
}
