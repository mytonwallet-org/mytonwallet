import { getIsHeavyAnimating, onFullyIdle } from '../lib/teact/teact';
import { addCallback, removeCallback } from '../lib/teact/teactn';

import type { ApiActivity, ApiChain, ApiPriceHistoryPeriod } from '../api/types';
import type {
  Account,
  AccountState,
  GlobalState,
  LangCode,
  PortfolioState,
  PriceHistoryPeriods,
  SavedAddress,
  TokenDetailsState,
  TokenPeriod,
} from './types';
import {
  StakingState,
} from './types';

import {
  DEBUG,
  GLOBAL_STATE_CACHE_DISABLED,
  GLOBAL_STATE_CACHE_KEY,
  MAIN_ACCOUNT_ID,
  TONCOIN,
} from '../config';
import { buildAccountId, parseAccountId } from '../util/account';
import { getActivityTokenIds, getIsActivityPending, getIsTxIdLocal } from '../util/activities';
import { bigintReviver } from '../util/bigint';
import { getTokenInfo } from '../util/chain';
import { sanitizeCurrencyRates } from '../util/currencyRates';
import isEmptyObject from '../util/isEmptyObject';
import {
  cloneDeep, filterValues, mapValues, omit, pick, pickTruthy, unique,
} from '../util/iteratees';
import { normalizeNftAddress } from '../util/nft';
import {
  clearPoisoningCache,
  updatePoisoningCacheFromGlobalState,
} from '../util/poisoningHash';
import { TIME_RANGES } from '../util/portfolio/timeRange';
import { DEFAULT_PRICE_HISTORY_PERIOD, isPriceHistoryFresh } from '../util/priceHistory';
import { onBeforeUnload, throttle } from '../util/schedulers';
import { getIsActiveStakingState } from '../util/staking';
import { parseTokenId } from '../util/tokenId';
import {
  buildLegacyTokenAliases, type DeferredTokenReference, migrateTokenIdentifiers, resolveLegacyTokenIdentifier,
  restoreDeferredTokenReferences,
} from '../util/tokenIdMigration';
import { IS_ELECTRON } from '../util/windowEnvironment';
import { getUiAddon } from '../addons';
import { getIsCardMintPending } from './helpers/mintCard';
import { getIsTokenDetailsFresh } from './helpers/tokenDetails';
import { addActionHandler, getGlobal } from './index';
import { INITIAL_STATE, STATE_VERSION } from './initialState';
import { clearCurrentTransfer } from './reducers';
import { selectAccountSettings, selectAccountState } from './selectors';

const UPDATE_THROTTLE = 5000;
const ACTIVITIES_LIMIT = 20;
const ACTIVITY_TOKENS_LIMIT = 30;
const STAKING_HISTORY_LIMIT = 30;

const updateCacheThrottled = throttle(() => onFullyIdle(() => updateCache()), UPDATE_THROTTLE, false);
export const persistCache = () => updateCache(true);

let isCaching = false;
let unsubscribeFromBeforeUnload: NoneToVoidFunction | undefined;
let preloadedData: Partial<GlobalState> | undefined;

export function initCache() {
  if (GLOBAL_STATE_CACHE_DISABLED) {
    return;
  }

  addActionHandler('afterSignIn', setupCaching);

  addActionHandler('afterSignOut', (global, actions, payload) => {
    clearPoisoningCache();

    if (payload?.shouldReset) {
      preloadedData = pick(global, ['swapTokenInfo', 'tokenInfo', 'restrictions']);
      clearCaching();
      localStorage.removeItem(GLOBAL_STATE_CACHE_KEY);
      localStorage.removeItem(TOKEN_MIGRATION_JOURNAL_KEY);
    }
  });

  addActionHandler('cancelCaching', clearCaching);
}

function setupCaching() {
  if (isCaching) return;

  isCaching = true;

  addCallback(updateCacheThrottled);
  unsubscribeFromBeforeUnload = onBeforeUnload(persistCache, true);
  window.addEventListener('blur', persistCache);

  persistCache();
}

function clearCaching() {
  if (!isCaching) return;

  window.removeEventListener('blur', persistCache);
  unsubscribeFromBeforeUnload?.();
  removeCallback(updateCacheThrottled);

  isCaching = false;
}

// The aliases read for the launch, or undefined when it goes without them
let legacyAliases: Record<string, string> | undefined;
const TOKEN_MIGRATION_JOURNAL_KEY = `${GLOBAL_STATE_CACHE_KEY}:token-id-migration`;
// The token ID migration takes the cache to this version
const TOKEN_ID_MIGRATION_STATE_VERSION = 68;
const STATE_VERSION_REGEX = /"stateVersion":(\d+)/;

/**
 * Reads the aliases of legacy token IDs that the SDK keeps in IndexedDB, when `loadCache` is to migrate the token IDs
 * of the cache or to restore the references that the migration deferred. Other launches go without them, and without
 * the database code that reads them.
 */
export async function prepareTokenIdMigration() {
  legacyAliases = getIsTokenIdMigrationDue() ? await readLegacyTokenAliases() : undefined;
}

function getIsTokenIdMigrationDue() {
  if (GLOBAL_STATE_CACHE_DISABLED) return false;

  if (readDeferredTokenReferences().length) return true;

  const json = localStorage.getItem(GLOBAL_STATE_CACHE_KEY);
  if (!json) return false;

  // `loadCache` parses the cache, so its version is read from the text. A cache without one is migrated.
  const version = Number(STATE_VERSION_REGEX.exec(json)?.[1]);

  return !(version >= TOKEN_ID_MIGRATION_STATE_VERSION);
}

async function readLegacyTokenAliases(): Promise<Record<string, string>> {
  try {
    const { loadLegacyTokenAliases } = await import('../api/db/dexie');

    return await loadLegacyTokenAliases();
  } catch {
    // IndexedDB can be unavailable; full metadata in the UI cache still migrates offline
    return {};
  }
}

/** Reads the journal, dropping one that a damaged storage or an edit outside the app left unreadable */
function readDeferredTokenReferences(): DeferredTokenReference[] {
  const journal = localStorage.getItem(TOKEN_MIGRATION_JOURNAL_KEY);
  if (!journal) return [];

  try {
    const references = JSON.parse(journal, bigintReviver);
    if (Array.isArray(references) && references.every((reference) => Array.isArray(reference?.path))) {
      return references;
    }
  } catch {
    // Unparsable
  }

  // eslint-disable-next-line no-console
  console.error('Dropping an unreadable token ID migration journal');
  localStorage.removeItem(TOKEN_MIGRATION_JOURNAL_KEY);
  return [];
}

/**
 * Saves the journal. A full storage refuses it, and the references are then lost rather than the cache: they only
 * restore preferences of tokens that the migration could not identify.
 */
function saveDeferredTokenReferences(references: DeferredTokenReference[]) {
  if (!references.length) {
    localStorage.removeItem(TOKEN_MIGRATION_JOURNAL_KEY);
    return;
  }

  try {
    localStorage.setItem(TOKEN_MIGRATION_JOURNAL_KEY, JSON.stringify(references));
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(err);
    // An older journal would restore references again on every launch; removing a key needs no quota
    localStorage.removeItem(TOKEN_MIGRATION_JOURNAL_KEY);
  }
}

/**
 * The aliases that resolving these legacy token IDs takes, such as the IDs of an old link. A canonical ID, another
 * spelling of one and a legacy ID of the built-in map need none. Any other one takes the aliases in the database,
 * read unless the launch has them, as they take precedence over the aliases that the token metadata implies.
 */
export async function loadLegacyTokenAliasesFor(identifiers: (string | undefined)[]) {
  const isDatabaseNeeded = identifiers.some((identifier) => identifier && !getIsResolvedWithoutAliases(identifier));

  return isDatabaseNeeded ? legacyAliases ?? await readLegacyTokenAliases() : legacyAliases;
}

/** Resolves a legacy token ID with the aliases that `loadLegacyTokenAliasesFor` gave for it */
export function resolveCachedTokenIdentifier(
  identifier: string, global: GlobalState, aliases: Record<string, string> | undefined,
) {
  if (getIsResolvedWithoutAliases(identifier)) return resolveLegacyTokenIdentifier(identifier);

  return resolveLegacyTokenIdentifier(identifier, [global.tokenInfo, global.swapTokenInfo], aliases);
}

function getIsResolvedWithoutAliases(identifier: string) {
  return Boolean(parseTokenId(identifier)) || resolveLegacyTokenIdentifier(identifier) !== identifier;
}

export function loadCache(initialState: GlobalState): GlobalState {
  if (GLOBAL_STATE_CACHE_DISABLED) {
    return initialState;
  }

  if (DEBUG) {
    // eslint-disable-next-line no-console
    console.time('global-state-cache-read');
  }

  const json = localStorage.getItem(GLOBAL_STATE_CACHE_KEY);
  let cached = json ? JSON.parse(json, bigintReviver) as GlobalState : undefined;

  if (DEBUG) {
    // eslint-disable-next-line no-console
    console.timeEnd('global-state-cache-read');
  }

  if (cached) {
    try {
      migrateCache(cached, initialState);
      const pending = readDeferredTokenReferences();
      if (cached.stateVersion === 67 || pending.length) {
        const migration = cached.stateVersion === 67
          ? migrateTokenIdentifiers(cached, [], legacyAliases)
          : { value: cached, aliases: buildLegacyTokenAliases([cached], legacyAliases), deferred: [] };
        const restored = restoreDeferredTokenReferences(migration.value, pending, migration.aliases);
        const deferred = [...restored.deferred, ...migration.deferred];
        saveDeferredTokenReferences([...new Map(deferred.map((entry) => [JSON.stringify(entry), entry])).values()]);
        cached = restored.value as GlobalState;
        cached.stateVersion = 68;
      }
      cached.tokenPriceHistory = {
        byTokenId: {},
        restoredByTokenId: reduceTokenPriceHistory([cached.tokenPriceHistory?.byTokenId ?? {}], TIME_RANGES),
      };
      cached.tokenDetails = reduceTokenDetails(cached.tokenDetails?.byTokenId ?? {}, cached.settings.langCode);
      loadMemoryCache(cached);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(err);

      cached = undefined;
    }
  }

  const merged = {
    ...initialState,
    ...preloadedData,
    ...cached,
  };

  // The token screen is restored from the cache while the transfer form is not
  return clearCurrentTransfer(merged);
}

function migrateCache(cached: any, initialState: GlobalState) {
  // Pre-fill settings and Perps state with defaults
  cached.settings = {
    ...initialState.settings,
    ...cached.settings,
  };
  cached.perps = {
    ...initialState.perps,
    ...cached.perps,
  };

  // Rates are cached verbatim from the backend, so an unusable one outlives the response that
  // carried it and would break the first render of the session it is restored into.
  cached.currencyRates = sanitizeCurrencyRates(cached.currencyRates);

  if (cached.stateVersion === STATE_VERSION) return;

  // Migration to multi-accounts
  if (!cached.byAccountId) {
    cached.accounts = {
      byId: {
        [MAIN_ACCOUNT_ID]: {
          address: cached.addresses.byAccountId[MAIN_ACCOUNT_ID],
          title: 'Main Account',
        },
      },
    };

    delete cached.addresses;

    cached.byAccountId = {};
    cached.byAccountId[MAIN_ACCOUNT_ID] = {
      isBackupRequired: Boolean(cached.isBackupRequired),
      currentTokenSlug: cached.currentTokenSlug as string,
      currentTokenPeriod: cached.currentTokenPeriod as TokenPeriod,
    };

    if ('balances' in cached) {
      cached.byAccountId[MAIN_ACCOUNT_ID].balances = cached.balances.byAccountId[MAIN_ACCOUNT_ID];
      delete cached.balances;
    }

    if ('transactions' in cached) {
      cached.byAccountId[MAIN_ACCOUNT_ID].transactions = cached.transactions;
      delete cached.transactions;
    }

    if ('nfts' in cached) {
      cached.byAccountId[MAIN_ACCOUNT_ID].nfts = cached.nfts;
      delete cached.nfts;
    }

    if ('savedAddresses' in cached) {
      cached.byAccountId[MAIN_ACCOUNT_ID].savedAddresses = cached.savedAddresses;
      delete cached.savedAddresses;
    }

    if ('backupWallet' in cached) {
      delete cached.backupWallet;
    }
  }

  if (
    (!cached.currentAccountId || !cached.byAccountId[cached.currentAccountId]) && Object.keys(cached.byAccountId).length
  ) {
    cached.currentAccountId = Object.keys(cached.byAccountId)[0];
  }

  // Initializing the v1
  if (!cached.stateVersion && cached.accounts && !isEmptyObject(cached.accounts)) {
    cached.stateVersion = 1;
  }

  if (cached.stateVersion === 1) {
    cached.stateVersion = 2;

    if (cached.tokenInfo?.bySlug) {
      cached.tokenInfo.bySlug = {
        toncoin: {
          ...cached.tokenInfo.bySlug.toncoin,
          decimals: TONCOIN.decimals,
        },
      };
    }

    if (cached.byAccountId) {
      Object.values<any>(cached.byAccountId).forEach((accountState) => {
        if (accountState.balances?.bySlug) {
          accountState.balances.bySlug = pick(accountState.balances.bySlug, ['toncoin']);
        }
        if (accountState.transactions) {
          delete accountState.transactions;
        }
      });
    }
  }

  if (cached.stateVersion === 2) {
    cached.stateVersion = 3;

    // Normalization of MAIN_ACCOUNT_ID '0' => '0-ton-mainnet'
    const oldId = '0';
    const newId = MAIN_ACCOUNT_ID;
    if (cached.accounts && oldId in cached.accounts.byId) {
      if (cached.currentAccountId === oldId) {
        cached.currentAccountId = newId;
      }
      cached.accounts.byId[newId] = cached.accounts.byId[oldId];
      delete cached.accounts.byId[oldId];
      cached.byAccountId[newId] = cached.byAccountId[oldId];
      delete cached.byAccountId[oldId];
    }

    // Add testnet accounts
    if (cached.accounts) {
      for (const accountId of Object.keys(cached.accounts.byId)) {
        const testnetAccountId = buildAccountId({
          ...parseAccountId(accountId),
          network: 'testnet',
        });
        cached.accounts.byId[testnetAccountId] = cloneDeep(cached.accounts.byId[accountId]);
        cached.byAccountId[testnetAccountId] = {};
      }
    }
  }

  if (cached.stateVersion === 3) {
    cached.stateVersion = 4;

    if (cached.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        delete cached.byAccountId[accountId].transactions;
      }
    }
  }

  if (cached.stateVersion === 4) {
    cached.stateVersion = 5;

    cached.staking = {
      state: StakingState.None,
    };
  }

  if (cached.stateVersion === 5) {
    cached.stateVersion = 6;

    if (cached.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        delete cached.byAccountId[accountId].transactions;
      }
    }
  }

  if (cached.stateVersion === 6) {
    cached.stateVersion = 7;

    if (cached.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        delete cached.byAccountId[accountId].transactions;
      }
    }
  }

  if (cached.stateVersion === 7) {
    if (cached.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        delete cached.byAccountId[accountId].backupWallet;
      }
    }

    cached.stateVersion = 8;
  }

  if (cached.stateVersion === 8) {
    if (cached.settings && IS_ELECTRON) {
      cached.settings.isDeeplinkHookEnabled = true;
    }

    cached.stateVersion = 9;
  }

  function clearActivities() {
    if (cached.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        delete cached.byAccountId[accountId].activities;
      }
    }
  }

  if (cached.stateVersion === 9) {
    clearActivities();
    cached.stateVersion = 10;
  }

  if (cached.stateVersion === 10) {
    if (cached.settings.areTokensWithNoBalanceHidden === undefined) {
      cached.settings.areTokensWithNoBalanceHidden = true;
    }
    cached.stateVersion = 11;
  }

  if (cached.stateVersion === 11) {
    clearActivities();
    cached.stateVersion = 12;
  }

  if (cached.stateVersion === 12) {
    if (cached.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        delete cached.byAccountId[accountId].activities;

        const { balances } = cached.byAccountId[accountId];
        if (balances) {
          balances.bySlug = Object.entries(balances.bySlug).reduce((acc, [slug, balance]) => {
            acc[slug] = BigInt(balance as string);
            return acc;
          }, {} as Record<string, bigint>);
        }
      }
    }
    cached.stateVersion = 13;
  }

  if (cached.stateVersion === 13) {
    const { areTokensWithNoPriceHidden, areTokensWithNoBalanceHidden } = cached.settings as {
      areTokensWithNoPriceHidden?: boolean;
      areTokensWithNoBalanceHidden?: boolean;
    };

    cached.settings.areTokensWithNoCostHidden = Boolean(areTokensWithNoPriceHidden || areTokensWithNoBalanceHidden);
    cached.stateVersion = 14;
  }

  if (cached.stateVersion >= 14 && cached.stateVersion <= 17) {
    clearActivities();
    cached.stateVersion = 18;
  }

  if (cached.stateVersion === 18 || cached.stateVersion === 19) {
    for (const accountId of Object.keys(cached.byAccountId)) {
      cached.byAccountId[accountId].currentTokenPeriod = '1D';
    }
    cached.stateVersion = 20;
  }

  if (cached.stateVersion >= 20 && cached.stateVersion <= 22) {
    clearActivities();
    cached.stateVersion = 23;
  }

  if (cached.stateVersion === 23) {
    // Removed: isSortByValueEnabled initialization (deprecated in v50)
    cached.stateVersion = 24;
  }

  if (cached.stateVersion === 24) {
    if (cached.accounts) {
      clearActivities();
      for (const account of Object.values<any>(cached.accounts.byId)) {
        account.addressByChain = { ton: account.address };
        delete account.address;
      }
    }
    cached.stateVersion = 25;
  }

  if (cached.stateVersion === 25) {
    if (cached.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        const savedAddresses = cached.byAccountId[accountId].savedAddresses;
        if (savedAddresses && !('length' in savedAddresses)) {
          cached.byAccountId[accountId].savedAddresses = Object.keys(savedAddresses as Record<string, string>)
            .map((address) => ({
              name: savedAddresses[address],
              address,
              chain: 'ton',
            } as SavedAddress));
        }
      }
    }
    cached.stateVersion = 26;
  }

  if (cached.stateVersion === 26) {
    clearActivities();
    cached.stateVersion = 27;
  }

  if (cached.stateVersion === 27) {
    delete cached.settings.dapps;
    cached.stateVersion = 28;
  }

  if (cached.stateVersion === 28) {
    const accountIds = Object.keys(cached.settings.byAccountId);
    for (const accountId of accountIds) {
      const exceptionSlugs = cached.settings.byAccountId[accountId].exceptionSlugs as string[] | undefined;
      if (cached.settings.areTokensWithNoCostHidden) {
        cached.settings.byAccountId[accountId].alwaysShownSlugs = exceptionSlugs;
      } else {
        cached.settings.byAccountId[accountId].alwaysHiddenSlugs = exceptionSlugs;
      }
    }
    cached.stateVersion = 29;
  }

  if (cached.stateVersion === 29) {
    cached.currentTransfer.tokenSlug = 'toncoin';
    cached.stateVersion = 30;
  }

  if (cached.stateVersion === 30) {
    clearActivities();
    cached.stateVersion = 31;
  }

  if (cached.stateVersion === 31) {
    if (cached.settings.autolockValue && cached.settings.autolockValue !== 'never') {
      cached.settings.isAppLockEnabled = true;
    }
    cached.stateVersion = 32;
  }

  if (cached.stateVersion >= 32 && cached.stateVersion <= 35) {
    clearActivities();
    cached.stateVersion = 36;
  }

  if (cached.stateVersion === 36) {
    for (const account of Object.values<any>(cached.accounts?.byId ?? {})) {
      account.type = (account as { isHardware?: boolean }).isHardware ? 'hardware' : 'mnemonic';
      delete (account as { isHardware?: boolean }).isHardware;
    }
    cached.stateVersion = 37;
  }

  if (cached.stateVersion === 37) {
    for (const token of Object.values<any>(cached.tokenInfo.bySlug)) {
      if (!token.price) token.price = 0;
      if (!token.percentChange24h) token.percentChange24h = 0;
      if (!token.priceUsd) token.priceUsd = 0;
      if (token.quote) delete token.quote;
    }
    cached.stateVersion = 38;
  }

  if (cached.stateVersion >= 38 && cached.stateVersion <= 41) {
    clearActivities();
    cached.stateVersion = 42;
  }

  if (cached.stateVersion === 41) {
    for (const accountId of Object.keys(cached.byAccountId)) {
      const accountState = cached.byAccountId[accountId];
      if (accountState.dappLastOpenedDatesByOrigin) {
        accountState.dappLastOpenedDatesByUrl = accountState.dappLastOpenedDatesByOrigin;
        delete accountState.dappLastOpenedDatesByOrigin;
      }
    }
    cached.stateVersion = 42;
  }

  if (cached.stateVersion >= 42 && cached.stateVersion <= 44) {
    clearActivities();
    cached.stateVersion = 45;
  }

  if (cached.stateVersion === 45) {
    clearActivities();

    if (cached.accounts) {
      for (const _account of Object.values<any>(cached.accounts.byId)) {
        const account = _account as Account & {
          addressByChain?: Partial<Record<ApiChain, string>>;
          domainByChain?: Partial<Record<ApiChain, string>>;
          isMultisigByChain?: Partial<Record<ApiChain, boolean>>;
        };

        if (account.byChain) continue; // The migration has passed already

        account.byChain = mapValues(account.addressByChain ?? {}, (address, chain) => ({
          address,
          domain: account.domainByChain?.[chain as ApiChain],
          isMultisig: account.isMultisigByChain?.[chain as ApiChain] || undefined,
        }));

        delete account.addressByChain;
        delete account.domainByChain;
        delete account.isMultisigByChain;
      }
    }

    cached.stateVersion = 46;
  }

  if (cached.stateVersion === 46) {
    if (cached.accounts) {
      for (const _account of Object.values<any>(cached.accounts.byId)) {
        const account = _account as Account & {
          ledger?: { index: number };
          byChain: { ton?: { ledgerIndex?: number } };
        };

        if (
          account.type !== 'hardware'
          || !account.byChain.ton
          || !account.ledger // Already migrated
        ) continue;

        account.byChain.ton.ledgerIndex = account.ledger.index;
        delete account.ledger;
      }
    }

    cached.stateVersion = 47;
  }

  if (cached.stateVersion === 47) {
    cached.pushNotifications.enabledAccounts = Object.keys(cached.pushNotifications.enabledAccounts ?? {});
    cached.stateVersion = 48;
  }

  if (cached.stateVersion <= 49) {
    // Android app specific migration
    cached.stateVersion = 50;
  }

  if (cached.stateVersion === 49) {
    // Initialize pinnedSlugs for all accounts
    if (cached.settings?.byAccountId) {
      Object.values<any>(cached.settings.byAccountId).forEach((accountSettings) => {
        if (accountSettings && !accountSettings.pinnedSlugs) {
          accountSettings.pinnedSlugs = [];
        }
      });
    }

    // Remove global isSortByValueEnabled
    if (cached.settings && 'isSortByValueEnabled' in cached.settings) {
      const { isSortByValueEnabled: _, ...restSettings } = cached.settings;
      cached.settings = restSettings;
    }

    cached.stateVersion = 50;
  }

  if (cached.stateVersion === 50) {
    clearActivities();
    cached.stateVersion = 51;
  }

  if (cached.stateVersion === 51) {
    if (cached.byAccountId && cached.settings?.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        const accountState = cached.byAccountId[accountId];
        const stateById = accountState.staking?.stateById;
        if (!stateById) continue;

        const stakingSlugs = (Object.values<any>(stateById))
          .filter((state: any) => state?.tokenSlug)
          .map((state: any) => `staking-${state.tokenSlug}`);

        if (stakingSlugs.length > 0) {
          const accountSettings = cached.settings.byAccountId[accountId] ??= {} as any;
          const { pinnedSlugs = [] } = accountSettings;
          accountSettings.pinnedSlugs = unique([...stakingSlugs, ...pinnedSlugs]);
        }
      }
    }

    cached.stateVersion = 52;
  }
  if (cached.stateVersion === 52) {
    if (cached.byAccountId) {
      for (const accountId of Object.keys(cached.byAccountId)) {
        if (cached.byAccountId[accountId]?.nfts?.collectionTabs) {
          cached.byAccountId[accountId].nfts.collectionTabs = cached.byAccountId[accountId].nfts.collectionTabs
            ?.map((e: any) => typeof e === 'string' ? { address: e, chain: 'ton' } : e) || [];
        }
      }
    }
    cached.stateVersion = 53;
  }

  if (cached.stateVersion === 53) {
    cached.stateVersion = 54;
  }

  if (cached.stateVersion === 54) {
    // Desktop redesign reordered `ContentTab` enum (added `Overview` at index 0, `Settings` at end),
    // so persisted numeric values now point to the wrong tabs. Clear them to let the layout-aware
    // default in `Content.tsx` (`useEffectOnce`) pick `Overview`/`Assets` based on orientation.
    for (const accountId of Object.keys(cached.byAccountId)) {
      delete cached.byAccountId[accountId].landscapeActionsActiveTabIndex;
      delete cached.byAccountId[accountId].activeContentTab;
    }
    cached.stateVersion = 55;
  }

  if (cached.stateVersion === 55) {
    // `walletTokensLimit` (numeric Top-N preset) replaced by `overviewCellSize` enum.
    if (cached.settings?.byAccountId) {
      for (const accountSettings of Object.values<any>(cached.settings.byAccountId)) {
        const limit = accountSettings.walletTokensLimit as number | undefined;
        if (limit !== undefined && accountSettings.overviewCellSize === undefined) {
          accountSettings.overviewCellSize = limit <= 7 ? 'small' : limit < 30 ? 'medium' : 'big';
        }
        delete accountSettings.walletTokensLimit;
      }
    }
    cached.stateVersion = 56;
  }

  if (cached.stateVersion === 56) {
    // `nfts.ownedMtwCardAddresses` renamed to `ownedMwCardAddresses` (MTW -> MW rebrand)
    for (const accountId of Object.keys(cached.byAccountId)) {
      const accountNfts = cached.byAccountId[accountId].nfts;
      if (accountNfts && accountNfts.ownedMtwCardAddresses !== undefined) {
        accountNfts.ownedMwCardAddresses = accountNfts.ownedMtwCardAddresses;
        delete accountNfts.ownedMtwCardAddresses;
      }
    }
    cached.stateVersion = 57;
  }

  if (cached.stateVersion === 57) {
    // Net Change was replaced by PnL Change
    if (cached.portfolio) {
      delete cached.portfolio.netChangeByAccountId;
    }
    cached.stateVersion = 58;
  }

  if (cached.stateVersion === 58) {
    clearActivities();
    cached.stateVersion = 59;
  }
  if (cached.stateVersion === 59 || cached.stateVersion === 60) {
    const hasMnemonicAccounts = cached.accounts
      && Object.values<any>(cached.accounts.byId).some((account) => account.type === 'mnemonic');
    const authConfig = cached.settings.authConfig as { kind?: string } | undefined;
    const isLegacyBiometricActivated = authConfig && authConfig.kind !== 'password';

    if (!hasMnemonicAccounts || !isLegacyBiometricActivated) {
      // Ensure no unnecessary biometric settings are stored
      delete cached.settings.authConfig;
    }

    // The flat `hiddenChains` list moves into `chainDisplayConfiguration`, the shape the native apps read.
    // The mode becomes `manual`, the same way the native apps interpret a configuration that carries hidden chains
    // but no mode: the user picked the visibility by hand, so the app must not start picking it by balance instead.
    if (cached.settings?.byAccountId) {
      for (const accountSettings of Object.values<any>(cached.settings.byAccountId)) {
        const hiddenChains = accountSettings.hiddenChains as ApiChain[] | undefined;
        if (hiddenChains?.length) {
          accountSettings.chainDisplayConfiguration = { displayMode: 'manual', hiddenChains };
        }
        delete accountSettings.hiddenChains;
      }
    }
    cached.stateVersion = 61;
  }

  if (cached.stateVersion === 61) {
    // A cached jetton image may be a direct link to the host chosen by the token issuer, which exposes the user's
    // IP address. The next token update replaces it with a Toncenter proxy link, or with no image at all.
    for (const token of Object.values<any>(cached.tokenInfo?.bySlug ?? {})) {
      if (token.chain === 'ton' && !token.isFromBackend) delete token.image;
    }
    cached.stateVersion = 62;
  }
  if (cached.stateVersion === 62) {
    // Tapping such a card stored a backend id here, and the field outlives the cards: the token
    // screen renders nothing, and the app reopens on it.
    for (const state of Object.values<any>(cached.byAccountId ?? {})) {
      if (state.currentTokenSlug && state.currentTokenSlug.includes(':')) {
        delete state.currentTokenSlug;
      }
    }
    cached.stateVersion = 63;
  }

  if (cached.stateVersion === 63) {
    // Swap rows projected by the previous reconciler carry chain action ids; the backend id is canonical now
    clearActivities();
    cached.stateVersion = 64;
  }
  if (cached.stateVersion === 64) {
    cached.stateVersion = 65;
  }
  if (cached.stateVersion === 65) {
    for (const state of Object.values<any>(cached.byAccountId ?? {})) {
      state.blacklistedNftAddresses = state.blacklistedNftAddresses?.map(normalizeNftAddress);
      state.whitelistedNftAddresses = state.whitelistedNftAddresses?.map(normalizeNftAddress);
      for (const activity of Object.values<any>(state.activities?.byId ?? {})) {
        if (activity.kind === 'transaction' && activity.nft) {
          activity.nft.address = normalizeNftAddress(activity.nft.address);
        }
      }
    }
    cached.stateVersion = 66;
  }
  if (cached.stateVersion === 66) {
    // A stored content tab must not replace the overview on launch
    for (const state of Object.values<any>(cached.byAccountId ?? {})) {
      delete state.activeContentTab;
    }
    cached.stateVersion = 67;
  }
  // When adding migration here, increase `STATE_VERSION`
}

function loadMemoryCache(cached: GlobalState) {
  updatePoisoningCacheFromGlobalState(cached);
}

const getUsedTokenIds = (reducedGlobal: GlobalState): string[] => {
  const usedTokenIds = new Set<string>(Object.keys(getTokenInfo()));

  if (reducedGlobal.currentAccountId) {
    const currentTokenId = reducedGlobal.byAccountId[reducedGlobal.currentAccountId]?.currentTokenId;
    if (currentTokenId) {
      usedTokenIds.add(currentTokenId);
    }
  }

  Object.values(reducedGlobal.byAccountId).forEach((state) => {
    const { balances, activities, staking, recentTokenIds } = state;

    Object.keys(balances?.byTokenId ?? {}).forEach((tokenId) => usedTokenIds.add(tokenId));
    recentTokenIds?.forEach((tokenId) => usedTokenIds.add(tokenId));
    Object.keys(activities?.byId ?? {}).forEach((transactionId) => {
      getActivityTokenIds(activities!.byId[transactionId]).forEach((tokenId) => usedTokenIds.add(tokenId));
    });
    Object.keys(activities?.idsByTokenId ?? {}).forEach((tokenId) => usedTokenIds.add(tokenId));
    Object.keys(staking?.stateById ?? {}).forEach((id) => {
      usedTokenIds.add(staking!.stateById![id].tokenId);
    });
  });

  return Array.from(usedTokenIds);
};

function getAccountTokenIds(global: GlobalState, accountId: string) {
  const accountState = selectAccountState(global, accountId);
  const balancesByTokenId = accountState?.balances?.byTokenId;
  const { byTokenId: tokenInfoByTokenId } = global.tokenInfo;
  const { deletedTokenIds, pinnedItemIds } = selectAccountSettings(global, accountId) ?? {};
  const pinnedIndexByTokenId = new Map((pinnedItemIds ?? []).map((tokenId, index) => [tokenId, index] as const));

  // The activity cache holds a limited number of tokens, so it keeps the ones the user is most likely to open:
  // pinned first, then the most valuable. The value is approximate, in plain numbers - only the order matters here.
  const candidateTokenIds = Object.keys(balancesByTokenId ?? {})
    .filter((tokenId) => tokenId in tokenInfoByTokenId && !deletedTokenIds?.includes(tokenId));

  const valueByTokenId = new Map(candidateTokenIds.map((tokenId) => {
    const { decimals, priceUsd = 0 } = tokenInfoByTokenId[tokenId];
    return [tokenId, (Number(balancesByTokenId![tokenId]) / 10 ** decimals) * priceUsd] as const;
  }));

  const tokenIds = candidateTokenIds
    .sort((tokenIdA, tokenIdB) => {
      const pinnedA = pinnedIndexByTokenId.get(tokenIdA) ?? -1;
      const pinnedB = pinnedIndexByTokenId.get(tokenIdB) ?? -1;
      if (pinnedA !== -1 && pinnedB !== -1) return pinnedA - pinnedB;
      if (pinnedA !== -1) return -1;
      if (pinnedB !== -1) return 1;
      return valueByTokenId.get(tokenIdB)! - valueByTokenId.get(tokenIdA)!;
    })
    .slice(0, ACTIVITY_TOKENS_LIMIT);

  if (!tokenIds.includes(TONCOIN.tokenId)) {
    tokenIds.push(TONCOIN.tokenId);
  }

  const { currentTokenId } = accountState ?? {};
  if (currentTokenId && !tokenIds.includes(currentTokenId)) {
    tokenIds.push(currentTokenId);
  }

  return tokenIds;
}

function updateCache(force?: boolean) {
  if (GLOBAL_STATE_CACHE_DISABLED || (!force && (!isCaching || getIsHeavyAnimating()))) {
    return false;
  }

  const global = getGlobalWithoutTemporaryAccount();

  const accountsById = global.accounts?.byId || {};
  const accountIds = Object.keys(accountsById);
  const deferred = readDeferredTokenReferences();
  const retained = deferred.filter(({ path }) => {
    const accountKey = path.indexOf('byAccountId');
    return accountKey < 0 || accountIds.includes(path[accountKey + 1]);
  });
  if (retained.length !== deferred.length) {
    saveDeferredTokenReferences(retained);
  }
  let reducedGlobal: GlobalState = {
    ...INITIAL_STATE,
    ...pick(global, [
      'authTypes',
      'currentAccountId',
      // The temporary account is correctly removed from the state during the initialization phase
      'currentTemporaryViewAccountId',
      'stateVersion',
      'restrictions',
      'pushNotifications',
      'isFullscreen',
      'isManualLockActive',
      'stakingDefault',
      'currencyRates',
      'accountSelectorViewMode',
      'seasonalTheme',
      // The SDK starts before the backend config comes, and starts with what the config said last
      'isTransportEnabled',
      'isLegacyCoreMigrationCompleted',
    ]),
    accounts: {
      byId: accountsById,
    },
    byAccountId: reduceByAccountId(global),
    settings: {
      ...global.settings,
      byAccountId: pick(global.settings.byAccountId, accountIds),
    },
    portfolio: global.portfolio?.activeRange ? reducePortfolio(global.portfolio, accountIds) : undefined,
    perps: reducePerps(global),
  };

  const addon = getUiAddon();
  if (addon?.cachedKeys) reducedGlobal = { ...reducedGlobal, ...pick(global, addon.cachedKeys) };
  if (addon?.reduceCache) reducedGlobal = addon.reduceCache(reducedGlobal, global);

  const usedTokenIds = getUsedTokenIds(reducedGlobal);

  reducedGlobal.tokenInfo = {
    byTokenId: pickTruthy(global.tokenInfo.byTokenId, usedTokenIds),
  };
  const { byTokenId: priceHistory, restoredByTokenId: restoredPriceHistory } = global.tokenPriceHistory;
  // The token screen opens on the selected period, so other periods are not worth the storage
  const shownPeriods = unique(
    Object.values(reducedGlobal.byAccountId).map((state) => state.currentTokenPeriod ?? DEFAULT_PRICE_HISTORY_PERIOD),
  );
  reducedGlobal.tokenPriceHistory = {
    byTokenId: reduceTokenPriceHistory([
      pickTruthy(priceHistory, usedTokenIds),
      pickTruthy(restoredPriceHistory, usedTokenIds),
    ], shownPeriods),
    restoredByTokenId: {},
  };
  reducedGlobal.tokenDetails = reduceTokenDetails(global.tokenDetails.byTokenId, global.settings.langCode);

  const json = JSON.stringify(reducedGlobal);
  localStorage.setItem(GLOBAL_STATE_CACHE_KEY, json);
  return true;
}

function reduceTokenPriceHistory(
  sources: Record<string, PriceHistoryPeriods>[],
  periods: readonly ApiPriceHistoryPeriod[],
) {
  const result: Record<string, PriceHistoryPeriods> = {};
  const tokenIds = unique(sources.flatMap((byTokenId) => Object.keys(byTokenId)));

  tokenIds.forEach((tokenId) => {
    periods.forEach((period) => {
      const history = sources
        .map((byTokenId) => byTokenId[tokenId]?.[period])
        .find((series) => series?.length && isPriceHistoryFresh(series, period));

      if (history) {
        result[tokenId] = { ...result[tokenId], [period]: history };
      }
    });
  });

  return result;
}

// The token screen opened after a long break shows the loading state rather than outdated market data
function reduceTokenDetails(byTokenId: Record<string, TokenDetailsState>, langCode: LangCode) {
  const now = Date.now();
  return { byTokenId: filterValues(byTokenId, (details) => getIsTokenDetailsFresh(details, langCode, now)) };
}

function getGlobalWithoutTemporaryAccount(): GlobalState {
  const global = getGlobal();
  const temporaryAccountId = global.currentTemporaryViewAccountId;
  if (!temporaryAccountId) return global;

  const accountsById = global.accounts?.byId;
  if (!accountsById || !(temporaryAccountId in accountsById)) {
    return global;
  }

  const newAccountsById = omit(global.accounts!.byId, [temporaryAccountId]);
  const newByAccountId = omit(global.byAccountId, [temporaryAccountId]);
  const newSettingsByAccountId = omit(global.settings.byAccountId, [temporaryAccountId]);
  const orderedAccountIds = global.settings.orderedAccountIds?.filter((id) => id !== temporaryAccountId);

  return {
    ...global,
    currentTemporaryViewAccountId: undefined,
    accounts: {
      ...global.accounts,
      byId: newAccountsById,
    },
    byAccountId: newByAccountId,
    settings: {
      ...global.settings,
      byAccountId: newSettingsByAccountId,
      orderedAccountIds,
    },
  };
}

function reduceByAccountId(global: GlobalState) {
  return Object.entries(global.byAccountId).reduce((acc, [accountId, state]) => {
    if (!global.accounts?.byId[accountId]) {
      return acc;
    }

    acc[accountId] = pick(state, [
      'isBackupRequired',
      'currentTokenId',
      'currentTokenPeriod',
      'savedAddresses',
      'staking',
      'browserHistory',
      'browserHistoryDatesByUrl',
      'blacklistedNftAddresses',
      'whitelistedNftAddresses',
      'dappLastOpenedDatesByUrl',
      'dapps',
      'tradeCounterTokenIds',
      'lastSwapPairsByTokenId',
      'perpsOperations',
      'perpsReceipts',
      'mfaRecovery',
      'recentTokenIds',
      'searchHistory',
    ]);

    if (state.cardMintSubmittedAt !== undefined && getIsCardMintPending(state.cardMintSubmittedAt)) {
      acc[accountId].cardMintSubmittedAt = state.cardMintSubmittedAt;
      acc[accountId].cardMintPriorResultIds = state.cardMintPriorResultIds;
    }

    if (state.perps?.snapshot || state.perps?.hasActivityHistory !== undefined) {
      acc[accountId].perps = pick(state.perps, ['snapshot', 'hasActivityHistory']);
    }

    if (state.nfts?.collectionTabs || state.nfts?.ownedMwCardAddresses) {
      acc[accountId].nfts = {
        collectionTabs: state.nfts.collectionTabs,
        wasTelegramGiftsAutoAdded: state.nfts.wasTelegramGiftsAutoAdded,
        ownedMwCardAddresses: state.nfts.ownedMwCardAddresses,
      };
    }

    const accountTokenIds = getAccountTokenIds(global, accountId);
    acc[accountId].balances = reduceAccountBalances(state.balances, accountTokenIds);
    acc[accountId].activities = reduceAccountActivities(state.activities, accountTokenIds);
    acc[accountId].staking = reduceAccountStaking(state.staking);
    acc[accountId].stakingHistory = state.stakingHistory?.length
      ? state.stakingHistory.slice(0, STAKING_HISTORY_LIMIT)
      : undefined;

    return acc;
  }, {} as GlobalState['byAccountId']);
}

// Hidden banners stay hidden after a restart, and the operations the accounts no longer keep are forgotten
function reducePerps(global: GlobalState): GlobalState['perps'] {
  const { hiddenOperationStates } = global.perps;
  if (!hiddenOperationStates) return INITIAL_STATE.perps;

  const keptIds = Object.values(global.byAccountId)
    .flatMap(({ perpsOperations }) => Object.keys(perpsOperations ?? {}));

  return { ...INITIAL_STATE.perps, hiddenOperationStates: pickTruthy(hiddenOperationStates, keptIds) };
}

function reducePortfolio(portfolio: PortfolioState, accountIds: string[]): PortfolioState {
  const pnlChangeByAccountId = portfolio.pnlChangeByAccountId
    ? pick(portfolio.pnlChangeByAccountId, accountIds)
    : undefined;

  return {
    activeRange: portfolio.activeRange,
    pnlChangeByAccountId: pnlChangeByAccountId && !isEmptyObject(pnlChangeByAccountId)
      ? pnlChangeByAccountId
      : undefined,
  };
}

function reduceAccountBalances(balances?: AccountState['balances'], tokenIds?: string[]) {
  if (!balances?.byTokenId || !tokenIds) return balances;

  return {
    ...balances,
    byTokenId: pick(balances.byTokenId, tokenIds),
  };
}

function reduceAccountActivities(activities?: AccountState['activities'], tokenIds?: string[]) {
  const {
    idsByTokenId, newestActivitiesByTokenId, byId, idsMain,
  } = activities || {};
  if (!tokenIds || !idsByTokenId || !byId || !idsMain) return undefined;

  const reducedIdsMain = pickVisibleActivities(idsMain, byId);
  const reducedIdsByTokenId = mapValues(pickTruthy(idsByTokenId, tokenIds), (ids) => pickVisibleActivities(ids, byId));

  const reducedNewestActivitiesByTokenId = newestActivitiesByTokenId
    ? pick(newestActivitiesByTokenId, tokenIds)
    : undefined;

  const reducedIds = Object.values(reducedIdsByTokenId).concat(reducedIdsMain).flat();
  const reducedById = pick(byId, reducedIds);

  return {
    byId: reducedById,
    idsMain: reducedIdsMain,
    idsByTokenId: reducedIdsByTokenId,
    newestActivitiesByTokenId: reducedNewestActivitiesByTokenId,
  };
}

function reduceAccountStaking(staking?: AccountState['staking']) {
  let { stakingId, stateById } = staking ?? {};

  if (stateById && !isEmptyObject(stateById)) {
    stateById = filterValues(stateById, getIsActiveStakingState);

    if (!stakingId || !(stakingId in stateById)) {
      stakingId = Object.values(stateById)[0]?.id;
    }
  }

  return {
    ...staking,
    stateById,
    stakingId,
  };
}

function pickVisibleActivities(ids: string[], byId: Record<string, ApiActivity>) {
  const result: string[] = [];

  let visibleIdCount = 0;

  ids
    .filter((id) => shouldCacheActivity(id, byId))
    .forEach((id) => {
      if (visibleIdCount === ACTIVITIES_LIMIT) return;

      if (!byId[id].shouldHide) {
        visibleIdCount += 1;
      }

      result.push(id);
    });

  return result;
}

function shouldCacheActivity(id: string, byId: Record<string, ApiActivity>) {
  const activity = byId[id];
  return activity
    && !getIsTxIdLocal(id)
    && !getIsActivityPending(activity);
}
