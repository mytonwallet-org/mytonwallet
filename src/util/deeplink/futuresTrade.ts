import { SELF_PROTOCOL } from './constants';

const ASSET_ID = /^hyperliquid%3A[a-z0-9_-]+%3A[A-Za-z0-9._-]+$/u;
const SESSION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const POSITION_PARAMS = new Set(['side', 'session', 'account']);
const OPEN_PARAMS = new Set([...POSITION_PARAMS, 'collateralUsdc', 'leverage']);

export function getFuturesTradeKind(pathname: string) {
  if (!pathname.startsWith('/futures/')) return undefined;
  const kind = pathname.split('/')[2];
  return kind === 'open' || kind === 'close' || kind === 'edit' ? kind : undefined;
}

/** Parses an app link from an agent answer before the wallet session resolves its account. */
export function parseAgentFuturesTradeLink(value: string) {
  const prefix = `${SELF_PROTOCOL}futures/`;
  if (!value.startsWith(prefix) || /[\s\\#\p{Cc}]/u.test(value)) return undefined;
  const query = value.indexOf('?');
  if (query === -1) return undefined;
  const path = `/${value.slice(SELF_PROTOCOL.length, query)}`;
  return parseFuturesTradeLink(path, new URLSearchParams(value.slice(query + 1)), '');
}

export function parseFuturesTradeLink(pathname: string, params: URLSearchParams, hash: string) {
  const kind = getFuturesTradeKind(pathname);
  if (!kind || hash) return undefined;
  const encodedId = pathname.slice(`/futures/${kind}/`.length);
  if (encodedId.length > 132 || !ASSET_ID.test(encodedId)) return undefined;
  const allowedParams = kind === 'open' ? OPEN_PARAMS : POSITION_PARAMS;
  const keys = Array.from(params.keys());
  if (keys.length !== new Set(keys).size || keys.some((key) => !allowedParams.has(key))) return undefined;
  const session = params.get('session');
  const account = params.get('account');
  const side = params.get('side') ?? undefined;
  if (!session || !SESSION_ID.test(session) || !account || !/^[A-Za-z0-9_-]{1,128}$/u.test(account)
    || (side !== undefined && side !== 'long' && side !== 'short')) return undefined;
  const binding = { assetId: decodeURIComponent(encodedId), session, account };
  if (kind !== 'open') return { kind, ...binding, side } as const;

  if (!side) return undefined;
  const collateralUsdc = params.get('collateralUsdc') ?? undefined;
  const leverage = params.get('leverage') ?? undefined;
  if (collateralUsdc !== undefined && (collateralUsdc.length > 32
    || !/^(?:0|[1-9]\d*)(?:\.\d{1,2})?$/u.test(collateralUsdc) || !/[1-9]/u.test(collateralUsdc))) return undefined;
  if (leverage !== undefined && (!/^[1-9]\d*$/u.test(leverage) || !Number.isSafeInteger(Number(leverage)))) {
    return undefined;
  }
  return {
    kind, ...binding, side,
    ...(collateralUsdc !== undefined && { collateralUsdc }),
    ...(leverage !== undefined && { leverage: Number(leverage) }),
  } as const;
}
