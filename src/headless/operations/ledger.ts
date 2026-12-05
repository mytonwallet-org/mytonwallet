import { createHash } from 'node:crypto';

import type { ApiChain, ApiNetwork } from '../../api/types';
import type { ProfilePaths } from '../runtime/paths';

import { createLockedJsonFileStore } from '../../util/lockedJsonFile';
import { HeadlessError } from '../runtime/errors';

export type DraftStatus =
  | 'awaiting_approval'
  | 'approved'
  | 'executing'
  | 'submitted'
  | 'failed'
  | 'indeterminate'
  | 'rejected'
  | 'denied'
  | 'expired'
  | 'superseded';

/** Who let an operation through. Limits count everything not approved by a person. */
export type ApprovalClass = 'auto' | 'agentConfirm' | 'human';
export type ApprovalChannel = 'policy' | 'autonomous' | 'agentConfirm' | 'elicitation' | 'owner';

/**
 * What every operation's approval covers: the wallet, the chain and the network fee. Amounts are strings, so the
 * ledger stays plain JSON.
 */
interface OperationBase {
  profile: string;
  network: ApiNetwork;
  chain: ApiChain;
  accountId: string;
  fromAddress: string;
  /** The expected network fee, in the native token's base units */
  feeRaw: string;
  /** The most the network fee may grow to before the operation needs a new approval */
  maxFeeRaw: string;
  nativeSymbol: string;
  nativeDecimals: number;
}

/** A transfer to another address */
export interface TransferRequest extends OperationBase {
  kind: 'transfer';
  tokenId: string;
  symbol: string;
  isListed: boolean;
  tokenAddress?: string;
  decimals: number;
  amountRaw: string;
  /** What the agent asked to send to: an address or a domain */
  toInput: string;
  /**
   * The address the funds go to, exactly as the SDK resolved it. Its form carries meaning: on TON a non-bounceable
   * address keeps a transfer to a new wallet from bouncing back.
   */
  resolvedAddress: string;
  /** The same address in canonical form, for comparing it with contacts and earlier recipients */
  canonicalAddress: string;
  comment?: string;
}

export type OperationRequest = TransferRequest;

export type OperationKindName = OperationRequest['kind'];

export type RequestOfKind<K extends OperationKindName> = Extract<OperationRequest, { kind: K }>;

/** What the ledger itself must know of each kind of operation */
interface KindIdentity<R extends OperationRequest> {
  /** How messages name the operation */
  getNoun(request: R): string;
  /** What makes two operations of the kind the same one, for duplicate checks */
  getDuplicateKey(request: R): unknown[];
}

/** What was known about an operation when it was prepared, or last checked */
export interface OperationFacts {
  /** The amount plus the largest fee, in US dollars, valued again when the send starts; absent without a current price */
  usdValue?: number;
  /** The same operation went out, or waited to, within the last minutes */
  isDuplicate: boolean;
  warnings: string[];
}

export interface TransferFacts extends OperationFacts {
  contactName?: string;
  /** Whether a person approved a transfer to this address before */
  isKnownDestination?: boolean;
  addressName?: string;
  isScam?: boolean;
  isMemoRequired?: boolean;
  /** The recipient imitates the start and end of an address the wallet knows */
  isLookalike?: boolean;
}

export interface Decision {
  outcome: 'auto' | 'approval' | 'deny';
  channel?: 'policy' | 'autonomous';
  reasons: string[];
  trustRevision: number;
}

/** The facts each kind of operation keeps */
export interface OperationFactsByKind {
  transfer: TransferFacts;
}

export interface Draft<R extends OperationRequest = OperationRequest, F extends OperationFacts = OperationFacts> {
  id: string;
  /** Grows with every status change; each change compares it first */
  version: number;
  status: DraftStatus;
  createdAt: number;
  expiresAt: number;
  request: R;
  facts: F;
  digest: string;
  reviewCode: string;
  decision: Decision;
  approval?: { channel: ApprovalChannel; class: ApprovalClass; at: number };
  /** When an approval dialog came back declined; the dialog is not shown again, and the agent cannot confirm it */
  declinedAt?: number;
  /** When the user was first asked in an approval dialog; from then on only a person approves it, never the agent */
  askedInDialogAt?: number;
  execution?: {
    startedAt: number;
    /** When the send returned, whatever its outcome */
    finishedAt?: number;
    pid: number;
    hostname: string;
    /** Tells the sending process apart from a later one that got the same pid */
    runId: string;
    activityId?: string;
    txHash?: string;
    error?: string;
  };
  idempotencyKey?: string;
  /**
   * The agent's own account of why it prepared the operation. Kept for the owner's records; it is not part of the
   * request, so no approval covers it, and no summary shows it.
   */
  rationale?: string;
}

export interface SpendEntry {
  draftId: string;
  at: number;
  class: ApprovalClass;
  usdValue?: number;
}

export interface LedgerData {
  drafts?: Record<string, Draft>;
}

interface DraftStatusTraits {
  /** Waits for an approval or for its send, and expires unless it is sent in time */
  isOpen: boolean;
  /** Funds may have left the wallet: it is being sent, was sent, or its outcome is unknown */
  canHaveLeftWallet: boolean;
  /** Ended without sending anything */
  hasEndedUnsent: boolean;
  /** Its send is over or never comes; it is kept a week for the record, then pruned */
  isFinished: boolean;
}

const ENDED_UNSENT_TRAITS: DraftStatusTraits = {
  isOpen: false, canHaveLeftWallet: false, hasEndedUnsent: true, isFinished: true,
};

/** What each status means for the rest of the ledger; a new status must say */
export const DRAFT_STATUS_TRAITS: Record<DraftStatus, DraftStatusTraits> = {
  awaiting_approval: { isOpen: true, canHaveLeftWallet: false, hasEndedUnsent: false, isFinished: false },
  approved: { isOpen: true, canHaveLeftWallet: false, hasEndedUnsent: false, isFinished: false },
  executing: { isOpen: false, canHaveLeftWallet: true, hasEndedUnsent: false, isFinished: false },
  submitted: { isOpen: false, canHaveLeftWallet: true, hasEndedUnsent: false, isFinished: true },
  indeterminate: { isOpen: false, canHaveLeftWallet: true, hasEndedUnsent: false, isFinished: false },
  failed: ENDED_UNSENT_TRAITS,
  rejected: ENDED_UNSENT_TRAITS,
  denied: ENDED_UNSENT_TRAITS,
  expired: ENDED_UNSENT_TRAITS,
  superseded: ENDED_UNSENT_TRAITS,
};

/** The statuses of a draft that still waits for an approval or for its send */
export const OPEN_STATUSES = (Object.keys(DRAFT_STATUS_TRAITS) as DraftStatus[])
  .filter((status) => DRAFT_STATUS_TRAITS[status].isOpen);

const KIND_IDENTITIES: { [K in OperationKindName]: KindIdentity<RequestOfKind<K>> } = {
  transfer: {
    getNoun: () => 'transfer',
    getDuplicateKey: (request) => [request.tokenId, request.amountRaw, request.canonicalAddress],
  },
};

const SPEND_WINDOW_MS = 24 * 60 * 60 * 1000;
/** How long after a send the chain's balance may not show it yet */
const RECENT_SEND_MS = 2 * 60_000;
export const MAX_RATIONALE_LENGTH = 2000;
const DUPLICATE_WINDOW_MS = 15 * 60_000;
const FINISHED_DRAFT_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const REVIEW_CODE_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export type LedgerStore = ReturnType<typeof createLedgerStore>;

/**
 * Every draft is in one file, so checking the limits against what was spent and starting a send happen in a single
 * locked update. No network call ever runs inside one.
 */
export function createLedgerStore(paths: ProfilePaths) {
  const store = createLockedJsonFileStore<LedgerData>({ filePath: paths.ledgerFile });

  return {
    read: store.read,
    mutate<T>(callback: (ledger: Required<LedgerData>, now: number) => T) {
      return store.mutate((data) => {
        data.drafts ??= {};
        const now = Date.now();
        pruneLedger(data as Required<LedgerData>, now);

        return callback(data as Required<LedgerData>, now);
      });
    },
  };
}

/**
 * What the limits are counted against: every operation that may have left the wallet, from when its send started,
 * with who let it through and what it was worth when its send started
 */
export function getSpends(ledger: LedgerData): SpendEntry[] {
  return Object.values(ledger.drafts ?? {}).flatMap(({ id, status, execution, approval, facts }) => (
    DRAFT_STATUS_TRAITS[status].canHaveLeftWallet && execution && approval
      ? [{ draftId: id, at: execution.startedAt, class: approval.class, usdValue: facts.usdValue }]
      : []
  ));
}

/** The operations each chain sent within the last minutes, whose effect its balance may not show yet */
export function getRecentSends(ledger: LedgerData, now: number) {
  const idsByChain: Partial<Record<ApiChain, string[]>> = {};

  for (const draft of Object.values(ledger.drafts ?? {})) {
    const isRecentSend = DRAFT_STATUS_TRAITS[draft.status].canHaveLeftWallet
      && draft.execution
      && now - draft.execution.startedAt < RECENT_SEND_MS;
    if (isRecentSend) {
      (idsByChain[draft.request.chain] ??= []).push(draft.id);
    }
  }

  return idsByChain;
}

export function isTransferRequest(request: OperationRequest): request is TransferRequest {
  return request.kind === 'transfer';
}

/** What the messages call the operation, such as "transfer" */
export function getOperationNoun(request: OperationRequest) {
  return getKindIdentity(request).getNoun(request);
}

export function getDuplicateWarning(request: OperationRequest) {
  return `The same ${getOperationNoun(request)} was prepared or sent in the last 15 minutes`;
}

/** Moves a draft on only from the status and version the caller last saw */
export function transitionDraft(
  ledger: Required<LedgerData>,
  draftId: string,
  expected: { status: DraftStatus | DraftStatus[]; version?: number },
  next: Partial<Draft> & { status: DraftStatus },
) {
  const draft = requireDraft(ledger, draftId);
  const expectedStatuses = Array.isArray(expected.status) ? expected.status : [expected.status];

  const isVersionStale = expected.version !== undefined && draft.version !== expected.version;
  if (!expectedStatuses.includes(draft.status) || isVersionStale) {
    throw new HeadlessError(
      'conflict',
      `The ${getOperationNoun(draft.request)} is ${draft.status.replace('_', ' ')}, so it cannot move on from here`,
    );
  }

  Object.assign(draft, next, { version: draft.version + 1 });

  return draft;
}

export function requireDraft(ledger: LedgerData, draftId: string) {
  const draft = ledger.drafts?.[draftId];
  if (!draft) {
    throw new HeadlessError('not_found', 'No operation has this id');
  }

  return draft;
}

/** Spending not approved by a person within the rolling window: what the limits are counted against */
export function sumUnattendedSpending(spends: SpendEntry[], now: number, classes: ApprovalClass[]) {
  const recent = spends.filter((spend) => now - spend.at < SPEND_WINDOW_MS && classes.includes(spend.class));

  // In cents, so the sum of values like 0.01 carries no binary rounding noise
  const cents = recent.reduce((sum, spend) => sum + Math.round((spend.usdValue ?? 0) * 100), 0);

  return { usd: cents / 100, count: recent.length };
}

/**
 * Whether the same operation went out within the last minutes, or, unless only sends count, still waits to: for a
 * transfer, the same asset, amount and recipient. An operation counts from when it was sent, or from when it was
 * prepared if it was not. `sentAfter` counts only sends that started after that moment.
 */
export function hasRecentDuplicate(
  ledger: LedgerData,
  request: OperationRequest,
  now: number,
  options: { exceptDraftId?: string; isSentOnly?: boolean; sentAfter?: number } = {},
) {
  const isSentOnly = options.isSentOnly || options.sentAfter !== undefined;
  const key = getDuplicateKey(request);

  return Object.values(ledger.drafts ?? {}).some((draft) => {
    const traits = DRAFT_STATUS_TRAITS[draft.status];

    return draft.id !== options.exceptDraftId
      && (isSentOnly ? traits.canHaveLeftWallet : !traits.hasEndedUnsent)
      && (options.sentAfter === undefined || (draft.execution?.startedAt ?? 0) > options.sentAfter)
      && now - (draft.execution?.startedAt ?? draft.createdAt) < DUPLICATE_WINDOW_MS
      && getDuplicateKey(draft.request) === key;
  });
}

function getDuplicateKey(request: OperationRequest) {
  return JSON.stringify([request.kind, ...getKindIdentity(request).getDuplicateKey(request)]);
}

function getKindIdentity(request: OperationRequest): KindIdentity<OperationRequest> {
  return KIND_IDENTITIES[request.kind];
}

/** The digest an approval is bound to: any change to what the transfer does gives another digest */
export function computeDraftDigest(
  request: OperationRequest,
  meta: { id: string; createdAt: number; expiresAt: number },
) {
  const canonical = JSON.stringify(sortKeys({ v: 1, ...meta, request }));

  return createHash('sha256').update(`mywallet-draft\n${canonical}`).digest('hex');
}

/** A short code people can compare between the approval dialog and the chat: 40 bits of the digest */
export function toReviewCode(digest: string) {
  let bits = BigInt(`0x${digest.slice(0, 10)}`);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code = REVIEW_CODE_ALPHABET[Number(bits & 31n)] + code;
    bits >>= 5n;
  }

  return `${code.slice(0, 4)}-${code.slice(4)}`;
}

function pruneLedger(ledger: Required<LedgerData>, now: number) {
  for (const [id, draft] of Object.entries(ledger.drafts)) {
    const traits = DRAFT_STATUS_TRAITS[draft.status];
    if (traits.isOpen) {
      if (now > draft.expiresAt) {
        Object.assign(draft, { status: 'expired', version: draft.version + 1 });
      }
    } else if (traits.isFinished && now - draft.createdAt > FINISHED_DRAFT_RETENTION_MS) {
      delete ledger.drafts[id];
    }
  }
}

function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (!value || typeof value !== 'object') return value;

  return Object.fromEntries(
    Object.keys(value).sort().map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
  );
}
