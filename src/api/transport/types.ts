import type {
  ApiActivity,
  ApiBalanceByTokenId,
  ApiChain,
  ApiCurrencyRates,
  ApiFetchActivitySliceOptions,
  ApiMarketAssetsResponse,
  ApiNetwork,
  ApiNft,
  ApiStakingCommonData,
  ApiTokenPriceDetails,
  ApiUpdateBalances,
  ApiUpdateNewActivities,
  ApiUpdateStaking,
  ApiVestingInfo,
  ApiWalletInfo,
  OnApiUpdate,
} from '../types';

/**
 * Off-catalog fungible metadata (ApiToken essentials). Activities/balances keep only `tokenId`;
 * full payloads live in sibling sidecar Records — mirrors backend `TransportToken`.
 */
export type TransportToken = {
  name: string;
  symbol: string;
  tokenId: string;
  decimals: number;
  /** A chain of the backend, which this build of the wallet may not support */
  chain: string;
  type?: 'lp_token' | 'legacy_token' | 'token_2022';
  tokenAddress?: string;
  image?: string;
  priceUsd?: number;
  /**
   * TON: the hex hash of the code of the minter, which tells a priceless or service token (`PRICELESS_TOKEN_HASHES`).
   * Read only for a token whose symbol names an LP, staked or pool token (legacy `updateTokenHashes`).
   */
  codeHash?: string;
};

/**
 * Wallet asset snapshot: balances by tokenId + optional token sidecar: the off-catalog tokens, and a catalog token with
 * the chain data the catalog lacks: the `type` of Solana Token-2022, which a transfer needs, and the `codeHash` of TON.
 */
export type TransportWalletAssetsResult = {
  balances: ApiBalanceByTokenId;
  tokens?: Record<string, TransportToken>;
};

export type TransportActivitySliceResult = {
  activities: ApiActivity[];
  hasMore: boolean;
  /**
   * Given to a page that shows nothing although the history has more: where the page ran out, the `toTimestamp` of the
   * next page (`readPastEmptyActivityPages`). The page after any other one is asked for before its oldest activity.
   */
  nextToTimestamp?: number;
  /** Off-catalog tokens referenced by this page, keyed by tokenId. */
  tokens?: Record<string, TransportToken>;
  /** NFTs referenced by this page, keyed by the `nftAddress` of their activities: the chain and the address */
  nfts?: Record<string, ApiNft>;
};

export type TransportNftSliceResult = {
  nfts: ApiNft[];
  hasMore: boolean;
  /**
   * Given where the backend keeps the listing (the TON NFT sync). While `hasMore`, `getAccountNfts` continues the
   * listing from it; on the last page it names the state the listing reached.
   */
  cursor?: string;
};

export type TransportGetWalletBalanceParams = {
  network: ApiNetwork;
  chain: ApiChain;
  address: string;
};

export type TransportGetWalletAssetsParams = {
  network: ApiNetwork;
  chain: ApiChain;
  address: string;
};

export type TransportGetAccountNftsParams = {
  accountId: string;
  collectionAddress?: string;
  offset?: number;
  limit?: number;
  /** The `cursor` of the previous page, which continues its listing in place of `offset` */
  cursor?: string;
  chain?: ApiChain;
};

// A signal cannot go over the socket: the caller races the request against it
export type TransportFetchActivitySliceParams = Omit<ApiFetchActivitySliceOptions, 'signal'>;

export type TransportFetchActivityDetailsParams = {
  accountId: string;
  activity: ApiActivity;
};

/**
 * The pending activities the app holds that the snapshot of its subscription did not carry. The backend pushes the
 * rows it owns among them (swaps, perps) as they are now, and follows them from then on.
 */
export type TransportRefreshHeldActivitiesParams = {
  accountId: string;
  activityIds: string[];
};

export type TransportRefreshHeldActivitiesResult = {
  /**
   * The swaps among the activities the subscribed wallets have no row of. The backend deletes a swap nobody paid once
   * it expired, so the app ends one it holds as expired, as it did when the swap history answered 404.
   */
  missingActivityIds: string[];
};

/**
 * A wallet of a subscribed account the backend reads again now: its balances, and the sources of its feed that change
 * with an action of the user (the staking of a TON wallet)
 */
export type TransportRefreshWalletParams = {
  accountId: string;
  chain: ApiChain;
};

/** The staking of the TON wallet: the payload of `updateStaking` without `type` */
export type TransportTonStakingEvent = Omit<ApiUpdateStaking, 'type'>;

export type TransportTonResolveMfaExtensionAddressParams = {
  network: ApiNetwork;
  walletAddress: string;
};

/** Same payload as HTTP `GET /market/assets`. */
export type TransportGetMarketDataParams = {
  langCode?: string;
};

/** Same payload as HTTP `GET /assets/prices`. */
export type TransportGetAssetsPricesResult = {
  catalogVersion: string;
  prices: Record<string, [number, number | null]>;
  rates?: ApiCurrencyRates;
  swapPolicyVersion?: string;
};

/** Same payload as HTTP `POST /assets`. */
export type TransportGetNonBackendAssetsParams = {
  assets: string[];
  langCode?: string;
};

export type TransportAccountSubscription = {
  accountId: string;
  wallets: { chain: ApiChain; address: string }[];
  /** The account the user has open: only it gets the events of its chains (`BackendTransportChainEventMaps`) */
  isActive?: boolean;
  /** What the events of the chains of an active account take beyond its wallets */
  chains?: Partial<BackendTransportChainSubscriptions>;
};

/**
 * Account snapshot returned in the subscribe acknowledgement.
 * Balances are those of every wallet (but the chains in `failedChains`); `nftsByChain` is the first NFT page per chain;
 * `activities` is the first page of the account-wide main history (already merged/sorted across wallets).
 * Per-token activity histories are not included — the UI preloads the top tokens after init.
 */
export type AccountInitData = {
  accountId: string;
  balancesByChain: Partial<Record<ApiChain, TransportWalletAssetsResult>>;
  /** Given to the account the user has open, for the chains that have NFTs */
  nftsByChain: Partial<Record<ApiChain, TransportNftSliceResult>>;
  activities: TransportActivitySliceResult;
  /**
   * The chains a part of the snapshot failed for, or was not read in time: what it carries of them is not all there
   * is. The app subscribes the account again until a snapshot comes without failures.
   */
  failedChains?: ApiChain[];
  /**
   * The chains of `failedChains` whose first page of the activities failed: the activities page lacks theirs and has
   * `hasMore`. The other chains of `failedChains` failed their balances or their first NFT page, which the snapshot
   * leaves out, and their activities are in the page.
   */
  failedActivityChains?: ApiChain[];
};

export type TransportSubscriptionHandlers = {
  onUpdate: OnApiUpdate;
  /**
   * Called with the subscribe ack snapshot on first subscribe and after every reconnect resubscribe. It is applied in
   * the same queue as the pushes, so a push never lands before the snapshot it follows. The pushes wait for the
   * returned promise: it settles once the snapshot is applied, and covers no loading that follows it.
   */
  onInit?: (initData: AccountInitData) => MaybePromise<void>;
  /**
   * Called when a subscribe of the account starts: the first one and every one after it (a reconnection, a retry
   * after a failure, a snapshot that a chain failed). It is applied in the same queue as the snapshots, so it comes
   * after the snapshot of the subscribe before it.
   */
  onSubscribe?: NoneToVoidFunction;
  /**
   * Called with an `activities` push when its turn in the queue comes. The push, and so everything that came after
   * it, is applied once the returned promise settles.
   */
  onBeforeActivitiesPush?: (update: BackendTransportPushEventMap['activities']) => MaybePromise<void>;
  /**
   * Applies an `nfts` push when its turn in the queue comes: it names what changed in the NFTs the snapshot and the
   * pushes before it gave, which only the loading of the NFTs knows how to apply. The pushes after it wait for the
   * returned promise.
   */
  onNftsPush?: (update: BackendTransportPushEventMap['nfts']) => MaybePromise<void>;
  onDisconnect?: NoneToVoidFunction;
};

export type TransportSubscription = {
  destroy(): void;
};

export type BackendTransportPushEvent = keyof BackendTransportPushEventMap;

/** The wire names of the RPCs and the events of a chain: `${chain}:${name}` */
export type ChainPrefixed<C extends string, M> = {
  [K in keyof M & string as `${C}:${K}`]: M[K];
};

/** The wallet of a TON account as the chain knows it */
export type TransportTonAccountEvent = {
  accountId: string;
  /** The domain the wallet is known by; `false` when it has none */
  domain: string | false;
  /** Whether the contract of the wallet is deployed */
  isInitialized: boolean;
};

/** The TON DNS domains the wallet owns, by the address of the NFT of each */
export type TransportTonDomainsEvent = {
  accountId: string;
  /** When each domain expires */
  expirationByAddress: Record<string, number>;
  /** The wallet each domain is linked to on the chain; a domain linked to none is absent */
  linkedAddressByAddress: Record<string, string>;
  nfts: Record<string, ApiNft>;
};

/**
 * The wallets the key of the TON wallet has under other wallet versions, as the chain knows them, by the address the
 * subscription named each by
 */
export type TransportTonWalletVersionsEvent = {
  accountId: string;
  wallets: Record<string, ApiWalletInfo>;
};

/** The vestings of the TON wallet: the same payload as HTTP `GET /vesting/:address` */
export type TransportTonVestingEvent = {
  accountId: string;
  vestingInfo: ApiVestingInfo[];
};

/**
 * TON events of the active account, heard through `sdk.ton.onEvent`; wire names keep the `ton:` prefix. An event
 * carries the whole value it is about: it comes once after every subscribe and again whenever the value changes.
 */
export type BackendTransportTonEventMap = {
  account: TransportTonAccountEvent;
  domains: TransportTonDomainsEvent;
  /** Comes to a subscription that names `versionAddresses` */
  walletVersions: TransportTonWalletVersionsEvent;
  /** Comes while the backend has vesting turned on */
  vesting: TransportTonVestingEvent;
  /** Comes on the mainnet, the only network the wallet stakes on */
  staking: TransportTonStakingEvent;
};

/** What the TON events of an account take beyond the address of its wallet */
export type TransportTonSubscription = {
  /**
   * The addresses the key of the wallet has under other wallet versions. The app derives them, so the key does not
   * reach the backend.
   */
  versionAddresses?: string[];
};

/** The wallet of a TRON account as the chain knows it */
export type TransportTronAccountEvent = {
  accountId: string;
  /** Whether a transfer of the wallet takes the signature of more than its own key */
  isMultisig: boolean;
};

/** TRON events of the active account, heard through `sdk.tron.onEvent`. They come as the TON ones do. */
export type BackendTransportTronEventMap = {
  account: TransportTronAccountEvent;
};

/** The events of every chain that has its own, by chain */
export type BackendTransportChainEventMaps = {
  ton: BackendTransportTonEventMap;
  tron: BackendTransportTronEventMap;
};

/** What the events of a chain take from the subscription of the account, for the chains whose events take anything */
export type BackendTransportChainSubscriptions = {
  ton: TransportTonSubscription;
};

/**
 * How the NFTs of a wallet changed from what the snapshot and the pushes before it gave. A change too large for one
 * push, and one the app cannot apply to the NFTs it holds, has it load the NFTs of the chain again instead.
 */
export type TransportNftsPush = {
  accountId: string;
  chain: ApiChain;
} & ({
  /** The NFTs the wallet got, and those whose data changed, as they are now */
  nfts: ApiNft[];
  /** The NFTs the wallet no longer owns */
  removedAddresses: string[];
} | {
  isReset: true;
});

/**
 * The pushes carry the same sidecars as the slices: off-catalog tokens referenced by the balances or the activities,
 * and the NFT payloads of activities that keep only `nftAddress`.
 */
export type BackendTransportPushEventMap = {
  balances: ApiUpdateBalances & { tokens?: Record<string, TransportToken> };
  nfts: TransportNftsPush;
  activities: ApiUpdateNewActivities & {
    tokens?: Record<string, TransportToken>;
    nfts?: Record<string, ApiNft>;
  };
} & ChainPrefixed<'ton', BackendTransportChainEventMaps['ton']>
& ChainPrefixed<'tron', BackendTransportChainEventMaps['tron']>;

/** TON chain RPCs exposed as `sdk.ton.*`; wire names keep the `ton:` prefix. */
export type BackendTransportTonRpcMap = {
  getCommonData: {
    params: undefined;
    result: ApiStakingCommonData;
  };
  resolveMfaExtensionAddress: {
    params: TransportTonResolveMfaExtensionAddressParams;
    result: string | undefined;
  };
};

/** The RPCs of every chain that has its own, by chain */
export type BackendTransportChainRpcMaps = {
  ton: BackendTransportTonRpcMap;
};

type BackendTransportCommonRpcMap = {
  getWalletBalance: {
    params: TransportGetWalletBalanceParams;
    result: bigint;
  };
  getWalletAssets: {
    params: TransportGetWalletAssetsParams;
    result: TransportWalletAssetsResult;
  };
  getAccountNfts: {
    params: TransportGetAccountNftsParams;
    result: TransportNftSliceResult;
  };
  fetchActivitySlice: {
    params: TransportFetchActivitySliceParams;
    result: TransportActivitySliceResult;
  };
  fetchActivityDetails: {
    params: TransportFetchActivityDetailsParams;
    result: ApiActivity;
  };
  refreshHeldActivities: {
    params: TransportRefreshHeldActivitiesParams;
    result: TransportRefreshHeldActivitiesResult;
  };
  refreshWallet: {
    params: TransportRefreshWalletParams;
    result: undefined;
  };
  getMarketData: {
    params: TransportGetMarketDataParams | undefined;
    result: ApiMarketAssetsResponse;
  };
  getAssetsPrices: {
    params: undefined;
    result: TransportGetAssetsPricesResult;
  };
  getNonBackendAssets: {
    params: TransportGetNonBackendAssetsParams;
    result: ApiTokenPriceDetails[];
  };
};

export type BackendTransportRpcMap = BackendTransportCommonRpcMap
  & ChainPrefixed<'ton', BackendTransportChainRpcMaps['ton']>;

export type BackendTransportRpcMethod = keyof BackendTransportRpcMap;
