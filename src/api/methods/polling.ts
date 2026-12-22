import type { TransportAccountSubscription } from '../transport';
import type {
  ApiAccountAny,
  ApiAccountConfig,
  ApiActivity,
  ApiActivityTimestamps,
  ApiAgentSupportEntryPoint,
  ApiBackendConfig,
  ApiCardInfo,
  ApiCardsInfo,
  ApiChain,
  ApiCurrencyRates,
  ApiForeignStakingPromotion,
  ApiInfoBannerPromotion,
  ApiMfa,
  ApiNetwork,
  ApiSwapAsset,
  ApiUpdate,
  ApiUpdateAccountBanners,
  ApiUpdateAccountConfig,
  ApiUpdateBalances,
  ApiUpdateConfig,
  ApiUpdatingStatus,
  OnApiUpdate,
} from '../types';

import { IS_AIR_APP, IS_GRAM_WALLET, MINT_START_POLL_JITTER_MS, NO_EXTRA_FEATURES } from '../../config';
import { parseAccountId } from '../../util/account';
import { getActivityTokenIds, getIsActivitySuitableForFetchingTimestamp } from '../../util/activities';
import { parseAgentProtocolVersion } from '../../util/agent/agentOverride';
import { areDeepEqual } from '../../util/areDeepEqual';
import { getChainConfig, getOrderedAccountChains } from '../../util/chain';
import { toDecimal } from '../../util/decimals';
import Deferred from '../../util/Deferred';
import { onAppResume } from '../../util/focusAwareDelay';
import { formatNumber } from '../../util/formatNumber';
import { hasMintCardTiers, isSupportedHomeBanner } from '../../util/homeBanner';
import { mapValues, omit } from '../../util/iteratees';
import { logDebugError } from '../../util/logs';
import { supportsGramCardMint } from '../../util/mintCardPayment';
import { OrGate } from '../../util/orGate';
import { createTaskQueue, pause, throttle } from '../../util/schedulers';
import { buildTokenId } from '../../util/tokenId';
import { getChainByTokenId, getNativeToken } from '../../util/tokens';
import { getApiAddon } from '../addons';
import chains from '../chains';
import {
  doesAccountHaveChain,
  fetchMaybeStoredAccount,
  fetchStoredAccount,
  fetchStoredAccounts,
  getCurrentAccountId,
} from '../common/accounts';
import { tryUpdateKnownAddresses } from '../common/addresses';
import { callBackendGet, callBackendPost } from '../common/backend';
import {
  getBackendConfigCacheSync,
  getIsAddonAvailable,
  getIsFuturesAvailable,
  getStakingCommonCache,
  getStakingCommonCacheSync,
  resetFeatureAvailability,
  setBackendConfigCache,
} from '../common/cache';
import {
  forgetAllHeldTokens,
  forgetHeldTokens,
  forgetNetworkHeldTokens,
  forgetOtherNetworksHeldTokens,
  recordHeldTokens,
} from '../common/heldTokens';
import {
  applyPendingBalances,
  clearAllPendingBalances,
  clearNetworkPendingBalances,
  clearPendingBalances,
} from '../common/pendingBalances';
import { pollingLoop } from '../common/polling/utils';
import {
  fetchNonBackendTokenDetails,
  getCatalogSwapAssets,
  getTokenPriceUsdForTrade,
  isCatalogDrivenSwapEnabled,
  loadTokensCache,
  pauseTokenUpdates,
  resumeTokenUpdates,
  sendUpdateTokens,
  tokensPreload,
  updateTokens,
  updateTokensFromBackend,
} from '../common/tokens';
import { MINUTE, SEC } from '../constants';
import { getEnvironment } from '../environment';
import { storage } from '../storages';
import {
  disconnectBackendTransport,
  isBackendTransportEnabled,
  setIsBackendTransportEnabled,
  setupTransportConnection,
} from '../transport';
import { canBuildForeignUnstakeTransaction } from './foreignStakingUnstakeBuilders';
import {
  requireAgentV2Lifecycle,
  requireMfaMethods,
  requirePerpsAssets,
  requirePerpsPositions,
  requireStakingMethods,
  requireSwapMethods,
} from './optional';
import { resolveDataPreloadPromise } from './preload';

const CURRENCY_RATES_INTERVAL = { focused: MINUTE, notFocused: 5 * MINUTE };
const CURRENCY_RATES_FALLBACK_DELAY = 5 * SEC;
const LONG_BACKEND_INTERVAL = MINUTE;
const RARE_BACKEND_INTERVAL = 5 * MINUTE;
const SWAP_ASSETS_INTERVAL = { focused: 10 * MINUTE, notFocused: 10 * MINUTE };
const KNOWN_ADDRESSES_INTERVAL = { focused: 5 * MINUTE, notFocused: 5 * MINUTE };
const INCORRECT_TIME_DIFF = 30 * SEC;
const AGENT_SUPPORT_ENTRY_POINTS: ApiAgentSupportEntryPoint[] = [
  'settings', 'agentChatMenu', 'agentStarterHint', 'agentChatListHint', 'agentChatListHeadset',
];

const ACCOUNT_CONFIG_INTERVAL = { focused: 5 * MINUTE, notFocused: 10 * MINUTE };
const ACCOUNT_CONFIG_MIN_INTERVAL = 15 * SEC;
const FOREIGN_STAKING_INTERVAL = { focused: 15 * MINUTE, notFocused: 30 * MINUTE };
const MFA_INTERVAL = MINUTE;
/** The backend may set the mint-start jitter window, but never to more than this */
const MINT_START_POLL_JITTER_MAX_MS = MINUTE;
const MINT_START_POLL_MAX_ATTEMPTS = 6;
const MINT_START_RETRY_BASE_DELAY = 2 * SEC;
const MINT_START_RETRY_MAX_DELAY = MINUTE;

/** Lets the balances of the several polled wallets arrive before the details of their new tokens are requested */
const TOKEN_DETAILS_THROTTLE = 3 * SEC;

let onUpdate: OnApiUpdate;
let stopCommonBackendPolling: NoneToVoidFunction | undefined;
let activeCurrencyRatesPolling: ReturnType<typeof setupCurrencyRatesPolling> | undefined;
let stopActiveAccountPolling: NoneToVoidFunction | undefined;
/** The account whose polling was asked for last, from the moment it was asked for */
let activePollingAccountId: string | undefined;
/**
 * The newest activity timestamps of the active account, as the app passes them to an activation: those the polling was
 * set up with, moved on by the activities delivered since
 */
let activeAccountTimestamps: ApiActivityTimestamps = {};
let activeAccountConfigPolling: ReturnType<typeof setupAccountConfigPolling> | undefined;
let activeForeignStakingPolling: ReturnType<typeof setupForeignStakingPolling> | undefined;
/** The window the backend set in the last account config it sent, or the default */
let mintStartPollJitterMs = MINT_START_POLL_JITTER_MS;
/** The polls after a mint start that run now, with the account config polling they run on */
let mintStartPolling: {
  polling: ReturnType<typeof setupAccountConfigPolling> | undefined;
  promise: Promise<void>;
} | undefined;
const foreignPromotionsByAccount = new Map<string, ApiForeignStakingPromotion>();
let configUpdateGeneration = 0;
let updatePerpsPositionsPolling: NoneToVoidFunction | undefined;
let updateAddonPolling: NoneToVoidFunction | undefined;
let activeAccountPollingGeneration = 0;
const inactiveAccountPolling = createInactiveAccountsPollingManager();
const setUpdatingStatus = createUpdatingStatusManager();

export function initPolling(_onUpdate: OnApiUpdate) {
  const swapAssetsResponse: { text?: string; isStopped?: boolean; isLoading?: boolean } = {};
  const knownAddressesResponse: { text?: string; isStopped?: boolean; isLoading?: boolean } = {};

  // Every chain reports the balances of both the active and the inactive accounts through this callback, which makes it
  // the one place where the set of held tokens can be tracked without touching the chain implementations
  onUpdate = (update) => {
    if (update.type === 'updateBalances') {
      if (recordHeldTokens(update.accountId, update.balances)) {
        refreshTokenDetails();
      }
      activeForeignStakingPolling?.onBalanceUpdate(update);
      _onUpdate(applyPendingBalances(update));
      return;
    }

    noteNewestActivities(update);
    _onUpdate(update);
  };

  pauseTokenUpdates();
  void loadTokensCache();

  if (!NO_EXTRA_FEATURES) {
    requirePerpsAssets().setPerpsAssetsUpdater(onUpdate);
  }

  stopCommonBackendPolling?.();
  const currencyRatesPolling = setupCurrencyRatesPolling();
  activeCurrencyRatesPolling = currencyRatesPolling;
  let currencyRatesPreload: MaybePromise<void>;

  void Promise.allSettled([
    tryUpdateKnownAddresses(knownAddressesResponse),
    tryUpdateTokens((rates) => {
      currencyRatesPreload = currencyRatesPolling.update(rates) ?? currencyRatesPreload;
    }).then(async () => {
      // After catalog/prices so `swapPolicyVersion` can drive swap tokens without racing `/swap/assets`.
      if (!NO_EXTRA_FEATURES) await tryUpdateSwapTokens(swapAssetsResponse);
      return currencyRatesPreload;
    }),
    !NO_EXTRA_FEATURES && requireStakingMethods().tryUpdateStakingCommonData(),
  ]).then(() => resolveDataPreloadPromise());

  resetFeatureAvailability();
  updatePerpsPositionsPolling?.();
  updateAddonPolling?.();
  void tryUpdateConfig();

  stopCommonBackendPolling = setupCommonBackendPolling(
    swapAssetsResponse, knownAddressesResponse, currencyRatesPolling,
  );
}

export async function destroyPolling() {
  configUpdateGeneration += 1;
  resetFeatureAvailability();
  stopCommonBackendPolling?.();
  stopCommonBackendPolling = undefined;
  activeCurrencyRatesPolling = undefined;
  const didDeactivate = await setActivePollingAccount(undefined, {});
  if (didDeactivate) {
    forgetAllHeldTokens();
    foreignPromotionsByAccount.clear();
  }
}

function setupCommonBackendPolling(
  swapAssetsResponse: { text?: string; isStopped?: boolean; isLoading?: boolean },
  knownAddressesResponse: { text?: string; isStopped?: boolean; isLoading?: boolean },
  currencyRatesPolling: ReturnType<typeof setupCurrencyRatesPolling>,
) {
  const knownAddressesPolling = pollingLoop({
    period: KNOWN_ADDRESSES_INTERVAL,
    minDelay: LONG_BACKEND_INTERVAL,
    skipInitialPoll: true,
    poll: () => tryUpdateKnownAddresses(knownAddressesResponse, true),
  });
  const swapAssetsPolling = !NO_EXTRA_FEATURES ? pollingLoop({
    period: SWAP_ASSETS_INTERVAL,
    minDelay: LONG_BACKEND_INTERVAL,
    skipInitialPoll: true,
    poll: () => tryUpdateSwapTokens(swapAssetsResponse, true),
  }) : undefined;
  let isConfigLoading = false;
  let isStakingCommonLoading = false;
  const configPolling = pollingLoop({
    period: RARE_BACKEND_INTERVAL,
    minDelay: LONG_BACKEND_INTERVAL,
    skipInitialPoll: true,
    async poll() {
      isConfigLoading = true;
      try {
        await tryUpdateConfig();
      } finally {
        isConfigLoading = false;
      }
    },
  });
  const stakingCommonPolling = !NO_EXTRA_FEATURES ? pollingLoop({
    period: RARE_BACKEND_INTERVAL,
    minDelay: LONG_BACKEND_INTERVAL,
    skipInitialPoll: true,
    async poll() {
      isStakingCommonLoading = true;
      try {
        await requireStakingMethods().tryUpdateStakingCommonData();
      } finally {
        isStakingCommonLoading = false;
      }
    },
  }) : undefined;

  const stopFns = [
    currencyRatesPolling.stop,
    pollingLoop({
      period: LONG_BACKEND_INTERVAL,
      skipInitialPoll: true,
      async poll() {
        if (knownAddressesResponse.text === undefined && !knownAddressesResponse.isLoading) {
          knownAddressesPolling.poll();
        }
        if (swapAssetsResponse.text === undefined && !swapAssetsResponse.isLoading) {
          swapAssetsPolling?.poll();
        }
        if (!getBackendConfigCacheSync() && !isConfigLoading) {
          configPolling.poll();
        }
        if (!NO_EXTRA_FEATURES && !isStakingCommonLoading && (Object.keys(chains) as ApiChain[]).some((chain) => (
          chains[chain].staking && !getStakingCommonCacheSync(chain)
        ))) {
          stakingCommonPolling?.poll();
        }
        await Promise.all([
          tryUpdateTokens(currencyRatesPolling.update),
          canPollPerpsAssets() && tryUpdatePerpsAssets(),
        ]);
      },
    }).stop,
    configPolling.stop,
    stakingCommonPolling?.stop,
    knownAddressesPolling.stop,
    swapAssetsPolling?.stop,
  ];

  return () => {
    swapAssetsResponse.isStopped = true;
    knownAddressesResponse.isStopped = true;
    for (const stopFn of stopFns) {
      stopFn?.();
    }
  };
}

/** Only the iOS app renders the Perps catalogue. The developer Lab of other clients loads it when it opens. */
function canPollPerpsAssets() {
  return !NO_EXTRA_FEATURES && getIsFuturesAvailable() && getEnvironment()?.isIosApp === true;
}

async function loadAndUpdatePerpsAssets() {
  await requirePerpsAssets().loadPerpsAssetsCache();
  await tryUpdatePerpsAssets();
}

async function tryUpdatePerpsAssets() {
  try {
    const langCode = await storage.getItem('langCode');
    if (canPollPerpsAssets()) await requirePerpsAssets().refreshPerpsAssets(langCode);
  } catch (err) {
    logDebugError('tryUpdatePerpsAssets', err);
  }
}

async function tryUpdateTokens(updateCurrencyRates: (rates: ApiCurrencyRates | undefined) => void) {
  let hasReceivedCurrencyRates = false;
  try {
    const langCode = await storage.getItem('langCode');
    await updateTokensFromBackend(onUpdate, { langCode, shouldNarrowToHeldTokens: true }, (rates) => {
      hasReceivedCurrencyRates = true;
      updateCurrencyRates(rates);
    });
  } catch (err) {
    logDebugError('tryUpdateTokens', err);
  } finally {
    if (!hasReceivedCurrencyRates) updateCurrencyRates(undefined);
    await tokensPreload.promise;
    resumeTokenUpdates();
  }
}

/**
 * `tryUpdateTokens` runs before the first balances arrive, so the tokens discovered on the wallets afterwards would
 * wait for the next poll to get their price and type. This catches them up.
 */
const refreshTokenDetails = throttle(async () => {
  try {
    await tokensPreload.promise;
    const langCode = await storage.getItem('langCode');
    const tokenDetails = await fetchNonBackendTokenDetails({ langCode, shouldNarrowToHeldTokens: true });

    if (tokenDetails?.length) {
      await updateTokens([], () => sendUpdateTokens(onUpdate), tokenDetails, true);
    }
  } catch (err) {
    logDebugError('refreshTokenDetails', err);
  }
}, TOKEN_DETAILS_THROTTLE, false);

function setupCurrencyRatesPolling() {
  let polling: ReturnType<typeof pollingLoop> | undefined;
  let fallbackPreload: Promise<void> | undefined;
  let lastRates: ApiCurrencyRates | undefined;
  let hasPriceRates = false;
  let isStopped = false;
  let generation = 0;
  const fallbackTimeout = setTimeout(() => update(undefined), CURRENCY_RATES_FALLBACK_DELAY);

  function sendRates(rates: ApiCurrencyRates) {
    if (areDeepEqual(rates, lastRates)) return;
    onUpdate({ type: 'updateCurrencyRates', rates });
    lastRates = rates;
  }

  async function tryUpdateCurrencyRates() {
    const requestGeneration = generation;
    try {
      const currencyRates = await callBackendGet<{ rates: ApiCurrencyRates }>('/currency-rates');
      if (!isStopped && requestGeneration === generation && !hasPriceRates && currencyRates?.rates) {
        sendRates(currencyRates.rates);
      }
    } catch (err) {
      logDebugError('tryUpdateCurrencyRates', err);
    }
  }

  function update(rates: ApiCurrencyRates | undefined) {
    if (isStopped) return undefined;
    clearTimeout(fallbackTimeout);
    hasPriceRates = rates !== undefined;
    if (rates) {
      generation += 1;
      polling?.stop();
      polling = undefined;
      sendRates(rates);
    } else if (!polling) {
      const initialUpdate = tryUpdateCurrencyRates();
      fallbackPreload = initialUpdate;
      polling = pollingLoop({
        period: CURRENCY_RATES_INTERVAL,
        prepare: () => initialUpdate,
        skipInitialPoll: true,
        poll: tryUpdateCurrencyRates,
      });
    }
    return rates ? undefined : fallbackPreload;
  }

  return {
    update,
    resetLastRates() {
      lastRates = undefined;
      if (!isStopped && !hasPriceRates && polling) {
        void tryUpdateCurrencyRates();
      }
    },
    stop() {
      isStopped = true;
      clearTimeout(fallbackTimeout);
      polling?.stop();
    },
  };
}

export function resetLastCurrencyRates() {
  activeCurrencyRatesPolling?.resetLastRates();
}

export function updateCurrencyRates(rates: ApiCurrencyRates | undefined) {
  return activeCurrencyRatesPolling?.update(rates);
}

async function tryUpdateSwapTokens(
  lastResponse: { text?: string; isStopped?: boolean; isLoading?: boolean },
  shouldSkipUnchanged = false,
) {
  if (lastResponse.isLoading) return;
  lastResponse.isLoading = true;
  try {
    if (isCatalogDrivenSwapEnabled()) {
      await tokensPreload.promise;
      if (lastResponse.isStopped) return;

      const tokens = getCatalogSwapAssets();

      if (!tokens) return;

      onUpdate({ type: 'updateSwapTokens', tokens });
      lastResponse.text = 'catalog';
      return;
    }

    const text = await requireSwapMethods().swapGetAssetsText();
    if (lastResponse.isStopped || (shouldSkipUnchanged && text === lastResponse.text)) return;

    const assets: ApiSwapAsset[] = JSON.parse(text);

    await tokensPreload.promise;
    if (lastResponse.isStopped) return;

    // FIXME: TON renaming
    const tokens = assets.reduce((acc: Record<string, ApiSwapAsset>, asset) => {
      acc[asset.tokenId] = {
        // Fix legacy variable names
        ...omit(asset as any, ['blockchain']) as ApiSwapAsset,
        chain: 'blockchain' in asset ? asset.blockchain as string : asset.chain,
        priceUsdForTrade: getTokenPriceUsdForTrade(asset.tokenId, asset.priceUsd),
        tokenAddress: 'contract' in asset && asset.contract !== 'TON'
          ? asset.contract as string
          : asset.tokenAddress,
      };
      return acc;
    }, {});

    onUpdate({
      type: 'updateSwapTokens',
      tokens,
    });
    lastResponse.text = text;
  } catch (err) {
    logDebugError('tryUpdateSwapTokens', err);
  } finally {
    lastResponse.isLoading = false;
  }
}

export async function tryUpdateConfig() {
  const generation = ++configUpdateGeneration;
  try {
    const rawConfig = await callBackendGet<ApiBackendConfig>('/utils/get-config');
    if (generation !== configUpdateGeneration) return;

    const config = {
      ...rawConfig,
      agentProtocolVersion: parseAgentProtocolVersion(rawConfig.agentProtocolVersion),
    };
    const wasFuturesEnabled = getIsFuturesAvailable();
    const wasAddonEnabled = getIsAddonAvailable();
    setBackendConfigCache(config);

    const {
      isLimited,
      isSwapAndOnRampLimited,
      isCopyStorageEnabled = false,
      supportAccountsCount = 1,
      now: serverUtc,
      country: countryCode,
      swapVersion,
      seasonalTheme,
      isUpdateRequired: isAppUpdateRequired,
      knowledgeBaseVersion,
      agentProtocolVersion,
      preferredAgent,
      isAgentSupportEnabled,
      allowedOnOffRampCurrencies,
      restrictedFeatures,
      perpsRegionAccess,
      isTransportEnabled,
    } = config;

    const isFuturesEnabled = getIsFuturesAvailable();
    if (wasFuturesEnabled !== isFuturesEnabled) {
      updatePerpsPositionsPolling?.();
      if (canPollPerpsAssets()) void loadAndUpdatePerpsAssets();
    }
    const isAddonEnabled = getIsAddonAvailable();
    if (wasAddonEnabled !== isAddonEnabled) updateAddonPolling?.();

    const updateConfig: ApiUpdateConfig = {
      type: 'updateConfig',
      isFuturesEnabled,
      perpsRegionAccess,
      isAddonEnabled,
      isLimited,
      isSwapAndOnRampLimited,
      isCopyStorageEnabled,
      supportAccountsCount,
      countryCode,
      isAppUpdateRequired,
      swapVersion,
      seasonalTheme,
      knowledgeBaseVersion,
      agentProtocolVersion,
      preferredAgent,
      isAgentSupportEnabled,
      agentSupportEntryPoints: resolveAgentSupportEntryPoints(config),
      allowedOnOffRampCurrencies,
      restrictedFeatures,
      // A backend that predates the transport sends no field, and its clients read the chains
      isTransportEnabled: isTransportEnabled === true,
      ...getApiAddon()?.getConfigFields?.(isAddonEnabled),
    };

    if (!NO_EXTRA_FEATURES) {
      const lifecycle = requireAgentV2Lifecycle();
      const reconciliation = lifecycle.reconcileAgentV2ProtocolVersion(agentProtocolVersion);
      updateConfig.agentProtocolVersion = lifecycle.resolveAgentV2ProtocolVersionForRouting(agentProtocolVersion);
      void reconciliation.then(() => {
        if (generation !== configUpdateGeneration) return;

        const reconciledVersion = lifecycle.resolveAgentV2ProtocolVersionForRouting(agentProtocolVersion);
        if (reconciledVersion === updateConfig.agentProtocolVersion) return;
        onUpdate({
          ...updateConfig,
          agentProtocolVersion: reconciledVersion,
        });
      }).catch((err) => logDebugError('reconcileAgentV2ProtocolVersion', err));
    }

    onUpdate(updateConfig);

    const localUtc = (new Date()).getTime();
    if (Math.abs(serverUtc - localUtc) > INCORRECT_TIME_DIFF) {
      onUpdate({
        type: 'incorrectTime',
      });
    }
  } catch (err) {
    logDebugError('tryUpdateConfig', err);
  }
}

/** Call it every time the active account changes */

/**
 * The entry points the backend lists, of those the app knows. A backend that predates the list opens in-app support at
 * all of them or none, as `isAgentSupportEnabled` says.
 */
function resolveAgentSupportEntryPoints({ agentSupportEntryPoints, isAgentSupportEnabled }: ApiBackendConfig) {
  if (!Array.isArray(agentSupportEntryPoints)) return isAgentSupportEnabled ? AGENT_SUPPORT_ENTRY_POINTS : [];
  return AGENT_SUPPORT_ENTRY_POINTS.filter((entryPoint) => agentSupportEntryPoints.includes(entryPoint));
}

export async function setActivePollingAccount(
  accountId: string | undefined,
  newestActivityTimestamps: ApiActivityTimestamps,
  shouldResetBalances?: boolean,
) {
  const generation = ++activeAccountPollingGeneration;
  stopActivePolling();
  activePollingAccountId = accountId;

  if (!accountId) {
    await inactiveAccountPolling?.setActiveAccount(undefined);
    return generation === activeAccountPollingGeneration;
  }

  const account = await fetchStoredAccount(accountId);
  if (generation !== activeAccountPollingGeneration) return false;
  setupActivePolling(accountId, account, newestActivityTimestamps, shouldResetBalances);
  await inactiveAccountPolling?.setActiveAccount(accountId);
  return generation === activeAccountPollingGeneration;
}

export async function resumeCurrentAccountPollingAfterWorkerStart() {
  const generation = ++activeAccountPollingGeneration;
  stopActivePolling();

  const accountId = await getCurrentAccountId();
  if (generation !== activeAccountPollingGeneration) return false;
  if (!accountId) return undefined;

  const account = await fetchMaybeStoredAccount(accountId);
  if (generation !== activeAccountPollingGeneration) return false;
  if (!account) return undefined;

  activePollingAccountId = accountId;
  setupActivePolling(accountId, account, {});
  await inactiveAccountPolling?.setActiveAccount(accountId);
  return generation === activeAccountPollingGeneration;
}

/**
 * Switches the account data between the backend transport and the direct requests of the wallet. The app decides, from
 * the backend config (`updateConfig`) and its developer settings; the SDK does not follow the config by itself.
 * The polling of every account is set up for one source, so all of it starts over.
 */
export async function setIsTransportEnabled(isEnabled: boolean) {
  if (isEnabled === isBackendTransportEnabled()) return;

  setIsBackendTransportEnabled(isEnabled);

  const accountId = activePollingAccountId;
  const newestActivityTimestamps = activeAccountTimestamps;
  try {
    // An account activated in the meantime is set up for the new source already, and takes over
    if (accountId && await setActivePollingAccount(undefined, {})) {
      // As from an activation, the chains send what is newer as new activities, which the app reconciles with the
      // pending and local ones it holds
      await setActivePollingAccount(accountId, newestActivityTimestamps);
    }
  } catch (err) {
    // `init` awaits this call, and must not fail with it
    logDebugError('setIsTransportEnabled', err);
  }

  // Read anew: a later call may have turned the transport back on while the polling was restarting
  if (!isBackendTransportEnabled()) disconnectBackendTransport();

  // The tokens with their prices and the common staking data come over the transport while it is on, and from the
  // backend otherwise: a read of the source the switch closed failed with it, and the next poll comes a minute later
  if (activeCurrencyRatesPolling) void tryUpdateTokens(activeCurrencyRatesPolling.update);
  if (!NO_EXTRA_FEATURES) void requireStakingMethods().tryUpdateStakingCommonData();
}

function stopActivePolling() {
  activePollingAccountId = undefined;
  stopActiveAccountPolling?.();
  stopActiveAccountPolling = undefined;
  activeAccountConfigPolling = undefined;
  activeForeignStakingPolling = undefined;
  // The window was set for the account whose polling stops: the next one starts from the default until its config comes
  mintStartPollJitterMs = MINT_START_POLL_JITTER_MS;
}

function setupActivePolling(
  accountId: string,
  account: ApiAccountAny,
  newestActivityTimestamps: ApiActivityTimestamps,
  shouldResetBalances?: boolean,
) {
  activeAccountTimestamps = { ...newestActivityTimestamps };
  const accountChains = getOrderedAccountChains(account.byChain);
  let isStopped = false;
  let serverInfoBanners: ApiInfoBannerPromotion[] = [];
  let foreignPromotion = foreignPromotionsByAccount.get(accountId);
  let lastBanners: Omit<ApiUpdateAccountBanners, 'type' | 'accountId'> | undefined;
  // Wait for both sources, since a partial set drops banners already shown
  let isServerInfoBannersKnown = false;
  let isForeignPromotionKnown = Boolean(foreignPromotion)
    || !accountChains.some((chain) => getChainConfig(chain).foreignStakingTokenAddresses?.length);

  function updateBanners() {
    if (isStopped || !isServerInfoBannersKnown || !isForeignPromotionKnown) return;
    const homeBanners = [
      ...(foreignPromotion ? [buildForeignStakingHomeBanner(foreignPromotion)] : []),
      ...serverInfoBanners,
    ].filter((promotion, index, all) => all.findIndex(({ id }) => id === promotion.id) === index);
    const banners = {
      homeBanners,
      stakingBanners: foreignPromotion ? [foreignPromotion] : [],
    };
    if (areDeepEqual(banners, lastBanners)) return;
    lastBanners = banners;
    onUpdate({ type: 'updateAccountBanners', accountId, ...banners });
  }

  // These accounts have no NFT polling to finish the initial loading state.
  if (!accountChains.some((chain) => getChainConfig(chain).isNftSupported)) {
    for (const chain of accountChains) {
      onUpdate({
        type: 'updateNfts',
        accountId,
        chain,
        nfts: [],
      });
    }
  }

  activeAccountConfigPolling = canPollAccountConfig(account)
    ? setupAccountConfigPolling(accountId, account, (infoBanners) => {
      if (!infoBanners) return;
      isServerInfoBannersKnown = true;
      serverInfoBanners = infoBanners;
      updateBanners();
    })
    : undefined;
  activeForeignStakingPolling = !NO_EXTRA_FEATURES
    ? setupForeignStakingPolling(accountId, account, (promotion) => {
      if (isStopped) return;
      isForeignPromotionKnown = true;
      foreignPromotion = promotion;
      if (promotion) foreignPromotionsByAccount.set(accountId, promotion);
      else foreignPromotionsByAccount.delete(accountId);
      updateBanners();
    })
    : undefined;
  isServerInfoBannersKnown ||= !activeAccountConfigPolling;
  isForeignPromotionKnown ||= !activeForeignStakingPolling;

  let stopPerpsPositions: NoneToVoidFunction | undefined;
  updatePerpsPositionsPolling = () => {
    stopPerpsPositions?.();
    stopPerpsPositions = !NO_EXTRA_FEATURES && getIsFuturesAvailable()
      ? requirePerpsPositions().setupPerpsPositionsPolling(accountId, account)?.stop : undefined;
  };
  updatePerpsPositionsPolling();

  let stopAddonPolling: NoneToVoidFunction | undefined;
  updateAddonPolling = () => {
    stopAddonPolling?.();
    stopAddonPolling = getIsAddonAvailable()
      ? getApiAddon()?.setupAccountPolling?.(accountId, account, onUpdate)?.stop : undefined;
  };
  updateAddonPolling();

  const stopPollingFns = [
    activeAccountConfigPolling?.stop,
    activeForeignStakingPolling?.stop,
    !NO_EXTRA_FEATURES && account.type !== 'view' && doesAccountHaveChain(account, 'ton')
      ? setupMfaPolling(accountId).stop : undefined,
    isBackendTransportEnabled()
      ? setupTransportConnection(
        accountId,
        account,
        onUpdate,
        getTransportChainSubscriptions(accountId, account),
        setUpdatingStatus.bind(undefined, accountId, 'transport'),
      )
      : undefined,

    ...(Object.keys(chains) as (keyof typeof chains)[]).map((chain) => {
      if (doesAccountHaveChain(account, chain)) {
        return chains[chain].setupActivePolling(
          accountId,
          account,
          onUpdate,
          setUpdatingStatus.bind(undefined, accountId, chain),
          pickChainTimestamps(newestActivityTimestamps, chain),
          shouldResetBalances,
        );
      }
    }),
  ];

  stopActiveAccountPolling = () => {
    updatePerpsPositionsPolling = undefined;
    updateAddonPolling = undefined;
    stopPerpsPositions?.();
    stopAddonPolling?.();
    isStopped = true;
    for (const stopFn of stopPollingFns) {
      stopFn?.();
    }
  };
}

/** What the chains of the account ask to send with its transport subscription while the user has it open */
function getTransportChainSubscriptions(accountId: string, account: ApiAccountAny) {
  const subscriptions: Record<string, unknown> = {};

  for (const chain of Object.keys(chains) as (keyof typeof chains)[]) {
    if (!doesAccountHaveChain(account, chain)) continue;

    const subscription = chains[chain].getTransportSubscription?.(accountId, account as never);
    if (subscription) subscriptions[chain] = subscription;
  }

  return subscriptions as NonNullable<TransportAccountSubscription['chains']>;
}

/** Call it every time a new account is created */
export function addPollingAccount(accountId: string, account: ApiAccountAny) {
  void inactiveAccountPolling?.addAccount(accountId, account);
}

/** Call it every time an account is removed (except for cases in the other remove...account functions) */
export async function removePollingAccount(accountId: string) {
  await inactiveAccountPolling.removeAccount(accountId);
  clearPendingBalances(accountId);
  foreignPromotionsByAccount.delete(accountId);
  forgetHeldTokens(accountId);
}

/** Call it every time all accounts of a network are removed */
export async function removeNetworkPollingAccounts(network: ApiNetwork) {
  await inactiveAccountPolling.removeNetworkAccounts(network);
  clearNetworkPendingBalances(network);
  for (const accountId of foreignPromotionsByAccount.keys()) {
    if (parseAccountId(accountId).network === network) foreignPromotionsByAccount.delete(accountId);
  }
  forgetNetworkHeldTokens(network);
}

/** Call it every time all accounts are removed */
export async function removeAllPollingAccounts() {
  await inactiveAccountPolling.removeAllAccounts();
  clearAllPendingBalances();
  foreignPromotionsByAccount.clear();
  forgetAllHeldTokens();
}

/**
 * The endpoint answers a `view` account with an empty config, and keys every other type by its TON
 * address. An account of another type that carries no TON address therefore has nothing to ask for,
 * and asking anyway is a request the backend can only reject.
 */
function canPollAccountConfig(account: ApiAccountAny) {
  return account.type === 'view' || doesAccountHaveChain(account, 'ton');
}

/**
 * Polls the active account config right away. The loop never polls in parallel, so a poll already in flight finishes
 * first and can't overwrite this result. Does nothing if the active account has no config polling.
 */
export function pollAccountConfig() {
  return activeAccountConfigPolling?.poll();
}

export async function refreshMintCards(accountId: string, isGasless = false) {
  const polling = activeAccountConfigPolling;
  if (!polling || accountId !== activePollingAccountId) return undefined;

  const config = await Promise.race([polling.pollForResult(), polling.stopped]);
  if (!config || polling !== activeAccountConfigPolling) return undefined;
  if (isGasless && config.isMintGaslessEnabled !== true) return undefined;
  return config.cardsInfo;
}

/**
 * Polls the active account config, as `pollAccountConfig` does, after a random delay of up to the window the backend
 * sets in the account config (`MINT_START_POLL_JITTER_MS` if it sets none). The clients whose mint countdown ends at
 * the same instant thus don't all ask at once. While the poll fails or the sale still looks closed, it polls again
 * with a growing delay, a few times at most; the scheduled poll goes on after that. A call while these polls run for
 * the active account joins them. They stop when the active account changes or its polling stops.
 */
export function pollAccountConfigAtMintStart() {
  // Polls for an account that is no longer active end without polling again, so a call for the new one starts anew
  if (mintStartPolling && mintStartPolling.polling === activeAccountConfigPolling) return mintStartPolling.promise;

  const run = {
    polling: activeAccountConfigPolling,
    promise: pollAccountConfigUntilMintStart(activeAccountConfigPolling).finally(() => {
      if (mintStartPolling === run) mintStartPolling = undefined;
    }),
  };
  mintStartPolling = run;
  return run.promise;
}

async function pollAccountConfigUntilMintStart(polling: ReturnType<typeof setupAccountConfigPolling> | undefined) {
  if (!polling) return;

  // Ends early when the polling stops, so the stopped polls don't wait out their delays
  const pauseUnlessStopped = (ms: number) => Promise.race([pause(ms), polling.stopped]);

  await pauseUnlessStopped(Math.random() * mintStartPollJitterMs);

  for (let attempt = 1; polling === activeAccountConfigPolling; attempt++) {
    const accountConfig = await polling.pollForResult();
    if (accountConfig && !isAnyMintCountdownAtZero(accountConfig.cardsInfo, Date.now())) return;
    if (attempt >= MINT_START_POLL_MAX_ATTEMPTS) return;

    // A random factor of 0.5 to 1.5 keeps the retries of the clients that failed together apart, and a random part of
    // the jitter window spreads them as widely as the first polls, which a failure of the backend at the start hits
    const backoff = Math.min(MINT_START_RETRY_BASE_DELAY * 2 ** (attempt - 1), MINT_START_RETRY_MAX_DELAY);
    await pauseUnlessStopped(backoff * (0.5 + Math.random()) + Math.random() * mintStartPollJitterMs);
  }
}

/**
 * Whether a tier of the config still shows a countdown that has reached zero, so the sale looks closed to the user.
 * The apps show a countdown for a tier with nothing left to mint and a valid `startsAt` (see `getMintStartsAt`): a tier
 * with cards left is on sale, and a sold-out tier without `startsAt` or with a later one has no start to wait for here.
 * The backend sends `startsAt` only until the start, so a tier at zero is one whose start has come but which the
 * backend has not opened yet: any such tier, not only the one whose start the caller saw, is worth polling again for.
 */
function isAnyMintCountdownAtZero(cardsInfo: ApiCardsInfo | undefined, now: number) {
  if (!cardsInfo || typeof cardsInfo !== 'object') return false;

  return Object.values(cardsInfo).some((cardInfo: ApiCardInfo | undefined) => {
    if (!cardInfo || typeof cardInfo !== 'object') return false;

    const { notMinted, startsAt } = cardInfo;
    if (notMinted !== 0 || typeof startsAt !== 'string') return false;

    const startsAtTime = Date.parse(startsAt);
    return !Number.isNaN(startsAtTime) && startsAtTime <= now;
  });
}

/** The window the backend sets, if it is a whole number of milliseconds within the allowed range */
function parseMintStartPollJitterMs(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MINT_START_POLL_JITTER_MAX_MS
    ? value
    : MINT_START_POLL_JITTER_MS;
}

function parseAccountConfigPeriod(value: unknown) {
  return typeof value === 'number' && Number.isInteger(value)
    && value >= ACCOUNT_CONFIG_MIN_INTERVAL && value <= ACCOUNT_CONFIG_INTERVAL.focused
    ? { ...ACCOUNT_CONFIG_INTERVAL, focused: value }
    : ACCOUNT_CONFIG_INTERVAL;
}

export function pollForeignStakingPromotion() {
  return activeForeignStakingPolling?.poll();
}

async function fetchForeignStakingPromotion(accountId: string): Promise<ApiForeignStakingPromotion | undefined> {
  const commonByChain = new Map<ApiChain, Awaited<ReturnType<typeof getStakingCommonCache>>>();
  const foreignStaking = await requireStakingMethods().fetchStakingForeign(accountId);
  for (const entry of foreignStaking) {
    for (const provider of entry.providers) {
      if (!canBuildForeignUnstakeTransaction(entry, provider) || !Number.isFinite(provider.apy)) continue;
      let common = commonByChain.get(entry.chain);
      if (!common) {
        common = await getStakingCommonCache(entry.chain);
        commonByChain.set(entry.chain, common);
      }
      if (provider.apy >= common.liquid.apy) continue;

      const nativeToken = getNativeToken(entry.chain);
      const amount = formatNumber(toDecimal(provider.amountNative, nativeToken.decimals));
      return {
        id: `foreign-staking:${entry.chain}:${provider.name}`,
        kind: 'foreignStaking',
        foreignStaking: {
          chain: entry.chain,
          providerName: provider.name,
          amount,
          symbol: nativeToken.symbol,
          apy: provider.apy,
          stakingApy: common.liquid.apy,
        },
        infoBanner: {
          title: '🔒 %amount% %symbol% staked elsewhere',
          textValues: { '%amount%': amount, '%symbol%': nativeToken.symbol },
          description: 'Unlock your %symbol% to access higher-yield staking.',
          actionButton: {
            title: 'Unstake',
            onClickAction: 'unstakeForeign',
            chain: entry.chain,
            providerName: provider.name,
          },
        },
        linkedBannerId: `foreign-staking:${entry.chain}`,
      };
    }
  }

  return undefined;
}

function buildForeignStakingHomeBanner(promotion: ApiForeignStakingPromotion): ApiInfoBannerPromotion {
  return {
    id: promotion.linkedBannerId,
    kind: 'infoBanner',
    infoBanner: {
      title: '💎 Higher-yield staking available',
      textValues: { '%symbol%': promotion.foreignStaking.symbol },
      description: 'Tap to restake your %symbol% with higher returns.',
      actionButton: { title: 'Restake Now', onClickAction: 'openEarn' },
    },
  };
}

function setupForeignStakingPolling(
  accountId: string,
  account: ApiAccountAny,
  onStakingBanner: (promotion: ApiForeignStakingPromotion | undefined) => void,
) {
  if (account.type === 'view' || parseAccountId(accountId).network !== 'mainnet') {
    return undefined;
  }

  const lastBalanceByChain = new Map<ApiChain, bigint>();
  const polling = pollingLoop({
    period: FOREIGN_STAKING_INTERVAL,
    async poll() {
      if (!hasForeignStakingBalance()) return;

      try {
        const promotion = await fetchForeignStakingPromotion(accountId);
        if (hasForeignStakingBalance()) onStakingBanner(promotion);
      } catch (err) {
        logDebugError('setupForeignStakingPolling', err);
      }
    },
  });

  function hasForeignStakingBalance() {
    return [...lastBalanceByChain.values()].some((balance) => balance > 0n);
  }

  return {
    ...polling,
    onBalanceUpdate(update: ApiUpdateBalances) {
      if (update.accountId !== accountId) return;

      const { foreignStakingTokenAddresses } = getChainConfig(update.chain);
      if (!foreignStakingTokenAddresses?.length) return;

      const balance = foreignStakingTokenAddresses.reduce((sum, address) => (
        sum + (update.balances[buildTokenId(update.chain, address)] ?? 0n)
      ), 0n);
      const lastBalance = lastBalanceByChain.get(update.chain);
      if (balance === lastBalance) return;
      lastBalanceByChain.set(update.chain, balance);
      if (!hasForeignStakingBalance()) onStakingBanner(undefined);
      else pollForeignStakingPromotion();
    },
  };
}

function buildAccountConfigBody(account: ApiAccountAny) {
  const byChain: Record<string, { address: string }> = {};
  for (const [chain, wallet] of Object.entries(account.byChain)) {
    if (wallet) byChain[chain] = { address: wallet.address };
  }

  return { type: account.type, byChain };
}

function canReturnTestCards(accountId: string, account: ApiAccountAny, config: ApiAccountConfig['testCardReturns']) {
  return config && account.type !== 'view' && parseAccountId(accountId).network === 'mainnet'
    && typeof config.ownerAddress === 'string' && /^UQ[\w-]{46}$/.test(config.ownerAddress)
    && config.ownerAddress === account.byChain.ton?.address
    && Number.isSafeInteger(config.expiresAt) && config.expiresAt > Date.now()
    && Array.isArray(config.nftAddresses) && config.nftAddresses.length > 0
    && config.nftAddresses.every((address) => typeof address === 'string' && /^EQ[\w-]{46}$/.test(address));
}

function setupAccountConfigPolling(
  accountId: string,
  account: ApiAccountAny,
  onInfoBanners: (infoBanners: ApiInfoBannerPromotion[] | undefined) => void,
) {
  type AccountConfig = ApiUpdateAccountConfig['accountConfig'];

  let lastResult: AccountConfig | undefined;
  let isStopped = false;
  let period = ACCOUNT_CONFIG_INTERVAL;
  let resultListeners: ((accountConfig: AccountConfig | undefined) => void)[] = [];
  const stopped = new Deferred<void>();

  // Built field by field: the stored record also carries secrets (the legacy encrypted mnemonic, `authToken`),
  // and the endpoint reads only the account type and the chain addresses.
  const accountConfigBody = {
    ...buildAccountConfigBody(account),
    supportsGramCardMint: supportsGramCardMint(parseAccountId(accountId).network),
  };

  function shouldRefreshMint() {
    return Boolean(lastResult?.cardMintWave
      || (lastResult?.cardsInfo && period.focused < ACCOUNT_CONFIG_INTERVAL.focused));
  }

  function clearTestCardReturns() {
    if (!lastResult?.testCardReturns) return;
    lastResult = omit(lastResult, ['testCardReturns']);
    onUpdate({ type: 'updateAccountConfig', accountId, accountConfig: lastResult });
  }

  function notifyResultListeners(listeners: typeof resultListeners, accountConfig: AccountConfig | undefined) {
    for (const listener of listeners) listener(accountConfig);
  }

  const polling = pollingLoop({
    period: () => period,
    async poll() {
      // Only the listeners that came before this poll started get its result: a poll in flight may carry older data
      const listeners = resultListeners;
      resultListeners = [];
      let result: AccountConfig | undefined;

      try {
        const langCode = await storage.getItem('langCode');
        const response = await callBackendPost<ApiAccountConfig>('/account-config', {
          ...accountConfigBody,
          supportsHomeBanners: !IS_GRAM_WALLET,
          langCode,
        });
        const {
          infoBanners,
          mintStartPollJitterMs: newMintStartPollJitterMs,
          accountConfigPollIntervalMs,
          ...accountConfig
        } = response;
        if (isStopped) {
          notifyResultListeners(listeners, undefined);
          return;
        }

        if (!canReturnTestCards(accountId, account, accountConfig.testCardReturns)) {
          delete accountConfig.testCardReturns;
        }
        const { cardMintWave, cardsInfo } = accountConfig;
        if (cardsInfo && cardMintWave && cardMintWave.current < cardMintWave.total) {
          accountConfig.cardsInfo = mapValues(cardsInfo, (tier) => (
            tier?.notMinted === 0 && !tier.startsAt ? { ...tier, isAwaitingWave: true } : tier
          )) as ApiCardsInfo;
        }
        mintStartPollJitterMs = parseMintStartPollJitterMs(newMintStartPollJitterMs);
        period = parseAccountConfigPeriod(accountConfigPollIntervalMs);
        const environment = getEnvironment();
        const canOpenStore = IS_AIR_APP && Boolean(environment?.isIosApp || environment?.isAndroidApp);
        const canOpenMint = account.type !== 'view' && hasMintCardTiers(cardsInfo);
        const serverInfoBanners = Array.isArray(infoBanners)
          ? infoBanners.filter((banner) => isSupportedHomeBanner(banner, canOpenStore, canOpenMint))
          : [];

        if (!areDeepEqual(accountConfig, lastResult)) {
          lastResult = accountConfig;
          onUpdate({
            type: 'updateAccountConfig',
            accountId,
            accountConfig,
          });
        }
        onInfoBanners(serverInfoBanners);
        result = accountConfig;
      } catch (err) {
        logDebugError('setupBackendAccountPolling', err);
        if (!isStopped) clearTestCardReturns();
        onInfoBanners(undefined);
        // A transient failure must not hide a mint price change for the default five minutes.
        if (!shouldRefreshMint()) period = ACCOUNT_CONFIG_INTERVAL;
      }

      notifyResultListeners(listeners, result);
    },
  });

  const unsubscribeResume = onAppResume(() => {
    if (shouldRefreshMint()) polling.poll();
  });

  return {
    ...polling,
    /** Resolves when the polling stops */
    stopped: stopped.promise,
    /**
     * Polls as `poll` does: right away, or after the poll in flight. Resolves with the config of the first poll that
     * starts after this call, or with `undefined` if that poll fails or the polling stops first.
     */
    pollForResult() {
      return new Promise<AccountConfig | undefined>((resolve) => {
        resultListeners.push(resolve);
        void stopped.promise.then(() => resolve(undefined));
        polling.poll();
      });
    },
    stop() {
      isStopped = true;
      unsubscribeResume();
      polling.stop();
      resultListeners = [];
      stopped.resolve();
      clearTestCardReturns();
    },
  };
}

function setupMfaPolling(accountId: string) {
  let reportedMfa: ApiMfa | false | undefined;

  return pollingLoop({
    period: MFA_INTERVAL,
    async poll() {
      try {
        reportedMfa = await requireMfaMethods().refreshMfaStateAndNotify(accountId, reportedMfa);
      } catch (err) {
        logDebugError('setupMfaPolling', err);
      }
    },
  });
}

/**
 * Returns a stateful function that receives updating statuses from multiple chains and the backend transport, and
 * merges them together into a single set of consistent 'updatingStatus' events for the UI.
 */
function createUpdatingStatusManager() {
  const updatingStatuses = new Map<string, OrGate<ApiChain | 'transport'>>();

  return (
    accountId: string,
    source: ApiChain | 'transport',
    kind: ApiUpdatingStatus['kind'],
    isUpdating: boolean,
  ) => {
    const key = `${accountId} ${kind}`;
    let sourcesBeingUpdated = updatingStatuses.get(key);
    if (!sourcesBeingUpdated) {
      sourcesBeingUpdated = new OrGate<ApiChain | 'transport'>((isUpdating) => {
        onUpdate({ type: 'updatingStatus', kind, accountId, isUpdating });
      });
      updatingStatuses.set(key, sourcesBeingUpdated);
    }

    sourcesBeingUpdated.toggle(source, isUpdating);
  };
}

/**
 * Manages polling for the inactive accounts.
 * The goal is polling the accounts from the network of the current active account, but not the active account itself.
 *
 * @todo: Deduplicate polling the same addresses, if multiple accounts have it
 */
function createInactiveAccountsPollingManager() {
  const mutations = createTaskQueue(1);
  const stopByAccount: Record<string, NoneToVoidFunction> = {};
  let activeAccountId: string | undefined;

  async function setActiveAccount(accountId: string | undefined) {
    if (accountId === activeAccountId) {
      return;
    }

    if (accountId === undefined) {
      stopAllPollings();
      return;
    }

    if (!activeAccountId || parseAccountId(accountId).network !== parseAccountId(activeAccountId).network) {
      await switchNetwork(accountId);
      return;
    }

    const previousActiveAccountId = activeAccountId;
    activeAccountId = accountId;

    // Stop polling the now active account
    stopByAccount[activeAccountId]?.();
    delete stopByAccount[activeAccountId];

    // Start polling the previous active account
    const previousActiveAccount = await fetchMaybeStoredAccount(previousActiveAccountId);
    if (previousActiveAccount) { // The previously active account may get removed at this moment
      startAccountPolling(previousActiveAccountId, previousActiveAccount);
    }
  }

  function addAccount(accountId: string, account: ApiAccountAny) {
    const isActiveAccount = accountId === activeAccountId;
    const isCurrentNetwork = activeAccountId
      && parseAccountId(accountId).network === parseAccountId(activeAccountId).network;

    if (!isActiveAccount && isCurrentNetwork) {
      startAccountPolling(accountId, account);
    }
  }

  function removeAccount(accountId: string) {
    stopByAccount[accountId]?.();
    delete stopByAccount[accountId];
  }

  function removeNetworkAccounts(network: ApiNetwork) {
    if (activeAccountId && parseAccountId(activeAccountId).network === network) {
      // Inactive account polling must poll only the network of the active account, so removing the network means removing all account
      stopAllPollings();
    }
  }

  function removeAllAccounts() {
    stopAllPollings();
  }

  async function switchNetwork(newActiveAccountId: string) {
    stopAllPollings();
    activeAccountId = newActiveAccountId;
    const { network } = parseAccountId(activeAccountId);
    // The other network is no longer polled, so its held tokens would linger in the details payload forever
    forgetOtherNetworksHeldTokens(network);
    const accounts = await fetchStoredAccounts();
    const otherAccountIds = Object.keys(accounts).filter((accountId) => (
      accountId !== activeAccountId
      && parseAccountId(accountId).network === network
    ));
    otherAccountIds.map((accountId) => startAccountPolling(accountId, accounts[accountId]));
  }

  function startAccountPolling(accountId: string, account: ApiAccountAny) {
    if (stopByAccount[accountId]) return;

    const stopFns = [
      !NO_EXTRA_FEATURES && account.type !== 'view' && doesAccountHaveChain(account, 'ton')
        ? setupMfaPolling(accountId).stop : undefined,
      isBackendTransportEnabled()
        ? setupTransportConnection(accountId, account, onUpdate)
        : undefined,
      ...(Object.keys(chains) as (keyof typeof chains)[]).map((chain) => {
        if (doesAccountHaveChain(account, chain)) {
          return chains[chain].setupInactivePolling(accountId, account, onUpdate);
        }
      }),
    ];

    stopByAccount[accountId] = () => {
      for (const stopChain of stopFns) {
        stopChain?.();
      }
    };
  }

  function stopAllPollings() {
    for (const [accountId, stopAccountPolling] of Object.entries(stopByAccount)) {
      stopAccountPolling();
      delete stopByAccount[accountId];
    }
    activeAccountId = undefined;
  }

  return {
    setActiveAccount: mutations.wrap(setActiveAccount),
    addAccount: mutations.wrap(addAccount),
    removeAccount: mutations.wrap(removeAccount),
    removeNetworkAccounts: mutations.wrap(removeNetworkAccounts),
    removeAllAccounts: mutations.wrap(removeAllAccounts),
  };
}

/** Moves the newest activity timestamps of the active account on, by the rule the app keeps its own by */
function noteNewestActivities(update: ApiUpdate) {
  let activities: readonly ApiActivity[];
  switch (update.type) {
    case 'newActivities':
    case 'initialAccountActivities':
      activities = update.activities;
      break;
    case 'initialActivities':
      activities = [...update.mainActivities, ...Object.values(update.byTokenId).flat()];
      break;
    default:
      return;
  }
  if (update.accountId !== activePollingAccountId) return;

  for (const activity of activities) {
    if (!getIsActivitySuitableForFetchingTimestamp(activity)) continue;

    for (const tokenId of getActivityTokenIds(activity)) {
      if (activity.timestamp > (activeAccountTimestamps[tokenId] ?? 0)) {
        activeAccountTimestamps[tokenId] = activity.timestamp;
      }
    }
  }
}

function pickChainTimestamps(byTokenId: ApiActivityTimestamps, chain: ApiChain) {
  const { tokenId: nativeTokenId } = getNativeToken(chain);
  return Object.entries(byTokenId).reduce((newByTokenId, [tokenId, timestamp]) => {
    if (tokenId === nativeTokenId || getChainByTokenId(tokenId) === chain) {
      newByTokenId[tokenId] = timestamp;
    }
    return newByTokenId;
  }, {} as ApiActivityTimestamps);
}
