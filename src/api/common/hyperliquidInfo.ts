import { parseJsonWithBigInts } from '@solana/rpc-spec-types';

import { APP_ENV, BRILLIANT_API_BASE_URL, HYPERLIQUID_INFO_URL, IS_STAGING } from '../../config';
import { Big } from '../../lib/big.js';
import { mergeAbortSignalsWithTimeout } from '../../util/abortSignal';
import { fetchJson, handleFetchErrors } from '../../util/fetch';
import { pause } from '../../util/schedulers';
import { getBackendHeaders } from './backend';

const NODE_INFO_TYPES = new Set<unknown>([
  'clearinghouseState', 'spotClearinghouseState', 'meta', 'userAbstraction', 'frontendOpenOrders',
]);
/**
 * Wallet history the backend serves from hl-data. Only the staging backend has the route; the production one still
 * refuses these types with 422, so only staging and development builds ask the backend for them.
 */
const BACKEND_HISTORY_TYPES = new Set<unknown>(IS_STAGING || APP_ENV === 'development' ? ['userFills'] : []);
const HYPERLIQUID_INFO_TIMEOUT_MS = 10_000;

/** `POST /info`. The body `type` selects the read; the payload is whatever Hyperliquid returns. */
export async function postHyperliquidInfo(body: Record<string, unknown>, source?: 'public'): Promise<unknown> {
  const init = {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  };
  const isHistoryRead = !source && BACKEND_HISTORY_TYPES.has(body.type);
  const isBackendRead = isHistoryRead || (!source && NODE_INFO_TYPES.has(body.type));
  if (isBackendRead) {
    const backendInit = { ...init, headers: { ...init.headers, ...getBackendHeaders() } };
    const { signal, cleanup } = mergeAbortSignalsWithTimeout(HYPERLIQUID_INFO_TIMEOUT_MS);
    try {
      const response = await fetch(`${BRILLIANT_API_BASE_URL}/hyperliquid/info`, { ...backendInit, signal });
      // A 503 is the backend's signal to read the public API. For history so is a 422 from a backend without its route.
      if (response.status !== 503 && !(isHistoryRead && response.status === 422)) {
        await handleFetchErrors(response);
        if (body.type === 'frontendOpenOrders') return parseJsonWithBigInts(await response.text());
        return await response.json() as unknown;
      }
      void response.body?.cancel().catch(() => undefined);
    } catch (err) {
      const isNetworkFailure = err instanceof TypeError || (err instanceof DOMException
        && ['NetworkError', 'TimeoutError', 'AbortError'].includes(err.name));
      if (!isNetworkFailure) throw err;
    } finally {
      cleanup();
    }
  }

  const options = { timeouts: HYPERLIQUID_INFO_TIMEOUT_MS, ...(isBackendRead && { retries: 1 }) };
  if (body.type === 'frontendOpenOrders') {
    const text = await fetchJson(HYPERLIQUID_INFO_URL, undefined, init, { ...options, shouldReturnText: true });
    return parseJsonWithBigInts(text);
  }
  return fetchJson(HYPERLIQUID_INFO_URL, undefined, init, options);
}

const PERPS_LIVE_MID_TIMEOUT_MS = 3_000;

/**
 * The book's live mid of `coin`, which the backend's build also reads; its asset catalogue lags it by up to a minute.
 * Absent when the read fails or takes longer than a few seconds.
 */
export async function readPerpsLiveMid(dex: string, coin: string): Promise<string | undefined> {
  let mids: unknown;
  try {
    mids = await Promise.race([
      postHyperliquidInfo({ type: 'allMids', ...(dex && { dex }) }),
      pause(PERPS_LIVE_MID_TIMEOUT_MS),
    ]);
  } catch {
    return undefined;
  }
  const mid = mids && typeof mids === 'object' ? (mids as Record<string, unknown>)[coin] : undefined;
  if (typeof mid !== 'string') return undefined;
  try {
    return Big(mid).gt(0) ? mid : undefined;
  } catch {
    return undefined;
  }
}

/** USDC with up to 6 decimal places, trailing zeros removed. Non-positive amounts are `0`. */
export function formatHyperliquidUsdcAmount(amount: number): string {
  if (!Number.isFinite(amount) || amount <= 0) return '0';

  const micros = Math.round(amount * 1_000_000);
  const whole = Math.floor(micros / 1_000_000);
  const frac = micros % 1_000_000;
  if (frac === 0) return String(whole);

  const fracStr = String(frac).padStart(6, '0').replace(/0+$/, '');
  return `${whole}.${fracStr}`;
}

export function parseHyperliquidUsdcAmount(amount: string | undefined): number {
  const value = Number.parseFloat(amount ?? '0');
  return Number.isFinite(value) ? value : 0;
}

/** Signed decimal for a fill or a ledger amount. Non-positive magnitudes stay `0`. */
export function formatHyperliquidDecimal(amount: number): string | undefined {
  if (!Number.isFinite(amount)) return undefined;
  if (amount === 0) return '0';

  const sign = amount < 0 ? '-' : '';
  const body = formatHyperliquidUsdcAmount(Math.abs(amount));
  return body === '0' ? '0' : `${sign}${body}`;
}

export function readHyperliquidRecords(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) throw new Error('PerpsIncompleteData');

  return value.map((item) => {
    if (!item || typeof item !== 'object') throw new Error('PerpsIncompleteData');
    return item as Record<string, unknown>;
  });
}
