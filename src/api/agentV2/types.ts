import type {
  AgentAccountType, AgentAnswerLinkV1, AgentAnswerTableReferenceV1, AgentAnswerTableV1, AgentV2ErrorCode,
} from './protocol/types';
import type {
  AgentApiChain,
  AgentCapabilities,
  AgentEntryPoint,
  AgentFeatureCapabilitiesResponseV2,
  AgentHintPoolItemV2,
  AgentHintPoolResponseV2,
  AgentHintsResponseV2,
  AgentNewsFeedRequestV2,
  AgentPersistedMessageV2,
  AgentProblemReportRequestV2,
  AgentPublicFollowUpV2,
  AgentRunActivityEvent,
  AgentSemanticContentV1,
  AgentStakeAmountV2,
  AgentSupportAttachmentV2,
  AgentSupportUploadRequestV2,
  AgentSwapAmountV1,
  AgentThreadMessagesPageV2,
  AgentThreadSummaryV2,
  AgentThreadUpdateRequestV2,
  AgentToolName,
  AgentToolStatusEvent,
  AgentTranscriptionRequestV2,
  AgentUserQuotaV2,
  AgentV2LiveAction,
  AgentWalletSemanticOperationV2,
} from './protocol/types';

export interface AgentV2HostAsset {
  tokenId: string;
  chain: AgentApiChain;
  symbol: string;
  name?: string;
  tokenAddress?: string;
  decimals: number;
  priceUsd?: string | number;
  percentChange24h?: string | number;
}

export interface AgentV2HostHolding {
  asset: AgentV2HostAsset;
  balance: string;
  availableBalance?: string;
  fiatValue?: string;
  /** Canonical base-currency quote used only to revalue a read-only refreshed balance. */
  fiatPrice?: string;
  valuationStatus?: 'valued' | 'unpriced';
  visibility?: 'visible' | 'hidden';
  riskVerdict?: 'spam';
}

export type AgentV2WalletDomain =
  | 'accounts'
  | AgentV2PositionKind
  | 'transactions'
  | 'value_series'
  | 'contacts';

export type AgentV2PositionKind = 'fungible' | AgentV2HostPosition['kind'];

export interface AgentV2HostDomainState {
  state: 'fresh' | 'stale' | 'notLoaded' | 'unavailable';
  updatedAt?: string;
}

/**
 * An NFT is its own asset; every other position names the asset its quantity is denominated in. A host gives an NFT
 * its address, from which the SDK derives the token ID the agent accepts; a position ID is never one.
 */
export type AgentV2HostPosition = AgentV2HostPositionFields & (
  | { kind: 'nft'; nftAddress?: string; asset?: AgentV2HostAsset }
  | { kind: 'staking' | 'vesting' | 'vault'; asset: AgentV2HostAsset }
);

interface AgentV2HostPositionFields {
  id: string;
  chain: AgentApiChain;
  label: string;
  quantity?: string;
  valuationStatus: 'valued' | 'unpriced' | 'not_applicable';
  fiatValue?: string;
  status?: string;
  apy?: string;
  rewards?: string;
  collection?: string;
  isOnSale?: boolean;
  visibility?: 'visible' | 'hidden';
  riskVerdict?: 'spam';
}

export interface AgentV2HostAccount {
  accountId: string;
  label?: string;
  state: 'active' | 'stale' | 'deleted';
  accountType: AgentAccountType;
  isViewOnly: boolean;
  chains: AgentApiChain[];
  addresses: Partial<Record<AgentApiChain, string>>;
  /** Mainnet-only Portfolio API keys in the canonical `chain:address` form. */
  portfolioWalletKeys?: string[];
  holdings: AgentV2HostHolding[];
  positions?: AgentV2HostPosition[];
  savedAddresses?: AgentV2HostSavedAddress[];
  /** The networks whose NFTs the app has read in full; the SDK decides from them whether the NFTs of a read are */
  nftLoadedChains?: AgentApiChain[];
  domainStates?: Partial<Record<Exclude<AgentV2WalletDomain, 'nft'>, AgentV2HostDomainState>>;
}

export interface AgentV2HostSavedAddress {
  id: string;
  name: string;
  chain: AgentApiChain;
  address: string;
}

export interface AgentV2HostUiCapabilities {
  supportedActions: AgentCapabilities['supportedActions'];
  supportsFollowups: boolean;
  supportsFuturesOpenLink?: boolean;
  supportsRunActivity: boolean;
  supportsWalletDirectory: boolean;
  supportsMessageEdit: boolean;
  supportsRegenerate: boolean;
  supportsSendRecipientWithoutAsset?: boolean;
  supportsSupportHandoff?: boolean;
  supportsSupportTicketOpenElsewhere?: boolean;
  supportsSupportAttachments?: boolean;
}

export interface AgentV2HostContextSnapshot {
  uiCapabilities: AgentV2HostUiCapabilities;
  builtinDapps?: { name: string; url: string }[];
  platform: 'classic' | 'ios' | 'android';
  client: 'web' | 'electron' | 'extension' | 'tma' | 'native' | 'capacitor';
  /** Frontend-only layout input for APIs whose catalog varies between compact and wide clients. */
  isLandscape?: boolean;
  lang: string;
  baseCurrency: string;
  currencyRate?: string;
  timeZone?: string;
  appVersion?: string;
  theme?: string;
  activeAccountId?: string;
  activeNetwork?: AgentApiChain;
  isTestnet?: boolean;
  /** Ordered frontend-owned staking products. Only eligible identities are projected into the run wallet grant. */
  isStakingDisabled?: boolean;
  accounts: AgentV2HostAccount[];
  /** Bounded local token catalog. It is available to wallet tools and is never sent in a run request. */
  assetCatalog?: AgentV2HostAsset[];
  /** Locally loaded swap catalog used only by the Swap preparation tool. Never sent in a run request. */
  swapAssetCatalog?: AgentV2HostAsset[];
  savedAddresses: AgentV2HostSavedAddress[];
}

type AgentV2RunCommandBase = {
  threadId?: string;
  expectedThreadRevision: number;
  /** Private, non-wire staging instruction captured when this run is started. */
};

export type AgentV2SupportRequestSource = Extract<AgentEntryPoint, { kind: 'supportRequest' }>['source'];

export type AgentV2StarterHintEntryPoint = Extract<AgentEntryPoint, { kind: 'emptyState' }>;

type AgentV2RunCommandWithoutOrigin = {
  entryPoint?: never;
  followupOf?: never;
};

type AgentV2AppendOrigin = AgentV2RunCommandWithoutOrigin
  | {
    entryPoint: AgentEntryPoint;
    followupOf?: never;
  }
  | {
    entryPoint?: never;
    followupOf: { messageId: string; followupId: string };
  };

export type AgentV2AppendRunCommand = AgentV2RunCommandBase
  /** `text` may be empty when `attachmentIds` names uploaded support attachments */
  & { input: { kind: 'append'; text: string; attachmentIds?: string[] } }
  & AgentV2AppendOrigin;

export type AgentV2EditRunCommand = AgentV2RunCommandBase
  & { input: { kind: 'edit'; targetUserMessageId: string; text: string } }
  & AgentV2RunCommandWithoutOrigin;

export type AgentV2RegenerateRunCommand = AgentV2RunCommandBase
  & {
    input: {
      kind: 'regenerate';
      targetAssistantMessageId: string;
      /** The user message the target answers, which the run answers again; only it can widen a wallet read's scope */
      userMessageId?: string;
    };
  }
  & AgentV2RunCommandWithoutOrigin;

export type AgentV2RunCommand = (AgentV2AppendRunCommand | AgentV2EditRunCommand | AgentV2RegenerateRunCommand) & {
  developmentTraceId?: string;
  /**
   * The run's id, chosen by the caller so that it tells the run's updates apart from the very first one. A UUID that
   * no run the runtime holds has; the runtime chooses one without it.
   */
  clientRunId?: string;
};

type AgentV2RunCommandWithoutThread<T> = T extends AgentV2RunCommand
  ? Omit<T, 'threadId' | 'expectedThreadRevision'>
  : never;

export type AgentV2RunCommandInput = AgentV2RunCommandWithoutThread<AgentV2RunCommand>;

export interface AgentV2RunResult {
  clientRunId: string;
  runId?: string;
  inputMessageId?: string;
  state: 'completed' | 'failed' | 'cancelled' | 'interrupted';
}

/** A problem report on the conversation, or on one of its messages when `messageId` names it */
export type AgentV2ProblemReport = Pick<AgentProblemReportRequestV2, 'comment' | 'messageId'>;

/**
 * A news feed page in the app language. `digestHour` and `timeZone` are sent only when both are given, and with them a
 * `digestMinute` other than 0, which the server takes as 0 when absent.
 */
export type AgentV2NewsFeedRequest = { lang: string }
  & Pick<AgentNewsFeedRequestV2, 'view' | 'cursor' | 'digestHour' | 'digestMinute' | 'timeZone'>;

export type AgentV2ThreadUpdate = Omit<AgentThreadUpdateRequestV2, 'protocolVersion'> & (
  Required<Pick<AgentThreadUpdateRequestV2, 'title'>>
  | Required<Pick<AgentThreadUpdateRequestV2, 'isPinned'>>
);

/** One dictated recording: its base64 bytes, its container and the app language as a hint */
export type AgentV2Transcription = Omit<AgentTranscriptionRequestV2, 'protocolVersion'>;

export interface AgentV2OperationError {
  code: AgentV2ErrorCode;
  retryable: boolean;
  /** How long the server asked to wait before trying again, when it said */
  retryAfterMs?: number;
}

export type AgentV2OperationResult<T> =
  | { ok: true; value: T }
  | { ok: false; error: AgentV2OperationError };

export interface AgentV2HostContextUpdate {
  authorityChanged: boolean;
  preservesActiveRuns?: true;
  generation: number;
}

export type AgentV2MutationError = AgentV2OperationError;
export type AgentV2MutationResult<T> = AgentV2OperationResult<T>;

export interface AgentV2RuntimeStatus {
  enabled: boolean;
}

export type AgentV2ResolvedAction =
  | { kind: 'openReceive'; chain: AgentApiChain }
  | {
    kind: 'openStaking';
    productId: string;
    tokenId: string;
    amount?: AgentStakeAmountV2;
  }
  | {
    kind: 'openSwap';
    url: string;
    tokenInId?: string;
    tokenOutId?: string;
    amount?: AgentSwapAmountV1['value'];
    amountSide?: AgentSwapAmountV1['side'];
  }
  | { kind: 'sendForm'; url: string; isMaxAmount?: true }
  | { kind: 'openDapp'; url: string }
  | AgentV2InactiveAction;

/** An action that does not open; the host tells the user its `reason`, or that the action is no longer available */
export type AgentV2InactiveAction = { kind: 'inactive'; reason?: 'viewOnlyWallet' };

export type AgentV2ActionPresentation =
  | {
    kind: 'send';
    status: 'active';
    amount?: { value: string; symbol: string };
    network: AgentApiChain;
    accountLabel: string;
    recipient?: {
      kind: 'savedAddress' | 'external' | 'domain';
      label?: string;
    };
    feeStatus: 'estimated' | 'calculated_in_wallet';
    warningCodes: Array<'scam_suspected' | 'memo_required' | 'new_address'>;
    expiresAt?: string;
  }
  | AgentV2InactiveAction;

type AgentV2BoundRunUpdate<T> = T & {
  clientRunId: string;
  runId: string;
  threadId: string;
};

type AgentV2RunFailure = {
  kind: 'runFailed';
  code: AgentV2ErrorCode;
  retryable: boolean;
  messageId?: string;
  resetAt?: number;
  /** The support destination; `threadId` keeps routing the failure to the requesting chat */
  supportThreadId?: string;
};

export type AgentV2AvailabilityState =
  | { state: 'available' }
  | { state: 'capacity_exhausted'; resetAt?: number };

export type AgentV2RateLimitState = {
  kind: 'rateLimit';
  resetAt: number;
  /** The run the limit held back, which Retry sends again; none once it can no longer go */
  clientRunId?: string;
};

export type AgentV2ComposerStatus =
  | { kind: 'capacity'; mode: 'blocked'; resetAt: number }
  | { kind: 'capacity'; mode: 'degraded' }
  | {
    kind: 'userQuota';
    mode: 'blocked' | 'informational';
    quota: AgentUserQuotaV2;
    resetAt: number;
    clientRunId?: string;
  }
  | (AgentV2RateLimitState & { mode: 'blocked' | 'informational' });

export type AgentV2ClientUpdate = AgentV2ClientUpdateBody & { developmentTraceId?: string };

type AgentV2ClientUpdateBody =
  | {
    kind: 'supportChanged';
    threadId: string;
    clientRunId?: never;
    runId?: never;
  }
  | {
    kind: 'supportEventsState';
    isOpen: boolean;
    threadId?: never;
    clientRunId?: never;
    runId?: never;
  }
  | {
    kind: 'runtimeReady';
    generation: number;
    clientRunId?: never;
    runId?: never;
    threadId?: never;
  }
  | AgentV2BoundRunUpdate<{
    kind: 'runStarted';
    threadRevision: number;
    inputMessageId?: string;
  }>
  | AgentV2BoundRunUpdate<{
    kind: 'messageStarted';
    messageId: string;
    contentKind: 'markdown' | 'semantic';
    responseLanguage?: AgentPersistedMessageV2['responseLanguage'];
  }>
  | AgentV2BoundRunUpdate<{
    kind: 'answerTablesChanged';
    messageId: string;
    tables: AgentAnswerTableV1[];
    tableReferences: AgentAnswerTableReferenceV1[];
  }>
  | AgentV2BoundRunUpdate<{ kind: 'answerLinkAdded'; messageId: string; link: AgentAnswerLinkV1 }>
  | AgentV2BoundRunUpdate<{ kind: 'textDelta'; messageId: string; delta: string }>
  | AgentV2BoundRunUpdate<{ kind: 'messageContentEnded'; messageId: string }>
  | AgentV2BoundRunUpdate<{
    kind: 'messageCompleted';
    messageId: string;
    finishReason: string;
  }>
  | AgentV2BoundRunUpdate<{ kind: 'actionAvailable'; messageId: string; action: AgentV2LiveAction }>
  | AgentV2BoundRunUpdate<{
    kind: 'followupsAvailable';
    messageId: string;
    items: AgentPublicFollowUpV2[];
  }>
  | AgentV2BoundRunUpdate<{
    kind: 'semanticContentAvailable';
    messageId: string;
    content: AgentSemanticContentV1;
  }>
  | AgentV2BoundRunUpdate<{
    kind: 'toolActivityChanged';
    toolCallId: string;
    toolName: AgentToolName;
    operation?: AgentWalletSemanticOperationV2;
    status: AgentToolStatusEvent['status'] | 'running';
  }>
  | AgentV2BoundRunUpdate<{
    kind: 'runActivityChanged';
    event: AgentRunActivityEvent;
  }>
  | AgentV2BoundRunUpdate<AgentV2RunFailure>
  | AgentV2RunFailure & {
    clientRunId: string;
    runId?: never;
    threadId?: string;
  }
  | AgentV2BoundRunUpdate<{ kind: 'runCancelled' }>
  | {
    kind: 'availabilityChanged';
    availability: AgentV2AvailabilityState;
    clientRunId?: never;
    runId?: never;
    threadId?: never;
  }
  | {
    kind: 'userQuotaChanged';
    quota?: AgentUserQuotaV2;
    clientRunId?: never;
    runId?: never;
    threadId?: never;
  }
  | {
    kind: 'walletAuthorityChanged';
    preservesActiveRuns?: true;
    clientRunId?: never;
    runId?: never;
    threadId?: string;
  }
  | {
    kind: 'walletContextChanged';
    clientRunId?: never;
    runId?: never;
    threadId?: never;
  }
  | AgentV2BoundRunUpdate<{ kind: 'threadChanged'; thread: AgentThreadSummaryV2 }>
  | {
    kind: 'threadChanged';
    threadId: string;
    clientRunId?: never;
    runId?: never;
    thread: AgentThreadSummaryV2;
  };

export interface AgentV2ThreadHydration {
  thread: AgentThreadSummaryV2;
  messages: AgentV2HydratedMessage[];
  nextCursor?: AgentThreadMessagesPageV2['nextCursor'];
  incompatibleMessages?: AgentV2IncompatibleHistoryMessage[];
}

export interface AgentV2IncompatibleHistoryMessage {
  index: number;
  category: 'contract' | 'compatibility';
  boundary: string;
  messageId?: string;
}

export type AgentV2HydratedMessage = AgentPersistedMessageV2;

export type AgentV2Hints = AgentHintsResponseV2;

export type AgentV2HintWalletState = NonNullable<AgentHintPoolItemV2['walletState']>;

export type AgentV2StarterHint = Pick<AgentHintPoolItemV2, 'id' | 'group'>;

export type AgentV2SupportHandoffStatus = NonNullable<AgentFeatureCapabilitiesResponseV2['supportHandoff']>['status'];

/**
 * When support replies: within `replyMinutes`, whole five minutes, while someone is on shift, or from `backAt`, a time
 * in milliseconds, otherwise
 */
export type AgentV2SupportReplyTime = { isOnShift: true; replyMinutes: number } | { isOnShift: false; backAt: number };

export type AgentV2SupportAttachmentsStatus = NonNullable<
  AgentFeatureCapabilitiesResponseV2['supportAttachments']
>['status'];

/** A file the user sends to an open support ticket; the bytes cross the native bridges as base64 */
export interface AgentV2SupportAttachmentUpload {
  threadId: string;
  kind: AgentSupportAttachmentV2['kind'];
  mime: AgentSupportAttachmentV2['mime'];
  fileName?: string;
  dataBase64: string;
}

/** Starts a file the user sends to an open support ticket in chunks; a video always goes this way */
export type AgentV2SupportUploadBegin = AgentSupportUploadRequestV2 & { threadId: string };

/**
 * One chunk of a started upload, as base64 so a native bridge never carries the whole file. Every chunk but the last
 * is exactly the `chunkSize` the upload started with; sending an index again replaces it.
 */
export interface AgentV2SupportUploadChunk {
  threadId: string;
  uploadId: string;
  index: number;
  dataBase64: string;
}

export interface AgentV2SupportUploadCompletion {
  threadId: string;
  uploadId: string;
}

export interface AgentV2StarterHints {
  catalogVersion: AgentHintPoolResponseV2['catalogVersion'];
  items: AgentV2StarterHint[];
}

export type ApiUpdateAgentV2 = {
  type: 'agentV2';
  update: AgentV2ClientUpdate;
};
