import { randomUUID } from 'node:crypto';

import type { HeadlessRuntime } from '../runtime/runtime';
import type { OperationKind } from './kinds';
import type { Draft, LedgerData, OperationFacts, OperationRequest } from './ledger';
import { ApiCommonError, ApiTransactionDraftError } from '../../api/types';

import { fromDecimal } from '../../util/decimals';
import { sanitizeText } from '../../util/untrustedText';
import { HeadlessError } from '../runtime/errors';
import { appendAudit } from '../stores/audit';
import {
  computeDraftDigest,
  createLedgerStore,
  DRAFT_STATUS_TRAITS,
  getSpends,
  hasRecentDuplicate,
  MAX_RATIONALE_LENGTH,
  toReviewCode,
} from './ledger';
import { evaluateOperation } from './policy';
import { readTrust } from './trust';

/** How long a prepared operation stays valid; fees and prices move */
const DRAFT_TTL_MS = 10 * 60_000;
const PRICE_MAX_AGE_MS = 10 * 60_000;
const IDEMPOTENCY_WINDOW_MS = 24 * 60 * 60_000;
export const TOKEN_LIST_WAIT_MS = 5_000;
/** How long a check waits for prices, which a new process gets shortly after the SDK starts */
export const PRICE_WAIT_MS = 5_000;
/** Quote errors that mean the address or amount the caller gave is malformed */
const INVALID_INPUT_QUOTE_ERRORS = new Set<string>([
  ApiCommonError.InvalidAddress,
  ApiCommonError.DomainNotResolved,
  ApiTransactionDraftError.InvalidToAddress,
  ApiTransactionDraftError.InvalidAddressFormat,
  ApiTransactionDraftError.InvalidAmount,
]);
/**
 * Characters that do not show as what is signed: controls, format and private-use characters, unassigned code points,
 * characters that render as nothing (variation selectors, joiners, fillers), a blank Braille pattern, and spaces other
 * than the plain one
 */
export const HIDDEN_CHARACTER_REGEX = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800]|(?! )\p{Z}/u;

export interface DraftInput<R extends OperationRequest, F extends OperationFacts> {
  request: R;
  idempotencyKey?: string;
  rationale?: string;
  /** Whether a live draft the idempotency key made is this same operation; a key that made another one is refused */
  isSameOperation(existing: Draft): existing is Draft<R, F>;
  /** The operation's facts, read under the ledger lock; `isDuplicate` says whether the same one went out or waits to */
  buildFacts(ledger: Required<LedgerData>, isDuplicate: boolean): F;
}

/**
 * Records a prepared operation as a draft with the policy's decision on it, or returns the live draft the same
 * idempotency key made for it. Nothing is signed. The draft binds every detail an approval covers, and any later change
 * to them gives a different digest.
 */
export async function createDraft<R extends OperationRequest, F extends OperationFacts>(
  runtime: HeadlessRuntime,
  kind: Pick<OperationKind<R, F>, 'getPolicyTerms'>,
  input: DraftInput<R, F>,
) {
  const { request } = input;
  const trust = await readTrust(runtime.paths);
  const now = Date.now();
  const id = randomUUID();
  const expiresAt = now + DRAFT_TTL_MS;
  const digest = computeDraftDigest(request, { id, createdAt: now, expiresAt });

  const draft = await createLedgerStore(runtime.paths).mutate((ledger): Draft<R, F> => {
    const existing = findIdempotentDraft(ledger, input.idempotencyKey, now, input.isSameOperation);
    if (existing) {
      return existing;
    }

    const facts = input.buildFacts(ledger, hasRecentDuplicate(ledger, request, now));
    const decision = evaluateOperation({
      request, facts, terms: kind.getPolicyTerms(request, facts), trust, spends: getSpends(ledger), now,
    });

    const draft: Draft<R, F> = {
      id,
      version: 1,
      status: decision.outcome === 'deny' ? 'denied' : decision.outcome === 'auto' ? 'approved' : 'awaiting_approval',
      createdAt: now,
      expiresAt,
      request,
      facts,
      digest,
      reviewCode: toReviewCode(digest),
      decision,
      approval: decision.outcome === 'auto'
        ? { channel: decision.channel!, class: 'auto', at: now }
        : undefined,
      idempotencyKey: input.idempotencyKey,
      rationale: toRationale(input.rationale),
    };
    ledger.drafts[id] = draft;

    return draft;
  });

  if (draft.id === id) {
    await appendAudit(runtime.paths, {
      event: 'operationPrepared',
      draftId: id,
      kind: draft.request.kind,
      status: draft.status,
      rationale: draft.rationale ?? '',
    });
  }

  return draft;
}

/** The live draft an idempotency key made, when it is the same operation; a key that made another one is refused */
function findIdempotentDraft<D extends Draft>(
  ledger: LedgerData,
  idempotencyKey: string | undefined,
  now: number,
  isSameOperation: (existing: Draft) => existing is D,
): D | undefined {
  const existing = idempotencyKey ? Object.values(ledger.drafts ?? {}).find((draft) => (
    draft.idempotencyKey === idempotencyKey
    && now - draft.createdAt < IDEMPOTENCY_WINDOW_MS
    && !DRAFT_STATUS_TRAITS[draft.status].hasEndedUnsent
  )) : undefined;
  if (!existing) {
    return undefined;
  }
  if (!isSameOperation(existing)) {
    throw new HeadlessError('conflict', 'This idempotency key was used for a different operation');
  }

  return existing;
}

/**
 * A quote error from the SDK. A transport problem can be retried; a malformed address or amount is the caller's input;
 * anything else is about the transfer itself.
 */
export function toQuoteError(error: string) {
  if (error === String(ApiCommonError.ServerError)) {
    return new HeadlessError('network_error', 'The network could not be reached; try again shortly', true);
  }
  if (error === String(ApiTransactionDraftError.InactiveContract)) {
    return new HeadlessError(
      'refused',
      'The recipient\'s wallet is not active yet and the address is bounceable, so the transfer would bounce back. Ask '
      + 'the user for the address in its non-bounceable form (UQ…); do not convert it yourself.',
    );
  }

  const code = error === String(ApiCommonError.Unexpected)
    ? 'sdk_error'
    : INVALID_INPUT_QUOTE_ERRORS.has(error) ? 'invalid_input' : 'refused';

  return new HeadlessError(code, `The transfer cannot be made: ${error}`);
}

/**
 * The token's US dollar price, only when it was fetched within the last minutes. A price of zero counts as none: it
 * would value any amount at nothing, and every limit would let it through.
 */
export function getFreshPriceUsd(runtime: HeadlessRuntime, tokenId: string) {
  const cached = runtime.cache.getToken(tokenId);
  const isFresh = cached?.pricedAt !== undefined && Date.now() - cached.pricedAt < PRICE_MAX_AGE_MS;

  return isFresh && cached.token.priceUsd > 0 ? cached.token.priceUsd : undefined;
}

/** A positive amount in whole units, with no more decimals than the asset has, in its base units */
export function parseAmount(amount: string, decimals: number) {
  const trimmed = amount.trim();
  const fraction = trimmed.split('.')[1] ?? '';
  if (!/^\d+(\.\d+)?$/.test(trimmed) || fraction.length > decimals) {
    throw new HeadlessError('invalid_input', `The amount must be a positive number with at most ${decimals} decimals`);
  }

  const amountRaw = fromDecimal(trimmed, decimals);
  if (amountRaw <= 0n) {
    throw new HeadlessError('invalid_input', 'The amount must be greater than zero');
  }

  return amountRaw;
}

/** The agent's rationale as kept with an operation: one plain line, bounded */
function toRationale(rationale?: string) {
  return rationale?.trim() ? sanitizeText(rationale, MAX_RATIONALE_LENGTH) : undefined;
}
