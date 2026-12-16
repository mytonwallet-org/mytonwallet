import { CircuitOpenError } from '../../../../util/circuitBreaker';
import { ApiServerError } from '../../../errors';

export type TonBroadcastRefusal = 'seqnoTaken' | 'expired' | 'rejected';

const SEQNO_TAKEN_EXIT_CODES = new Set([33, 133]);
const EXPIRED_EXIT_CODES = new Set([35, 36, 136]);
const EXIT_CODE_REGEX = /exit ?code[=: ]+(-?\d+)/i;

/** The node refused the message, so it cannot be on chain */
export class TonBroadcastRefusedError extends ApiServerError {
  constructor(public reason: TonBroadcastRefusal, answer: ApiServerError) {
    super(answer.message, answer.statusCode, answer.code, answer.attempts);
  }
}

/** The message may be on chain, so sending it again with a new seqno can send twice */
export class TonBroadcastUnknownError extends Error {
  constructor(cause: unknown) {
    const answer = cause instanceof Error ? cause.message : String(cause);
    super(`The outcome of the broadcast is unknown: ${answer}`, { cause });
    this.name = 'TonBroadcastUnknownError';
  }
}

export function parseTonExitCode(message: string) {
  const match = message.match(EXIT_CODE_REGEX);

  return match ? Number(match[1]) : undefined;
}

/** The cause a node names in its answer, read without regard to who may have delivered the message before */
export function getTonRefusalReason(message: string) {
  return getOwnDeliveryAnswer(message, parseTonExitCode(message));
}

/** `isFirstDelivery` says no earlier try of this message can have reached the node */
export function classifyBroadcastFailure(err: unknown, isFirstDelivery: boolean) {
  // The breaker refuses before the request leaves, so this try cannot have reached the node
  if (err instanceof CircuitOpenError) {
    return err;
  }

  if (!(err instanceof ApiServerError) || /duplicate message/i.test(err.message)) {
    return new TonBroadcastUnknownError(err);
  }

  const exitCode = parseTonExitCode(err.message);
  const ownDeliveryAnswer = getOwnDeliveryAnswer(err.message, exitCode);

  // The v3 and v4 wallets check `valid_until` before the seqno, so an accepted earlier try can cause either answer
  if (ownDeliveryAnswer) {
    return isFirstDelivery ? new TonBroadcastRefusedError(ownDeliveryAnswer, err) : new TonBroadcastUnknownError(err);
  }

  if (exitCode !== undefined || err.statusCode === 400 || err.statusCode === 422) {
    return new TonBroadcastRefusedError('rejected', err);
  }

  return new TonBroadcastUnknownError(err);
}

function getOwnDeliveryAnswer(message: string, exitCode: number | undefined): TonBroadcastRefusal | undefined {
  if ((exitCode !== undefined && SEQNO_TAKEN_EXIT_CODES.has(exitCode)) || /too old seqno/i.test(message)) {
    return 'seqnoTaken';
  }

  return exitCode !== undefined && EXPIRED_EXIT_CODES.has(exitCode) ? 'expired' : undefined;
}
