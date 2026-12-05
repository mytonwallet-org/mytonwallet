import type { ApiAuthImportViewAccountResult, ApiChain, ApiNetwork } from '../../api/types';
import type { GlobalState } from '../types';
import { AppState } from '../types';

import { TEMPORARY_ACCOUNT_NAME } from '../../config';
import isEmptyObject from '../../util/isEmptyObject';
import { omit } from '../../util/iteratees';
import { getTranslation } from '../../util/langProvider';
import { logDebugError } from '../../util/logs';
import { callApi, callApiWithThrow } from '../../api';
import { getActions, getGlobal, setGlobal } from '../index';
import { createAccount, markEmptyAccountLoaded, updateAccounts } from '../reducers';
import { selectCurrentAccountId, selectNetworkAccounts } from '../selectors';
import { dropEnclaveSessionHold, holdEnclaveSession } from './enclave';

/**
 * Adding a wallet stores the secret only at the end of the flow, after the user enters the phrase. The
 * multichain upgrade that the same password entry may start releases the session as soon as it finishes.
 * So the flow holds the session from the password entry until the secret is stored or the flow is reset.
 */
let accountCreationToken: string | undefined;

/** The latest temporary-wallet request alone may set its wallet; a newer switch or request cancels the earlier one */
let temporaryViewAttempt = 0;

export function holdAccountCreationSession(token: string) {
  if (accountCreationToken === token) return;

  dropAccountCreationSession();
  accountCreationToken = token;
  holdEnclaveSession(token);
}

export function dropAccountCreationSession() {
  const token = accountCreationToken;
  if (!token) return;

  accountCreationToken = undefined;
  if (dropEnclaveSessionHold(token)) {
    getActions().releaseEnclaveSession({ enclaveToken: token });
  }
}

export async function removeTemporaryAccount(accountId: string) {
  const { currentAccountId } = getGlobal();
  // Don't pass the same accountId as nextAccountId - it will be deleted and can't be activated
  const nextAccountId = currentAccountId !== accountId ? currentAccountId : undefined;

  await callApi('removeAccount', accountId, nextAccountId);

  const global = getGlobal();
  const updatedGlobal = cleanupTemporaryAccountState(global, accountId);
  setGlobal(updatedGlobal);
}

function isTemporaryViewAttemptSuperseded(attempt: number) {
  return attempt !== temporaryViewAttempt || !getGlobal().isTemporaryViewAccountOpening;
}

async function discardStoredTemporaryAccount(accountId: string) {
  try {
    await callApiWithThrow('removeAccount', accountId, undefined);
  } catch (err) {
    // A lost reply can follow a successful removal, and a later import can reuse the same ID.
    logDebugError('discardStoredTemporaryAccount', err);
    getActions().showError({ error: undefined });
  }
}

/**
 * Confirms the worker no longer runs on the imported preview before the caller discards it: the activation
 * moves the worker to the current account, or does nothing when the preview never took the activation, so a
 * resolved call always leaves the preview not current. A newer switch owns its own activation.
 */
async function confirmWorkerLeftPreviewAccount(currentAccountId: string, previewAccountId: string) {
  try {
    await callApiWithThrow('activateAccount', currentAccountId, undefined, undefined, previewAccountId);
    return true;
  } catch (err) {
    logDebugError('handleStandardMode: restore account', err);
    return false;
  }
}

/** Drops the given accounts from every account-keyed map, clearing `currentAccountId` if it is among them. */
export function omitAccounts(global: GlobalState, accountIds: string[]): GlobalState {
  if (!accountIds.length) return global;

  const { accounts, byAccountId, settings, currentAccountId } = global;
  const removed = new Set(accountIds);

  const newAccountsById = accounts ? omit(accounts.byId, accountIds) : undefined;
  const newByAccountId = omit(byAccountId, accountIds);
  const newSettingsByAccountId = omit(settings.byAccountId, accountIds);
  const orderedAccountIds = settings.orderedAccountIds?.filter((id) => !removed.has(id));

  return {
    ...global,
    currentAccountId: currentAccountId && removed.has(currentAccountId) ? undefined : currentAccountId,
    accounts: accounts && newAccountsById ? { ...accounts, byId: newAccountsById } : accounts,
    byAccountId: newByAccountId,
    settings: {
      ...settings,
      byAccountId: newSettingsByAccountId,
      orderedAccountIds,
    },
  };
}

function cleanupTemporaryAccountState(global: GlobalState, accountId: string): GlobalState {
  return {
    ...omitAccounts(global, [accountId]),
    currentTemporaryViewAccountId: undefined,
  };
}

export async function importTemporaryViewAccount(
  network: ApiNetwork,
  addressByChain: Partial<Record<ApiChain, string>>,
  shouldSkipActivation = false,
) {
  let global = getGlobal();
  global = updateAccounts(global, { isLoading: true });
  setGlobal(global);

  const result = await callApi('importViewAccount', network, addressByChain, true, shouldSkipActivation);

  global = getGlobal();
  global = updateAccounts(global, { isLoading: undefined });
  setGlobal(global);

  return result;
}

export function createAndSetTemporaryAccount(
  result: ApiAuthImportViewAccountResult,
  additionalUpdates?: Partial<GlobalState>,
): void {
  let global = getGlobal();
  global = createAccount({
    global,
    accountId: result.accountId,
    byChain: result.byChain,
    type: 'view',
    partial: {
      title: result.title || getTranslation(TEMPORARY_ACCOUNT_NAME),
      isTemporary: true,
    },
  });

  if (isEmptyObject(result.byChain)) {
    global = markEmptyAccountLoaded(global, result.accountId);
  }

  global = {
    ...global,
    currentTemporaryViewAccountId: result.accountId,
    ...additionalUpdates,
  };

  setGlobal(global);
}

export function finalizeAccountCreation(
  actions: ReturnType<typeof getActions>,
  accountId: string,
  shouldSwitchToWallet: boolean | undefined,
  switchingDuration: number,
  tokenId?: string,
): void {
  if (getGlobal().areSettingsOpen) {
    actions.closeSettings(undefined, { forceOnHeavyAnimation: true });
  }

  if (!shouldSwitchToWallet && !tokenId) return;

  window.setTimeout(() => {
    // Another account may become current during the delay, and the navigation belongs to the created one
    if (selectCurrentAccountId(getGlobal()) !== accountId) return;

    if (shouldSwitchToWallet) {
      actions.switchToWallet();
    }

    // `switchToWallet` returns the wallet to its home tab and closes a token screen opened before it
    if (tokenId) {
      actions.showTokenActivity({ tokenId });
    }
  }, switchingDuration);
}

export function findExistingAccountByAddresses(
  global: GlobalState,
  addressByChain: Partial<Record<ApiChain, string>>,
): string | undefined {
  const accounts = selectNetworkAccounts(global);
  // Every account would match an empty address list
  if (!accounts || isEmptyObject(addressByChain)) return undefined;

  return Object.keys(accounts).find((accountId) => {
    const account = accounts[accountId];
    if (account.isTemporary) return false;

    return (Object.keys(addressByChain) as ApiChain[]).every(
      (chain) => account.byChain[chain]?.address === addressByChain[chain],
    );
  });
}

export async function handleExplorerMode(
  global: GlobalState,
  actions: ReturnType<typeof getActions>,
  network: ApiNetwork,
  addressByChain: Partial<Record<ApiChain, string>>,
  switchingDuration: number,
  tokenId?: string,
) {
  if (global.currentTemporaryViewAccountId) {
    await removeTemporaryAccount(global.currentTemporaryViewAccountId);
  }

  const result = await importTemporaryViewAccount(network, addressByChain);

  if (!result || 'error' in result) {
    actions.showError({ error: result?.error });
    return;
  }

  createAndSetTemporaryAccount(result, {
    currentAccountId: result.accountId,
    appState: AppState.Main,
  });

  finalizeAccountCreation(actions, result.accountId, true, switchingDuration, tokenId);
}

export async function handleStandardMode(
  global: GlobalState,
  actions: ReturnType<typeof getActions>,
  network: ApiNetwork,
  addressByChain: Partial<Record<ApiChain, string>>,
  switchingDuration: number,
  getIsPortrait: () => boolean | undefined,
  tokenId?: string,
) {
  const existingAccountId = findExistingAccountByAddresses(global, addressByChain);

  if (existingAccountId) {
    if (global.currentTemporaryViewAccountId) {
      await removeTemporaryAccount(global.currentTemporaryViewAccountId);
    }

    actions.switchAccount({ accountId: existingAccountId });
    return;
  }

  // The flag is the request's own token: `switchAccount` clears it when another account takes the screen
  const attempt = ++temporaryViewAttempt;
  setGlobal({ ...getGlobal(), isTemporaryViewAccountOpening: true });

  try {
    if (global.currentTemporaryViewAccountId) {
      await removeTemporaryAccount(global.currentTemporaryViewAccountId);
    }

    const result = await importTemporaryViewAccount(network, addressByChain, true);

    if (isTemporaryViewAttemptSuperseded(attempt)) {
      if (result && !('error' in result)) {
        await discardStoredTemporaryAccount(result.accountId);
      }
      return;
    }

    if (!result || 'error' in result) {
      setGlobal({ ...getGlobal(), isTemporaryViewAccountOpening: undefined });
      actions.showError({ error: result?.error });
      // A wallet opened from the search that fails to load leaves nothing to come back from, so the search returns
      actions.resumeSearch();
      return;
    }

    let isActivated = false;
    try {
      await callApiWithThrow('activateAccount', result.accountId);
      isActivated = true;
    } catch (err) {
      logDebugError('handleStandardMode: activateAccount', err);
    }

    if (!isActivated || isTemporaryViewAttemptSuperseded(attempt)) {
      const currentAccountId = selectCurrentAccountId(getGlobal());
      const isRestored = currentAccountId
        ? await confirmWorkerLeftPreviewAccount(currentAccountId, result.accountId)
        : false;
      // The worker's account is unknown while the restore is unconfirmed, so the stored preview survives:
      // removing it could delete the account the worker still holds current
      if (isRestored) {
        await discardStoredTemporaryAccount(result.accountId);
      }
      if (!isTemporaryViewAttemptSuperseded(attempt)) {
        setGlobal({ ...getGlobal(), isTemporaryViewAccountOpening: undefined });
        actions.showError({ error: undefined });
        actions.resumeSearch();
      }
      return;
    }

    createAndSetTemporaryAccount(result, { isTemporaryViewAccountOpening: undefined });
    finalizeAccountCreation(actions, result.accountId, getIsPortrait(), switchingDuration, tokenId);
  } finally {
    // A superseded attempt leaves the flag to its owner, which may still be importing its wallet
    if (attempt === temporaryViewAttempt && getGlobal().isTemporaryViewAccountOpening) {
      setGlobal({ ...getGlobal(), isTemporaryViewAccountOpening: undefined });
    }
  }
}
