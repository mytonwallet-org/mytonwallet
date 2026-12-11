import type { getActions } from '../../index';
import type { GlobalState, NavigationTab } from '../../types';
import {
  AppState,
  AuthState,
  ContentTab,
  MediaType,
  SettingsState,
  TransactionInfoState,
} from '../../types';

import {
  ANIMATION_LEVEL_MIN,
  APP_COMMIT_HASH,
  APP_VERSION,
  BOT_USERNAME,
  DEBUG,
} from '../../../config';
import { parseNotificationTxId } from '../../../util/activities';
import { getDoesUsePinPad } from '../../../util/biometrics';
import {
  openDeeplinkOrUrl,
  processDeeplink,
} from '../../../util/deeplink';
import getAppReloadReason from '../../../util/getAppReloadReason';
import getIsAppUpdateNeeded from '../../../util/getIsAppUpdateNeeded';
import { vibrate, vibrateOnSuccess } from '../../../util/haptics';
import { omit } from '../../../util/iteratees';
import { getTranslation } from '../../../util/langProvider';
import { logDebugError } from '../../../util/logs';
import { getDefaultNavigationTabOrder, resolveNavigationTabOrder } from '../../../util/navigationTabOrder';
import { openUrl } from '../../../util/openUrl';
import { getTelegramApp } from '../../../util/telegram';
import {
  getIsMobileTelegramApp,
  IS_ELECTRON,
} from '../../../util/windowEnvironment';
import { getUiAddon, selectIsAddonEnabled } from '../../../addons';
import { callApi } from '../../../api';
import { holdAccountCreationSession } from '../../helpers/auth';
import { closeAllOverlays, parsePlainAddressQr } from '../../helpers/misc';
import { getProviderTermsVersion } from '../../helpers/providerTerms';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import {
  clearCurrentSwap,
  clearCurrentTransfer,
  clearIsPinAccepted,
  openSection,
  renameAccount,
  setIsPinAccepted,
  updateAccounts,
  updateAccountSettings,
  updateAuth,
  updateCurrentAccountState,
  updateCurrentStaking,
  updateCurrentTransactionInfo,
  updateDappConnectRequest,
  updatePerpsAssetNavigation,
  updatePerpsNavigation,
  updateSettings,
} from '../../reducers';
import { clearTokenPriceHistory } from '../../reducers/tokens';
import {
  resolveReplacedActivityId,
  selectAccountSettings,
  selectCurrentAccount,
  selectCurrentAccountId,
  selectCurrentAccountPerpsPosition,
  selectCurrentAccountState,
  selectCurrentNetwork,
  selectDefaultOffRampChain,
  selectHasPassword,
  selectIsContentListOpen,
  selectIsFuturesEnabled,
  selectIsOffRampAllowed,
  selectIsOnRampAllowed,
  selectIsWalletTabActive,
  selectPerpsMarketAsset,
} from '../../selectors';
import { switchAccount } from '../api/auth';

import { closeModal } from '../../../components/ui/Modal';

const APP_VERSION_URL = 'version.txt';
const APP_BUILD_INFO_URL = 'build.txt';

let appBuildCheck: Promise<void> | undefined;

addActionHandler('showActivityInfo', (global, actions, { id }) => {
  const activities = selectCurrentAccountState(global)?.activities;
  const currentActivityId = resolveReplacedActivityId(activities, id);

  // A perps operation is a trade, and Futures shows its receipt. The transaction and swap modals know none.
  if (activities?.byId[currentActivityId]?.kind === 'perps') {
    actions.openFuturesWalletActivity({ id: currentActivityId });
    return undefined;
  }

  return updateCurrentAccountState(global, { currentActivityId });
});

addActionHandler('showAnyAccountTx', async (global, actions, { txId, accountId, network, chain }) => {
  await Promise.all([
    closeAllOverlays(),
    switchAccount(global, accountId, network),
  ]);

  if (txId.startsWith('swap:')) {
    const result = await callApi('fetchSwaps', accountId, [{ id: txId, chain }]);
    const swapActivity = result?.swaps[0];

    if (swapActivity) {
      actions.openTransactionInfo({ txId, chain, activities: [swapActivity] });
      return;
    }
  }

  const txHash = parseNotificationTxId(txId);
  actions.openTransactionInfo({ txHash, chain });
});

addActionHandler('closeActivityInfo', (global, actions, { id }) => {
  if (selectCurrentAccountState(global)?.currentActivityId !== id) {
    return undefined;
  }

  return updateCurrentAccountState(global, { currentActivityId: undefined });
});

addActionHandler('openTransactionInfo', async (global, actions, payload) => {
  const chain = payload.chain;
  const isTxId = 'txId' in payload;
  const txId = isTxId ? payload.txId : payload.txHash;
  let activities = payload.activities;

  const account = selectCurrentAccount(getGlobal());
  if (!account) {
    const isTooEarly = (getGlobal() as AnyLiteral).isInited === false;
    logDebugError('openTransactionInfo', 'Account not found', isTooEarly);
    setGlobal(updateCurrentTransactionInfo(getGlobal(), {
      state: TransactionInfoState.None,
      error: 'Unexpected error',
    }));
    actions.showError({ error: 'Unexpected error' });
    return;
  }

  const chainAccount = account.byChain[chain];
  const walletAddress = chainAccount?.address ?? '';

  const network = selectCurrentNetwork(getGlobal());

  const options = isTxId ? { chain, network, txId, walletAddress } : { chain, network, txHash: txId, walletAddress };

  if (!activities) {
    setGlobal(updateCurrentTransactionInfo(getGlobal(), {
      state: TransactionInfoState.Loading,
      txId,
      chain,
    }));

    activities = await callApi('fetchTransactionById', options);
  }

  if (!activities || activities.length === 0) {
    setGlobal(updateCurrentTransactionInfo(getGlobal(), {
      state: TransactionInfoState.None,
      error: '$transaction_not_found',
    }));
    actions.showError({ error: '$transaction_not_found' });
    return;
  }

  // If single activity, show detail directly; otherwise show list
  const nextState = activities.length === 1
    ? TransactionInfoState.ActivityDetail
    : TransactionInfoState.ActivityList;

  setGlobal(updateCurrentTransactionInfo(getGlobal(), {
    state: nextState,
    txId,
    chain,
    activities,
    selectedActivityIndex: activities.length === 1 ? 0 : undefined,
  }));
});

addActionHandler('closeTransactionInfo', (global) => {
  return {
    ...global,
    currentTransactionInfo: {
      state: TransactionInfoState.None,
    },
  };
});

addActionHandler('selectTransactionInfoActivity', (global, actions, { index }) => {
  if (global.currentTransactionInfo.state === TransactionInfoState.None) {
    return undefined;
  }

  // If index is -1, go back to list view
  if (index < 0) {
    return {
      ...global,
      currentTransactionInfo: {
        ...global.currentTransactionInfo,
        state: TransactionInfoState.ActivityList,
        selectedActivityIndex: undefined,
      },
    };
  }

  return {
    ...global,
    currentTransactionInfo: {
      ...global.currentTransactionInfo,
      state: TransactionInfoState.ActivityDetail,
      selectedActivityIndex: index,
    },
  };
});

addActionHandler('addSavedAddress', (global, actions, { address, name, chain }) => {
  const { savedAddresses = [] } = selectCurrentAccountState(global) || {};

  const isAlreadySaved = savedAddresses.some((item) => item.address === address && item.chain === chain);
  if (isAlreadySaved) return;

  return updateCurrentAccountState(global, {
    savedAddresses: [
      ...savedAddresses,
      { address, name, chain },
    ],
  });
});

addActionHandler('removeFromSavedAddress', (global, actions, { address, chain }) => {
  const { savedAddresses = [] } = selectCurrentAccountState(global) || {};

  const newSavedAddresses = savedAddresses.filter((item) => !(item.address === address && item.chain === chain));

  return updateCurrentAccountState(global, { savedAddresses: newSavedAddresses });
});

addActionHandler('toggleTinyTransfersHidden', (global, actions, { isEnabled } = {}) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      areTinyTransfersHidden: isEnabled,
    },
  };
});

addActionHandler('toggleUnverifiedNftsHidden', (global, actions, { isEnabled } = {}) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      areUnverifiedNftsHidden: isEnabled,
    },
  };
});

addActionHandler('toggleLocalizedTokenNames', (global, actions, { isEnabled } = {}) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      areTokenNamesLocalized: isEnabled,
    },
  };
});

addActionHandler('toggleChainBadges', (global, actions, { isEnabled } = {}) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      areChainBadgesShown: isEnabled,
    },
  };
});

addActionHandler('setTokenChangeThreshold', (global, actions, { threshold }) => {
  return updateSettings(global, { tokenChangeThreshold: threshold });
});

addActionHandler('acceptProviderTerms', (global, actions, { terms = 'thirdPartyProviders' } = {}) => {
  return updateSettings(global, {
    acceptedTermsVersions: {
      ...global.settings.acceptedTermsVersions,
      [terms]: getProviderTermsVersion(terms),
    },
  });
});

addActionHandler('setCurrentTokenPeriod', (global, actions, { period }) => {
  return updateCurrentAccountState(global, {
    currentTokenPeriod: period,
  });
});

addActionHandler('addAccount', async (global, actions, {
  method, isAuthFlow, clearDappConnectOnVerified, enclaveToken,
}) => {
  // Taken before the first await, otherwise the upgrade may finish and release the session meanwhile
  if (enclaveToken) {
    holdAccountCreationSession(enclaveToken);
  }

  const hasPassword = selectHasPassword(global);
  const isMnemonicImport = method === 'importMnemonic';

  if (hasPassword) {
    if (!isAuthFlow) {
      global = updateAccounts(global, {
        isLoading: true,
      });
      setGlobal(global);
    }

    if (getDoesUsePinPad()) {
      global = setIsPinAccepted(getGlobal());
      setGlobal(global);
    }
    await vibrateOnSuccess(true);
  }

  global = getGlobal();
  if (isMnemonicImport || !hasPassword) {
    global = { ...global, isAccountSelectorOpen: undefined };
  } else {
    global = updateAccounts(global, { isLoading: true });
  }
  setGlobal(global);

  if (clearDappConnectOnVerified) {
    let newGlobal = getGlobal();
    newGlobal = updateDappConnectRequest(newGlobal, {
      isCreatingAccount: true,
    });
    newGlobal = updateAuth(newGlobal, { forceAddingTonOnlyAccount: undefined });
    setGlobal(newGlobal);
  }

  actions.addAccount2({ method, enclaveToken });
});

addActionHandler('addAccount2', (global, actions, { method, enclaveToken }) => {
  const isMnemonicImport = method === 'importMnemonic';
  const hasPassword = selectHasPassword(global);
  const authState = hasPassword
    ? isMnemonicImport
      ? AuthState.importWallet
      : undefined
    : (
      getDoesUsePinPad()
        ? AuthState.createPin
        : AuthState.createPassword
    );

  if (isMnemonicImport || !hasPassword) {
    global = { ...global, appState: AppState.Auth };
  }
  global = updateAuth(global, { state: authState });
  global = clearCurrentTransfer(global);
  global = clearCurrentSwap(global);

  setGlobal(global);

  // Settings outranks the Auth screen on a phone, so it has to close for the flow to show
  if (global.appState === AppState.Auth && global.areSettingsOpen) {
    actions.closeSettings();
  }

  if (isMnemonicImport) {
    actions.startImportingWallet({ enclaveToken });
  } else {
    actions.startCreatingWallet({ enclaveToken });
  }
});

addActionHandler('renameAccount', (global, actions, { accountId, title }) => {
  setGlobal(renameAccount(global, accountId, title));

  actions.renameNotificationAccount({ accountId });
});

addActionHandler('clearAccountError', (global) => {
  return updateAccounts(global, { error: undefined });
});

addActionHandler('openAddAccountModal', (global, _, props) => {
  const { forceAddingTonOnlyAccount, initialState, shouldHideBackButton } = props || {};

  global = { ...global, isAccountSelectorOpen: true };

  if (forceAddingTonOnlyAccount || initialState !== undefined || shouldHideBackButton) {
    global = updateAuth(global, {
      forceAddingTonOnlyAccount,
      initialAddAccountState: initialState,
      shouldHideAddAccountBackButton: shouldHideBackButton,
    });
  }

  setGlobal(global);
});

addActionHandler('closeAddAccountModal', (global, _, props) => {
  if (getDoesUsePinPad()) {
    global = clearIsPinAccepted(global);
  }

  global = updateAuth(global, {
    forceAddingTonOnlyAccount: undefined,
    initialAddAccountState: undefined,
    shouldHideAddAccountBackButton: undefined,
  });
  global = { ...global, isAccountSelectorOpen: undefined };

  return global;
});

addActionHandler('changeNetwork', (global, actions, { network }) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      isTestnet: network === 'testnet',
    },
  };
});

addActionHandler('openSettings', (global) => {
  global = updateSettings(global, { state: SettingsState.Initial });

  return openSection(global, 'settings');
});

addActionHandler('openSettingsWithState', (global, actions, { state }) => {
  global = updateSettings(global, { state });
  setGlobal(openSection(global, 'settings'));
});

addActionHandler('setSettingsState', (global, actions, { state }) => {
  global = updateSettings(global, { state });
  setGlobal(global);
});

addActionHandler('closeSettings', (global) => {
  if (!selectCurrentAccountId(global)) {
    return global;
  }

  global = updateSettings(global, { state: SettingsState.Initial });
  return { ...global, areSettingsOpen: false };
});

addActionHandler('openBackupWalletModal', (global) => {
  return { ...global, isBackupWalletModalOpen: true };
});

addActionHandler('closeBackupWalletModal', (global) => {
  return { ...global, isBackupWalletModalOpen: undefined };
});

addActionHandler('toggleInvestorView', (global, actions, { isEnabled } = {}) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      isInvestorViewEnabled: isEnabled,
    },
  };
});

addActionHandler('changeLanguage', (global, actions, { langCode }) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      langCode,
      langSource: 'user',
    },
  };
});

addActionHandler('setSelectedExplorerId', (global, actions, { chain, explorerId }) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      selectedExplorerIds: {
        ...global.settings.selectedExplorerIds,
        [chain]: explorerId,
      },
    },
  };
});

addActionHandler('toggleCanPlaySounds', (global, actions, { isEnabled } = {}) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      canPlaySounds: isEnabled,
    },
  };
});

addActionHandler('toggleSeasonalTheming', (global, actions, { isEnabled }) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      isSeasonalThemingDisabled: !isEnabled || undefined,
    },
  };
});

addActionHandler('setNavigationTabOrder', (global, actions, { order }) => {
  // A tab the backend configuration hides keeps its place in the saved order, so it comes back where it was
  const addonId = getUiAddon()?.id;
  const hiddenTabs = new Set<NavigationTab>([
    ...(selectIsFuturesEnabled(global) ? [] : ['futures' as const]),
    ...(selectIsAddonEnabled(global) || !addonId ? [] : [addonId]),
  ]);
  // A tab this build does not have, as the addon's in a build without it, keeps its place for a build that has it
  const knownTabs = getDefaultNavigationTabOrder();
  const savedOrder = resolveNavigationTabOrder(global.settings.navigationTabOrder, true, true);
  global.settings.navigationTabOrder?.forEach((tab, index) => {
    if (!knownTabs.includes(tab) && !savedOrder.includes(tab)) savedOrder.splice(index, 0, tab);
  });
  savedOrder.forEach((tab, index) => {
    if ((hiddenTabs.has(tab) || !knownTabs.includes(tab)) && !order.includes(tab)) {
      order = [...order.slice(0, index), tab, ...order.slice(index)];
    }
  });

  return {
    ...global,
    settings: {
      ...global.settings,
      navigationTabOrder: order,
    },
  };
});

addActionHandler('toggle3dCard', (global, actions, { isEnabled }) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      is3dCardDisabled: !isEnabled || undefined,
    },
  };
});

addActionHandler('setDeveloperSettingsOverride', (global, actions, { key, value }) => {
  if (value === undefined) {
    if (global.settings.developerSettingsOverrides?.[key] === undefined) {
      return global;
    }

    const rest = omit(global.settings.developerSettingsOverrides, [key]);

    return updateSettings(global, {
      developerSettingsOverrides: Object.keys(rest).length ? rest : undefined,
    });
  }

  return updateSettings(global, {
    developerSettingsOverrides: {
      ...global.settings.developerSettingsOverrides,
      [key]: value,
    },
  });
});

addActionHandler('closeSecurityWarning', (global) => {
  return {
    ...global,
    settings: {
      ...global.settings,
      isSecurityWarningHidden: true,
    },
  };
});

addActionHandler('checkAppVersion', (global) => {
  fetch(`${APP_VERSION_URL}?${Date.now()}`)
    .then((response) => response.text())
    .then((version) => {
      version = version.trim();

      // Strict: surface the banner only when the served version is strictly newer. A host rolled back
      // below a client already running a newer build must not nag it to "update" to an older version.
      if (getIsAppUpdateNeeded(version, APP_VERSION, true)) {
        global = getGlobal();
        global = {
          ...global,
          isAppUpdateAvailable: true,
          latestAppVersion: version.trim(),
        };
        setGlobal(global);
      }
    })
    .catch((err) => {
      if (DEBUG) {
        // eslint-disable-next-line no-console
        console.error('[checkAppVersion failed] ', err);
      }
    });
});

// A failed lazy chunk is usually one that a newer deploy has removed. The semver in `version.txt` stays the same
// between staging deploys, so the build commit is what tells a new build from a chunk that failed on its own.
addActionHandler('checkAppBuild', (global) => {
  if (global.appReloadReason === 'buildOutdated' || appBuildCheck) return;

  appBuildCheck = fetch(`${APP_BUILD_INFO_URL}?${Date.now()}`)
    .then((response) => response.text())
    .then((buildInfo) => {
      const appReloadReason = getAppReloadReason(buildInfo, APP_COMMIT_HASH);
      if (!appReloadReason) return;

      setGlobal({ ...getGlobal(), appReloadReason });
    })
    .catch((err) => {
      logDebugError('checkAppBuild', err);
    })
    .finally(() => {
      appBuildCheck = undefined;
    });
});

addActionHandler('requestConfetti', (global) => {
  if (global.settings.animationLevel === ANIMATION_LEVEL_MIN) return global;

  return {
    ...global,
    confettiRequestedAt: Date.now(),
  };
});

addActionHandler('requestOpenQrScanner', (global, actions) => {
  if (getIsMobileTelegramApp()) {
    const webApp = getTelegramApp();
    webApp?.showScanQrPopup({}, (data) => {
      void vibrateOnSuccess();
      webApp.closeScanQrPopup();
      actions.handleQrCode({ data });
    });
  }
});

addActionHandler('handleQrCode', async (global, actions, { data }) => {
  if (await processDeeplink(data)) {
    return;
  }

  global = getGlobal();

  const plainAddressData = parsePlainAddressQr(global, data);
  if (plainAddressData) {
    actions.startTransfer({
      ...plainAddressData,
      shouldRequireFreshAuth: true,
    });
    return;
  }

  actions.showDialog({ title: 'This QR Code is not supported', message: '' });
});

addActionHandler('changeBaseCurrency', (global, actions, { currency }) => {
  global = updateSettings(global, {
    baseCurrency: currency,
  });
  global = clearTokenPriceHistory(global);
  setGlobal(global);
});

addActionHandler('setIsPinAccepted', (global) => {
  return setIsPinAccepted(global);
});

addActionHandler('clearIsPinAccepted', (global) => {
  return clearIsPinAccepted(global);
});

addActionHandler('openOnRampWidgetModal', (global, actions, params) => {
  // Single choke point for every dispatch site, including deeplinks and menu items with no gate of their own
  if (!selectIsOnRampAllowed(global, params.chain, params.provider)) return;

  setGlobal({ ...global, onRampWidgetModal: params });
});

addActionHandler('closeOnRampWidgetModal', (global) => {
  setGlobal({ ...global, onRampWidgetModal: undefined });
});

addActionHandler('openOffRampWidgetModal', (global, actions, params) => {
  const chain = params?.chain ?? selectDefaultOffRampChain(global);

  if (!selectIsOffRampAllowed(global, chain)) return;

  setGlobal({ ...global, offRampWidgetModal: { ...params, chain } });
});

addActionHandler('closeOffRampWidgetModal', (global) => {
  setGlobal({ ...global, offRampWidgetModal: undefined });
});

addActionHandler('openMediaViewer', (global, actions, {
  mediaId, mediaType, txId, hiddenNfts, noGhostAnimation, pictures,
}) => {
  if (mediaType !== MediaType.Nft) {
    // Paging through the pictures keeps the ones the viewer opened with
    const viewerPictures = pictures ?? global.mediaViewer.pictures;
    if (!viewerPictures?.byId[mediaId]) return undefined;

    return {
      ...global,
      mediaViewer: {
        mediaId, mediaType, noGhostAnimation, pictures: viewerPictures,
      },
    };
  }

  const accountState = selectCurrentAccountState(global);
  const { byAddress } = accountState?.nfts || {};
  const nft = byAddress?.[mediaId];

  if (!nft) return undefined;

  return {
    ...global,
    mediaViewer: {
      mediaId,
      mediaType,
      txId,
      hiddenNfts,
      noGhostAnimation,
    },
  };
});

// The pictures and their kind stay while the viewer fades out showing the last one, until it opens again
addActionHandler('closeMediaViewer', (global) => {
  const { mediaType, pictures } = global.mediaViewer;

  return {
    ...global,
    mediaViewer: {
      mediaId: undefined,
      mediaType: pictures ? mediaType : undefined,
      pictures,
    },
  };
});

addActionHandler('setReceiveActiveTab', (global, actions, { chain }): GlobalState => {
  return updateCurrentAccountState(global, { receiveModalChain: chain });
});

addActionHandler('openReceiveModal', (global, actions, params) => {
  global = updateCurrentAccountState(global, { receiveModalChain: params?.chain });
  global = { ...global, isReceiveModalOpen: true };
  setGlobal(global);
});

addActionHandler('closeReceiveModal', (global): GlobalState => {
  return { ...global, isReceiveModalOpen: undefined };
});

addActionHandler('openInvoiceModal', (global, actions, params) => {
  global = updateCurrentAccountState(global, { invoiceTokenId: params?.tokenId });
  setGlobal({ ...global, isInvoiceModalOpen: true });
});

addActionHandler('changeInvoiceToken', (global, actions, params) => {
  global = updateCurrentAccountState(global, { invoiceTokenId: params.tokenId });
  setGlobal(global);
});

addActionHandler('closeInvoiceModal', (global): GlobalState => {
  global = updateCurrentAccountState(global, { invoiceTokenId: undefined });
  return { ...global, isInvoiceModalOpen: undefined };
});

addActionHandler('showIncorrectTimeError', (global, actions) => {
  actions.showDialog({
    message: getTranslation('Time synchronization issue. Please ensure your device\'s time settings are correct.'),
  });

  return { ...global, isIncorrectTimeNotificationReceived: true };
});

addActionHandler('openLoadingOverlay', (global) => {
  setGlobal({ ...global, isLoadingOverlayOpen: true });
});

addActionHandler('closeLoadingOverlay', (global) => {
  setGlobal({ ...global, isLoadingOverlayOpen: undefined });
});

addActionHandler('clearAccountLoading', (global) => {
  setGlobal(updateAccounts(global, { isLoading: undefined }));
});

addActionHandler('setIsAccountLoading', (global, actions, { isLoading }) => {
  setGlobal(updateAccounts(global, { isLoading }));
});

addActionHandler('authorizeDiesel', (global) => {
  const address = selectCurrentAccount(global)!.byChain.ton?.address;
  if (!address) throw new Error('TON address missing');
  setGlobal(updateCurrentAccountState(global, { isDieselAuthorizationStarted: true }));
  void openUrl(`https://t.me/${BOT_USERNAME}?start=auth-${address}`);
});

addActionHandler('closeAnyModal', () => {
  closeModal();
});

addActionHandler('openExplore', (global) => {
  return openSection(global, 'explore');
});

// A plain opening, as by `switchToAgent`, keeps a request that still waits for the chats to take it
addActionHandler('openAgent', (global, actions, payload) => {
  global = openSection(global, 'agent');
  return payload ? { ...global, agentOpenRequest: payload } : global;
});

addActionHandler('clearAgentOpenRequest', (global) => {
  return { ...global, agentOpenRequest: undefined };
});

addActionHandler('closeAgent', (global) => {
  return { ...global, isAgentOpen: undefined, agentOpenRequest: undefined };
});

addActionHandler('openNews', (global) => {
  return openSection(global, 'news');
});

addActionHandler('closeNews', (global) => {
  return { ...global, isNewsOpen: undefined };
});

addActionHandler('openAgentNewsDiscussion', (global, actions, { eventId }) => {
  setGlobal({ ...global, agentNewsDiscussionRequest: { eventId } });
  actions.switchToNews();
});

// A request stored after the consumed one waits for its own turn
addActionHandler('clearAgentNewsDiscussionRequest', (global, actions, { request }) => {
  if (global.agentNewsDiscussionRequest !== request) return undefined;

  return { ...global, agentNewsDiscussionRequest: undefined };
});

addActionHandler('markAgentSupportSafetyNoticeShown', (global) => {
  if (global.settings.isAgentSupportSafetyNoticeShown) return undefined;

  return updateSettings(global, { isAgentSupportSafetyNoticeShown: true });
});

// The first like and dislike on this install explain themselves once each for agent and operator replies
addActionHandler('showAgentFeedbackToast', (global, actions, { feedback, animatedIcon, isOperator = false }) => {
  const setting = isOperator ? 'shownAgentSupportFeedbackToasts' : 'shownAgentFeedbackToasts';
  if (global.settings[setting]?.[feedback]) return;

  setGlobal({
    ...global,
    settings: {
      ...global.settings,
      [setting]: { ...global.settings[setting], [feedback]: true },
    },
  });
  const translationKey = isOperator
    ? (feedback === 'like' ? '$agent_feedback_support_liked_toast' : '$agent_feedback_support_disliked_toast')
    : (feedback === 'like' ? '$agent_feedback_liked_toast' : '$agent_feedback_disliked_toast');
  actions.showToast({
    message: getTranslation(translationKey),
    animatedIcon,
  });
});

addActionHandler('closeExplore', (global) => {
  return { ...global, isExploreOpen: undefined };
});

addActionHandler('openMarket', (global) => {
  return openSection(global, 'market');
});

addActionHandler('closeMarket', (global) => {
  return { ...global, isMarketOpen: undefined };
});

addActionHandler('openAddon', (global) => {
  return openSection(global, 'addon');
});

addActionHandler('closeAddon', (global) => {
  return { ...global, isAddonOpen: undefined };
});

addActionHandler('openMarketSection', (global, actions, { sectionId }) => {
  return { ...global, marketSectionId: sectionId };
});

addActionHandler('closeMarketSection', (global) => {
  return { ...global, marketSectionId: undefined };
});

addActionHandler('openMarketToken', (global, actions, { tokenId }) => {
  const { activeContentTab, activityReturnContentTab, currentTokenId } = selectCurrentAccountState(global) ?? {};
  const isWalletTokenOpen = Boolean(currentTokenId) && currentTokenId !== global.marketTokenId;

  global = { ...global, marketTokenId: tokenId };

  // The wallet and Market share the selected token, so the market one closes the wallet one, and the wallet returns
  // to where its token was opened from
  if (isWalletTokenOpen && activeContentTab === ContentTab.Activity) {
    global = updateCurrentAccountState(global, { activeContentTab: activityReturnContentTab ?? ContentTab.Overview });
  }

  setGlobal(global);

  actions.selectToken({ tokenId });
});

addActionHandler('openFutures', (global) => {
  return openSection(global, 'futures');
});

addActionHandler('closeFutures', (global) => {
  return { ...global, isFuturesOpen: undefined };
});

// As on iOS, a market with an open position opens as that position
addActionHandler('openFuturesMarket', (global, _, { assetId }) => {
  if (!selectIsFuturesEnabled(global)) return undefined;
  // A link may name a market the loaded catalogue does not have, and Futures then stays on its home screen
  if (global.perps.market && !selectPerpsMarketAsset(global, assetId)) return undefined;

  const screen = selectCurrentAccountPerpsPosition(global, assetId) ? 'position' : 'market';

  return updatePerpsAssetNavigation(global, screen, assetId);
});

addActionHandler('openFuturesPosition', (global, _, { assetId }) => {
  if (!selectIsFuturesEnabled(global)) return undefined;
  return updatePerpsAssetNavigation(global, 'position', assetId);
});

// The Wallet screen also opens a Futures section, so this action opens Futures. A tap on its tab would reset the screen.
addActionHandler('openFuturesSection', (global, actions, { sectionId }) => {
  if (!selectIsFuturesEnabled(global)) return undefined;
  setGlobal(updatePerpsNavigation(global, {
    screen: 'section',
    sectionId,
    ...(selectIsWalletTabActive(global) && { isOpenedFromWallet: true }),
  }));
  actions.openFutures(undefined, { forceOnHeavyAnimation: true });
});

addActionHandler('closeFuturesScreen', (global, actions) => {
  const { screen, sectionId, isOpenedFromWallet } = global.perps.navigation;
  if (screen === 'home') return undefined;

  if (screen !== 'section' && sectionId) {
    return updatePerpsNavigation(global, {
      screen: 'section',
      sectionId,
      ...(isOpenedFromWallet && { isOpenedFromWallet }),
    });
  }

  // The screen stays while Futures slides away, and `switchToFutures` starts Futures from its home next time
  if (isOpenedFromWallet) {
    actions.switchToWallet();
    return undefined;
  }

  return updatePerpsNavigation(global, { screen: 'home' });
});

addActionHandler('openPortfolio', (global, actions, payload) => {
  return { ...openSection(global, 'portfolio'), portfolioReturnTo: payload?.returnTo };
});

addActionHandler('closePortfolio', (global, actions) => {
  const { portfolioReturnTo } = global;

  if (portfolioReturnTo === 'settings') {
    actions.openSettings();
  }

  const nextGlobal = { ...global, isPortfolioOpen: undefined, portfolioReturnTo: undefined };

  // `switchToPortfolio` parks the landscape content tab on `Portfolio`; restore a real tab on close
  // so the content area isn't left frozen, and the persisted value doesn't get stuck
  if (selectCurrentAccountState(nextGlobal)?.activeContentTab === ContentTab.Portfolio) {
    return updateCurrentAccountState(nextGlobal, { activeContentTab: ContentTab.Overview });
  }

  return nextGlobal;
});

addActionHandler('openFullscreen', (global) => {
  setGlobal({ ...global, isFullscreen: true });

  vibrate();
});

addActionHandler('closeFullscreen', (global) => {
  setGlobal({ ...global, isFullscreen: undefined });

  vibrate();
});

addActionHandler('setIsSensitiveDataHidden', (global, actions, { isHidden }) => {
  if (isHidden && !global.settings.isSensitiveDataHidden) {
    global = { ...global, successToast: undefined };
  }

  // The toggle answers a tap, so it does not wait for heavy animations to end
  setGlobal(updateSettings(global, { isSensitiveDataHidden: isHidden ? true : undefined }), {
    forceOnHeavyAnimation: true,
  });

  vibrate();
});

addActionHandler('setIsAppLockActive', (global, actions, { isActive }) => {
  const onLock = getUiAddon()?.onLock;
  if (isActive && onLock) global = onLock(global);
  setGlobal({
    ...global,
    isAppLockActive: isActive || undefined,
  });
});

addActionHandler('switchAccountAndOpenUrl', async (global, actions, payload) => {
  await Promise.all([
    // The browser is closed before opening the new URL, because otherwise the browser won't apply the new
    // parameters from `payload`
    closeAllOverlays(),
    payload.accountId && switchAccount(global, payload.accountId, payload.network),
  ]);

  await openDeeplinkOrUrl(payload.url, payload);
});

addActionHandler('switchToWallet', (global: GlobalState, actions) => {
  const { activeContentTab, nfts } = selectCurrentAccountState(global) ?? {};
  const isHomeTabActive = activeContentTab === ContentTab.Overview && !selectIsContentListOpen(global);
  const isWalletTabActive = selectIsWalletTabActive(global);

  setGlobal({ ...global, portfolioReturnTo: undefined });

  actions.closeAgent(undefined, { forceOnHeavyAnimation: true });
  actions.closeNews(undefined, { forceOnHeavyAnimation: true });
  actions.closeExplore(undefined, { forceOnHeavyAnimation: true });
  actions.closeMarket(undefined, { forceOnHeavyAnimation: true });
  actions.closeFutures(undefined, { forceOnHeavyAnimation: true });
  actions.closeAddon(undefined, { forceOnHeavyAnimation: true });
  actions.closeSettings(undefined, { forceOnHeavyAnimation: true });
  actions.closePortfolio(undefined, { forceOnHeavyAnimation: true });

  if (!isHomeTabActive && isWalletTabActive) {
    actions.selectToken({ tokenId: undefined }, { forceOnHeavyAnimation: true });
    actions.setActiveContentTab({ tab: ContentTab.Overview }, { forceOnHeavyAnimation: true });

    if (nfts?.currentCollection) {
      actions.closeNftCollection(undefined, { forceOnHeavyAnimation: true });
    }
    if (nfts?.selectedNfts?.length) {
      actions.clearNftsSelection(undefined, { forceOnHeavyAnimation: true });
    }
  }
});

addActionHandler('switchToAgent', (global: GlobalState, actions) => {
  const { isAgentOpen } = global;

  if (isAgentOpen) return;

  setGlobal({ ...global, portfolioReturnTo: undefined });

  actions.closeNews(undefined, { forceOnHeavyAnimation: true });
  actions.closeExplore(undefined, { forceOnHeavyAnimation: true });
  actions.closeSettings(undefined, { forceOnHeavyAnimation: true });
  actions.closePortfolio(undefined, { forceOnHeavyAnimation: true });
  actions.openAgent(undefined, { forceOnHeavyAnimation: true });
  actions.setActiveContentTab({ tab: ContentTab.Agent }, { forceOnHeavyAnimation: true });
});

addActionHandler('switchToExplore', (global: GlobalState, actions) => {
  const { isExploreOpen } = global;

  if (isExploreOpen) {
    actions.closeSiteCategory(undefined, { forceOnHeavyAnimation: true });
  }

  setGlobal({ ...global, portfolioReturnTo: undefined });

  actions.closeAgent(undefined, { forceOnHeavyAnimation: true });
  actions.closeNews(undefined, { forceOnHeavyAnimation: true });
  actions.closeSettings(undefined, { forceOnHeavyAnimation: true });
  actions.closePortfolio(undefined, { forceOnHeavyAnimation: true });
  actions.openExplore(undefined, { forceOnHeavyAnimation: true });
});

addActionHandler('switchToMarket', (global: GlobalState, actions) => {
  if (global.isMarketOpen) {
    setGlobal({ ...global, marketSectionId: undefined });

    if (global.marketTokenId && selectCurrentAccountState(global)?.currentTokenId === global.marketTokenId) {
      actions.closeTokenActivity(undefined, { forceOnHeavyAnimation: true });
    }
    return;
  }

  closeOtherSections(global, actions);
  actions.openMarket(undefined, { forceOnHeavyAnimation: true });
});

addActionHandler('switchToNews', (global: GlobalState, actions) => {
  if (global.isNewsOpen) return;

  closeOtherSections(global, actions);
  actions.openNews(undefined, { forceOnHeavyAnimation: true });
});

addActionHandler('switchToFutures', (global: GlobalState, actions) => {
  if (!selectIsFuturesEnabled(global)) return undefined;
  if (global.isFuturesOpen) return updatePerpsNavigation(global, { screen: 'home' });

  // A screen opened from the Wallet screen belongs to it, so Futures does not open on it
  if (global.perps.navigation.isOpenedFromWallet) {
    global = updatePerpsNavigation(global, { screen: 'home' });
  }

  closeOtherSections(global, actions);
  actions.openFutures(undefined, { forceOnHeavyAnimation: true });
  return undefined;
});

addActionHandler('switchToAddon', (global: GlobalState, actions, payload) => {
  const addon = getUiAddon();
  if (!addon?.isEnabled(global)) return undefined;
  // The tab of an open addon goes back to its home, where the addon opened from the wallet starts too
  if (global.isAddonOpen) return addon.onTabReset?.(global);
  if (payload?.isFromWallet && addon.onTabReset) global = addon.onTabReset(global);

  closeOtherSections(global, actions);
  actions.openAddon(undefined, { forceOnHeavyAnimation: true });
  return undefined;
});

addActionHandler('switchToSettings', (global: GlobalState, actions) => {
  actions.closeAgent(undefined, { forceOnHeavyAnimation: true });
  actions.closeNews(undefined, { forceOnHeavyAnimation: true });
  actions.closeExplore(undefined, { forceOnHeavyAnimation: true });
  actions.closePortfolio(undefined, { forceOnHeavyAnimation: true });
  actions.openSettings(undefined, { forceOnHeavyAnimation: true });
});

addActionHandler('switchToPortfolio', (global: GlobalState, actions) => {
  const { isPortfolioOpen } = global;

  if (isPortfolioOpen) return;

  actions.closeAgent(undefined, { forceOnHeavyAnimation: true });
  actions.closeNews(undefined, { forceOnHeavyAnimation: true });
  actions.closeExplore(undefined, { forceOnHeavyAnimation: true });
  actions.closeSettings(undefined, { forceOnHeavyAnimation: true });
  actions.openPortfolio(undefined, { forceOnHeavyAnimation: true });
  actions.setActiveContentTab({ tab: ContentTab.Portfolio }, { forceOnHeavyAnimation: true });
});

addActionHandler('openPromotionModal', (global) => {
  return { ...global, isPromotionModalOpen: true };
});

addActionHandler('closePromotionModal', (global) => {
  return { ...global, isPromotionModalOpen: undefined };
});

addActionHandler('dismissHomeBanner', (global, actions, { accountId, id }) => {
  const dismissedIds = selectAccountSettings(global, accountId)?.dismissedHomeBannerIds ?? [];
  if (dismissedIds.includes(id)) return undefined;

  return updateAccountSettings(global, accountId, { dismissedHomeBannerIds: [...dismissedIds, id] });
});

addActionHandler('dismissStakingBanner', (global, actions, { id }) => {
  const { dismissedBannerIds = [] } = global.currentStaking;
  if (dismissedBannerIds.includes(id)) return undefined;

  return updateCurrentStaking(global, { dismissedBannerIds: [...dismissedBannerIds, id] });
});

addActionHandler('setAppLayout', (global, actions, { layout }) => {
  if (IS_ELECTRON) {
    void window.electron?.changeAppLayout?.(layout);
  } else {
    void callApi('setAppLayout', layout);
  }
});

function closeOtherSections(global: GlobalState, actions: ReturnType<typeof getActions>) {
  setGlobal({ ...global, portfolioReturnTo: undefined });

  actions.closeAgent(undefined, { forceOnHeavyAnimation: true });
  actions.closeNews(undefined, { forceOnHeavyAnimation: true });
  actions.closeExplore(undefined, { forceOnHeavyAnimation: true });
  actions.closeSettings(undefined, { forceOnHeavyAnimation: true });
  actions.closePortfolio(undefined, { forceOnHeavyAnimation: true });
}
