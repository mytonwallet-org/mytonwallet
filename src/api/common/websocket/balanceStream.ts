import type { createTaskQueue } from '../../../util/schedulers';
import type { FallbackPollingOptions } from '../../common/polling/fallbackPollingScheduler';
import type { ApiBalanceByTokenId, ApiChain, ApiNetwork, StampedBalances } from '../../types';
import type { AbstractWebsocketClient, BalanceUpdate, NewActivitiesCallback, WalletWatcher } from './abstractWsClient';

import { areDeepEqual } from '../../../util/areDeepEqual';
import { createCallbackManager } from '../../../util/callbacks';
import { getChainConfig, getSupportedChains } from '../../../util/chain';
import Deferred from '../../../util/Deferred';
import { pick } from '../../../util/iteratees';
import { logDebug } from '../../../util/logs';
import { throttle } from '../../../util/schedulers';
import { buildTokenId } from '../../../util/tokenId';
import { getChainByTokenId } from '../../../util/tokens';
import { FallbackPollingScheduler } from '../../common/polling/fallbackPollingScheduler';
import { getTokenByAddress, tokensPreload } from '../../common/tokens';

/** `poll` — HTTP / fallback sync (including first load after connect); `socket` — live wallet subscription. */
export type BalanceStreamUpdateSource = 'poll' | 'socket';

export type OnBalancesUpdate = (balances: ApiBalanceByTokenId, updateSource: BalanceStreamUpdateSource) => void;
export type OnLoadingChange = (isLoading: boolean) => void;

type OnSocketBalancesUpdate = (balances: BalanceByTokenAddress, blockByTokenAddress: Record<string, number>) => void;
type BalanceByTokenAddress = Record<string, bigint>;

export type BalanceUpdateCallback = (update: BalanceUpdate) => void;

// An arbitrary string for representing native balance for tokenIds inside this file only
const VIRTUAL_ADDRESS = '@VIRTUAL';

const SOCKET_THROTTLE_DELAY = 100;
const MISSING_POSITION_BLOCK_TIMEOUT = 10 * 60_000;
const OLDER_POSITION_BLOCK_TIMEOUT = 30 * 60_000;

type CrosschainEntry = {
  /** The standard-chain stream whose poll published the entry. The entry leaves with it. */
  publisher: BalanceStream;
  balances: ApiBalanceByTokenId;
  blocks: Record<string, { block: number; observedAt: number }>;
};

/** The snapshots of the non-standard chains of a standard, keyed by `network:chain:address` */
const crosschainEntries = new Map<string, CrosschainEntry>();

type BalanceStreamOptions = {
  chain: ApiChain;
  wsClient: AbstractWebsocketClient<any, any, any, any, any>;
  network: ApiNetwork;
  address: string;
  sendUpdateTokens: NoneToVoidFunction;
  fallbackPollingOptions: FallbackPollingOptions;
  fetchBalancesCb: (
    network: ApiNetwork,
    address: string,
    sendUpdateTokens: NoneToVoidFunction,
  ) => Promise<StampedBalances>;
  fetchCrosschainBalancesCb?: (
    network: ApiNetwork,
    address: string,
    sendUpdateTokens: NoneToVoidFunction,
  ) => Promise<StampedBalances>;
  importUnknownTokens?: (
    network: ApiNetwork,
    tokenAddresses: string[],
    sendUpdateTokens: NoneToVoidFunction,
  ) => Promise<void>;
  loadingConcurrencyLimiter?: ReturnType<typeof createTaskQueue>;
  ensureIsPollingNeeded?: () => Promise<boolean>;
  onNewActivities?: NewActivitiesCallback;
};

/**
 * Watches the native/custom token balances of the given wallet.
 * Uses the socket, and fallbacks to HTTP polling when the socket is unavailable.
 */
export class BalanceStream {
  #chain: ApiChain;
  #network: ApiNetwork;
  #address: string;
  #sendUpdateTokens: NoneToVoidFunction;
  #loadingConcurrencyLimiter?: ReturnType<typeof createTaskQueue>;

  /** Contains all the address balances. `undefined` until the all the balances are loaded. */
  #balances?: ApiBalanceByTokenId;
  #balancesDeferred = new Deferred();

  /**
   * A client-local monotonic clock used to order balance writes from the two sources that update
   * `#balances`: HTTP polls (full snapshots) and socket deltas (per-token pushes). A poll stamps its
   * version when it starts (a lower bound on the snapshot's freshness), a socket delta stamps when it
   * applies (always the newest data at that moment). The clock has no relation to wall time.
   */
  #clock = 0;

  /** Per-tokenId `#clock` version of the value currently stored in `#balances` for that tokenId. */
  #balanceVersionByTokenId = new Map<string, number>();

  /**
   * Per-tokenId instant at which the source observed the value currently stored for that tokenId, in
   * unix ms. `#clock` orders writes by when this client saw them, which mis-ranks a snapshot
   * served from a cache filled before a delta that has already landed: it starts later, so it
   * looks newer. This map ranks by where the data comes from instead, and outranks `#clock`
   * whenever both the stored value and the incoming snapshot carry an instant. A source that
   * states no instant (an older gateway) leaves the tokenId unstamped and keeps the clock ordering.
   */
  #balanceAsOfByTokenId = new Map<string, number>();

  /**
   * Blocks at which the stored balances were observed, with their source and observation instant. Socket stamps
   * keep their observation instant when a snapshot replaces the value (see `#carryBlockStamp`).
   */
  #balanceBlockByTokenId = new Map<string, { block: number; observedAt: number; source: 'socket' | 'snapshot' }>();

  #walletWatcher: WalletWatcher;
  #fallbackPollingOptions: FallbackPollingOptions;
  #fallbackPollingScheduler?: FallbackPollingScheduler;

  #updateListeners = createCallbackManager<OnBalancesUpdate>();
  #loadingListeners = createCallbackManager<OnLoadingChange>();

  #fetchBalancesCb: (
    network: ApiNetwork,
    address: string,
    sendUpdateTokens: NoneToVoidFunction
  ) => Promise<StampedBalances>;

  #fetchCrosschainBalancesCb?: (
    network: ApiNetwork,
    address: string,
    sendUpdateTokens: NoneToVoidFunction,
  ) => Promise<StampedBalances>;

  #importUnknownTokens?: ((
    network: ApiNetwork,
    tokenAddresses: string[],
    sendUpdateTokens: NoneToVoidFunction
  ) => Promise<void>);

  #isDestroyed = false;
  #ensureIsPollingNeeded?: () => Promise<boolean>;
  #walletStatus: 'active' | 'inactive' | undefined = undefined;

  constructor({
    chain,
    wsClient,
    network,
    address,
    sendUpdateTokens,
    fallbackPollingOptions,
    fetchBalancesCb,
    fetchCrosschainBalancesCb,
    importUnknownTokens,
    loadingConcurrencyLimiter,
    ensureIsPollingNeeded,
    onNewActivities,
  }: BalanceStreamOptions) {
    this.#chain = chain;
    this.#network = network;
    this.#address = address;
    this.#sendUpdateTokens = sendUpdateTokens;
    this.#loadingConcurrencyLimiter = loadingConcurrencyLimiter;
    this.#fetchBalancesCb = fetchBalancesCb;
    this.#fetchCrosschainBalancesCb = fetchCrosschainBalancesCb;
    this.#importUnknownTokens = importUnknownTokens;
    this.#ensureIsPollingNeeded = ensureIsPollingNeeded;
    this.#fallbackPollingOptions = fallbackPollingOptions;
    this.#walletWatcher = wsClient.watchWallets(
      [{ address, chain }],
      {
        onConnect: this.#handleSocketConnect,
        onDisconnect: this.#handleSocketDisconnect,
        onBalanceUpdate: throttleSocketBalanceUpdates(this.#handleSocketBalanceUpdate),
        onTraceInvalidated: this.#handleTraceInvalidated,
        onNewActivities,
      },
    );

    if (!ensureIsPollingNeeded) {
      this.#walletStatus = 'active';
    }
  }

  public start() {
    if (this.#isDestroyed || this.#fallbackPollingScheduler) return;

    this.#fallbackPollingScheduler = new FallbackPollingScheduler(
      this.#poll,
      this.#walletWatcher.isConnected,
      this.#fallbackPollingOptions,
    );
  }

  public async getBalances() {
    await this.#balancesDeferred.promise;

    if (!this.#balances) {
      throw new Error('Unexpected missing balances');
    }

    const config = getChainConfig(this.#chain);
    let chainBalances = this.#balances;

    if (config.chainStandard && config.chainStandard !== this.#chain) {
      chainBalances = crosschainEntries.get(buildCrosschainKey(this.#network, this.#chain, this.#address))?.balances
        || {};
    }

    return chainBalances;
  }

  /**
   * Registers a callback firing then the balances change.
   * The callback calls are throttled.
   */
  public onUpdate(callback: OnBalancesUpdate) {
    return this.#updateListeners.addCallback(callback);
  }

  /**
   * Registers a callback firing when the regular polling starts of finishes.
   * Guaranteed to be called with `isLoading=false` after calling the `onUpdate` callbacks.
   */
  public onLoadingChange(callback: OnLoadingChange) {
    return this.#loadingListeners.addCallback(callback);
  }

  public destroy() {
    this.#isDestroyed = true;
    for (const [crosschainKey, entry] of crosschainEntries) {
      if (entry.publisher === this) {
        crosschainEntries.delete(crosschainKey);
      }
    }
    this.#walletWatcher.destroy();
    this.#fallbackPollingScheduler?.destroy();
  }

  public markWalletActiveAndForcePoll() {
    if (this.#isDestroyed) return;

    this.#walletStatus = 'active';
    this.#fallbackPollingScheduler?.forceImmediatePoll();
  }

  #handleSocketConnect = () => {
    this.#fallbackPollingScheduler?.onSocketConnect();
  };

  #handleSocketDisconnect = () => {
    this.#fallbackPollingScheduler?.onSocketDisconnect();
  };

  #isWalletActive() {
    return this.#walletStatus === 'active';
  }

  /**
   * Called when a trace is invalidated. Balance updates received from `confirmed` finality level
   * may be stale, so we need to re-fetch actual balances from the network.
   */
  #handleTraceInvalidated = () => {
    logDebug('toncenter: trace invalidated, forcing balance re-poll', { address: this.#address });
    this.#fallbackPollingScheduler?.forceImmediatePoll();
  };

  #handleSocketBalanceUpdate: OnSocketBalancesUpdate = async (newBalances, blockByTokenAddress) => {
    if (this.#isDestroyed) return;
    if (!this.#fallbackPollingScheduler) return;

    this.#fallbackPollingScheduler.onSocketMessage();

    // Capture before flipping to `active`. `undefined` is the in-flight precheck, `inactive` is a
    // finished skip: neither has an HTTP snapshot, so the delta is the only fresh source until the
    // forced poll lands. `=== 'inactive'` alone dropped the first-funds event when it arrived
    // while `getIsWalletActive` was still running.
    const shouldApplyWithoutSnapshot = this.#walletStatus !== 'active';

    if (this.#walletStatus !== 'active') {
      this.#walletStatus = 'active';
      this.#fallbackPollingScheduler.forceImmediatePoll();
    }

    const config = getChainConfig(this.#chain);

    let chainBalances = this.#balances;

    // A stream on a non-standard chain usually receives its snapshot via the standard-chain
    // cross-chain fan-out rather than its own poll. The map is only a fallback: when this stream
    // has completed its own poll, its `#balances` are authoritative, and the map may legitimately
    // be empty (the standard-chain stream is inactive for wallets with no activity there). The map
    // holds only the entries of live standard-chain streams, so a stream started for the next
    // polling cycle waits for the new publication instead of inheriting the previous cycle's one.
    if (!chainBalances && config.chainStandard && config.chainStandard !== this.#chain) {
      const entry = crosschainEntries.get(buildCrosschainKey(this.#network, this.#chain, this.#address));
      chainBalances = entry?.balances;
      if (entry) {
        this.#balances = { ...entry.balances };
        for (const [tokenId, stamp] of Object.entries(entry.blocks)) {
          if (!this.#balanceBlockByTokenId.has(tokenId)) {
            this.#balanceBlockByTokenId.set(tokenId, { ...stamp, source: 'snapshot' });
          }
        }
      }
    }

    // Normally `this.#balances` must contain all balances before applying partial socket deltas.
    // For a wallet just activated by the socket, the delta is the only fresh source until HTTP APIs catch up.
    if (!chainBalances && !shouldApplyWithoutSnapshot) return;

    const tokenAddresses = await splitKnownAndUnknownTokens(newBalances);

    this.#setBalancesPartially(pick(newBalances, tokenAddresses.known), blockByTokenAddress);

    await this.#importUnknownTokens?.(this.#network, tokenAddresses.unknown, this.#sendUpdateTokens);

    if (this.#isDestroyed) return;

    this.#setBalancesPartially(pick(newBalances, tokenAddresses.unknown), blockByTokenAddress);
  };

  /** Fetches all balances when the socket is not connected or has just connected */
  #poll = async (isInitial?: boolean) => {
    try {
      this.#loadingListeners.runCallbacks(true);

      // True when a socket/activity wake flipped the stream to active while this precheck was
      // still in flight. The isInitial cross-chain skip below would otherwise return without
      // fetching this chain, and a non-standard EVM wallet that just received its first funds
      // would wait until restart.
      let wasWokenDuringPrecheck = false;

      if (!this.#walletStatus) {
        const isEnsured = await this.#ensureIsPollingNeeded!();

        if (!isEnsured && !this.#isWalletActive()) {
          logDebug('balanceStream: wallet is inactive, skip polling', this.#chain, this.#address);
          this.#walletStatus = 'inactive';
          return;
        }
        wasWokenDuringPrecheck = !isEnsured;
        this.#walletStatus = 'active';
      }

      if (this.#walletStatus === 'inactive') {
        return;
      }

      if (isInitial && this.#fetchCrosschainBalancesCb) {
        const config = getChainConfig(this.#chain);
        if (!config.chainStandard || config.chainStandard !== this.#chain) {
          if (!wasWokenDuringPrecheck) {
            return;
          }
        } else {
          // Capture the freshness version before awaiting, so a socket delta that arrives during the
          // fetch is recognised as newer than this snapshot.
          const pollVersion = ++this.#clock;
          const crosschainResult
            = await this.#fetchCrosschainBalancesCb?.(this.#network, this.#address, this.#sendUpdateTokens);
          if (this.#isDestroyed) return;

          if (crosschainResult) {
            const { balances: crosschainBalances, asOf: crosschainAsOf, blockByTokenId } = crosschainResult;
            const knownChains = getSupportedChains();
            const observedAt = Date.now();
            const publishedEntries = new Map<string, CrosschainEntry>();

            for (const [tokenId, balance] of Object.entries(crosschainBalances)) {
              const assetChain = getChainByTokenId(tokenId);

              // A tokenId moved after this request started is left to the poll the move forced. Socket deltas stamp only
              // the tokenIds of this chain, whose entry no stream reads.
              if (!knownChains.includes(
                assetChain,
              ) || pollVersion < (this.#balanceVersionByTokenId.get(tokenId) ?? -1)) {
                continue;
              }

              const crosschainKey = buildCrosschainKey(this.#network, assetChain, this.#address);
              let entry = publishedEntries.get(crosschainKey);
              if (!entry) {
                // The publication of another stream is replaced as a whole, so none of its tokenIds outlives it
                const currentEntry = crosschainEntries.get(crosschainKey);
                entry = currentEntry?.publisher === this
                  ? { publisher: this, balances: { ...currentEntry.balances }, blocks: { ...currentEntry.blocks } }
                  : { publisher: this, balances: {}, blocks: {} };
                publishedEntries.set(crosschainKey, entry);
              }

              entry.balances[tokenId] = balance;
              const block = blockByTokenId?.[tokenId];
              if (block === undefined) {
                delete entry.blocks[tokenId];
              } else {
                entry.blocks[tokenId] = { block, observedAt };
              }
            }

            for (const [crosschainKey, entry] of publishedEntries) {
              crosschainEntries.set(crosschainKey, entry);
            }

            this.#setAllBalances(crosschainBalances, pollVersion, crosschainAsOf, blockByTokenId);
            this.#balancesDeferred.resolve();
          }

          return;
        }
      }

      const throttledFetchBalances = this.#loadingConcurrencyLimiter?.wrap(this.#fetchBalancesCb)
        ?? this.#fetchBalancesCb;
      // Capture the freshness version before awaiting, so a socket delta that arrives during the
      // fetch is recognised as newer than this snapshot.
      const pollVersion = ++this.#clock;
      const result = await throttledFetchBalances(this.#network, this.#address, this.#sendUpdateTokens);
      if (this.#isDestroyed) return;

      const { balances: newBalances, asOf, blockByTokenId } = result;
      this.#setAllBalances(newBalances, pollVersion, asOf, blockByTokenId);
      this.#balancesDeferred.resolve();
    } finally {
      if (!this.#isDestroyed) {
        this.#loadingListeners.runCallbacks(false);
      }
    }
  };

  /**
   * True when the value stored for `tokenId` was observed after this snapshot was, so the snapshot
   * must not touch it however late it arrives. Only a snapshot that states its own instant can be
   * outranked: without one there is nothing to compare, and `#clock` decides as before.
   */
  #isOutrankedByTokenIdStamp(tokenId: string, snapshotAsOf?: number) {
    if (snapshotAsOf === undefined) return false;
    const storedAsOf = this.#balanceAsOfByTokenId.get(tokenId);
    return storedAsOf !== undefined && storedAsOf > snapshotAsOf;
  }

  #isOutrankedByBlockStamp(tokenId: string, snapshotBlocks?: Record<string, number>) {
    if (snapshotBlocks === undefined) return false;
    const stamp = this.#balanceBlockByTokenId.get(tokenId);
    if (!stamp) return false;

    const snapshotBlock = snapshotBlocks[tokenId];
    return snapshotBlock === undefined
      ? stamp.source === 'socket' && Date.now() - stamp.observedAt < MISSING_POSITION_BLOCK_TIMEOUT
      : snapshotBlock < stamp.block && Date.now() - stamp.observedAt < OLDER_POSITION_BLOCK_TIMEOUT;
  }

  #isOutrankedBySnapshot(
    tokenId: string,
    pollVersion: number,
    snapshotAsOf?: number,
    snapshotBlocks?: Record<string, number>,
  ) {
    if (this.#balanceBlockByTokenId.has(tokenId) && snapshotBlocks?.[tokenId] !== undefined) {
      return this.#isOutrankedByBlockStamp(tokenId, snapshotBlocks);
    }

    return this.#isOutrankedByTokenIdStamp(tokenId, snapshotAsOf)
      || this.#isOutrankedByBlockStamp(tokenId, snapshotBlocks)
      || pollVersion < (this.#balanceVersionByTokenId.get(tokenId) ?? -1);
  }

  /**
   * Records the block of an accepted snapshot. A socket stamp rises to the snapshot's block and keeps the socket's
   * observation instant, so it expires on the socket's schedule. Snapshot stamps use the accepted block and current
   * instant. A snapshot without a block removes either stamp.
   */
  #carryBlockStamp(tokenId: string, snapshotBlock: number | undefined) {
    const stamp = this.#balanceBlockByTokenId.get(tokenId);

    if (snapshotBlock === undefined) {
      this.#balanceBlockByTokenId.delete(tokenId);
    } else if (stamp?.source === 'socket') {
      this.#balanceBlockByTokenId.set(tokenId, { ...stamp, block: Math.max(stamp.block, snapshotBlock) });
    } else {
      this.#balanceBlockByTokenId.set(tokenId, { block: snapshotBlock, observedAt: Date.now(), source: 'snapshot' });
    }
  }

  #setAllBalances(
    newBalances: ApiBalanceByTokenId,
    pollVersion: number,
    snapshotAsOf?: number,
    snapshotBlocks?: Record<string, number>,
  ) {
    let hasOutrankedTokenId = false;
    for (const tokenId of Object.keys(this.#balances ?? {})) {
      if (this.#isOutrankedBySnapshot(tokenId, pollVersion, snapshotAsOf, snapshotBlocks)) {
        hasOutrankedTokenId = true;
        break;
      }
    }

    // Fast path: nothing advanced the clock since this poll captured its version and no stored
    // value outranks the snapshot, so the snapshot is a straight full replace. Clearing
    // the maps keeps them bounded; empty reads as "oldest", the safe default for the next write.
    // Block stamps go to the replacing values, or leave with the tokenIds the snapshot drops.
    if (this.#clock === pollVersion && !hasOutrankedTokenId) {
      this.#balanceVersionByTokenId.clear();
      this.#balanceAsOfByTokenId.clear();
      for (const tokenId of this.#balanceBlockByTokenId.keys()) {
        if (!(tokenId in newBalances)) {
          this.#balanceBlockByTokenId.delete(tokenId);
        }
      }
      for (const tokenId of Object.keys(newBalances)) {
        this.#carryBlockStamp(tokenId, snapshotBlocks?.[tokenId]);
        if (snapshotAsOf !== undefined) {
          this.#balanceAsOfByTokenId.set(tokenId, snapshotAsOf);
        }
      }
      if (!areDeepEqual(this.#balances, newBalances)) {
        this.#balances = newBalances;
        this.#updateListeners.runCallbacks(this.#balances, 'poll');
      }
      return;
    }

    // Slow path: a newer write interleaved; merge per-tokenId, provenance first and clock second.
    const merged: ApiBalanceByTokenId = {};

    // Keep tokenIds that a newer source updated and that this snapshot does not refresh.
    for (const tokenId of Object.keys(this.#balances ?? {})) {
      if (!(tokenId in newBalances)
        && this.#isOutrankedBySnapshot(tokenId, pollVersion, snapshotAsOf, snapshotBlocks)) {
        merged[tokenId] = this.#balances![tokenId];
      }
    }

    // Apply this snapshot's tokenIds unless a newer source already wrote a fresher value.
    for (const [tokenId, balance] of Object.entries(newBalances)) {
      if (!this.#isOutrankedBySnapshot(tokenId, pollVersion, snapshotAsOf, snapshotBlocks)) {
        merged[tokenId] = balance;
        this.#balanceVersionByTokenId.set(tokenId, pollVersion);
        this.#carryBlockStamp(tokenId, snapshotBlocks?.[tokenId]);
        if (snapshotAsOf === undefined) {
          // A stamp describes the value it was stored with. This source states no instant, so the
          // tokenId's provenance is unknown again and `#clock` alone ranks it, as it does everywhere
          // no instant is available. Keeping the previous entry would rank this value by an
          // instant it was never observed at.
          this.#balanceAsOfByTokenId.delete(tokenId);
        } else {
          this.#balanceAsOfByTokenId.set(tokenId, snapshotAsOf);
        }
      } else if (this.#balances && tokenId in this.#balances) {
        // A tokenId the stream dropped after this snapshot started stays dropped
        merged[tokenId] = this.#balances[tokenId];
      }
    }

    // Forget entries for tokenIds that are no longer present to keep the maps bounded.
    for (const tokenId of this.#balanceVersionByTokenId.keys()) {
      if (!(tokenId in merged)) {
        this.#balanceVersionByTokenId.delete(tokenId);
      }
    }
    for (const tokenId of this.#balanceAsOfByTokenId.keys()) {
      if (!(tokenId in merged)) {
        this.#balanceAsOfByTokenId.delete(tokenId);
      }
    }
    for (const tokenId of this.#balanceBlockByTokenId.keys()) {
      if (!(tokenId in merged)) {
        this.#balanceBlockByTokenId.delete(tokenId);
      }
    }

    if (!areDeepEqual(this.#balances, merged)) {
      this.#balances = merged;
      this.#updateListeners.runCallbacks(this.#balances, 'poll');
    }
  }

  #setBalancesPartially(newBalances: BalanceByTokenAddress, blockByTokenAddress: Record<string, number>) {
    const newByTokenId = balanceByTokenAddressToByTokenId(this.#chain, newBalances);
    const blockByTokenId = balanceByTokenAddressToByTokenId(this.#chain, blockByTokenAddress);

    // Keep only the tokenIds whose value actually changes. A no-op re-emit (the same value pushed
    // again at a later finality) must not advance `#clock` or any tokenId version, otherwise it would
    // out-version and block a genuinely fresher in-flight poll in `#setAllBalances`.
    const changedByTokenId: ApiBalanceByTokenId = {};
    const observedAt = Date.now();
    for (const [tokenId, balance] of Object.entries(newByTokenId)) {
      const block = blockByTokenId[tokenId];
      const stamp = this.#balanceBlockByTokenId.get(tokenId);
      if (block !== undefined && stamp && block < stamp.block
        && observedAt - stamp.observedAt < OLDER_POSITION_BLOCK_TIMEOUT) {
        continue;
      }
      if (block !== undefined) {
        this.#balanceBlockByTokenId.set(tokenId, {
          block: Math.max(stamp?.block ?? block, block), observedAt, source: 'socket',
        });
      }
      if (!this.#balances || this.#balances[tokenId] !== balance) {
        changedByTokenId[tokenId] = balance;
        if (block === undefined) {
          this.#balanceBlockByTokenId.delete(tokenId);
        }
      }
    }

    const changedTokenIds = Object.keys(changedByTokenId);
    if (!changedTokenIds.length) {
      return;
    }

    // A genuine socket delta is the newest data at apply time, so its changed tokenIds are stamped now,
    // both on the client clock and with the observation instant a later snapshot is ranked against.
    const version = ++this.#clock;
    for (const tokenId of changedTokenIds) {
      this.#balanceVersionByTokenId.set(tokenId, version);
      this.#balanceAsOfByTokenId.set(tokenId, observedAt);
    }

    this.#balances = {
      ...this.#balances,
      ...changedByTokenId,
    };
    this.#updateListeners.runCallbacks(this.#balances, 'socket');
  }
}

/**
 * When an incoming token transfer arrives, the socket triggers assets balance updates in a quick succession.
 * To avoid excessive UI updates, we throttle the balance updates.
 */
function throttleSocketBalanceUpdates(onUpdate: OnSocketBalancesUpdate): BalanceUpdateCallback {
  let pendingUpdates: BalanceByTokenAddress = {};
  let pendingBlocks: Record<string, number> = {};

  const notifyThrottled = throttle(() => {
    const updates = pendingUpdates;
    const blocks = pendingBlocks;
    pendingUpdates = {};
    pendingBlocks = {};
    onUpdate(updates, blocks);
  }, SOCKET_THROTTLE_DELAY, false);

  return ({ tokenAddress, balance, blockNumber }) => {
    const address = tokenAddress ?? VIRTUAL_ADDRESS;
    const pendingBlock = pendingBlocks[address];
    if (blockNumber !== undefined && pendingBlock !== undefined && blockNumber < pendingBlock) return;

    pendingUpdates[address] = balance;
    if (blockNumber === undefined) {
      delete pendingBlocks[address];
    } else {
      pendingBlocks[address] = blockNumber;
    }
    notifyThrottled();
  };
}

async function splitKnownAndUnknownTokens(balances: BalanceByTokenAddress) {
  await tokensPreload.promise;

  const known: string[] = [];
  const unknown: string[] = [];

  for (const tokenAddress of Object.keys(balances)) {
    if (tokenAddress === VIRTUAL_ADDRESS || getTokenByAddress(tokenAddress)) {
      known.push(tokenAddress);
    } else {
      unknown.push(tokenAddress);
    }
  }

  return { known, unknown };
}

function buildCrosschainKey(network: ApiNetwork, chain: ApiChain, address: string) {
  return `${network}:${chain}:${address.toLowerCase()}`;
}

function balanceByTokenAddressToByTokenId<T>(chain: ApiChain, byAddress: Record<string, T>) {
  const byTokenId: Record<string, T> = {};

  for (const [tokenAddress, balance] of Object.entries(byAddress)) {
    const tokenId = tokenAddress === VIRTUAL_ADDRESS
      ? getChainConfig(chain).nativeToken.tokenId
      : buildTokenId(chain, tokenAddress);
    byTokenId[tokenId] = balance;
  }

  return byTokenId;
}
