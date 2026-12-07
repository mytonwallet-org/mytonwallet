import type { ApiSwapDexLabel, ApiSwapHistoryItem } from './backend';
import type { ApiNetwork, ApiNftMarketplace, ApiTransaction } from './misc';

export type ApiActivityReconciliationReason =
  | 'raw'
  | 'local-intent'
  | 'cex-swap'
  | 'ton-aggregated-swap'
  | 'ton-partial-failure-deaggregated';

export type ApiActivityReconciliationMetadata = {
  operationId?: string;
  sourceActionIds: string[];
  hiddenSourceActionIds: string[];
  reason: ApiActivityReconciliationReason;
};

/**
 * The NEAR Intents exchange that carries a Futures deposit to the Futures balance, on the transfer that pays for it.
 * The exchange is named from the moment the transfer is sent, and so is the swap the backend keeps for the deposit,
 * in `backendSwapId` with a `pending` `status`: the chain confirms the transfer long before the exchange ends, so
 * such a deposit is over only once `status` says so. A deposit the backend keeps no swap for has neither, and ends
 * with its transfer.
 */
export type ApiActivityPerpsDeposit = {
  /** The exchange's ID, as a NEAR Intents swap of the wallet shows its Swap ID */
  swapId: string;
  /** The address the transfer was sent to. The NEAR Intents explorer finds the exchange by it. */
  depositAddress: string;
  /** The memo the transfer was sent with. The explorer has no documented link for an exchange that has one. */
  depositMemo?: string;
  /**
   * The swap the backend keeps for the deposit, by its ID in the swap history. A pending deposit is polled by it
   * through `fetchSwaps`, whether or not the platform still holds that swap, and the swap is paired with the transfer
   * by it, whether or not the backend learned the transfer's hash.
   */
  backendSwapId?: string;
  /**
   * `pending` until the exchange credits the Futures balance or gives the deposit up. `failed` also for a transfer
   * the chain failed, which never reached the exchange.
   */
  status?: 'pending' | 'completed' | 'failed' | 'refunded';
};

type BaseActivity = {
  id: string;
  shouldHide?: boolean;
  /** Trace external message hash normalized. Not unique but doesn't change in pending activities. Only for TON. */
  externalMsgHashNorm?: string;
  /** Hash of the root transaction of the trace (Toncenter `trace_id`), unknown until the trace exists. Only for TON. */
  traceId?: string;
  /** Whether the activity data should be re-loaded to get the necessary data before showing in the activity list */
  shouldReload?: boolean;
  /**
   * Whether more details should be loaded by calling the `fetchTonActivityDetails` action when the activity modal is
   * open. Undefined means "no".
   */
  shouldLoadDetails?: boolean;
  isScam?: boolean;
  extra?: {
    withW5Gasless?: boolean; // Only for TON
    /** The id of this local activity is not a transaction hash: the transfer was sent and is not in a block yet */
    isHashPending?: boolean;
    /**
     * The fee is paid in the transferred token. A Pimlico gasless transfer or swap sets it, and so does a relayed
     * CEX deposit, where `false` tells that the chain was read and the wallet paid the native fee.
     */
    isGasless?: boolean;
    dex?: ApiSwapDexLabel; // Only for TON liquidity deposit and withdrawal
    marketplace?: ApiNftMarketplace;
    /** Request identifier from the underlying message where available (TON only) */
    queryId?: string;
    /** Marks hidden transfers that include the My Wallet swap fee */
    isOurSwapFee?: boolean;
    /** Aggregated swap marker used to merge internal aggregator routes */
    mtwAggregator?: {
      traceId: string;
      swapIds: string[];
      from: string;
      to: string;
    };
    /** SDK-owned source/projection metadata for activity reconciliation. Optional for backwards compatibility. */
    reconciliation?: ApiActivityReconciliationMetadata;
    /** Set on the transfer of a Futures deposit paid through NEAR Intents */
    perpsDeposit?: ApiActivityPerpsDeposit;
    // TODO Move other extra fields here (externalMsgHash, ...)
  };
};

export type ApiTransactionActivity = BaseActivity & ApiTransaction & {
  kind: 'transaction';
};

export type ApiSwapActivity = BaseActivity & ApiSwapHistoryItem & {
  kind: 'swap';
};

export type ApiActivity = ApiTransactionActivity | ApiSwapActivity;

export type ApiFetchActivitySliceOptions = {
  accountId: string;
  tokenId?: string;
  /** If neither of the timestamps is set, the method must load the latest activities */
  toTimestamp?: number;
  fromTimestamp?: number;
  limit?: number;
  signal?: AbortSignal;
};

export type ApiDecryptCommentOptions = {
  accountId: string;
  activity: ApiTransactionActivity & Required<Pick<ApiTransactionActivity, 'encryptedComment'>>;
  enclaveToken?: string;
};

export type ApiFetchTransactionByIdOptions = {
  network: ApiNetwork;
  walletAddress: string;
  txId: string;
} | {
  network: ApiNetwork;
  walletAddress: string;
  txHash: string;
};
