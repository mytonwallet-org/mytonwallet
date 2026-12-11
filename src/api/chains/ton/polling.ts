import type {
  ApiAccountWithChain,
  ApiActivity,
  ApiActivityTimestamps,
  ApiBalanceByTokenId,
  ApiNftUpdate,
  ApiStakingState,
  ApiTonWallet,
  ApiVestingInfo,
  ApiWalletWithVersionInfo,
  OnApiUpdate,
  OnUpdatingStatusChange,
} from '../../types';
import type { ApiTonWalletVersion } from './types';

import { POPULAR_WALLET_VERSIONS, STAKED_TOKEN_IDS, TONCOIN } from '../../../config';
import { parseAccountId } from '../../../util/account';
import { getActivityTokenIds } from '../../../util/activities';
import { areDeepEqual } from '../../../util/areDeepEqual';
import { focusAwareDelay } from '../../../util/focusAwareDelay';
import { compact, extractKey, pick } from '../../../util/iteratees';
import { logDebug, logDebugError } from '../../../util/logs';
import { pause, setCancellableTimeout, throttle } from '../../../util/schedulers';
import { getFullStakingBalance } from '../../../util/staking';
import { shouldEmitNftFullLoadFinal } from './util/nftPollingGuards';
import { fetchStoredAccount, fetchStoredWallet, updateStoredWallet } from '../../common/accounts';
import { getBackendConfigCache, getStakingCommonCache } from '../../common/cache';
import { FallbackPollingScheduler } from '../../common/polling/fallbackPollingScheduler';
import { getConcurrencyLimiter } from '../../common/polling/setupInactiveChainPolling';
import {
  activeNftTiming,
  activeTonDnsTiming,
  activeWalletDataTiming,
  activeWalletTiming,
  inactiveWalletTiming,
  periodToMs,
  pollingLoop,
  withDoubleCheck,
} from '../../common/polling/utils';
import { swapReplaceActivities } from '../../common/swap';
import { sendUpdateTokens } from '../../common/tokens';
import { txCallbacks } from '../../common/txCallbacks';
import { hexToBytes } from '../../common/utils';
import { BalanceStream } from '../../common/websocket/balanceStream';
import { FIRST_TRANSACTIONS_LIMIT, MINUTE, SEC } from '../../constants';
import { isBackendTransportEnabled } from '../../transport/config';
import { getToncenterSocket } from './toncenter/socket';
import { fetchActivitySlice } from './activities';
import { getWalletFromAddress } from './auth';
import { LEDGER_WALLET_VERSIONS } from './constants';
import { fetchDomains } from './domains';
import { createTonNftSync, getNftUpdates, streamAllAccountNfts } from './nfts';
import { RichActivityStream } from './richActivityStream';
import * as staking from './staking';
import { importUnknownTokens } from './tokens';
import { ActivityStream } from './toncenter';
import { fetchVestings } from './vesting';
import {
  fetchBalances,
  getWalletInfo,
  getWalletVersionInfos,
  getWalletVersions,
  isAddressInitialized,
  resolveWalletVersionInfos,
} from './wallet';

import { getBackendTransportSdk } from '../../transport/BackendTransportSdk';

const POLL_DELAY_AFTER_SOCKET = 3 * SEC;
const POLL_MIN_INTERVAL = { focused: 2 * SEC, notFocused: 10 * SEC };
const INITIALIZATION_INTERVAL = { focused: MINUTE, notFocused: 5 * MINUTE };
/** The pause before a failed store of the deployed wallet is tried again; it doubles with every failure up to the max */
const INITIALIZATION_RETRY_MIN_DELAY = 5 * SEC;
const INITIALIZATION_RETRY_MAX_DELAY = MINUTE;
const STAKING_INTERVAL = { focused: 30 * SEC, notFocused: 2 * MINUTE };
const EMPTY_STAKING_INTERVAL = 2 * MINUTE;
const STAKING_ACTION_TIMEOUT = 10 * MINUTE;
const VERSIONS_INTERVAL = { focused: 5 * MINUTE, notFocused: 15 * MINUTE };
const VESTING_INTERVAL = { focused: 10 * SEC, notFocused: MINUTE };

const DOUBLE_CHECK_NFT_PAUSE = 5 * SEC;

let activeStakingPolling: { accountId: string; poll: NoneToVoidFunction } | undefined;

export function shouldPollWalletVersions(wallet: Pick<ApiTonWallet, 'version'>) {
  return wallet.version !== 'telegram';
}

export function setupActivePolling(
  accountId: string,
  account: ApiAccountWithChain<'ton'>,
  onUpdate: OnApiUpdate,
  onUpdatingStatusChange: OnUpdatingStatusChange,
  newestActivityTimestamps: ApiActivityTimestamps,
  shouldResetBalances?: boolean,
): NoneToVoidFunction {
  // Staking is an extra feature
  const shouldSetupStaking = process.env.NO_EXTRA_FEATURES !== '1';

  // The transport replaces every stream below with the snapshot, the pushes and the TON events of the backend
  if (isBackendTransportEnabled()) {
    return setupTransportEvents(accountId, account, onUpdate);
  }

  const balancePolling = setupBalancePolling(
    accountId,
    account.byChain.ton.address,
    true,
    onUpdate,
    onUpdatingStatusChange.bind(undefined, 'balance'),
  );
  const stopActivityPolling = setupActivityPolling(
    accountId,
    account.byChain.ton.address,
    newestActivityTimestamps,
    handleWalletUpdate,
    onUpdate,
    onUpdatingStatusChange.bind(undefined, 'activities'),
  );
  const domainPolling = setupDomainPolling(accountId, account.byChain.ton.address, onUpdate);
  const nftPolling = setupNftPolling(accountId, account.byChain.ton.address, onUpdate);
  const walletInitializationPolling = setupWalletInitializationPolling(accountId);
  const stopWalletVersionPolling = setupWalletVersionsPolling(accountId, onUpdate);
  const tonDnsPolling = setupTonDnsPolling(
    accountId, account.byChain.ton.address, nftPolling.firstFullLoadPromise, onUpdate,
  );
  const stopStakingPolling = shouldSetupStaking
    ? setupStakingPolling(accountId, onUpdate, balancePolling)
    : () => {};
  const stopVestingPolling = setupVestingPolling(accountId, onUpdate);

  async function handleWalletUpdate() {
    // The TON balance updates in `getWalletInfo` several seconds after an activity arrive from the Toncenter socket.
    // This delay is up to 2 seconds, and 1 second is added as a safety margin.
    // We suppose that the other HTTP API data can be delayed, so we delay all socket-triggerred pollings.
    await pause(POLL_DELAY_AFTER_SOCKET);

    // These data change only when the wallet gets new activities. The other pollings don't depend on the wallet content.
    domainPolling.poll();
    tonDnsPolling.poll();
    nftPolling.poll();
    walletInitializationPolling.poll();
  }

  return () => {
    balancePolling.stop();
    stopActivityPolling();
    domainPolling.stop();
    nftPolling.stop();
    stopWalletVersionPolling();
    tonDnsPolling.stop();
    stopStakingPolling();
    stopVestingPolling();
  };
}

/**
 * Under the backend transport the backend watches the wallet of the active account, and sends what the pollings below
 * read by themselves as TON events of the account
 */
function setupTransportEvents(
  accountId: string,
  account: ApiAccountWithChain<'ton'>,
  onUpdate: OnApiUpdate,
) {
  const sdk = getBackendTransportSdk(parseAccountId(accountId).network);
  const { ton } = sdk;
  let isStopped = false;
  let isVersionKeyAwaited = getIsVersionKeyAwaited(account);
  let stopWalletVersions = setupTransportWalletVersions(accountId, account, onUpdate);
  let isInitializationStoring = false;

  // The backend watches the wallets of the other versions once the subscription names them, which takes the key
  function setupWalletVersionsOfDeployed(wallet: ApiTonWallet) {
    const keyedAccount = { ...account, byChain: { ...account.byChain, ton: wallet } };

    isVersionKeyAwaited = false;
    stopWalletVersions();
    stopWalletVersions = setupTransportWalletVersions(accountId, keyedAccount, onUpdate);

    const subscription = getTransportSubscription(accountId, keyedAccount);
    if (subscription) sdk.updateChainSubscription(accountId, 'ton', subscription);
  }

  // Storing that the contract is deployed may take a lookup of the key the deployment reveals. A lookup that fails is
  // tried again, after a growing pause, until the wallet is stored, while the events are listened to.
  async function storeWalletInitialization() {
    if (isInitializationStoring) return;
    isInitializationStoring = true;

    for (let failureCount = 0; !isStopped; failureCount++) {
      try {
        const wallet = await updateWalletInitialization(accountId, true);
        if (wallet.isInitialized) {
          // A deployed wallet whose key is still unknown has no other versions to show
          if (!isStopped && isVersionKeyAwaited) setupWalletVersionsOfDeployed(wallet);
          break;
        }
      } catch (err) {
        logDebugError('updateWalletInitialization', err);
      }

      await pause(Math.min(INITIALIZATION_RETRY_MIN_DELAY * 2 ** failureCount, INITIALIZATION_RETRY_MAX_DELAY));
    }

    isInitializationStoring = false;
  }

  const stopFns = [
    // Read inline, not through a parameter, so that a build without the extra features can leave `./staking` out
    process.env.NO_EXTRA_FEATURES !== '1' && ton.onEvent(accountId, 'staking', ({
      states, totalProfit, shouldUseNominators,
    }) => {
      const knownStates = staking.adaptTransportStakingStates(accountId, account.byChain.ton.address, states);
      if (!knownStates) {
        logDebugError('ton:staking', 'Unexpected pool address, likely a malicious activity');
        return;
      }

      onUpdate({
        type: 'updateStaking',
        accountId,
        states: knownStates,
        totalProfit,
        shouldUseNominators,
      });
    }),
    ton.onEvent(accountId, 'account', ({ domain, isInitialized }) => {
      onUpdate({
        type: 'updateAccount',
        accountId,
        chain: 'ton',
        domain,
      });

      if (isInitialized) void storeWalletInitialization();
    }),
    ton.onEvent(accountId, 'domains', ({ expirationByAddress, linkedAddressByAddress, nfts }) => {
      onUpdate({
        type: 'updateAccountDomainData',
        accountId,
        expirationByAddress,
        linkedAddressByAddress,
        nfts,
      });
    }),
    ton.onEvent(accountId, 'vesting', ({ vestingInfo }) => {
      onUpdate({
        type: 'updateVesting',
        accountId,
        vestingInfo,
      });
    }),
  ];

  return () => {
    isStopped = true;
    stopWalletVersions();
    for (const stop of stopFns) {
      if (stop) stop();
    }
  };
}

/** The key of a wallet whose contract is not deployed may come with the deployment, and the other versions with it */
function getIsVersionKeyAwaited({ byChain: { ton: wallet } }: ApiAccountWithChain<'ton'>) {
  return shouldPollWalletVersions(wallet) && !wallet.publicKey && !wallet.isInitialized;
}

/**
 * The wallets the key of the account has under the other wallet versions. `undefined` when the account has none to
 * look for: its wallet is of no version that has others, or its key is unknown.
 */
function getTransportVersionWallets(accountId: string, account: ApiAccountWithChain<'ton'>) {
  const { type: accountType, byChain: { ton: tonWallet } } = account;

  if (!shouldPollWalletVersions(tonWallet) || !tonWallet.publicKey) {
    return undefined;
  }

  const publicKey = hexToBytes(tonWallet.publicKey);
  const versions = getOtherWalletVersions(accountType, tonWallet.version);

  return {
    publicKey,
    // The W5 variants include the wallet itself
    items: getWalletVersions(parseAccountId(accountId).network, publicKey, versions)
      .filter(({ address }) => address !== tonWallet.address),
  };
}

/** The backend watches the wallets of the other versions when the subscription of the account names them */
export function getTransportSubscription(accountId: string, account: ApiAccountWithChain<'ton'>) {
  const versionWallets = getTransportVersionWallets(accountId, account);

  return versionWallets && { versionAddresses: extractKey(versionWallets.items, 'address') };
}

/** `setupWalletVersionsPolling` over the event of the backend */
function setupTransportWalletVersions(accountId: string, account: ApiAccountWithChain<'ton'>, onUpdate: OnApiUpdate) {
  const { network } = parseAccountId(accountId);
  const { version: currentVersion } = account.byChain.ton;
  const versionWallets = getTransportVersionWallets(accountId, account);

  if (!versionWallets) {
    if (!getIsVersionKeyAwaited(account)) {
      onUpdate({
        type: 'updateWalletVersions',
        accountId,
        currentVersion,
        versions: [],
      });
    }
    return () => {};
  }

  let isStopped = false;
  let lastEventId = 0;

  const { ton } = getBackendTransportSdk(network);
  const stopListening = ton.onEvent(accountId, 'walletVersions', async ({ wallets }) => {
    const eventId = ++lastEventId;

    try {
      // Whether a Telegram Wallet of the key lives at its address takes requests to the chain. An address with no trace
      // on the chain holds none, so nothing is asked about it.
      const items = versionWallets.items.filter(({ address, version }) => {
        const walletInfo = wallets[address];
        if (!walletInfo) return false;
        return version !== 'telegram' || walletInfo.isInitialized || walletInfo.balance > 0n || walletInfo.lastTxId;
      });
      const versionInfos = await resolveWalletVersionInfos(network, versionWallets.publicKey, items, wallets);
      // A later event carries a later state of the wallets
      if (isStopped || eventId !== lastEventId) return;

      onUpdate({
        type: 'updateWalletVersions',
        accountId,
        currentVersion,
        versions: versionInfos.map(({ wallet, ...rest }) => rest),
      });
    } catch (err) {
      logDebugError('setupTransportWalletVersions', err);
    }
  });

  return () => {
    isStopped = true;
    stopListening();
  };
}

function setupBalancePolling(
  accountId: string,
  address: string,
  isActive: boolean,
  onUpdate: OnApiUpdate,
  onUpdatingStatusChange?: (isUpdating: boolean) => void,
) {
  const { network } = parseAccountId(accountId);

  const balanceStream = new BalanceStream({
    chain: 'ton',
    wsClient: getToncenterSocket(network),
    network,
    address,
    sendUpdateTokens: () => sendUpdateTokens(onUpdate),
    fallbackPollingOptions: isActive ? activeWalletTiming : inactiveWalletTiming,
    fetchBalancesCb: async (...args) => ({ balances: await fetchBalances(...args) }),
    fetchCrosschainBalancesCb: undefined,
    importUnknownTokens,
    loadingConcurrencyLimiter: isActive ? undefined : getConcurrencyLimiter('ton', network),
  });

  balanceStream.onUpdate((balances) => {
    onUpdate({
      type: 'updateBalances',
      accountId,
      chain: 'ton',
      balances,
    });
  });

  if (onUpdatingStatusChange) {
    balanceStream.onLoadingChange(onUpdatingStatusChange);
  }
  balanceStream.start();

  return {
    onUpdate: balanceStream.onUpdate.bind(balanceStream),
    stop() {
      balanceStream.destroy();
    },
    getBalances() {
      return balanceStream.getBalances();
    },
  };
}

// A good address for testing: UQD5mxRgCuRNLxKxeOjG6r14iSroLF5FtomPnet-sgP5xI-e
function setupActivityPolling(
  accountId: string,
  address: string,
  newestConfirmedActivityTimestamps: ApiActivityTimestamps,
  onRawActivity: NoneToVoidFunction,
  onUpdate: OnApiUpdate,
  onUpdatingStatusChange: (isUpdating: boolean) => void,
) {
  let isStopped = false;
  let rawActivityStream: ActivityStream | undefined;
  let richActivityStream: RichActivityStream | undefined;

  const newestTimestamps = compact(Object.values(newestConfirmedActivityTimestamps));
  let newestConfirmedActivityTimestamp = newestTimestamps.length ? Math.max(...newestTimestamps) : undefined;

  async function loadInitialActivities() {
    try {
      onUpdatingStatusChange(true);
      return await loadInitialConfirmedActivities(accountId, onUpdate);
    } catch (err) {
      logDebugError('loadInitialConfirmedActivities', err);
      return undefined;
    } finally {
      onUpdatingStatusChange(false);
    }
  }

  function onRawActivities(confirmedActivities: ApiActivity[]) {
    if (confirmedActivities.length) {
      onRawActivity();
    }
  }

  function onRichActivities(confirmedActivities: ApiActivity[], pendingActivities: readonly ApiActivity[]) {
    confirmedActivities.slice().reverse().forEach((activity) => {
      txCallbacks.runCallbacks(activity);
    });

    onUpdate({
      type: 'newActivities',
      chain: 'ton',
      activities: confirmedActivities,
      pendingActivities,
      accountId,
    });
  }

  void (async () => {
    const doesNeedInitial = newestConfirmedActivityTimestamp === undefined;
    if (doesNeedInitial) {
      newestConfirmedActivityTimestamp = await loadInitialActivities();
      onRawActivity(); // Just in case, because new activities may have arrived while loading the initial ones
    }

    if (isStopped) return;

    rawActivityStream = new ActivityStream(
      parseAccountId(accountId).network,
      address,
      newestConfirmedActivityTimestamp,
      {
        ...activeWalletTiming,
        // If the initial activities are loaded, the polling on start is excessive
        pollOnStart: !doesNeedInitial,
      },
    );

    richActivityStream = new RichActivityStream(accountId, rawActivityStream);

    rawActivityStream.onUpdate(onRawActivities);
    richActivityStream.onUpdate(onRichActivities);
    richActivityStream.onLoadingChange(onUpdatingStatusChange);
  })();

  return () => {
    isStopped = true;
    richActivityStream?.destroy();
    rawActivityStream?.destroy();
  };
}

function setupDomainPolling(accountId: string, address: string, onUpdate: OnApiUpdate) {
  const { network } = parseAccountId(accountId);
  let isStopped = false;
  let domain: string | false | undefined; // Undefined means unknown, false means no domain

  const walletWatcher = getToncenterSocket(network).watchWallets(
    [{ address, chain: 'ton' }],
    {
      onConnect: () => scheduler.onSocketConnect(),
      onDisconnect: () => scheduler.onSocketDisconnect(),
    },
  );
  const scheduler = new FallbackPollingScheduler(
    async () => {
      try {
        const { domain: newDomain = false } = await getWalletInfo(network, address);
        if (isStopped) return;

        if (newDomain !== domain) {
          domain = newDomain;
          onUpdate({
            type: 'updateAccount',
            accountId,
            chain: 'ton',
            domain,
          });
        }
      } catch (err) {
        logDebugError('setupDomainPolling', err);
      }
    },
    walletWatcher.isConnected,
    activeWalletDataTiming,
  );

  return {
    poll() {
      if (walletWatcher.isConnected) scheduler.onSocketMessage();
      scheduler.forceImmediatePoll();
    },
    stop() {
      isStopped = true;
      walletWatcher.destroy();
      scheduler.destroy();
    },
  };
}

export function setupNftPolling(accountId: string, address: string, onUpdate: OnApiUpdate) {
  const { network } = parseAccountId(accountId);
  return network === 'mainnet'
    ? setupNftSyncPolling(accountId, address, onUpdate)
    : setupDirectNftPolling(accountId, address, onUpdate);
}

function setupNftSyncPolling(accountId: string, address: string, onUpdate: OnApiUpdate) {
  const { network } = parseAccountId(accountId);
  let isStopped = false;
  let hasRestored = false;
  const sync = createTonNftSync(accountId, address, (update) => {
    if (!isStopped) onUpdate(update);
  });

  let direct: ReturnType<typeof setupDirectNftPolling> | undefined;
  let retryAt: number | undefined;
  let cancelRetryPoll: NoneToVoidFunction | undefined;
  let isSyncDisabled = false;
  const cancelDelayedPolls: (NoneToVoidFunction | undefined)[] = [];
  const controller = new AbortController();
  let firstFullLoadResolve: NoneToVoidFunction;
  const firstFullLoadPromise = new Promise<void>((resolve) => {
    firstFullLoadResolve = resolve;
  });

  function cancelDelayed() {
    cancelDelayedPolls.forEach((cancel) => cancel?.());
    cancelDelayedPolls.length = 0;
  }

  function onSocketMessage() {
    if (isStopped || direct) return;
    [3, 8, 30].forEach((seconds, index) => {
      if (seconds === 30) cancelDelayedPolls[index]?.();
      else if (cancelDelayedPolls[index]) return;
      cancelDelayedPolls[index] = setCancellableTimeout(seconds * SEC, () => {
        cancelDelayedPolls[index] = undefined;
        if (!isStopped) scheduler.forceImmediatePoll();
      });
    });
  }

  const walletWatcher = getToncenterSocket(network).watchWallets(
    [{ address, chain: 'ton' }],
    {
      onConnect: () => scheduler.onSocketConnect(),
      onDisconnect: () => scheduler.onSocketDisconnect(),
      onNewActivities: onSocketMessage,
      onBalanceUpdate: onSocketMessage,
      onTraceInvalidated: onSocketMessage,
    },
  );

  function scheduleRetryPoll() {
    cancelRetryPoll?.();
    // A 202 or a failed request is retried within 5 minutes, sooner than the scheduler ticks with a socket.
    // A longer 404 pause is armed by the scheduler tick that comes within 5 minutes of its end.
    if (retryAt !== undefined && retryAt - Date.now() <= 5 * MINUTE) {
      cancelRetryPoll = setCancellableTimeout(retryAt - Date.now(), () => scheduler.forceImmediatePoll());
    }
  }

  function startDirect() {
    if (isStopped) return;
    retryAt = sync.getRetryAt();
    if (retryAt === undefined) stopSync();
    scheduleRetryPoll();
    if (direct) return;
    cancelDelayed();
    direct = setupDirectNftPolling(accountId, address, onUpdate);
    void direct.firstFullLoadPromise.then(() => firstFullLoadResolve());
  }

  function stopSync() {
    if (isSyncDisabled) return;
    isSyncDisabled = true;
    scheduler.destroy();
    walletWatcher.destroy();
  }

  const scheduler = new FallbackPollingScheduler(
    async () => {
      if (isStopped) return;
      if (direct && (retryAt === undefined || Date.now() < retryAt)) {
        scheduleRetryPoll();
        return;
      }
      cancelRetryPoll?.();
      try {
        if (!hasRestored) {
          await sync.restore(controller.signal);
          hasRestored = true;
        }
        if (isStopped) return;
        if (await sync.poll(controller.signal, Boolean(direct), () => {
          direct?.stop();
          direct = undefined;
        })) {
          firstFullLoadResolve();
        } else startDirect();
      } catch (err) {
        logDebugError('setupNftPolling sync', err);
        startDirect();
      }
    },
    walletWatcher.isConnected,
    {
      ...activeNftTiming,
      pollingStartDelay: { focused: MINUTE, notFocused: 5 * MINUTE },
      pollingPeriod: { focused: MINUTE, notFocused: 5 * MINUTE },
    },
  );

  return {
    firstFullLoadPromise,
    poll() {
      if (isStopped) return;
      if (direct) direct.poll();
      // Socket updates have their own delayed requests; activity polling can also notify us while disconnected.
      else if (!walletWatcher.isConnected) scheduler.forceImmediatePoll();
    },
    stop() {
      isStopped = true;
      controller.abort();
      stopSync();
      direct?.stop();
      cancelDelayed();
      cancelRetryPoll?.();
      firstFullLoadResolve();
    },
  };
}

function setupDirectNftPolling(accountId: string, address: string, onUpdate: OnApiUpdate) {
  const { network } = parseAccountId(accountId);
  let isStopped = false;
  let isFullLoadRunning = false;
  let hasSuccessfulFullLoad = false;
  let nftFromSec = Math.round(Date.now() / 1000);
  let abortController: AbortController | undefined;
  let firstFullLoadResolve: NoneToVoidFunction | undefined;
  const firstFullLoadPromise = new Promise<void>((resolve) => {
    firstFullLoadResolve = resolve;
  });

  // The NFT updates may not become available immediately after the socket message.
  // So we check again in a few seconds.
  const updatePartial = withDoubleCheck(
    [DOUBLE_CHECK_NFT_PAUSE],
    async () => {
      try {
        const nftResult = await getNftUpdates(accountId, nftFromSec).catch(logAndRescue);

        if (!isStopped && nftResult) {
          let nftUpdates: ApiNftUpdate[];
          [nftFromSec, nftUpdates] = nftResult;
          nftUpdates
            .filter((update) => !(update.type === 'nftReceived' && update.nft.isHidden))
            .forEach(onUpdate);
        }
      } catch (err) {
        logDebugError('setupNftPolling updatePartial', err);
      }
    },
  );

  const pollPartial = throttle(
    () => (isStopped ? undefined : updatePartial.run()),
    () => focusAwareDelay(...periodToMs(POLL_MIN_INTERVAL)),
  );

  const walletWatcher = getToncenterSocket(network).watchWallets(
    [{ address, chain: 'ton' }],
    {
      onConnect: () => {
        scheduler.onSocketConnect();
        if (!hasSuccessfulFullLoad && !isFullLoadRunning) {
          scheduler.forceImmediatePoll();
        }
      },
      onDisconnect: () => scheduler.onSocketDisconnect(),
    },
  );

  const scheduler = new FallbackPollingScheduler(
    async () => {
      isFullLoadRunning = true;
      updatePartial.cancel();
      abortController?.abort();
      abortController = new AbortController();

      const streamedAddresses: string[] = [];
      let didComplete = false;
      let didFail = false;

      try {
        await streamAllAccountNfts(accountId, {
          signal: abortController.signal,
          onBatch: (batchNfts) => {
            batchNfts.forEach((nft) => streamedAddresses.push(nft.address));
            onUpdate({
              type: 'updateNfts',
              accountId,
              chain: 'ton',
              nfts: batchNfts,
              isFullLoading: true,
            });
          },
        });

        if (abortController.signal.aborted) return;

        nftFromSec = Math.round(Date.now() / 1000);
        didComplete = true;
        hasSuccessfulFullLoad = true;
      } catch (err) {
        didFail = true;
        logDebugError('setupNftPolling updateFull', err);
      } finally {
        logDebug('nftStream.fullLoadFinal', {
          accountId,
          chain: 'ton',
          streamedCount: streamedAddresses.length,
          didComplete,
          didFail,
          aborted: abortController.signal.aborted,
        });

        if (!abortController.signal.aborted && shouldEmitNftFullLoadFinal(didFail, streamedAddresses.length)) {
          onUpdate({
            type: 'updateNfts',
            accountId,
            nfts: [],
            chain: 'ton',
            isFullLoading: false,
            streamedAddresses: didComplete ? streamedAddresses : undefined,
          });
        }
        isFullLoadRunning = false;
        firstFullLoadResolve?.();
        firstFullLoadResolve = undefined;
      }
    },
    walletWatcher.isConnected,
    {
      ...activeNftTiming,
      pollingPeriod: { focused: MINUTE, notFocused: 5 * MINUTE },
    },
  );

  return {
    firstFullLoadPromise,
    poll() {
      if (isStopped) return;
      if (walletWatcher.isConnected) {
        scheduler.onSocketMessage();
      }
      pollPartial();
    },
    stop() {
      isStopped = true;
      walletWatcher.destroy();
      scheduler.destroy();
      abortController?.abort();
      updatePartial.cancel();
      firstFullLoadResolve?.();
      firstFullLoadResolve = undefined;
    },
  };
}

export function pollStaking(accountId: string) {
  // The backend follows the staking of the wallets it watches, and reads it again at once when asked
  if (isBackendTransportEnabled()) {
    getBackendTransportSdk(parseAccountId(accountId).network).refreshWallet({ accountId, chain: 'ton' })
      .catch((err) => logDebugError('pollStaking', err));
    return;
  }

  if (activeStakingPolling?.accountId === accountId) {
    activeStakingPolling.poll();
  }
}

export function setupStakingPolling(
  accountId: string,
  onUpdate: OnApiUpdate,
  balancePolling: Pick<BalanceStream, 'getBalances' | 'onUpdate'>,
) {
  if (parseAccountId(accountId).network !== 'mainnet') {
    return () => {};
  }

  let lastStates: ApiStakingState[] | undefined;
  let pendingActionUntil = 0;
  let actionGeneration = 0;
  let lastBalances: ApiBalanceByTokenId | undefined;
  const period = { ...STAKING_INTERVAL };

  const loop = pollingLoop({
    period,
    async poll() {
      const actionGenerationAtStart = actionGeneration;
      try {
        const { states, totalProfit, shouldUseNominators } = await fetchStakingPollingSnapshot(
          accountId, balancePolling, lastStates,
        );

        const hasChanged = !areDeepEqual(states, lastStates);
        const previousStates = lastStates;

        const hasPositionChanged = previousStates && [...states, ...previousStates].some(({ id }) => {
          const state = states.find((item) => item.id === id);
          const previousState = previousStates.find((item) => item.id === id);
          const balance = state ? getFullStakingBalance(state) : 0n;
          const previousBalance = previousState ? getFullStakingBalance(previousState) : 0n;

          return balance !== previousBalance
            || (state?.unstakeRequestAmount ?? 0n) !== (previousState?.unstakeRequestAmount ?? 0n);
        });

        if (hasPositionChanged && actionGeneration === actionGenerationAtStart) {
          pendingActionUntil = 0;
        }

        if (hasChanged) {
          lastStates = states;

          onUpdate({
            type: 'updateStaking',
            accountId,
            states,
            totalProfit,
            shouldUseNominators,
          });
        }
      } catch (err) {
        logDebugError('setupStakingPolling', err);
      } finally {
        const hasStake = !lastStates || lastStates.some((state) => (
          getFullStakingBalance(state) > 0n
          || (state.unstakeRequestAmount ?? 0n) > 0n
          || ('tokenBalance' in state && state.tokenBalance > 0n)
          || (state.type === 'ethena' && (state.unlockTime ?? 0) > Date.now())
        ));
        period.focused = hasStake || pendingActionUntil > Date.now()
          ? STAKING_INTERVAL.focused
          : EMPTY_STAKING_INTERVAL;
      }
    },
  });

  function poll() {
    actionGeneration++;
    pendingActionUntil = Date.now() + STAKING_ACTION_TIMEOUT;
    period.focused = STAKING_INTERVAL.focused;
    loop.poll();
  }

  const polling = { accountId, poll };
  activeStakingPolling = polling;

  // FIXME: move entire staking flow to backend w/ sockets so that we don't need to poll balances on client
  const stopBalanceUpdates = balancePolling.onUpdate((balances) => {
    const hasBalanceChanged = lastBalances && Array.from(STAKED_TOKEN_IDS).some((tokenId) => (
      (balances[tokenId] ?? 0n) !== (lastBalances![tokenId] ?? 0n)
    ));
    lastBalances = balances;

    if (hasBalanceChanged) {
      poll();
    }
  });

  return () => {
    loop.stop();
    stopBalanceUpdates();
    if (activeStakingPolling === polling) {
      activeStakingPolling = undefined;
    }
  };
}

async function fetchStakingPollingSnapshot(
  accountId: string,
  balancePolling: Pick<BalanceStream, 'getBalances'>,
  previousStates?: ApiStakingState[],
) {
  const [common, balances, backendState] = await Promise.all([
    getStakingCommonCache('ton'),
    balancePolling.getBalances(),
    staking.getBackendStakingState(accountId),
  ]);
  const states = await staking.getStakingStates(
    accountId, common, backendState, balances, previousStates,
  );

  return {
    states,
    totalProfit: backendState.totalProfit,
    shouldUseNominators: backendState.shouldUseNominators,
  };
}

async function loadInitialConfirmedActivities(accountId: string, onUpdate: OnApiUpdate) {
  try {
    let mainActivities = await fetchActivitySlice({ accountId, limit: FIRST_TRANSACTIONS_LIMIT });
    const mainHistoryHasMore = mainActivities.length >= FIRST_TRANSACTIONS_LIMIT;
    mainActivities = await swapReplaceActivities(accountId, mainActivities, undefined, true);

    const byTokenId = {
      // Loading the TON history is a side effect of loading the main history.
      // Because there is no way to load TON activities without loading activities of other tokens.
      [TONCOIN.tokenId]: mainActivities.filter((activity) => getActivityTokenIds(activity).includes(TONCOIN.tokenId)),
    };

    const newestActivityTimestamp = mainActivities[0]?.timestamp;

    onUpdate({
      type: 'initialActivities',
      chain: 'ton',
      accountId,
      mainActivities,
      mainHistoryHasMore,
      byTokenId,
    });

    return newestActivityTimestamp;
  } catch (err) {
    // Ensure the UI marks `areInitialActivitiesLoaded.ton = true` even on failure,
    // otherwise `waitInitialActivityLoading` blocks and other chains' activities never render.
    onUpdate({
      type: 'initialActivities',
      chain: 'ton',
      accountId,
      mainActivities: [],
      byTokenId: {},
    });
    throw err;
  }
}

function logAndRescue(err: Error) {
  logDebugError('Polling error', err);

  return undefined;
}

function setupWalletVersionsPolling(accountId: string, onUpdate: OnApiUpdate) {
  const { network } = parseAccountId(accountId);
  let lastResult: ApiWalletWithVersionInfo[] | undefined;

  return pollingLoop({
    period: VERSIONS_INTERVAL,
    async poll() {
      try {
        const { type: accountType, byChain: { ton: tonWallet } } = await fetchStoredAccount(accountId);
        if (!tonWallet) {
          return 'stop';
        }

        if (!shouldPollWalletVersions(tonWallet)) {
          onUpdate({
            type: 'updateWalletVersions',
            accountId,
            currentVersion: tonWallet.version,
            versions: [],
          });
          return 'stop';
        }

        const { publicKey, version, isInitialized } = tonWallet;

        if (!publicKey) {
          if (!isInitialized) {
            // Keep polling because `publicKey` may arrive later (for example, when the view wallet becomes initialized)
            return undefined;
          }

          // This happens when this address is not a wallet address (for example, a contract address)
          onUpdate({
            type: 'updateWalletVersions',
            accountId,
            currentVersion: version,
            versions: [],
          });
          return 'stop';
        }

        const publicKeyBytes = hexToBytes(publicKey);
        const versionInfos: ApiWalletWithVersionInfo[] = (await getWalletVersionInfos(
          network, publicKeyBytes, getOtherWalletVersions(accountType, version),
        )).map(({ wallet, ...rest }) => rest);

        // Filter out the current wallet (including the current W5 subwallet ID variant)
        const filteredVersions = versionInfos
          .filter((v) => v.address !== tonWallet.address);

        if (!areDeepEqual(versionInfos, lastResult)) {
          lastResult = versionInfos;
          onUpdate({
            type: 'updateWalletVersions',
            accountId,
            currentVersion: version,
            versions: filteredVersions,
          });
        }
      } catch (err) {
        logDebugError('setupWalletVersionsPolling', err);
      }

      return undefined;
    },
  }).stop;
}

/** The wallet versions the app offers to the key of a wallet of the given version, beside the wallet itself */
function getOtherWalletVersions(accountType: ApiAccountWithChain<'ton'>['type'], version?: ApiTonWalletVersion) {
  const versions = (
    accountType === 'ledger'
      ? Object.keys(LEDGER_WALLET_VERSIONS) as (keyof typeof LEDGER_WALLET_VERSIONS)[]
      : POPULAR_WALLET_VERSIONS
  )
    .filter((value) => value !== version);

  // For W5 wallets, always include W5 to show subwallet ID variants for testnet
  return version === 'W5' ? [...versions, version] : versions;
}

function setupTonDnsPolling(
  accountId: string,
  address: string,
  waitForNftLoad: Promise<void> | undefined,
  onUpdate: OnApiUpdate,
) {
  const { network } = parseAccountId(accountId);
  let isStopped = false;
  let lastResult: Awaited<ReturnType<typeof fetchDomains>> | undefined;
  let scheduler: FallbackPollingScheduler | undefined;

  const walletWatcher = getToncenterSocket(network).watchWallets(
    [{ address, chain: 'ton' }],
    {
      onConnect: () => scheduler?.onSocketConnect(),
      onDisconnect: () => scheduler?.onSocketDisconnect(),
    },
  );
  void (async () => {
    await waitForNftLoad;
    if (isStopped) return;

    scheduler = new FallbackPollingScheduler(
      async () => {
        try {
          const result = await fetchDomains(accountId);
          if (isStopped) return;

          if (!areDeepEqual(result, lastResult)) {
            lastResult = result;

            onUpdate({
              type: 'updateAccountDomainData',
              accountId,
              ...pick(result, [
                'expirationByAddress',
                'linkedAddressByAddress',
                'nfts',
              ]),
            });
          }
        } catch (err) {
          logDebugError('setupTonDnsPolling', err);
        }
      },
      walletWatcher.isConnected,
      activeTonDnsTiming,
    );
    if (walletWatcher.isConnected) scheduler.onSocketConnect();
  })();

  return {
    poll() {
      if (walletWatcher.isConnected) scheduler?.onSocketMessage();
      scheduler?.forceImmediatePoll();
    },
    stop() {
      isStopped = true;
      walletWatcher.destroy();
      scheduler?.destroy();
    },
  };
}

function setupVestingPolling(accountId: string, onUpdate: OnApiUpdate) {
  let lastVestingInfo: ApiVestingInfo[] | undefined;

  return pollingLoop({
    period: VESTING_INTERVAL,
    async prepare() {
      const { isVestingEnabled } = await getBackendConfigCache();
      return isVestingEnabled;
    },
    async poll(isEnabled) {
      if (!isEnabled) {
        return 'stop';
      }

      try {
        const vestingInfo = await fetchVestings(accountId);

        if (!areDeepEqual(lastVestingInfo, vestingInfo)) {
          lastVestingInfo = vestingInfo;
          onUpdate({
            type: 'updateVesting',
            accountId,
            vestingInfo,
          });
        }
      } catch (err) {
        logDebugError('setupVestingPolling', err);
      }

      return undefined;
    },
  }).stop;
}

export function setupInactivePolling(
  accountId: string,
  account: ApiAccountWithChain<'ton'>,
  onUpdate: OnApiUpdate,
): NoneToVoidFunction {
  if (isBackendTransportEnabled()) {
    return () => {};
  }

  const balancePolling = setupBalancePolling(accountId, account.byChain.ton.address, false, onUpdate);
  return balancePolling.stop;
}

function setupWalletInitializationPolling(accountId: string) {
  return pollingLoop({
    period: INITIALIZATION_INTERVAL,
    minDelay: POLL_MIN_INTERVAL,
    async poll() {
      try {
        if ((await updateWalletInitialization(accountId)).isInitialized) {
          return 'stop';
        }
      } catch (err) {
        logDebugError('checkWalletInitialization', err);
      }

      return undefined;
    },
  });
}

/**
 * Stores that the contract of the wallet is deployed, once it is, with the key of a wallet stored without one.
 * `isKnownInitialized` is passed by a caller that already learned it is. Returns the stored wallet by the end.
 */
async function updateWalletInitialization(accountId: string, isKnownInitialized?: boolean): Promise<ApiTonWallet> {
  const wallet = await fetchStoredWallet(accountId, 'ton');

  if (wallet.isInitialized) {
    return wallet;
  }

  const { network } = parseAccountId(accountId);
  const doesNeedPublicKey = !wallet.publicKey;
  let walletUpdate: Partial<ApiTonWallet> | undefined;

  if (doesNeedPublicKey) {
    // This branch isn't used always, because it makes more network requests than the other
    const updatedWallet = await getWalletFromAddress(network, wallet.address);
    if (!('error' in updatedWallet) && updatedWallet.wallet.isInitialized) {
      // It's important to load and save `version` along with `publicKey` because the app couldn't get the proper
      // wallet version without knowing the `publicKey`.
      walletUpdate = pick(updatedWallet.wallet, ['isInitialized', 'publicKey', 'version']);
    }
  } else if (isKnownInitialized || await isAddressInitialized(network, wallet.address)) {
    walletUpdate = { isInitialized: true };
  }

  if (!walletUpdate) {
    return wallet;
  }

  await updateStoredWallet(accountId, 'ton', walletUpdate);

  return { ...wallet, ...walletUpdate };
}
