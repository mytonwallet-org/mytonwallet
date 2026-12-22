import type { DieselStatus } from '../../global/types';
import type { AgentProtocolVersion } from '../../util/agent/agentOverride';
import type { StakingPoolConfig } from '../chains/ton/contracts/JettonStaking/StakingPool';
import type { ApiTonWalletVersion } from '../chains/ton/types';
import type { ApiChain, ApiCountryCode, ApiLoyaltyType, ApiMwCardType, ApiTokenWithPrice } from './misc';

export type ApiTokenPriceDetails = Pick<
  ApiTokenWithPrice, 'tokenId' | 'type' | 'priceUsd' | 'percentChange24h' | 'localizedName' | 'precision'
> & {
  tokenInfo?: {
    description?: string;
    localizedDescription?: string;
    marketCap?: number;
    supply?: {
      circulating?: number;
      total: number;
    };
    createdAt?: string;
    volume24h?: {
      sell: number;
      buy: number;
      percentChange?: number;
    };
    links?: { url: string; type?: 'telegram' | 'x' }[];
    aggregatorLinks?: { url: string; name: string }[];
    docsUrl?: string;
    sourceCodeUrl?: string;
  };
};

export interface ApiTokenDetails {
  description?: string;
  links?: ApiTokenLink[];
  /** Market data sites, with the display name supplied by the backend */
  aggregatorLinks?: { name: string; url: string }[];
  docsUrl?: string;
  sourceCodeUrl?: string;
  marketCap?: number;
  circulatingSupply?: number;
  totalSupply?: number;
  /** Unix seconds */
  createdAt?: number;
  volume24h?: ApiTokenVolume;
}

export interface ApiTokenLink {
  kind: 'x' | 'telegram' | 'website';
  url: string;
}

export interface ApiTokenVolume {
  total: number;
  buy: number;
  sell: number;
  /** A share, not a percentage: 0.8946 means +89.46%. Absent when the data source has no such stat. */
  change?: number;
}

export type ApiSwapDexRouterLabel = 'dedust-router-v2' | 'omniston' | 'jupiter' | 'uniswap' | 'lifi' | 'layerzero';

export type ApiSwapDexLabel = 'dedust' | 'ston';
export type ApiSwapCexLabel = 'changelly' | 'near-intents';
/** Which venue priced the swap. Independent of whether the two tokens share a chain. */
export type ApiSwapRouteType = 'dex' | 'cex';
export type ApiSwapFeeMode = 'extra' | 'included';

export type ApiSwapEstimateRequest = {
  langCode?: string;
  from: string;
  to: string;
  slippage?: number;
  fromAmount?: string;
  toAmount?: string;
  fromAddress?: string;
  toAddress?: string;
  cexLabel?: ApiSwapCexLabel;
  shouldTryDiesel?: boolean;
  swapVersion?: 1 | 2;
  toncoinBalance?: string;
  nativeBalance?: string;
  walletVersion?: ApiTonWalletVersion;
  isFromAmountMax?: boolean;
};

export type ApiSwapMinter = 'native' | `jetton:${string}`; // jetton:<raw_address>

export type ApiSwapProtocol = ([
  'dedust',
  'stonfi_v1',
  'stonfi_v2',
  // 'tonco',
  'memeslab',
  'tonfun',
])[number];

export type ApiSwapRoute = {
  pool_address: string;
  is_stable: boolean;
  in_minter: ApiSwapMinter;
  out_minter: ApiSwapMinter;
  in_amount: string;
  out_amount: string;
  network_fee: string;
  protocol_slug: ApiSwapProtocol;
};

export type ApiSwapEstimateVariant = {
  fromAmount: string;
  toAmount: string;
  toMinAmount: string;
  impact: number;
  dexLabel?: ApiSwapDexLabel;
  other?: ApiSwapEstimateVariant[];
  routes?: ApiSwapRoute[][];
  // Fees
  networkFee: string;
  realNetworkFee: string;
  swapFee: string;
  swapFeePercent: number;
  ourFee: string;
  dieselFee?: string;
};

/**
 * The diesel status of a backend swap estimate. `not-requested` means that the backend quoted no diesel and the chain
 * SDK may quote one; `swapEstimate` resolves it, so the app never gets it. `not-available` means that no diesel can pay
 * the swap, for example when the transaction sends native value on top of gas.
 */
export type ApiSwapEstimateDieselStatus = DieselStatus | 'not-requested';

export type ApiSwapDexEstimateResponse = {
  route: 'dex';
  chain?: ApiChain;
  from: string;
  to: string;
  fromAmount: string;
  toAmount: string;
  slippage?: number;
  fromAddress?: string;
  shouldTryDiesel?: boolean;
  toMinAmount: string;
  /** In percent; negative when the venue does not measure it */
  impact: number;
  dexLabel?: ApiSwapDexLabel;
  dexRouterLabel?: ApiSwapDexRouterLabel;
  dieselStatus: DieselStatus;
  other?: ApiSwapEstimateVariant[]; // Only in V2
  routes?: ApiSwapRoute[][]; // Only in V3
  // Fees
  networkFee: string;
  realNetworkFee: string;
  swapFee: string;
  swapFeePercent: number;
  ourFee: string;
  ourFeePercent: number;
  dieselFee?: string;
  /** EVM: Uniswap allowance is insufficient and approve is required before swap. */
  needsApprove?: boolean;
  /** The swap is submitted as an EIP-7702 batch. Set by `swapEstimate`. */
  needsBatch?: boolean;
};

export type ApiSwapCexEstimateResponse = {
  route: 'cex';
  cexLabel: ApiSwapCexLabel;
  providerName?: string;
  termsOfUseUrl?: string;
  privacyPolicyUrl?: string;
  amlKycPolicyUrl?: string;
  from: string;
  fromAmount: string;
  to: string;
  toAmount: string;
  swapFee: string;
  ourFee?: string;
  ourFeePercent?: number;
  ourFeeMode?: ApiSwapFeeMode;
  fromMin: string;
  fromMax: string;
};

export type ApiSwapHint =
  | { type: 'intermediate'; token: string }
  | { type: 'external'; providerName: string; url: string }
  | { type: 'oneToOneOffer' | 'oneToOneUnavailable'; title: string; description: string }
  | { type: 'oneToOne'; minimumAmount: string }
  | { type: 'betterRate'; additionalAmount: string; symbol: string }
  | { type: 'betterRateMinimum'; minimumAmount: string; symbol: string };

/** Present only for tester wallets; backend may attach more fields. */
export type ApiSwapEstimateDebug = {
  summary: string;
};

export type ApiSwapEstimateResponse = (
  | ApiSwapDexEstimateResponse
  | ApiSwapCexEstimateResponse
  | { error: string }
) & { hint?: ApiSwapHint; debug?: ApiSwapEstimateDebug };

export type ApiSwapEstimateRequestErrors = { errors: { msg: string }[] };

export type ApiSwapBuildTransactionRequest = {
  from: string;
  to: string;
  fromAmount: string;
  fromAddress: string;
  toAmount?: string;
  toMinAmount?: string;
  slippage?: number;
  dexLabel?: ApiSwapDexLabel;
  dexRouterLabel?: ApiSwapDexRouterLabel;
  swapVersion?: ApiSwapVersion;
  /** Which side of the trade the user fixed, so a finished swap can still be told which one it was. */
  swapMode?: 'exact_in' | 'exact_out';
  networkFee?: string;
  shouldTryDiesel?: boolean;
  dieselFee?: string;
  walletVersion?: ApiTonWalletVersion;
  routes?: ApiSwapRoute[][];
  /** TON address that owns/authenticates the backend swap history row; backend auth token is checked for it. */
  historyAddress?: string;
  /** CEX only: explicit provider label when caller intentionally selects a CEX provider. */
  cexLabel?: ApiSwapCexLabel;
  /** CEX only */
  toAddress?: string;
  /** CEX only */
  payoutExtraId?: string;
  /** Forwarded for both DEX and CEX */
  swapFee?: string;
  /** Client-side only: used by validateDexSwapTransfers, not consumed by the backend */
  ourFee?: string;
  /** Client-side only: from estimate; gates EIP-7702 approve+swap batching on EVM. */
  needsBatch?: boolean;
};

export type ApiSwapCexBuildRequest = Pick<ApiSwapBuildTransactionRequest,
  'fromAmount' | 'toAmount' | 'slippage' | 'swapMode' | 'networkFee' | 'swapFee' | 'cexLabel' | 'payoutExtraId'
> & {
  /** Token IDs keep the chain unambiguous even if a token contract is shared across networks. */
  from: string;
  to: string;
  toAddress: string;
};

export type ApiSwapTransfer = {
  toAddress: string;
  amount: string;
  payload: string;
};

export type ApiForeignStakingUnstakeTransferResponse = {
  toAddress: string;
  amount: string;
  payload?: string;
};

export type ApiForeignStakingProviderResponse = {
  name: string;
  provider: 'ts' | (string & {});
  amount: string;
  amountNative: string;
  apy: number;
  unstake: {
    builder: 'ts' | (string & {});
    tokenAddress?: string;
    ownerAddress: string;
    instantAvailable?: string;
  };
};

export type ApiForeignStakingByChainResponse = {
  chain: ApiChain;
  providers: ApiForeignStakingProviderResponse[];
};

export type ApiForeignStakingResponse = ApiForeignStakingByChainResponse[];

export type ApiEvmSwapCall = {
  to: string;
  value?: string;
  data: string;
};

export type ApiSwapBuildTransferResponse = {
  chain: ApiChain;
  id: string;
  transfers?: ApiSwapTransfer[];
  withDiesel?: boolean;
  // Solana specific
  transaction?: string;
  /** EVM EIP-7702 batch calls (approve + swap) */
  evmCalls?: ApiEvmSwapCall[];
  // LI.FI EVM specific
  transactionRequest?: ApiEvmSwapTransactionRequest;
};

export type ApiEvmSwapTransactionRequest = {
  from: string;
  to: string;
  chainId: number;
  data: string;
  value?: string;
  gasPrice?: string;
  gasLimit?: string;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
};

export type ApiSwapBuildTransactionResponse =
  | ({ route: 'dex' } & ApiSwapBuildTransferResponse)
  | ({ route: 'cex' } & ApiSwapCexCreateTransactionResponse);

export type ApiSwapExecuteTransactionResult = {
  swapId: string;
  success: boolean;
  signature: string;
  code: number;
  error?: string;
  inputAmountResult?: string;
  outputAmountResult?: string;
};

// Swap assets and history
export type ApiSwapAsset = {
  name: string;
  symbol: string;
  chain: string;
  tokenId: string;
  decimals: number;
  precision?: number;
  isPopular: boolean;
  priceUsd: number;
  priceUsdForTrade?: number;
  image?: string;
  tokenAddress?: string;
  keywords?: string[];
  color?: string;
  /** A small dim label to show in the UI right after the token name */
  label?: string;
};

export type ApiSwapTransactionId = {
  hash: string;
  chain: ApiChain;
};
export type ApiSwapTransactionIds = {
  outgoing?: ApiSwapTransactionId;
  incoming?: ApiSwapTransactionId;
};

export type ApiSwapHistoryItem = BaseApiSwapHistoryItem & {
  id: string;
  timestamp: number;
  lt?: number;
  ourFee?: string;
  ourFeeMode?: ApiSwapFeeMode;
  /**
   * Swap confirmation status
   * Both 'pendingTrusted' and 'pending' mean the swap is awaiting confirmation by the blockchain.
   * - 'pendingTrusted' — awaiting confirmation and trusted (initiated by our app).
   * - 'pending' — awaiting confirmation from an external/unauthenticated source.
   * - 'confirmed' — included in a shardblock but not yet finalized in the masterchain.
   *
   * There are two backends: ToncenterApi and our backend.
   * Swaps returned by ToncenterApi have the status 'pending'.
   * Swaps returned by our backend also have the status 'pending', but they are meant to be 'pendingTrusted'.
   * When an activity reaches the `GlobalState`, it already has the correct status set.
   *
   * TODO: Replace the status 'pending' with 'pendingTrusted' on our backend once all clients are updated.
   */
  status: 'pending' | 'pendingTrusted' | 'confirmed' | 'completed' | 'failed' | 'expired';
  /** Submitted source-chain message/transaction hash echoed by the backend when known. */
  msgHash?: string;
  hashes: string[];
  transactionIds: ApiSwapTransactionIds;
  isCanceled?: boolean;
  cexLabel?: ApiSwapCexLabel;
  /**
   * Set on the swap the backend keeps for a Futures deposit paid through NEAR Intents, with the journal activity the
   * deposit funds. Its `to` is HyperCore USDC, which is no token or chain of the wallet. The row never shows: the SDK
   * hides it and writes what it says on the transfer of the deposit (`extra.perpsDeposit`). A platform only stores it
   * and hands it back, which keeps the polling of pending swaps asking about it.
   */
  perpsDeposit?: { activityId: string };
  /** Provider settlement is separate from the requested token and quoted amount. */
  layerzero?: { quoteId: string; status?: string };
  lifi?: {
    outcome?: 'completed' | 'partial' | 'refunded';
    quotedTo: string;
    quotedToAmount: string;
    received?: {
      chain: ApiChain;
      tokenAddress: string;
      symbol: string;
      decimals: number;
      amount: string;
    };
  };
  cex?: {
    /** The address to send the "from" token to */
    payinAddress: string;
    /** The address where the "to" token will be sent to */
    payoutAddress: string;
    /** The memo to use with the "from" token sending transaction */
    payinExtraId?: string;
    status: ApiSwapCexTransactionStatus;
    transactionId: string;
    providerName?: string;
    supportUrl?: string;
    supportEmail?: string;
  };
};

export type BaseApiSwapHistoryItem = {
  from: string;
  fromAmount: string;
  fromAddress: string;
  to: string;
  toAmount: string;
  /** The real fee in the chain's native token */
  networkFee: string;
  swapFee: string;
};

// Cross-chain centralized swap
type ApiSwapCexTransactionStatus = 'new' | 'waiting' | 'confirming' | 'exchanging' | 'sending' | 'finished'
  | 'failed' | 'refunded' | 'hold' | 'overdue' | 'expired';

export type ApiSwapCexCreateTransactionRequest = {
  from: string;
  fromAmount: string;
  /** Source-chain address, when the account can supply it. */
  fromAddress?: string;
  /** TON address that owns/authenticates the backend swap history row; backend auth token is checked for it. */
  historyAddress?: string;
  cexLabel?: ApiSwapCexLabel;
  to: string;
  /** Any chain address */
  toAddress: string;
  payoutExtraId?: string;
  /** From the estimate request */
  swapFee: string;
  /** Measured in the "from" chain's native token */
  networkFee?: string;
};

export type ApiSwapCexCreateTransactionResponse = {
  request: ApiSwapCexCreateTransactionRequest;
  swap: ApiSwapHistoryItem;
};

// Staking
export type ApiStakingJettonPool = {
  pool: string;
  poolConfig: StakingPoolConfig;
  token: string;
  periods: {
    period: number;
    unstakeCommission: number;
    token: string;
  }[];
};

/** Note: all the timestamps are in Unix seconds */
export type ApiStakingCommonResponse = {
  liquid: {
    currentRate: number;
    nextRoundRate: number;
    collection?: string;
    apy: number;
    /** The string is a floating point number */
    available: string;
    /** The string is a floating point number */
    tvl: string;
    totalStakers: number;
    loyaltyApy: Record<ApiLoyaltyType, number>;
  };
  round: {
    start: number;
    end: number;
    unlock: number;
  };
  prevRound: {
    start: number;
    end: number;
    unlock: number;
  };
  jettonPools: Omit<ApiStakingJettonPool, 'poolConfig'>[];
  ethena: {
    apy: number;
    apyVerified?: number;
    rate: number;
    isDisabled?: boolean;
  };
};

/** Note: all timestamps are in Unix milliseconds */
export type ApiStakingCommonData = Override<ApiStakingCommonResponse, {
  liquid: Override<ApiStakingCommonResponse['liquid'], {
    available: bigint;
    tvl: bigint;
  }>;
  jettonPools: ApiStakingJettonPool[];
}>;

export type ApiSite = {
  url: string;
  name: string;
  icon: string;
  manifestUrl: string;
  description: string;
  canBeRestricted: boolean;
  isExternal: boolean;
  isFeatured?: boolean;
  isVerified?: boolean;
  categoryId?: number;

  extendedIcon?: string;
  badgeText?: string;
  withBorder?: boolean;
  borderColor?: [string, string?];
};

export type ApiSiteCategory = {
  id: number;
  name: string;
};

// Prices
export type ApiPriceHistoryPeriod = '1D' | '7D' | '1M' | '3M' | '1Y' | 'ALL';

// Vesting
export type ApiVestingPartStatus = 'frozen' | 'ready' | 'unfrozen' | 'missed';

export type ApiVestingInfo = {
  id: number;
  title: string;
  startsAt: Date;
  initialAmount: number;
  parts: {
    id: number;
    time: string;
    timeEnd: string;
    amount: number;
    status: ApiVestingPartStatus;
  }[];
};

export type ApiCardInfo = {
  all: number;
  notMinted: number;
  /** Added by the SDK when this tier is empty and the campaign has another wave. */
  isAwaitingWave?: boolean;
  /** In units of the payment token, already discounted when `discount.isApplied` */
  price: number;
  /** Only present for native GRAM, which has no jetton master */
  paymentTokenId?: 'ton:native';
  /** Only for USD₮, the jetton master as in its token id, without the testnet flag */
  tokenAddress?: string;
  /** Mint start time as an ISO 8601 UTC date-time string. */
  startsAt?: string;
  discount?: {
    percent: number;
    /** Whether the current account gets the discount on its first card of this type */
    isApplied: boolean;
  };
};

export type ApiCardsInfo = Record<ApiMwCardType, ApiCardInfo>;

export type ApiAccountConfig = {
  cardsInfo?: ApiCardsInfo;
  testCardReturns?: {
    ownerAddress: string;
    nftAddresses: string[];
    /** Unix time in milliseconds */
    expiresAt: number;
  };
  cardMintWave?: {
    mintId: number;
    current: number;
    total: number;
    remaining: number;
    nextPrices?: Partial<Record<ApiMwCardType, number>>;
  };
  activePromotion?: ApiPromotion;
  infoBanners?: ApiInfoBannerPromotion[];
  isMfaEnabled?: boolean;
  /**
   * How long, in milliseconds, the clients spread their account-config requests when a mint countdown ends. The SDK
   * takes it from 0 to 60 000, keeps the last one it got, and falls back to its default without it.
   */
  mintStartPollJitterMs?: number;
  /**
   * How often, in milliseconds, a focused client polls the account config while the backend sends this. The SDK takes
   * it from 15 000 to 300 000 and polls at its own pace without it.
   */
  accountConfigPollIntervalMs?: number;
  /**
   * Whether a wallet short of TON may pay for a card gaslessly, with the network fee taken in the payment token.
   * A switch for the mint alone, on top of the token's own gasless support. Absent means no.
   */
  isMintGaslessEnabled?: boolean;
};

export type ApiSwapVersion = 2 | 3;

export type ApiPromotion = ApiCardOverlayPromotion | ApiInfoBannerPromotion;

export type ApiForeignStakingPromotion = {
  id: string;
  kind: 'foreignStaking';
  foreignStaking: {
    chain: ApiChain;
    providerName: string;
    amount: string;
    symbol: string;
    apy: number;
    stakingApy: number;
  };
  infoBanner: ApiInfoBannerPromotion['infoBanner'];
  linkedBannerId: string;
  cardOverlay?: never;
  modal?: never;
};

export type ApiInfoBannerPromotion = {
  id: string;
  kind: 'infoBanner';
  infoBanner: {
    /** Text fields are localization keys, or already localized backend text. */
    title: string;
    textValues?: Record<string, string>;
    /** Inline Markdown, including emphasis. */
    description: string;
    actionButton: {
      title: string;
    } & ({
      onClickAction: 'openEarn' | 'openAppStore' | 'openMintCardModal';
    } | {
      onClickAction: 'openInAppBrowser';
      url: string;
    } | {
      onClickAction: 'unstakeForeign';
      chain: ApiChain;
      providerName: string;
    });
  };
  cardOverlay?: never;
  modal?: never;
};

export type ApiCardOverlayPromotion = {
  id: string;
  kind: 'cardOverlay';
  cardOverlay: {
    mascotIcon?: {
      url: string;
      top: number;
      right: number;
      height: number;
      width: number;
      rotation: number;
    };
    onClickAction: 'openPromotionModal' | 'openMintCardModal';
  };
  modal?: {
    backgroundImageUrl: string;
    backgroundFallback: string;
    heroImageUrl?: string;
    title: string;
    titleColor?: string;
    description: string;
    descriptionColor?: string;
    availabilityIndicator?: string;
    actionButton?: {
      title: string;
      url: string;
    };
  };
};

/** A place in the app that opens support: in-app support where the backend config lists it, Telegram elsewhere */
export type ApiAgentSupportEntryPoint =
  | 'settings'
  | 'agentChatMenu'
  | 'agentStarterHint'
  | 'agentChatListHint'
  | 'agentChatListHeadset';

export type ApiBackendConfig = {
  isLimited: boolean;
  /** Narrower than `isLimited`: covers only swaps and the on-ramp. Absent on older backends */
  isSwapAndOnRampLimited?: boolean;
  isCopyStorageEnabled?: boolean;
  supportAccountsCount?: number;
  now: number;
  country: ApiCountryCode;
  isUpdateRequired: boolean;
  isVestingEnabled?: boolean;
  isWebSocketEnabled?: boolean;
  // Enables the L1 client-side negative-verdict cache + EVM untrackable-address registry
  // (retry-break on deterministic 4xx). Absent/false = safe legacy behavior. Global kill switch.
  isNegVerdictCacheEnabled?: boolean;
  isTonConnectAnalyticsEnabled?: boolean;
  swapVersion?: ApiSwapVersion;
  seasonalTheme?: 'newYear' | 'valentine';
  knowledgeBaseVersion?: string;
  agentProtocolVersion?: AgentProtocolVersion;
  preferredAgent?: 'local' | 'online' | 'hybrid';
  enabledFeatures?: string[];
  /** All five entry points open in-app support. An older field that `agentSupportEntryPoints` decides once present */
  isAgentSupportEnabled?: boolean;
  /** The entry points where this client opens in-app support; every other one opens support in Telegram */
  agentSupportEntryPoints?: string[];
  // Lower-case currency codes the on/off-ramp surfaces may offer; the client may only narrow its own baseline with it
  allowedOnOffRampCurrencies?: string[];
  // Names of the compliance features the client must hide. Absent on backends that do not send it
  restrictedFeatures?: string[];
  /**
   * What Futures allows in the client's region: everything, closing and withdrawing, or withdrawing only. The backend
   * refuses anything else with `PerpsRegionCloseOnly` or `PerpsRegionRestricted`. Absent on backends that refuse
   * nothing.
   */
  perpsRegionAccess?: 'available' | 'close_only' | 'restricted';
  /**
   * Whether the wallet loads the account data through the backend transport: only `true` turns it on. The SDK reports
   * it in `updateConfig`, and the app switches the SDK (`setIsTransportEnabled`).
   */
  isTransportEnabled?: boolean;
};
