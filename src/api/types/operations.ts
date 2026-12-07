import type { ApiAddonOperation } from './addons';
import type { ApiPerpsPositionSide } from './perps';
import type { ApiPerpsOperation } from './perpsTrading';

/**
 * Where a multi-step operation stands. The SDK records every operation, so a client can show it after a restart and
 * resume it from the step that stopped.
 */
export type ApiOperationState =
  /** A step is in progress */
  | 'running'
  /** Waiting for something outside the app, such as a deposit to arrive; resuming checks again */
  | 'waiting'
  /** The next step signs, so resuming needs a fresh authorization */
  | 'needsAuthorization'
  /** Stopped; `error` says why, and the user decides what comes next */
  | 'needsAttention'
  | 'completed'
  /** Stopped before anything was spent */
  | 'failed'
  | 'cancelled';

export type ApiOperationStepState = 'pending' | 'running' | 'done' | 'failed';

export interface ApiOperationStep<T extends string> {
  id: T;
  state: ApiOperationStepState;
}

export interface ApiOperationBase<Kind extends string, Step extends string, ErrorCode extends string> {
  id: string;
  kind: Kind;
  accountId: string;
  state: ApiOperationState;
  steps: ApiOperationStep<Step>[];
  createdAt: number;
  updatedAt: number;
  error?: { code: ErrorCode; message: string };
}

export type ApiPerpsOrderErrorCode =
  /** Nothing moved, and the order was not placed */
  | 'not_sent'
  /** The deposit may have left the wallet; wallet activity tells, and a deposit that arrived is in the Futures balance */
  | 'deposit_uncertain'
  /** The order did not go through; a deposit that arrived for it stays in the Futures balance */
  | 'order_failed'
  /** The order may have gone through; the positions tell */
  | 'order_uncertain'
  /** The withdrawal may have been sent; wallet activity tells, and what was not sent stays in the Futures balance */
  | 'withdrawal_uncertain'
  /** The withdrawal did not go through, and the funds stay in the Futures balance */
  | 'withdrawal_failed';

/**
 * A Futures action that moves funds between the wallet and the Futures balance: an order paid by a deposit from the
 * wallet, an order whose proceeds go to the wallet, or a withdrawal of the balance. Its steps are those of `deposit`,
 * `trade` and `withdrawal` that apply. The `ApiPerpsOperation` that `perpsOperationUpdated` reports has the same ID.
 */
export interface ApiPerpsOrderOperation extends ApiOperationBase<
  'perpsOrder', 'deposit' | 'trade' | 'withdrawal', ApiPerpsOrderErrorCode
> {
  order: {
    kind: ApiPerpsOperation['kind'];
    /** `PERPS_BALANCE_WITHDRAWAL_ASSET_ID` for a `withdraw` */
    assetId: string;
    side?: ApiPerpsPositionSide;
    leverage?: number;
    /** The Hyperliquid account, which is also the Arbitrum wallet a withdrawal goes to */
    address: string;
    /** The backend activity that places a deposit-funded order once the deposit is credited */
    activityId?: string;
    /** USDC the order puts in the position, or that the review expects to reach the wallet */
    amount: string;
    /** What left the wallet, in units of the token */
    deposit?: {
      tokenId: string;
      symbol: string;
      amount: string;
      txHash?: string;
    };
    /** USDC sent to the wallet */
    withdrawalAmount?: string;
    /** The gross USDC a reduce asked to withdraw, the most a withdrawal resumed before `withdrawalAmount` is known sends */
    withdrawalRequestedAmount?: string;
    result?: {
      orderId?: number;
      filledSize?: string;
      averagePrice?: string;
    };
  };
}

export type ApiOperation = ApiPerpsOrderOperation | ApiAddonOperation;
