import { isDebugEnabled } from './env';

export type HeadlessErrorCode =
  | 'usage'
  /** The caller's input is malformed or names something that does not exist */
  | 'invalid_input'
  /** The input is valid, but the operation cannot be done: not enough funds, a frozen wallet */
  | 'refused'
  /** The operation moved on, or something already stands in the way: another status, a changed draft, a used key */
  | 'conflict'
  /** The app stopped waiting for the call, so nothing was done */
  | 'cancelled'
  | 'wallet_exists'
  | 'wallet_missing'
  | 'profile_incomplete'
  | 'busy'
  | 'secret_unavailable'
  /** Only a person, in the app's dialog or at the owner's terminal, can do this */
  | 'owner_only'
  | 'owner_confirmation_refused'
  | 'not_found'
  | 'network_error'
  | 'sdk_error'
  | 'internal';

/** An error whose code and message are safe to hand to the caller, a language model included */
export class HeadlessError extends Error {
  constructor(
    readonly code: HeadlessErrorCode,
    message: string,
    readonly isRetryable = false,
  ) {
    super(message);
    this.name = 'HeadlessError';
  }
}

/**
 * Anything else is reported by code only: messages of third-party errors can quote request payloads, and the
 * caller of a command may be a language model whose context outlives the process.
 */
export function toHeadlessError(err: unknown) {
  if (err instanceof HeadlessError) {
    return err;
  }

  logDebugFailure('Unexpected error', err);

  if (err instanceof TypeError && /fetch failed|network/i.test(err.message)) {
    return new HeadlessError('network_error', 'A network request failed', true);
  }

  const httpStatus = getTransportErrorStatus(err);
  if (httpStatus !== undefined) {
    const isRetryable = httpStatus === 0 || httpStatus === 408 || httpStatus === 429 || httpStatus >= 500;
    return new HeadlessError(
      'network_error',
      'A node or server of the network did not answer; try again shortly',
      isRetryable,
    );
  }

  return new HeadlessError('internal', 'Unexpected error');
}

/** Details of a failure for the owner debugging the runtime; standard error only, and only when asked for */
export function logDebugFailure(context: string, err: unknown) {
  if (isDebugEnabled()) {
    process.stderr.write(`${context}: ${(err as Error)?.stack ?? String(err)}\n`);
  }
}

/**
 * The HTTP status of a failed request the SDK threw instead of returning an error: its own `ApiServerError`, known by
 * the error it carries, or a transport error of ethers. 0 when the status is unknown. Recognized by shape, because this
 * module is loaded before the SDK.
 */
function getTransportErrorStatus(err: unknown) {
  if (!(err instanceof Error)) return undefined;

  const { displayError, statusCode, code } = err as { displayError?: unknown; statusCode?: unknown; code?: unknown };
  if (displayError === 'ServerError') return typeof statusCode === 'number' ? statusCode : 0;
  if (code === 'SERVER_ERROR' || code === 'NETWORK_ERROR' || code === 'TIMEOUT') return 0;

  return undefined;
}
