import type {
  Account, AccountSettings, AccountState, ToastType,
} from '../../types';
import { ApiCommonError } from '../../../api/types';
import { AppState, AuthState } from '../../types';

import {
  DEFAULT_TRANSFER_TOKEN_ID,
  IS_EXPLORER,
  IS_TELEGRAM_APP,
  TEST_MNEMONIC,
  TEST_PASSWORD,
} from '../../../config';
import { requestMutation } from '../../../lib/fasterdom/fasterdom';
import { parseAccountId } from '../../../util/account';
import { resetAgentV2LocalState } from '../../../util/agent/agentV2LocalState';
import clearLegacyAgentStorage from '../../../util/agent/clearLegacyAgentStorage';
import {
  getDeeplinkFromLocation,
  processDeeplink,
  processDeeplinkAfterInit,
  processDeeplinkAfterSignIn,
} from '../../../util/deeplink';
import { clearIndexedDbLossEvidence } from '../../../util/indexedDbLoss';
import { omit } from '../../../util/iteratees';
import { clearPreviousLangpacks, getTranslation, setLanguage } from '../../../util/langProvider';
import { logDebugError } from '../../../util/logs';
import { initializeSounds } from '../../../util/notificationSound';
import switchAnimationLevel from '../../../util/switchAnimationLevel';
import switchTheme, { setStatusBarStyle } from '../../../util/switchTheme';
import { initTelegramWithGlobal } from '../../../util/telegram';
import { IS_ELECTRON, setupDocumentEnvironment } from '../../../util/windowEnvironment';
import { callApi, callApiWithThrow } from '../../../api';
import { enclave } from '../../../enclave';
import { errorCodeToMessage, errorCodeToTitle } from '../../helpers/errors';
import { resumeDappConnectAfterWalletCreation } from '../../helpers/resumeDappConnectAfterWalletCreation';
import { isErrorTransferResult } from '../../helpers/transfer';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import {
  addRecentTokenId,
  removeFuturesActivities,
  updateCurrentAccountId,
  updateCurrentAccountState,
  updateSettings,
} from '../../reducers';
import { createAccountsFromGlobal, updateAuth } from '../../reducers/misc';
import {
  selectCurrentAccountId,
  selectCurrentAccountState,
  selectCurrentNetwork,
  selectIsTransportEnabled,
  selectNetworkAccounts,
  selectNetworkAccountsMemoized,
  selectNewestActivityTimestamps,
} from '../../selectors';

const ANIMATION_DELAY_MS = 320;

addActionHandler('init', (global, actions) => {
  requestMutation(() => {
    setupDocumentEnvironment();

    actions.afterInit();
  });
});

addActionHandler('afterInit', (global, actions) => {
  const {
    theme, animationLevel, langCode,
  } = global.settings;

  // The unlock form calls `enclave.authorize()` before any sign-in action runs, so the auth
  // instances must be built from the restored `authTypes` as soon as the app boots
  void enclave.setAuths(global.authTypes);

  switchTheme(theme);
  switchAnimationLevel(animationLevel);
  setStatusBarStyle();
  void setLanguage(langCode);
  clearPreviousLangpacks();
  processDeeplinkAfterInit();

  if (IS_TELEGRAM_APP) {
    initTelegramWithGlobal(global);
  }

  document.addEventListener('click', initializeSounds, { once: true });

  if (TEST_MNEMONIC) {
    void tryAutoImportTestMnemonic(actions);
  }

  if (!IS_EXPLORER) return;

  void (async () => {
    await callApi('waitDataPreload');
    await callApi('clearStorageForExplorerMode');

    const deeplinkUrl = getDeeplinkFromLocation();

    if (deeplinkUrl) {
      await processDeeplink(deeplinkUrl);
    } else {
      actions.showToast({ message: getTranslation('$explorer_mode_warning') });
    }
  })();
});

addActionHandler('afterSignIn', (global, actions) => {
  const { global: nextGlobal, switchedAccountId } = resumeDappConnectAfterWalletCreation(global);

  setGlobal({ ...nextGlobal, appState: AppState.Main });

  if (switchedAccountId) {
    actions.switchAccount({ accountId: switchedAccountId });
  }

  setTimeout(() => {
    actions.resetAuth();

    processDeeplinkAfterSignIn();
  }, ANIMATION_DELAY_MS);
});

addActionHandler('afterSignOut', async (global, actions, payload) => {
  if (payload?.shouldReset) {
    resetAgentV2LocalState();
    await enclave.reset();
    actions.resetApiSettings({ areAllDisabled: true });

    void clearLegacyAgentStorage();
    clearIndexedDbLossEvidence();
  }
});

addActionHandler('showDialog', (global, actions, payload) => {
  const newDialogs = [...global.dialogs];
  const existingMessageIndex = newDialogs.findIndex((dialog) => dialog.message === payload.message);
  if (existingMessageIndex !== -1) {
    newDialogs.splice(existingMessageIndex, 1);
  }

  newDialogs.push(payload);

  return {
    ...global,
    dialogs: newDialogs,
  };
});

addActionHandler('dismissDialog', (global) => {
  const newDialogs = [...global.dialogs];

  newDialogs.pop();

  return {
    ...global,
    dialogs: newDialogs,
  };
});

addActionHandler('selectToken', (global, actions, { tokenId } = {}) => {
  const currentAccountId = selectCurrentAccountId(global);
  if (!currentAccountId) return;

  const currentActivityToken = selectCurrentAccountState(global)?.currentTokenId;
  const { tokenInId, tokenOutId } = global.currentSwap;

  // The pair of a swap opened from a token screen must not carry over to a swap opened elsewhere
  if (
    currentActivityToken
    && currentActivityToken !== tokenId
    && (tokenInId === currentActivityToken || tokenOutId === currentActivityToken)
  ) {
    actions.setDefaultSwapParams({ withResetAmount: true });
  }

  if (tokenId) {
    actions.changeTransferToken({ tokenId });
  } else {
    const shouldResetTransfer = (
      global.currentTransfer.tokenId === currentActivityToken
      && global.currentTransfer.tokenId !== DEFAULT_TRANSFER_TOKEN_ID
      && !global.currentTransfer.nfts?.length
    );

    if (shouldResetTransfer) {
      actions.changeTransferToken({ tokenId: DEFAULT_TRANSFER_TOKEN_ID, withResetAmount: true });
    }
  }

  // The open market keeps its token while one stays selected, and follows a switch to another token made from
  // the token screen, e.g. from an activity modal. A token selected after the market closes belongs to the wallet,
  // which also cancels the market's pending reset of its token.
  const isMarketTokenKept = Boolean(tokenId && global.marketTokenId && global.isMarketOpen);
  global = { ...global, marketTokenId: isMarketTokenKept ? tokenId : undefined };

  if (tokenId) global = addRecentTokenId(global, tokenId);

  return updateCurrentAccountState(global, { currentTokenId: tokenId });
});

addActionHandler('showError', (global, actions, { error } = {}) => {
  actions.showDialog({
    title: typeof error === 'string' ? errorCodeToTitle(error) : undefined,
    message: error === undefined || typeof error === 'string'
      ? errorCodeToMessage(error)
      : error,
  });
});

addActionHandler('showToast', (global, actions, payload) => {
  const newToasts: ToastType[] = [...global.toasts];
  const existingToastIndex = newToasts.findIndex((n) => n.message === payload.message);
  if (existingToastIndex !== -1) {
    newToasts.splice(existingToastIndex, 1);
  }

  newToasts.push(payload);

  return {
    ...global,
    toasts: newToasts,
  };
});

addActionHandler('dismissToast', (global) => {
  const newToasts = [...global.toasts];

  newToasts.pop();

  return {
    ...global,
    toasts: newToasts,
  };
});

addActionHandler('showSuccessToast', (global, actions, payload) => {
  return {
    ...global,
    successToast: {
      ...payload,
      id: (global.successToast?.id ?? 0) + 1,
      accountId: selectCurrentAccountId(global),
      isSensitiveDataHidden: global.settings.isSensitiveDataHidden,
    },
  };
});

addActionHandler('dismissSuccessToast', (global) => {
  return { ...global, successToast: undefined };
});

addActionHandler('toggleTonProxy', (global, actions, { isEnabled }) => {
  void callApi('doProxy', isEnabled);

  return {
    ...global,
    settings: {
      ...global.settings,
      isTonProxyEnabled: isEnabled,
    },
  };
});

addActionHandler('toggleDeeplinkHook', (global, actions, { isEnabled }) => {
  if (IS_ELECTRON) {
    void window.electron?.toggleDeeplinkHandler?.(isEnabled);
  } else {
    void callApi('doDeeplinkHook', isEnabled);
  }

  return {
    ...global,
    settings: {
      ...global.settings,
      isDeeplinkHookEnabled: isEnabled,
    },
  };
});

addActionHandler('toggleTransport', async (global, actions, { isEnabled }) => {
  // The switch is stored only once the SDK runs on the source it names: a stale flag would stop what the app polls
  try {
    await callApiWithThrow('setIsTransportEnabled', isEnabled);
  } catch (err) {
    logDebugError('toggleTransport', err);
    return;
  }

  global = getGlobal();
  if (selectIsTransportEnabled(global) && !isEnabled) global = removeFuturesActivities(global);

  // Stored whichever way it is switched: from then on the backend config does not decide
  setGlobal(updateSettings(global, {
    developerSettingsOverrides: { ...global.settings.developerSettingsOverrides, isTransportEnabled: isEnabled },
  }));
});

addActionHandler('signOut', async (global, actions, payload) => {
  const { level, accountId } = payload;

  const network = selectCurrentNetwork(global);
  const accounts = selectNetworkAccounts(global)!;
  const accountIds = Object.keys(accounts);
  const isFromAllAccounts = level !== 'account';

  const otherNetwork = network === 'mainnet' ? 'testnet' : 'mainnet';
  const otherNetworkAccountIds = level === 'all'
    ? [] : Object.keys(selectNetworkAccountsMemoized(otherNetwork, global.accounts?.byId)!);

  if (isFromAllAccounts || accountIds.length === 1) {
    try {
      if (otherNetworkAccountIds.length) {
        await callApiWithThrow('removeNetworkAccounts', network);
      } else {
        await callApiWithThrow('resetAccounts');
      }
    } catch {
      actions.showError({ error: ApiCommonError.Unexpected });
      return;
    }
    actions.deleteAllNotificationAccounts({
      accountIds: otherNetworkAccountIds.length ? accountIds : Object.keys(global.accounts!.byId),
    });
    if (otherNetworkAccountIds.length) {
      global = getGlobal();

      const nextAccountId = otherNetworkAccountIds[0];
      const accountsById = Object.entries(global.accounts!.byId).reduce((byId, [accountId, account]) => {
        if (parseAccountId(accountId).network !== network) {
          byId[accountId] = account;
        }
        return byId;
      }, {} as Record<string, Account>);
      const byAccountId = Object.entries(global.byAccountId).reduce((byId, [accountId, state]) => {
        if (parseAccountId(accountId).network !== network) {
          byId[accountId] = state;
        }
        return byId;
      }, {} as Record<string, AccountState>);

      const settingsById = Object.entries(global.settings.byAccountId).reduce((byId, [accountId, settings]) => {
        if (parseAccountId(accountId).network !== network) {
          byId[accountId] = settings;
        }
        return byId;
      }, {} as Record<string, AccountSettings>);

      global = updateCurrentAccountId(global, nextAccountId);

      global = {
        ...global,
        accounts: {
          ...global.accounts!,
          byId: accountsById,
        },
        byAccountId,
        settings: {
          ...global.settings,
          byAccountId: settingsById,
        },
      };

      setGlobal(global);

      actions.switchAccount({ accountId: nextAccountId, newNetwork: otherNetwork });
      actions.closeSettings();
      actions.afterSignOut();
    } else {
      actions.afterSignOut({ shouldReset: true });
      actions.init();
    }
  } else {
    const currentAccountId = selectCurrentAccountId(global)!;
    const removingAccountId = accountId ?? currentAccountId;
    const shouldSwitchAccount = removingAccountId === currentAccountId;
    const isRemovingTemporaryAccount = removingAccountId === global.currentTemporaryViewAccountId;
    // If removing temporary account, we should switch to previous account (aka `global.currentAccountId`), not to the first of the `accountIds`.
    const nextAccountId = shouldSwitchAccount
      ? (isRemovingTemporaryAccount && global.currentAccountId
        ? global.currentAccountId
        : accountIds.find((id) => id !== removingAccountId)!)
      : undefined;
    const nextNewestActivityTimestamps = nextAccountId
      ? selectNewestActivityTimestamps(global, nextAccountId)
      : undefined;

    try {
      await callApiWithThrow('removeAccount', removingAccountId, nextAccountId, nextNewestActivityTimestamps);
    } catch {
      actions.showError({ error: ApiCommonError.Unexpected });
      return;
    }
    await enclave.removeSecret(removingAccountId);
    actions.deleteAllNotificationAccounts({ accountIds: [removingAccountId] });

    global = getGlobal();

    const accountsById = omit(global.accounts!.byId, [removingAccountId]);
    const byAccountId = omit(global.byAccountId, [removingAccountId]);
    const settingsByAccountId = omit(global.settings.byAccountId, [removingAccountId]);

    if (nextAccountId !== undefined) {
      global = updateCurrentAccountId(global, nextAccountId);
    }

    global = {
      ...global,
      currentTemporaryViewAccountId: undefined,
      accounts: {
        ...global.accounts!,
        byId: accountsById,
      },
      byAccountId,
      settings: {
        ...global.settings,
        byAccountId: settingsByAccountId,
      },
    };

    setGlobal(global);

    actions.afterSignOut();
  }
});

async function tryAutoImportTestMnemonic(actions: any) {
  if (!TEST_MNEMONIC || IS_EXPLORER) return;

  const global = getGlobal();
  if (selectCurrentAccountId(global)) return;

  const mnemonic = TEST_MNEMONIC.split(/\s+/).map((word) => word.trim().toLowerCase()).filter(Boolean);
  if (!mnemonic.length) return;

  const enclaveSession = await enclave.setupAuth('passcode', TEST_PASSWORD);
  if (!enclaveSession) return;

  const mainNetwork = selectCurrentNetwork(global);
  const accounts = await callApi('importMnemonic', [mainNetwork], mnemonic);
  if (!accounts) {
    return;
  }

  if (isErrorTransferResult(accounts)) {
    actions.showError({ error: accounts.error });
    return;
  }

  const firstAccount = accounts[0];
  if (!firstAccount) {
    return;
  }

  await enclave.importSecret(firstAccount.accountId, mnemonic.join(' '), enclaveSession.token);
  for (let i = 1; i < accounts.length; i++) {
    await enclave.duplicateSecret(firstAccount.accountId, accounts[i].accountId);
  }

  let nextGlobal = getGlobal();
  nextGlobal = updateAuth(nextGlobal, {
    accounts,
    mnemonic: undefined,
    isLoading: false,
    error: undefined,
    state: AuthState.ready,
  });
  nextGlobal = createAccountsFromGlobal(nextGlobal, true);
  nextGlobal = updateCurrentAccountId(nextGlobal, firstAccount.accountId);
  setGlobal(nextGlobal);

  void callApi('activateAccount', firstAccount.accountId);
  actions.tryAddNotificationAccount({ accountId: firstAccount.accountId });
  actions.afterSignIn();
}
