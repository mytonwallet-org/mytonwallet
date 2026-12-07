import type { LangCode, TokenDetailsState } from '../../types';

import { getIsInBackground } from '../../../util/backgroundMode';
import { SECOND } from '../../../util/dateFormat';
import { logDebugError } from '../../../util/logs';
import { debounce } from '../../../util/schedulers';
import { callApi } from '../../../api';
import { pickTokenDetailsTokenIdsToPreload } from '../../helpers/tokenDetails';
import { addActionHandler, getActions, getGlobal, setGlobal } from '../../index';
import { updateTokenDetails, updateTokenNetWorthHistory, updateTokenPriceHistory } from '../../reducers/tokens';
import { selectCurrentAccount, selectCurrentAccountId, selectCurrentAccountTokens } from '../../selectors';

type TokenDetailsRequest = { langCode: LangCode; startedAt: number };

// Balances and tokens arrive chain by chain, so the preload waits for the token list to settle
const TOKEN_DETAILS_PRELOAD_DEBOUNCE = 300;
// A live request ends within the 10-second backend timeout. An older one has lost its response: the iOS health check
// replaces a silent API worker without settling the requests sent to it.
const TOKEN_DETAILS_REQUEST_TIMEOUT = 30 * SECOND;

// The request that is loading the details of each tokenId right now
const pendingTokenDetailsRequests = new Map<string, TokenDetailsRequest>();

const preloadTokenDetailsDebounced = debounce(() => {
  // Price updates keep triggering the preload in the background. It waits instead, as `Main` preloads once the
  // wallet is focused again.
  if (getIsInBackground()) return;

  const global = getGlobal();
  const tokens = selectCurrentAccountTokens(global);
  if (!tokens) return;

  const tokenIds = pickTokenDetailsTokenIdsToPreload(
    tokens, global.tokenDetails.byTokenId, global.settings.langCode, Date.now(),
  );
  if (tokenIds.length) getActions().loadTokenDetails({ tokenIds });
}, TOKEN_DETAILS_PRELOAD_DEBOUNCE, false);

addActionHandler('loadPriceHistory', async (global, actions, payload) => {
  const { tokenId, period, currency = global.settings.baseCurrency } = payload ?? {};
  const { baseCurrency } = global.settings;

  const history = await callApi('fetchPriceHistory', tokenId, period, currency);

  global = getGlobal();
  // The history is not stored per currency, and the chart asks for a new series on every currency
  // change, so a result awaited across such a change belongs to no longer shown prices
  if (global.settings.baseCurrency !== baseCurrency) {
    return;
  }

  if (!history) {
    // An empty series renders as "no data" while the chart keeps polling. Leaving the period
    // unset instead would keep the chart on the spinner it shows before the first result, which a
    // token whose history never loads would never leave. A series already shown survives the
    // failure and is replaced by the next successful poll.
    if (!global.tokenPriceHistory.byTokenId[tokenId]?.[period]) {
      setGlobal(updateTokenPriceHistory(global, tokenId, { [period]: [] }));
    }

    return;
  }

  global = updateTokenPriceHistory(global, tokenId, { [period]: history.points }, { [period]: history.backfill });
  setGlobal(global);
});

addActionHandler('loadTokenDetails', async (global, actions, { tokenIds }) => {
  const request: TokenDetailsRequest = { langCode: global.settings.langCode, startedAt: Date.now() };
  // An opened token asks for its details while the preload may already be requesting them
  const requestedTokenIds = tokenIds.filter((tokenId) => !getIsCoveredByPendingRequest(tokenId, request));
  if (!requestedTokenIds.length) return;

  requestedTokenIds.forEach((tokenId) => pendingTokenDetailsRequests.set(tokenId, request));
  const result = await callApi('fetchTokenInfo', requestedTokenIds);

  // A newer request takes a tokenId over after a language change, a timeout or an API reconnect. A late response to this
  // one then leaves both the marker and the details of that tokenId to the newer request.
  const ownTokenIds = requestedTokenIds.filter((tokenId) => pendingTokenDetailsRequests.get(tokenId) === request);
  ownTokenIds.forEach((tokenId) => pendingTokenDetailsRequests.delete(tokenId));
  if (!ownTokenIds.length) return;

  global = getGlobal();
  // The language may change while the request is in flight. A response in the previous language would overwrite the
  // details already loaded in the new one.
  if (global.settings.langCode !== request.langCode) return;

  const fetchedAt = Date.now();
  const partialByTokenId: Record<string, TokenDetailsState> = {};
  for (const tokenId of ownTokenIds) {
    partialByTokenId[tokenId] = !result || 'error' in result
      ? { hasError: true }
      : { data: result.detailsByTokenId[tokenId], hasError: undefined, langCode: request.langCode, fetchedAt };
  }

  setGlobal(updateTokenDetails(global, partialByTokenId));
});

addActionHandler('initApi', () => {
  // A new API worker never answers the requests sent to the one it replaces
  pendingTokenDetailsRequests.clear();
});

addActionHandler('preloadTokenDetails', () => {
  preloadTokenDetailsDebounced();
});

addActionHandler('loadTokenNetWorthHistory', async (global, actions, payload) => {
  const {
    tokenId,
    period,
    currency = global.settings.baseCurrency,
  } = payload;
  const { baseCurrency } = global.settings;

  const token = global.tokenInfo.byTokenId[tokenId];
  const currentAccount = selectCurrentAccount(global);
  const currentAccountId = selectCurrentAccountId(global);
  const accountAddress = currentAccount?.byChain?.[token?.chain]?.address;
  if (!accountAddress || !currentAccountId || !token) {
    return;
  }

  const assetId = token.tokenAddress ?? token.tokenId;

  let history = await callApi('fetchTokenNetWorthHistory', accountAddress, assetId, period, currency);
  if (!history || 'error' in history) {
    if (history && 'error' in history) {
      logDebugError('loadTokenNetWorthHistory', history.error);
    }
    history = [];
  }

  global = getGlobal();
  if (global.settings.baseCurrency !== baseCurrency) {
    return;
  }

  setGlobal(updateTokenNetWorthHistory(global, currentAccountId, tokenId, { [period]: history }));
});

function getIsCoveredByPendingRequest(tokenId: string, request: TokenDetailsRequest) {
  const pending = pendingTokenDetailsRequests.get(tokenId);

  return pending?.langCode === request.langCode
    && request.startedAt - pending.startedAt < TOKEN_DETAILS_REQUEST_TIMEOUT;
}
