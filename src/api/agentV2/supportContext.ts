import type { AgentSupportContextV1 } from './protocol/types';

import { parseAccountId } from '../../util/account';
import { getLogs } from '../../util/logs';

const MAX_RECENT_ERRORS = 10;
const RECENT_ERRORS_WINDOW_MS = 24 * 60 * 60_000;
const MAX_ERROR_MESSAGE_LENGTH = 300;
// A run of letters and digits as long as an address, a key, a hash or a token, with digits among them, as error names
// and words rarely have, or longer than an error name gets even without them
const SECRET_LIKE_PATTERN = /[A-Za-z0-9+/_=-]{24,}/g;
const SECRET_LIKE_MIN_DIGITS = 2;
const SECRET_LIKE_MIN_LENGTH_WITHOUT_DIGITS = 40;
// The fields of a logged error that name it rather than tell its values: its class, its code and its status. A value
// that looks like an address, a key or a token is left out like any other value
const SAFE_ERROR_FIELDS = ['name', 'code', 'error', 'status'] as const;
const ERROR_IDENTIFIER_PATTERN = /^[A-Za-z][A-Za-z0-9_:-]{0,63}$/;

/**
 * What a support request tells the operator about the app beside the chat: the active account's network and the SDK's
 * latest ten errors of the last 24 hours, latest last, each cut to 300 characters. An error tells only the name, code
 * and status of what was logged with it, never the log's text, a message, a stack or a value: the text of a log can
 * hold any value, as the worker's handler of uncaught errors logs their messages. An error with none of them is left out
 */
export function buildAgentV2SupportContext(activeAccountId: string | undefined, now: number): AgentSupportContextV1 {
  const network = activeAccountId ? parseAccountId(activeAccountId).network : 'mainnet';
  const recentErrors = getLogs()
    .filter(({ level, time }) => level === 'debugError' && now - time < RECENT_ERRORS_WINDOW_MS)
    .map(({ time, args }) => ({
      at: new Date(time).toISOString(),
      message: args.flatMap(readErrorIdentifiers).join(' ').slice(0, MAX_ERROR_MESSAGE_LENGTH),
    }))
    .filter(({ message }) => message)
    .slice(-MAX_RECENT_ERRORS);
  return { network, recentErrors };
}

// A logged argument is kept as JSON, cut when long, which then no longer parses and tells nothing
function readErrorIdentifiers(serialized: string | undefined): string[] {
  let value: unknown;
  try {
    value = serialized === undefined ? undefined : JSON.parse(serialized);
  } catch {
    return [];
  }
  if (!value || typeof value !== 'object') return [];
  return SAFE_ERROR_FIELDS.flatMap((field) => {
    const fieldValue: unknown = (value as Record<string, unknown>)[field];
    const isIdentifier = Number.isInteger(fieldValue) || (
      typeof fieldValue === 'string'
      && ERROR_IDENTIFIER_PATTERN.test(fieldValue)
      && !fieldValue.match(SECRET_LIKE_PATTERN)?.some(isSecretLike)
    );
    return isIdentifier ? [`${field}=${String(fieldValue)}`] : [];
  });
}

function isSecretLike(run: string) {
  return run.length >= SECRET_LIKE_MIN_LENGTH_WITHOUT_DIGITS
    || (run.match(/[0-9]/g)?.length ?? 0) >= SECRET_LIKE_MIN_DIGITS;
}
