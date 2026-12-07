import { randomUUID } from 'node:crypto';
import { mkdir, open } from 'node:fs/promises';
import { hostname } from 'node:os';
import { join } from 'node:path';

import type { HeadlessRuntime, WalletProfile } from '../runtime/runtime';
import type { Contact } from '../stores/contacts';
import type {
  ApprovalChannel, ApprovalClass, Draft, LedgerData, OperationFacts,
} from './ledger';
import type { SendOutcome } from './outcome';
import type { TrustConfig } from './trust';

import { HeadlessError } from '../runtime/errors';
import { appendAudit } from '../stores/audit';
import { readContacts } from '../stores/contacts';
import { getOperationKind } from './kinds';
import {
  computeDraftDigest,
  createLedgerStore,
  getDuplicateWarning,
  getOperationNoun,
  getSpends,
  hasRecentDuplicate,
  OPEN_STATUSES,
  requireDraft,
  transitionDraft,
} from './ledger';
import { checkAgentConfirmation, evaluateOperation, FROZEN_REASON } from './policy';
import { PRICE_WAIT_MS } from './prepare';
import { readTrust } from './trust';

/**
 * An execution whose process cannot be seen from here, on another host or behind a reused pid, counts as stalled after
 * this long. Its outcome is still recorded if the send returns later.
 */
const STALLED_EXECUTION_MS = 30 * 60_000;
/**
 * How long a chain stays busy after a send. Another process reads the wallet's seqno or nonce afresh, and until the
 * sent transfer lands that is the value the sent transfer already used.
 */
const SETTLE_AFTER_SEND_MS = 60_000;
/** Tells this process's executions apart from those of an earlier process that had the same pid */
const RUN_ID = randomUUID();
/** The drafts this process is sending right now */
const activeExecutions = new Set<string>();
const DECLINED_REASON = 'The approval was declined in the app\'s approval dialog';
const ASKED_IN_DIALOG_REASON = 'The user was asked in the app\'s approval dialog; ask again with `execute_operation`';

/** Records an approval. It binds to the digest the approver saw, so a draft that changed since needs a new one. */
export async function approveDraft(
  runtime: HeadlessRuntime,
  draftId: string,
  approval: { channel: ApprovalChannel; class: ApprovalClass; digest: string },
) {
  const draft = await createLedgerStore(runtime.paths).mutate((ledger, now) => {
    const current = requireDraft(ledger, draftId);
    if (current.digest !== approval.digest) {
      throw new HeadlessError(
        'conflict',
        `The ${getOperationNoun(current.request)} changed after it was reviewed; prepare it again`,
      );
    }
    const [personOnlyReason] = approval.class === 'agentConfirm' ? getPersonOnlyReasons(current) : [];
    if (personOnlyReason) {
      throw new HeadlessError('owner_only', `${personOnlyReason}; the agent cannot confirm it`);
    }

    return transitionDraft(ledger, draftId, { status: 'awaiting_approval' }, {
      status: 'approved',
      approval: { channel: approval.channel, class: approval.class, at: now },
    });
  });

  await appendAudit(runtime.paths, { event: 'operationApproved', draftId, channel: approval.channel });

  return draft;
}

/** Records that the user is about to be asked in an approval dialog. From then on, only a person can approve it. */
export async function markAskedInDialog(runtime: HeadlessRuntime, draftId: string) {
  return createLedgerStore(runtime.paths).mutate((ledger, now) => {
    const { askedInDialogAt = now } = requireDraft(ledger, draftId);

    return transitionDraft(
      ledger, draftId, { status: 'awaiting_approval' }, { status: 'awaiting_approval', askedInDialogAt },
    );
  });
}

/**
 * Records that an approval dialog came back declined. Some apps decline dialogs by their own settings without showing
 * them, so this is not a final rejection: the owner can still approve the transfer in a terminal.
 */
export async function declineDraft(runtime: HeadlessRuntime, draftId: string) {
  const draft = await createLedgerStore(runtime.paths).mutate((ledger, now) => (
    transitionDraft(ledger, draftId, { status: 'awaiting_approval' }, { status: 'awaiting_approval', declinedAt: now })
  ));

  await appendAudit(runtime.paths, { event: 'operationDeclined', draftId });

  return draft;
}

export async function rejectDraft(runtime: HeadlessRuntime, draftId: string, by: string) {
  const draft = await createLedgerStore(runtime.paths).mutate((ledger) => (
    transitionDraft(ledger, draftId, { status: OPEN_STATUSES }, { status: 'rejected' })
  ));

  await appendAudit(runtime.paths, { event: 'operationRejected', draftId, by });

  return draft;
}

/**
 * Whether the agent may confirm this operation after the user agreed in chat. The owner's limits for that are narrower
 * than for approvals a person gives in a dialog or a terminal.
 */
export async function getAgentConfirmationBlockers(runtime: HeadlessRuntime, draft: Draft) {
  const kind = getOperationKind(draft.request);
  const [trust, contacts, ledger] = await Promise.all([
    readTrust(runtime.paths),
    readContacts(runtime.paths, draft.request.chain),
    createLedgerStore(runtime.paths).read(),
    draft.facts.usdValue !== undefined && runtime.cache.waitUntil(
      () => kind.revalue(runtime, draft.request, draft.facts).usdValue !== undefined,
      Date.now() + PRICE_WAIT_MS,
    ),
  ]);
  const now = Date.now();
  // Valued at current prices, as the send values it, so that a confirmation is not refused, or held, on an old value
  const facts = kind.revalue(runtime, draft.request, refreshFacts(draft, contacts, ledger, now));

  return [
    ...getPersonOnlyReasons(draft),
    ...checkAgentConfirmation({
      request: draft.request,
      facts,
      terms: kind.getPolicyTerms(draft.request, facts),
      trust,
      spends: getSpends(ledger),
      now,
    }),
  ];
}

/**
 * Why only a person may approve the draft, whatever the agent's limits allow: an app's dialog asked the user, so an
 * agent that claims their agreement in chat could be answering for a dialog they closed
 */
function getPersonOnlyReasons(draft: Draft) {
  if (draft.declinedAt) return [DECLINED_REASON];
  if (draft.askedInDialogAt) return [ASKED_IN_DIALOG_REASON];

  return [];
}

/** The draft with its facts as they stand now, for a person about to approve it */
export async function withCurrentFacts(runtime: HeadlessRuntime, draft: Draft): Promise<Draft> {
  const [contacts, ledger] = await Promise.all([
    readContacts(runtime.paths, draft.request.chain),
    createLedgerStore(runtime.paths).read(),
  ]);

  return { ...draft, facts: refreshFacts(draft, contacts, ledger, Date.now()) };
}

/**
 * Sends an approved operation. The quote is refreshed first, and anything the approval covered that changed sends the
 * draft back for a new one. Limits are checked again, at current prices, in the same locked update that starts the
 * execution, and from then on the operation counts against them at that value. An operation is never retried: an
 * outcome that is not known for certain is recorded as indeterminate.
 * Once the signal is aborted, because the app stopped waiting for the call, the operation is not started.
 */
export async function executeDraft(
  runtime: HeadlessRuntime,
  wallet: WalletProfile,
  draftId: string,
  signal?: AbortSignal,
) {
  const ledgerStore = createLedgerStore(runtime.paths);
  const seen = requireDraft(await ledgerStore.read(), draftId);

  if (seen.status !== 'approved') {
    return seen;
  }

  const requoteProblem = await getOperationKind(seen.request).requote(runtime, wallet, seen, seen.request);
  if (requoteProblem) {
    return ledgerStore.mutate((ledger) => transitionDraft(
      ledger,
      draftId,
      { status: 'approved', version: seen.version },
      {
        status: requoteProblem.status,
        execution: undefined,
        decision: { ...seen.decision, reasons: [requoteProblem.reason] },
      },
    ));
  }

  const started = await ledgerStore.mutate(async (ledger, now) => {
    const draft = requireDraft(ledger, draftId);
    const { id, createdAt, expiresAt } = draft;
    if (computeDraftDigest(draft.request, { id, createdAt, expiresAt }) !== draft.digest) {
      throw new HeadlessError('internal', 'The stored transfer does not match its digest');
    }

    const chainBlocker = findChainBlocker(runtime, ledger, draft, now);
    if (chainBlocker) {
      throw chainBlocker;
    }

    if (signal?.aborted) {
      throw new HeadlessError('cancelled', 'The app stopped waiting for this call, so nothing was sent', true);
    }

    // Read under the ledger lock, right before the send starts, so a freeze or a removed contact counts
    const [trust, contacts] = await Promise.all([
      readTrust(runtime.paths),
      readContacts(runtime.paths, draft.request.chain),
    ]);
    // Valued at the prices of the moment the send starts: what the limits check now and count it at from then on
    const facts = getOperationKind(draft.request).revalue(
      runtime, draft.request, refreshFacts(draft, contacts, ledger, now),
    );
    const blockers = getUnattendedBlockers(draft, facts, trust, ledger, now);
    if (blockers.length) {
      return transitionDraft(ledger, draftId, { status: 'approved', version: seen.version }, {
        status: 'awaiting_approval',
        approval: undefined,
        facts,
        decision: { ...draft.decision, outcome: 'approval', reasons: blockers, trustRevision: trust.revision },
      });
    }

    return transitionDraft(ledger, draftId, { status: 'approved', version: seen.version }, {
      status: 'executing',
      facts,
      execution: { startedAt: now, pid: process.pid, hostname: hostname(), runId: RUN_ID },
    });
  });

  if (started.status !== 'executing') {
    return started;
  }

  activeExecutions.add(draftId);
  try {
    const outcome = await submit(runtime, wallet, started);
    const finished = await ledgerStore.mutate((ledger, now) => recordOutcome(ledger, started, outcome, now));

    await appendAudit(runtime.paths, {
      event: 'operationExecuted', draftId, status: finished.status, txHash: finished.execution?.txHash ?? '',
    });

    return finished;
  } finally {
    activeExecutions.delete(draftId);
  }
}

/**
 * Settles operations that were interrupted: an execution whose process is gone, or that stalled out of sight, becomes
 * indeterminate. Nothing is retried; the owner resolves an indeterminate operation after checking the chain.
 */
export async function reconcileOperations(runtime: HeadlessRuntime) {
  await createLedgerStore(runtime.paths).mutate((ledger, now) => {
    for (const draft of Object.values(ledger.drafts)) {
      if (draft.status !== 'executing' || !draft.execution) continue;

      const liveness = getExecutionLiveness(draft);
      if (liveness === 'gone' || (liveness === 'unknown' && now - draft.execution.startedAt > STALLED_EXECUTION_MS)) {
        Object.assign(draft, { status: 'indeterminate', version: draft.version + 1 });
      }
    }
  });
}

/** The owner's verdict on an indeterminate operation, after looking it up on the chain */
export async function resolveIndeterminateDraft(runtime: HeadlessRuntime, draftId: string, wasSent: boolean) {
  const draft = await createLedgerStore(runtime.paths).mutate((ledger) => {
    const current = requireDraft(ledger, draftId);
    if (current.execution && mayStillBeSending(current)) {
      throw new HeadlessError(
        'busy',
        `The process that sent this ${getOperationNoun(current.request)} (pid ${current.execution.pid}) is still `
        + 'running and may yet report the outcome. Wait for it, or close the agent session it belongs to, then check '
        + 'again.',
      );
    }

    return transitionDraft(ledger, draftId, { status: 'indeterminate' }, { status: wasSent ? 'submitted' : 'failed' });
  });

  await appendAudit(runtime.paths, { event: 'operationResolved', draftId, status: draft.status });

  return draft;
}

/**
 * Records how a send ended. The outcome lands even if the draft moved on meanwhile, because a long send may have been
 * marked indeterminate or resolved by the owner. What the send reported wins, except that an unknown outcome does not
 * replace a verdict.
 */
function recordOutcome(ledger: Required<LedgerData>, started: Draft, outcome: SendOutcome, now: number) {
  const draft = requireDraft(ledger, started.id);
  const status = outcome.status === 'indeterminate' && draft.status !== 'executing' ? draft.status : outcome.status;

  Object.assign(draft, {
    status,
    execution: { ...started.execution!, ...outcome.execution, finishedAt: now },
    version: draft.version + 1,
  });

  return draft;
}

/**
 * Why nothing else can be sent on the draft's chain right now: an operation is being sent, one has an unknown outcome,
 * or one was sent moments ago and has not landed yet. All operations share the wallet's seqno or nonce.
 */
function findChainBlocker(runtime: HeadlessRuntime, ledger: Required<LedgerData>, draft: Draft, now: number) {
  const others = Object.values(ledger.drafts).filter((other) => (
    other.id !== draft.id
    && other.request.accountId === draft.request.accountId
    && other.request.chain === draft.request.chain
  ));

  const indeterminate = others.find((other) => other.status === 'indeterminate');
  if (indeterminate) {
    return new HeadlessError(
      'busy',
      `Operation ${indeterminate.id} on this chain has an unknown outcome, so nothing more is sent on this chain `
      + 'until the owner checks it in an explorer and runs '
      + `\`${runtime.formatOwnerCommand(formatResolveArgs(indeterminate.id))}\`.`,
    );
  }

  if (others.some((other) => other.status === 'executing')) {
    return new HeadlessError('busy', 'Another operation on this chain is being sent; try again in a minute', true);
  }

  const lastSentAt = Math.max(0, ...others
    .filter((other) => other.status === 'submitted')
    .map((other) => other.execution?.finishedAt ?? 0));
  const settleMs = lastSentAt + SETTLE_AFTER_SEND_MS - now;
  if (settleMs > 0) {
    return new HeadlessError(
      'busy',
      `The previous operation on this chain was sent moments ago; send this one in ${Math.ceil(settleMs / 1000)} `
      + 'seconds, once that one has landed',
      true,
    );
  }

  return undefined;
}

/**
 * The draft's facts as they stand now: a contact the owner removed no longer counts, and an operation sent since the
 * draft was prepared can make it a duplicate.
 */
function refreshFacts(draft: Draft, contacts: Contact[], ledger: LedgerData, now: number): OperationFacts {
  const { request } = draft;
  const facts = getOperationKind(request).refreshFacts?.(request, draft.facts, contacts) ?? draft.facts;
  const isNewDuplicate = !facts.isDuplicate
    && hasRecentDuplicate(ledger, request, now, { exceptDraftId: draft.id, isSentOnly: true });

  return {
    ...facts,
    isDuplicate: facts.isDuplicate || isNewDuplicate,
    warnings: isNewDuplicate ? [...facts.warnings, getDuplicateWarning(request)] : facts.warnings,
  };
}

/** Why an operation can no longer run on its approval */
function getUnattendedBlockers(
  draft: Draft,
  facts: OperationFacts,
  trust: TrustConfig,
  ledger: Required<LedgerData>,
  now: number,
) {
  if (trust.isFrozen) {
    return [FROZEN_REASON];
  }

  const { approval, request } = draft;
  if (!approval || approval.class === 'human') {
    // A person approved it knowing what had been sent until then, but not what was sent since
    const isSentSince = approval && hasRecentDuplicate(ledger, request, now, {
      exceptDraftId: draft.id, sentAfter: approval.at,
    });

    return isSentSince ? [`The same ${getOperationNoun(request)} was sent after this one was approved`] : [];
  }

  const terms = getOperationKind(request).getPolicyTerms(request, facts);
  const input = { request, facts, terms, trust, spends: getSpends(ledger), now };
  if (approval.class === 'agentConfirm') {
    return [...getPersonOnlyReasons(draft), ...checkAgentConfirmation(input)];
  }

  const decision = evaluateOperation(input);

  return decision.outcome === 'auto' ? [] : decision.reasons;
}

async function submit(runtime: HeadlessRuntime, wallet: WalletProfile, draft: Draft): Promise<SendOutcome> {
  // A second guard for the one step that cannot be undone: at most one process ever reaches the network
  try {
    await mkdir(runtime.paths.claimsDir, { recursive: true, mode: 0o700 });
    await (await open(join(runtime.paths.claimsDir, draft.id), 'wx', 0o600)).close();
  } catch (err: any) {
    return {
      status: err?.code === 'EEXIST' ? 'indeterminate' : 'failed',
      execution: { error: `The ${getOperationNoun(draft.request)} could not be claimed for sending` },
    };
  }

  return getOperationKind(draft.request).submit(runtime, wallet, draft.request);
}

/**
 * `running`: this process is sending it. `gone`: the process that was is not running any more. `unknown`: that
 * process may be running, on another host or behind a pid that a new process may have reused.
 */
function getExecutionLiveness({ id, execution }: Draft): 'running' | 'gone' | 'unknown' {
  const { pid, hostname: ownerHostname, runId } = execution!;
  if (ownerHostname !== hostname()) return 'unknown';
  if (pid === process.pid && runId === RUN_ID) return activeExecutions.has(id) ? 'running' : 'gone';
  if (pid === process.pid) return 'gone';

  return isProcessAlive(pid) ? 'unknown' : 'gone';
}

/** The owner command that records whether an interrupted operation reached the chain */
export function formatResolveArgs(draftId: string) {
  return `operation resolve --operation-id ${draftId} --outcome sent|not_sent`;
}

/**
 * Whether the process sending the draft may still be at it, as far as this host can tell. After the stall time a
 * live pid more likely belongs to another process that reused it, and a late outcome is still recorded anyway.
 */
function mayStillBeSending(draft: Draft) {
  const liveness = getExecutionLiveness(draft);
  const isStalled = Date.now() - draft.execution!.startedAt > STALLED_EXECUTION_MS;

  return liveness === 'running'
    || (liveness === 'unknown' && draft.execution!.hostname === hostname() && !isStalled);
}

function isProcessAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    return err?.code !== 'ESRCH';
  }
}
