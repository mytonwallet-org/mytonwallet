import { DEFAULT_PRICE_CURRENCY, IS_AIR_APP, IS_EXPLORER, IS_EXTENSION, IS_GRAM_WALLET } from '../../../config';
import { captureBrowserWebFunnel, setupWebFunnelRetry } from '../../../util/captureWebFunnel';
import { reportIndexedDbLoss } from '../../../util/indexedDbLoss';
import { captureBrowserAttribution } from '../../../util/installAttribution';
import { mapValues } from '../../../util/iteratees';
import { logDebug } from '../../../util/logs';
import { IS_ELECTRON, IS_WEB } from '../../../util/windowEnvironment';
import { callApi, initApi } from '../../../api';
import { removeTemporaryAccount } from '../../helpers/auth';
import { loadStartupExploreCatalog } from '../../helpers/exploreCatalog';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import {
  selectAccount,
  selectCurrentAccountId,
  selectIsTransportEnabled,
  selectNewestActivityTimestamps,
} from '../../selectors';

addActionHandler('initApi', async (global, actions) => {
  logDebug('initApi action called');
  const accountIds = global.accounts?.byId
    ? Object.keys(global.accounts.byId).filter((accountId) => accountId !== global.currentTemporaryViewAccountId)
    : [];
  void reportIndexedDbLoss(accountIds.map((accountId) => global.accounts!.byId[accountId].type), global.authTypes);
  initApi(actions.apiUpdate, {
    isElectron: IS_ELECTRON,
    isIosApp: false,
    isAndroidApp: false,
    agentOverride: 'v2',
    langCode: global.settings.langCode,
    isTransportEnabled: selectIsTransportEnabled(global),
    referrer: new URLSearchParams(window.location.search).get('r') ?? undefined,
    ...(IS_WEB && !IS_AIR_APP && ['http:', 'https:'].includes(location.protocol)
      ? captureBrowserAttribution()
      : { channel: new URLSearchParams(window.location.search).get('utm_source') ?? undefined }),
    accountIds,
    webFunnel: await captureBrowserWebFunnel(accountIds.length > 0),
  }, () => {
    const currentGlobal = getGlobal();
    const accountId = selectCurrentAccountId(currentGlobal);
    const account = accountId ? selectAccount(currentGlobal, accountId) : undefined;
    return {
      current: accountId && account ? {
        accountId,
        type: account.type,
        addressByChain: mapValues(account.byChain, (wallet) => wallet.address),
        newestActivityTimestamps: selectNewestActivityTimestamps(currentGlobal, accountId),
      } : undefined,
      isLegacyCoreMigrationCompleted: currentGlobal.isLegacyCoreMigrationCompleted,
    };
  });

  if (!IS_EXPLORER) void loadStartupExploreCatalog();

  setupWebFunnelRetry(() => {
    void callApi('retryWebFirstLaunch');
  });

  // The repair clears broken auth tokens, the detection below flags accounts missing one.
  // If the detection ran first, the just-cleaned accounts would stay unflagged until the next launch.
  // Both read only the storage, so they run ahead of the data preload and a password entered right after startup
  // already budgets for the upgrade. They are awaited because the repair rewrites stored accounts, and so do the
  // migrations below. The detection covers only the accounts known here: a record left only in the storage,
  // e.g. an import whose secret was never saved, has no secret to read and would abort the upgrade.
  await callApi('repairInvalidBip39TonAuthTokens');
  const candidateIds = await callApi('getMultichainUpgradeCandidateIds', accountIds);
  if (candidateIds?.length) {
    setGlobal({
      ...getGlobal(),
      multichainUpgradeAccountIds: candidateIds,
    });
  }

  await callApi('waitDataPreload');
  // Properly handle temporary account cleanup
  if (global.currentTemporaryViewAccountId) {
    await removeTemporaryAccount(global.currentTemporaryViewAccountId);
  }
  global = getGlobal();

  if (!global.isDerivationsSynced) {
    // Migration to add derivations to the client
    const isDerivationsMigrationNeeded = Object.values(global.accounts?.byId ?? {})
      .filter((e) => Object.values(e.byChain).length > 1)
      .some((account) => Object.entries(account.byChain)
        .some(([_, acc]) => !acc?.derivation));

    if (isDerivationsMigrationNeeded) {
      await callApi('loadAccountsDerivations');
      global = getGlobal();
    }

    global = { ...global, isDerivationsSynced: true };
    setGlobal(global);
  }

  // Accounts restored from the cache may lack the TON wallet version, so it is copied from the worker storage.
  // View accounts of non-wallet contracts have no version and repeat this on every start, which costs one storage read.
  const accountIdsWithoutVersion = Object.entries(global.accounts?.byId ?? {})
    .filter(([, { byChain }]) => byChain.ton && !byChain.ton.version)
    .map(([accountId]) => accountId);
  if (accountIdsWithoutVersion.length) {
    void callApi('loadAccountsWalletVersions', accountIdsWithoutVersion);
  }

  const { currentAccountId } = global;

  if (!currentAccountId || (IS_EXTENSION && IS_GRAM_WALLET)) return;

  const newestActivityTimestamps = selectNewestActivityTimestamps(global, currentAccountId);

  void callApi('activateAccount', currentAccountId, newestActivityTimestamps);
});

addActionHandler('resetApiSettings', (global, actions, params) => {
  const isDefaultEnabled = !params?.areAllDisabled;

  if (IS_EXTENSION) {
    actions.toggleTonProxy({ isEnabled: false });
  }
  if (IS_EXTENSION || IS_ELECTRON) {
    actions.toggleDeeplinkHook({ isEnabled: isDefaultEnabled });
  }
  actions.changeBaseCurrency({ currency: DEFAULT_PRICE_CURRENCY });
});
