import type { ApiChain, ApiSwapAsset } from '../../../api/types';
import { ApiHardwareError } from '../../../api/types';

import { getChainTitle } from '../../../util/chain';
import { unique } from '../../../util/iteratees';
import { getTranslation } from '../../../util/langProvider';
import { logDebugError } from '../../../util/logs';
import { pause } from '../../../util/schedulers';
import { buildUserToken } from '../../../util/tokens';
import { callApi } from '../../../api';
import { withEnclaveSessionRelease } from '../../helpers/enclave';
import { errorCodeToMessage } from '../../helpers/errors';
import { isErrorTransferResult } from '../../helpers/transfer';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import {
  changeBalance,
  updateCurrentAccountSettings,
  updateCurrentAccountState,
  updateCurrentSignature,
  updateSettings,
} from '../../reducers';
import { updateTokenInfo } from '../../reducers/tokens';
import {
  selectAccount,
  selectAccountState,
  selectCurrentAccountId,
  selectCurrentAccountSettings,
  selectCurrentAccountState,
} from '../../selectors';

const IMPORT_TOKEN_PAUSE = 250;

addActionHandler('setIsBackupRequired', (global, actions, { isMnemonicChecked }) => {
  const { isBackupRequired } = selectCurrentAccountState(global) ?? {};

  setGlobal(updateCurrentAccountState(global, {
    isBackupRequired: isMnemonicChecked ? undefined : isBackupRequired,
  }));
});

addActionHandler('submitSignature', withEnclaveSessionRelease(async (global, actions, payload) => {
  const { enclaveToken } = payload;
  const { promiseId } = global.currentSignature!;

  await callApi('confirmDappRequest', promiseId, enclaveToken);

  setGlobal(updateCurrentSignature(getGlobal(), { isSigned: true }));
}));

addActionHandler('clearSignatureError', (global) => {
  setGlobal(updateCurrentSignature(global, { error: undefined }));
});

addActionHandler('cancelSignature', (global) => {
  const { promiseId } = global.currentSignature || {};

  if (promiseId) {
    void callApi('cancelDappRequest', promiseId, 'Canceled by the user');
  }

  setGlobal({
    ...global,
    currentSignature: undefined,
  });
});

addActionHandler('addToken', (global, actions, { token }) => {
  if (!global.tokenInfo?.byTokenId?.[token.tokenId]) {
    global = updateTokenInfo(global, {
      [token.tokenId]: {
        name: token.name,
        symbol: token.symbol,
        tokenId: token.tokenId,
        decimals: token.decimals,
        chain: token.chain,
        image: token.image,
        keywords: token.keywords,
        priceUsd: token.priceUsd ?? 0,
        percentChange24h: token.change24h ?? 0,
      },
    });
  }

  const { balances } = selectCurrentAccountState(global) ?? {};

  if (!balances?.byTokenId[token.tokenId]) {
    global = updateCurrentAccountState(global, {
      balances: {
        ...balances,
        byTokenId: {
          ...balances?.byTokenId,
          [token.tokenId]: 0n,
        },
      },
    });
  }

  const settings = selectCurrentAccountSettings(global);
  global = updateCurrentAccountSettings(global, {
    importedTokenIds: [...settings?.importedTokenIds ?? [], token.tokenId],
  });

  const accountSettings = selectCurrentAccountSettings(global) ?? {};
  global = updateCurrentAccountSettings(global, {
    ...accountSettings,
    alwaysShownItemIds: unique([...accountSettings.alwaysShownItemIds ?? [], token.tokenId]),
    alwaysHiddenItemIds: accountSettings.alwaysHiddenItemIds?.filter((tokenId) => tokenId !== token.tokenId),
    deletedTokenIds: accountSettings.deletedTokenIds?.filter((tokenId) => tokenId !== token.tokenId),
  });

  if (token.tokenAddress) {
    void callApi('importToken', selectCurrentAccountId(global)!, token.chain, token.tokenAddress);
  }

  return global;
});

addActionHandler('importToken', async (global, actions, { chain, address }) => {
  const accountId = selectCurrentAccountId(global)!;

  global = updateSettings(global, {
    importToken: {
      isLoading: true,
      token: undefined,
      error: undefined,
    },
  });
  setGlobal(global);

  const token = await loadTokenToTokenInfo(accountId, chain, address, IMPORT_TOKEN_PAUSE);
  global = getGlobal();

  if (isErrorTransferResult(token)) {
    global = updateSettings(global, {
      importToken: {
        isLoading: false,
        token: undefined,
        error: errorCodeToMessage(token?.error),
      },
    });
    setGlobal(global);
    return;
  }

  const balances = selectAccountState(global, accountId)?.balances?.byTokenId ?? {};
  const shouldUpdateBalance = !(token.tokenId in balances);

  const userToken = buildUserToken(token);

  global = updateSettings(global, {
    importToken: {
      isLoading: false,
      token: userToken,
      error: undefined,
    },
  });
  if (shouldUpdateBalance) {
    global = changeBalance(global, accountId, token.tokenId, 0n);
  }
  setGlobal(global);
});

addActionHandler('loadTokenByAddress', async (global, actions, { chain, address }) => {
  await loadTokenToTokenInfo(selectCurrentAccountId(global)!, chain, address);
});

addActionHandler('resetImportToken', (global) => {
  global = updateSettings(global, {
    importToken: {
      isLoading: false,
      token: undefined,
      error: undefined,
    },
  });
  setGlobal(global);
});

/** Puts the token of a contract into `tokenInfo` with a zero price, unless it is there already */
async function loadTokenToTokenInfo(accountId: string, chain: ApiChain, address: string, fetchPauseMs?: number) {
  const tokenId = await callApi('buildTokenId', chain, address);
  // A transport error is a failed load, as with the token itself
  if (!tokenId) return undefined;

  const knownToken = getGlobal().tokenInfo.byTokenId?.[tokenId];
  if (knownToken) return knownToken;

  const token = await callApi('fetchToken', accountId, chain, address);
  if (fetchPauseMs) await pause(fetchPauseMs);
  if (isErrorTransferResult(token)) return token;

  setGlobal(updateTokenInfo(getGlobal(), { [token.tokenId]: { ...token, priceUsd: 0, percentChange24h: 0 } }));

  return token;
}

addActionHandler('verifyHardwareAddress', async (global, actions, { chain }) => {
  const accountId = selectCurrentAccountId(global)!;
  const currentAddress = selectAccount(global, accountId)?.byChain[chain]?.address;

  if (!(await connectLedger(chain))) {
    actions.showError({
      error: getTranslation('$ledger_not_ready', { chain: getChainTitle(chain) }),
    });
    return;
  }

  actions.showDialog({ title: 'Ledger', message: '$ledger_verify_address_on_device' });
  const ledgerAddress = await callApi('verifyLedgerWalletAddress', accountId, chain);

  if (isErrorTransferResult(ledgerAddress)) {
    if (ledgerAddress?.error !== ApiHardwareError.RejectedByUser) {
      actions.showError({ error: ledgerAddress?.error });
    }
    return;
  }

  if (ledgerAddress !== currentAddress) {
    actions.showError({ error: '$ledger_wrong_device' });
  }
});

// A cute mini version of the `initializeHardwareWalletConnection` action
async function connectLedger(chain: ApiChain, noRetry?: boolean) {
  const ledgerApi = await import('../../../util/ledger');

  // Step 1: Connect to the Ledger device

  const isLedgerConnected = await ledgerApi.connectLedger();
  if (!isLedgerConnected) {
    return false;
  }

  // Step 2: Ensure that the chain app is open on the Ledger device

  const isChainAppConnected = await callApi('waitForLedgerApp', chain);
  if (isErrorTransferResult(isChainAppConnected)) {
    const isLedgerDisconnected = isChainAppConnected?.error === ApiHardwareError.ConnectionBroken;
    if (isLedgerDisconnected && !noRetry) {
      return connectLedger(chain, true);
    }

    logDebugError('wallet / connectLedger', isChainAppConnected?.error);
    return false;
  }

  return isChainAppConnected;
}

addActionHandler('setActiveContentTab', (global, actions, { tab }) => {
  return updateCurrentAccountState(global, {
    activeContentTab: tab,
  });
});

addActionHandler('addSwapToken', (global, actions, { token }) => {
  const isAlreadyExist = token.tokenId in global.swapTokenInfo.byTokenId;

  if (isAlreadyExist) {
    return;
  }

  const apiSwapAsset: ApiSwapAsset = {
    name: token.name,
    symbol: token.symbol,
    chain: token.chain,
    tokenId: token.tokenId,
    decimals: token.decimals,
    image: token.image,
    tokenAddress: token.tokenAddress,
    keywords: token.keywords,
    isPopular: false,
    priceUsd: token.priceUsd,
  };

  setGlobal({
    ...global,
    swapTokenInfo: {
      ...global.swapTokenInfo,
      byTokenId: {
        ...global.swapTokenInfo.byTokenId,
        [apiSwapAsset.tokenId]: apiSwapAsset,
      },
    },
  });
});

addActionHandler('apiUpdateWalletVersions', (global, actions, params) => {
  const { accountId, versions, currentVersion } = params;
  global = {
    ...global,
    walletVersions: {
      ...global.walletVersions,
      currentVersion,
      byId: {
        ...global.walletVersions?.byId,
        [accountId]: versions,
      },
    },
  };
  setGlobal(global);
});
