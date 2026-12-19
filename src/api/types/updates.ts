import type { AccountType, GlobalState } from '../../global/types';
import type { ApiUpdateAgentV2 } from '../agentV2/types';
import type { ApiTonWalletVersion } from '../chains/ton/types';
import type { TonConnectProof } from '../dappProtocols/adapters';
import type {
  WcPayMerchant,
  WcPayPaymentAmount,
  WcPayPaymentInfo,
  WcPayPaymentOption,
} from '../dappProtocols/adapters/walletConnect/types';
import type { ApiParsedSignDataCellPreview } from '../dappProtocols/signDataCellPreview';
import type { StoredDappConnection } from '../dappProtocols/storage';
import type { UnifiedSignDataPayload } from '../dappProtocols/types';
import type { ApiActivity } from './activities';
import type { ApiAddonUpdate } from './addons';
import type {
  ApiAccountConfig,
  ApiAgentSupportEntryPoint,
  ApiBackendConfig,
  ApiForeignStakingPromotion,
  ApiInfoBannerPromotion,
  ApiSwapAsset,
  ApiSwapVersion,
  ApiVestingInfo,
} from './backend';
import type { ApiEmulationResult } from './emulation';
import type { ApiAnyDisplayError } from './errors';
import type {
  ApiBalanceByTokenId,
  ApiChain,
  ApiCountryCode,
  ApiCurrencyRates,
  ApiDappConnectionType,
  ApiDappTransfer,
  ApiDerivation,
  ApiNft,
  ApiStakingState,
  ApiTokenWithPrice,
  ApiWalletWithVersionInfo,
} from './misc';
import type { ApiOperation } from './operations';
import type {
  ApiPerpsAssetId, ApiPerpsExecutePositionResult, ApiPerpsGetAssetsResult, ApiPerpsLivePrice,
} from './perps';
import type { ApiPerpsAccountSnapshot, ApiPerpsOperation } from './perpsTrading';
import type { ApiMfaRecoveryState, ApiTonWallet } from './storage';
import type { ApiCheckTransactionDraftResult } from './transfer';

export type ApiUpdateBalances = {
  type: 'updateBalances';
  accountId: string;
  chain: ApiChain;
  balances: ApiBalanceByTokenId;
};

export type ApiUpdateInitialActivities = {
  type: 'initialActivities';
  accountId: string;
  chain: ApiChain;
  mainActivities: ApiActivity[];
  mainHistoryHasMore?: boolean;
  /** The dictionary may contain not all tokens of the given chain */
  byTokenId: Record<string, ApiActivity[]>;
};

/** Backend-transport account snapshot: one already-merged main-history page for all wallets. */
export type ApiUpdateInitialAccountActivities = {
  type: 'initialAccountActivities';
  accountId: string;
  activities: ApiActivity[];
  hasMore: boolean;
  /**
   * The chains the page covers, given when it lacks some chains of the account: those the transport does not serve,
   * which the wallet reads itself, and those the snapshot failed for, which the next one brings. The others report as
   * chains do (`initialActivities`), and the page and its `hasMore` concern these chains alone.
   */
  chains?: ApiChain[];
};

export type ApiUpdateNewActivities = {
  type: 'newActivities';
  accountId: string;
  chain?: ApiChain;
  activities: ApiActivity[];
  /**
   * The UI must replace all the pending activities in the given chain with the given activities. This is except to
   * local activities, but if a pending activity matchers a local activity, it replaces that local activity.
   *
   * Omitted if the update does not change the list of pending actions (the UI should keep the old list).
   *
   * Doesn't contain activities with the hashes of the current or past confirmed activities.
   *
   * There is no separate update for pending activities, because confirmed activities replace pending activities, so the
   * UI should handle both changes in one update.
   */
  pendingActivities?: readonly ApiActivity[];
};

export type ApiUpdateNewLocalActivities = {
  type: 'newLocalActivities';
  accountId: string;
  activities: ApiActivity[];
};

export type ApiTokenUpdateKind = 'fromCache' | 'full' | 'partial';

export type ApiUpdateTokens = {
  type: 'updateTokens';
  kind: ApiTokenUpdateKind;
  /** Full for `fromCache` and `full`; contains only changed tokens for `partial` */
  tokens: Record<string, ApiTokenWithPrice>;
  /** Initial discovery may omit separately cached tokens. Omissions are not deletions only when true. */
  isIncomplete?: boolean;
  /** Included tokens whose numeric prices are placeholders, not fetched quotes. */
  unpricedTokenIds?: string[];
  removedTokenIds?: string[];
};

export type ApiUpdateSwapTokens = {
  type: 'updateSwapTokens';
  tokens: Record<string, ApiSwapAsset>;
};

export type ApiUpdateCurrencyRates = {
  type: 'updateCurrencyRates';
  rates: ApiCurrencyRates;
};

export type ApiUpdateCreateTransaction = {
  type: 'createTransaction';
  promiseId: string;
  toAddress: string;
  amount: bigint;
  comment?: string;
  rawPayload?: string;
  stateInit?: string;
  checkResult: ApiCheckTransactionDraftResult;
};

export type ApiUpdateCompleteTransaction = {
  type: 'completeTransaction';
  activityId: string;
};

export type ApiUpdateCreateSignature = {
  type: 'createSignature';
  promiseId: string;
  dataHex: string;
};

export type ApiUpdateShowError = {
  type: 'showError';
  error?: ApiAnyDisplayError | string;
};

/** Correlated progress for a reviewed operation; running does not imply a filled order. */
export type ApiUpdatePerpsOperation = {
  type: 'perpsOperationUpdated';
  operation: ApiPerpsOperation;
};

/** Balance deposit phase 1: Arbitrum CCTP deposit submitted; HL execute already started on the backend. */
export type ApiUpdatePerpsDepositSubmitted = {
  type: 'perpsDepositSubmitted';
  accountId: string;
  flow: 'deposit';
  depositTxHash: string;
};

/** Balance deposit phase 2: `/perps/position/execute` finished successfully. */
export type ApiUpdatePerpsExecuteComplete = {
  type: 'perpsExecuteComplete';
  accountId: string;
  flow: 'deposit';
  depositTxHash: string;
  result: ApiPerpsExecutePositionResult;
};

/** Balance deposit phase 2: Hyperliquid execute failed or timed out, or the Arbitrum burn was not broadcast. */
export type ApiUpdatePerpsExecuteFailed = {
  type: 'perpsExecuteFailed';
  accountId: string;
  flow: 'deposit';
  /** Absent when the burn was refused before a transaction hash existed. */
  depositTxHash?: string;
  error: string;
};

/** A close order finished, or failed before it could. A withdrawal is a separate step. */
export type ApiUpdatePositionClosed = {
  type: 'positionClosed';
  accountId: string;
  assetId: string;
  error?: string;
};

/**
 * A withdrawal of released margin to the wallet. An error means the close already happened and the USDC stayed on
 * the perps balance. It is not stored and does not block the next order.
 */
export type ApiUpdateWalletWithdraw = {
  type: 'walletWithdraw';
  accountId: string;
  amount?: string;
  error?: string;
};

export type ApiUpdateMigrateLegacyCoreApplication = {
  type: 'migrateLegacyCoreApplication';
  accounts: Array<{ accountId: string; address: string }>;
  currentAccountId: string;
};

export type ApiUpdateLegacyCoreMigrationReady = {
  type: 'legacyCoreMigrationReady';
  accountId: string;
};

export type ApiUpdateStaking = {
  type: 'updateStaking';
  accountId: string;
  states: ApiStakingState[];
  totalProfit: bigint;
  shouldUseNominators?: boolean;
};

export type ApiUpdateDappSignData = {
  type: 'dappSignData';
  promiseId: string;
  accountId: string;
  dapp: StoredDappConnection;
  operationChain: ApiChain;
  payloadToSign: UnifiedSignDataPayload;
  parsedPayloadToSign?: ApiParsedSignDataCellPreview;
};

export type ApiUpdateDappSendTransactions = {
  type: 'dappSendTransactions';
  promiseId: string;
  accountId: string;
  dapp: StoredDappConnection;
  // Dapp may have many chains, so need to specify current operation chain
  operationChain: ApiChain;
  transactions: ApiDappTransfer[];
  emulation?: Pick<ApiEmulationResult, 'activities' | 'realFee'>;
  /** Unix seconds */
  validUntil?: number;
  vestingAddress?: string;
  // No useful transfers in solana
  shouldHideTransfers?: boolean;
  // Deal with solana b58/b64 issues based on requested method
  isLegacyOutput?: boolean;
};

export type ApiUpdateTonConnectOnline = {
  type: 'tonConnectOnline';
};

export type ApiUpdateDappConnect = {
  type: 'dappConnect';
  identifier?: string;
  promiseId: string;
  accountId: string;
  dapp: StoredDappConnection;
  permissions: {
    address: boolean;
    proof: boolean;
  };
  proof?: TonConnectProof;
  multichainResolution?: 'switched-account' | 'needs-new-wallet';
};

export type ApiUpdateDappConnectComplete = {
  type: 'dappConnectComplete';
};

export type ApiUpdateDappAlreadyConnected = {
  type: 'dappAlreadyConnected';
  url?: string;
};

export type ApiUpdateDappDisconnected = {
  type: 'dappDisconnected';
  url?: string;
};

export type ApiUpdateDappDisconnect = {
  type: 'dappDisconnect';
  accountId: string;
  url: string;
};

export type ApiUpdateDappLoading = {
  type: 'dappLoading';
  connectionType: ApiDappConnectionType;
  isSse?: boolean;
  accountId?: string;
  // Set when a wake deeplink opens the placeholder request modal before the request event arrives
  isWaitingForRequest?: boolean;
  returnUrl?: string;
};

export type ApiUpdateDappCloseLoading = {
  type: 'dappCloseLoading';
  connectionType: ApiDappConnectionType;
};

export type ApiDappReturnStrategy = 'none' | 'back' | (string & {});

export type ApiUpdateDappRequestSettled = {
  type: 'dappRequestSettled';
  promiseId: string;
  returnStrategy: ApiDappReturnStrategy;
  error?: ApiAnyDisplayError;
};

export type ApiUpdateDapps = {
  type: 'updateDapps';
};

export type ApiUpdateDappTransferComplete = {
  type: 'dappTransferComplete';
  promiseId: string;
  accountId: string;
};

export type ApiUpdateDappSignDataComplete = {
  type: 'dappSignDataComplete';
  promiseId: string;
  accountId: string;
};

export type ApiUpdateWalletConnectPaySignTransaction = {
  type: 'walletConnectPaySignTransaction';
  promiseId: string;
  accountId: string;
  merchant: WcPayMerchant;
  operationChain: ApiChain;
  transactions: ApiDappTransfer[];
  emulation?: Pick<ApiEmulationResult, 'activities' | 'realFee'>;
  paymentInfo?: WcPayPaymentInfo;
  paymentOption?: WcPayPaymentOption;
  isSignOnly: boolean;
  isLegacyOutput?: boolean;
  shouldHideTransfers?: boolean;
  validUntil?: number;
};

export type ApiUpdateWalletConnectPaySignData = {
  type: 'walletConnectPaySignData';
  promiseId: string;
  accountId: string;
  merchant: WcPayMerchant;
  operationChain: ApiChain;
  payloadToSign: UnifiedSignDataPayload;
  paymentInfo?: WcPayPaymentInfo;
  paymentOption?: WcPayPaymentOption;
  containsApprove?: boolean;
  approveOperationChain?: ApiChain;
  approveTransactions?: ApiDappTransfer[];
  approveValidUntil?: number;
};

export type ApiUpdateWalletConnectPayLoading = {
  type: 'walletConnectPayLoading';
  accountId: string;
};

export type ApiUpdateWalletConnectPayCloseLoading = {
  type: 'walletConnectPayCloseLoading';
};

export type ApiUpdateWalletConnectPayDataCollection = {
  type: 'walletConnectPayDataCollection';
  promiseId: string;
  url: string;
};

export type ApiUpdateWalletConnectPayDataCollectionComplete = {
  type: 'walletConnectPayDataCollectionComplete';
};

export type ApiUpdateWalletConnectPayOptionSelection = {
  type: 'walletConnectPayOptionSelection';
  promiseId: string;
  paymentLink: string;
  accountId: string;
  merchant: WcPayMerchant;
  paymentInfo?: WcPayPaymentInfo;
  options: WcPayPaymentOption[];
  isLoading?: boolean;
  shouldSwitchWallet?: boolean;
};

export type ApiUpdateWalletConnectPayOptionSelectionComplete = {
  type: 'walletConnectPayOptionSelectionComplete';
};

export type ApiUpdateWalletConnectPayProcessing = {
  type: 'walletConnectPayProcessing';
  accountId: string;
  merchant: WcPayMerchant;
  operationChain: ApiChain;
};

export type ApiUpdateWalletConnectPayPaymentComplete = {
  type: 'walletConnectPayPaymentComplete';
  accountId: string;
  merchant: WcPayMerchant;
  operationChain: ApiChain;
  txId?: string;
  paymentAmount?: WcPayPaymentAmount;
};

export type ApiUpdatePrepareTransaction = {
  type: 'prepareTransaction';
  toAddress: string;
  amount?: bigint;
  comment?: string;
  binPayload?: string;
  stateInit?: string;
};

export type ApiUpdateProcessDeeplink = {
  type: 'processDeeplink';
  url: string;
  isFromInAppBrowser?: boolean;
};

export type ApiUpdateNfts = {
  type: 'updateNfts';
  accountId: string;
  nfts: ApiNft[];
  chain: ApiChain;
  collectionAddress?: string;
  isFullLoading?: boolean;
  /** Complete set of addresses seen during a streaming session. Sent with the final `isFullLoading: false` update. */
  streamedAddresses?: string[];
  /** Identifies the fully parsed snapshot for this chain in a Classic window. */
  snapshotVersion?: string;
};

export type ApiUpdateNftReceived = {
  type: 'nftReceived';
  accountId: string;
  nftAddress: string;
  nft: ApiNft;
};

export type ApiUpdateNftChanged = {
  type: 'nftChanged';
  accountId: string;
  chain: ApiChain;
  nft: ApiNft;
};

export type ApiUpdateNftSent = {
  type: 'nftSent';
  accountId: string;
  chain: ApiChain;
  nftAddress: string;
  newOwnerAddress: string;
};

export type ApiUpdateNftPutUpForSale = {
  type: 'nftPutUpForSale';
  accountId: string;
  nftAddress: string;
  /**
   * The current state of the NFT. It restores the NFT if the outgoing activity of the listing transfer has
   * already removed it.
   *
   * Missing when the wallet no longer owns the NFT, for example after a sale.
   */
  nft?: ApiNft;
};

export type ApiNftUpdate = ApiUpdateNftReceived | ApiUpdateNftChanged | ApiUpdateNftSent | ApiUpdateNftPutUpForSale;

export type ApiUpdateAccount = {
  type: 'updateAccount';
  accountId: string;
  chain?: ApiChain;
  accountType?: AccountType;
  address?: string;
  /** `false` means that the account has no domain; `undefined` means that the domain has not changed */
  domain?: string | false;
  isMultisig?: boolean;
  derivation?: ApiDerivation;
  version?: ApiTonWalletVersion;
  mfa?: ApiTonWallet['mfa'] | false;
  mfaRecovery?: ApiMfaRecoveryState | false;
};

export type ApiUpdateConfig = {
  type: 'updateConfig';
  isLimited: boolean;
  isSwapAndOnRampLimited?: boolean;
  isCopyStorageEnabled: boolean;
  supportAccountsCount?: number;
  countryCode?: ApiCountryCode;
  isAppUpdateRequired: boolean;
  swapVersion?: ApiSwapVersion;
  seasonalTheme: ApiBackendConfig['seasonalTheme'];
  knowledgeBaseVersion?: string;
  agentProtocolVersion?: ApiBackendConfig['agentProtocolVersion'];
  preferredAgent?: ApiBackendConfig['preferredAgent'];
  isFuturesEnabled?: boolean;
  perpsRegionAccess?: ApiBackendConfig['perpsRegionAccess'];
  isAddonEnabled?: boolean;
  isAgentSupportEnabled?: ApiBackendConfig['isAgentSupportEnabled'];
  /** The entry points that open in-app support, resolved from the backend config, which may predate the list */
  agentSupportEntryPoints?: ApiAgentSupportEntryPoint[];
  allowedOnOffRampCurrencies?: string[];
  restrictedFeatures?: string[];
  /** Whether the backend config turns the backend transport on; `false` for a config that does not say */
  isTransportEnabled?: boolean;
};

export type ApiUpdateWalletVersions = {
  type: 'updateWalletVersions';
  accountId: string;
  /** Missing when the account's contract is not a wallet version this app knows */
  currentVersion?: ApiTonWalletVersion;
  versions: ApiWalletWithVersionInfo[];
};

export type ApiOpenUrl = {
  type: 'openUrl';
  url: string;
  isExternal?: boolean;
  title?: string;
  subtitle?: string;
};

export type ApiRequestReconnect = {
  type: 'requestReconnectApi';
};

export type ApiUpdateIncorrectTime = {
  type: 'incorrectTime';
};

export type ApiUpdateVesting = {
  type: 'updateVesting';
  accountId: string;
  vestingInfo: ApiVestingInfo[];
};

export type ApiUpdatingStatus = {
  type: 'updatingStatus';
  kind: 'balance' | 'activities';
  accountId: string;
  isUpdating?: boolean;
};

export type ApiUpdateSettings = {
  type: 'updateSettings';
  settings: Partial<GlobalState['settings']>;
};

export type ApiUpdateRemoveAccounts = {
  type: 'removeAccounts';
  accountIds: string[];
};

export type ApiUpdateAccountConfig = {
  type: 'updateAccountConfig';
  accountId: string;
  accountConfig: Omit<ApiAccountConfig, 'infoBanners' | 'mintStartPollJitterMs' | 'accountConfigPollIntervalMs'>;
};

export type ApiUpdateAccountBanners = {
  type: 'updateAccountBanners';
  accountId: string;
  homeBanners: ApiInfoBannerPromotion[];
  stakingBanners: ApiForeignStakingPromotion[];
};

export type ApiUpdateAccountDomainData = {
  type: 'updateAccountDomainData';
  accountId: string;
  expirationByAddress: Record<string, number>;
  linkedAddressByAddress: Record<string, string>;
  nfts: Record<string, ApiNft>;
};

/** The active account's positions, published when anything but their read time changes. */
export type ApiUpdatePerpsPositions = ApiPerpsAccountSnapshot & {
  type: 'updatePerpsPositions';
  accountId: string;
};

/** Reads of the active account's positions failed for a minute. The next successful read publishes them again. */
export type ApiUpdatePerpsPositionsUnavailable = {
  type: 'updatePerpsPositionsUnavailable';
  accountId: string;
};

/** Cached `GET /perps/assets` catalogue. Readers use this until the next poll replaces it. */
export type ApiUpdatePerpsAssets = {
  type: 'updatePerpsAssets';
  assets: ApiPerpsGetAssetsResult;
  langCode?: string;
  fetchedAt: number;
};

/**
 * Live prices of the markets whose price changed, while `perpsWatchPrices` is on. The first update has every market.
 * Market snapshots read during the watch already have these prices.
 */
export type ApiUpdatePerpsPrices = {
  type: 'updatePerpsPrices';
  prices: Record<ApiPerpsAssetId, ApiPerpsLivePrice>;
};

/** Every recorded operation of the account, after any of them changes */
export type ApiUpdateOperations = {
  type: 'updateOperations';
  accountId: string;
  operations: ApiOperation[];
};

export type ApiUpdate =
  | ApiAddonUpdate
  | ApiUpdateAgentV2
  | ApiUpdateBalances
  | ApiUpdateInitialActivities
  | ApiUpdateInitialAccountActivities
  | ApiUpdateNewActivities
  | ApiUpdateNewLocalActivities
  | ApiUpdateTokens
  | ApiUpdateSwapTokens
  | ApiUpdateCurrencyRates
  | ApiUpdateCreateTransaction
  | ApiUpdateCompleteTransaction
  | ApiUpdateCreateSignature
  | ApiUpdateStaking
  | ApiUpdateDappSendTransactions
  | ApiUpdateTonConnectOnline
  | ApiUpdateDappConnect
  | ApiUpdateDappConnectComplete
  | ApiUpdateDappAlreadyConnected
  | ApiUpdateDappDisconnected
  | ApiUpdateDappDisconnect
  | ApiUpdateDappLoading
  | ApiUpdateDappCloseLoading
  | ApiUpdateDappRequestSettled
  | ApiUpdateDappSignData
  | ApiUpdateDapps
  | ApiUpdateDappTransferComplete
  | ApiUpdateDappSignDataComplete
  | ApiUpdateWalletConnectPaySignTransaction
  | ApiUpdateWalletConnectPaySignData
  | ApiUpdateWalletConnectPayLoading
  | ApiUpdateWalletConnectPayCloseLoading
  | ApiUpdateWalletConnectPayDataCollection
  | ApiUpdateWalletConnectPayDataCollectionComplete
  | ApiUpdateWalletConnectPayOptionSelection
  | ApiUpdateWalletConnectPayOptionSelectionComplete
  | ApiUpdateWalletConnectPayProcessing
  | ApiUpdateWalletConnectPayPaymentComplete
  | ApiUpdatePrepareTransaction
  | ApiUpdateProcessDeeplink
  | ApiUpdateShowError
  | ApiUpdatePerpsOperation
  | ApiUpdatePerpsDepositSubmitted
  | ApiUpdatePerpsExecuteComplete
  | ApiUpdatePerpsExecuteFailed
  | ApiUpdatePositionClosed
  | ApiUpdateWalletWithdraw
  | ApiUpdatePerpsAssets
  | ApiUpdatePerpsPrices
  | ApiUpdateOperations
  | ApiUpdatePerpsPositions
  | ApiUpdatePerpsPositionsUnavailable
  | ApiUpdateMigrateLegacyCoreApplication
  | ApiUpdateLegacyCoreMigrationReady
  | ApiUpdateNfts
  | ApiNftUpdate
  | ApiUpdateAccount
  | ApiUpdateConfig
  | ApiUpdateWalletVersions
  | ApiOpenUrl
  | ApiRequestReconnect
  | ApiUpdateIncorrectTime
  | ApiUpdateVesting
  | ApiUpdatingStatus
  | ApiUpdateSettings
  | ApiUpdateRemoveAccounts
  | ApiUpdateAccountBanners
  | ApiUpdateAccountConfig
  | ApiUpdateAccountDomainData;

export type OnApiUpdate = (update: ApiUpdate) => void;
