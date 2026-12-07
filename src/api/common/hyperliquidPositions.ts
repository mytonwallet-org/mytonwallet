import type { ApiPerpsClearinghouseState, ApiPerpsGetAssetsResult, ApiPerpsPosition } from '../types';

import { logDebugError } from '../../util/logs';
import {
  formatHyperliquidUsdcAmount,
  parseHyperliquidUsdcAmount,
  postHyperliquidInfo,
} from './hyperliquidInfo';
import { getPerpsAssets } from './perpsAssets';

/** HyperCore spot token index of USDC. A perps book margined in USDC reports this `collateralToken`. */
const USDC_COLLATERAL_TOKEN = 0;
/** System address a `sendToEvmWithData` sends USDC to. `preTransferCheck` addresses it as `user`. */
const USDC_SYSTEM_ADDRESS = '0x2000000000000000000000000000000000000000';
const DEX_COLLATERAL_TTL_MS = 60 * 60 * 1000;
const FIRST_TRANSFER_FEE_LIMIT = 1000;

type BookCollateral = { token: number; expiresAt: number };

const publicCollateralByDex = new Map<string, BookCollateral>();
const collateralByDex = new Map<string, BookCollateral>();
/** The first-transfer fee already read for an address. A later position read uses it. */
const firstTransferFeeByAddress = new Map<string, Promise<string>>();
/** The dex clearinghouses already being read for an address. A second position read waits for them. */
const dexBooksByAddress = new Map<string, Promise<HyperliquidDexBooks>>();

export type HyperliquidDexBooks = {
  dexes: string[];
  states: unknown[];
  usdcBooks: Set<string>;
};

export function resetHyperliquidPositionsCacheForTests() {
  publicCollateralByDex.clear();
  collateralByDex.clear();
  firstTransferFeeByAddress.clear();
  dexBooksByAddress.clear();
}

type MarginSummary = ApiPerpsClearinghouseState['marginSummary'];

type ClearinghouseBook = {
  dex: string;
  isUsdcBook: boolean;
  state: {
    assetPositions: ApiPerpsClearinghouseState['assetPositions'];
    crossMaintenanceMarginUsed: string;
    crossMarginSummary: MarginSummary;
    marginSummary: MarginSummary;
    time: number;
    withdrawable: string;
  };
};

/**
 * One account's positions, in the shape `/perps/positions` returns for a chain.
 * `books` is every catalogue book, native first when it was read.
 */
export function buildHyperliquidPositions(params: {
  address: string;
  books: ClearinghouseBook[];
  spot: unknown;
  abstraction: unknown;
  firstTransferFeeUsdc: string;
}): ApiPerpsClearinghouseState {
  if (!params.books.length) throw new Error('PerpsIncompleteData');

  const native = params.books.find((book) => book.dex === '') ?? params.books[0];
  const spotClearinghouse = readSpotClearinghouse(params.spot);
  const abstractionMode = readAbstractionMode(params.abstraction);
  const spotUsdcTotal = readSpotUsdcTotal(spotClearinghouse);
  const spotUsdcAvailable = readSpotUsdcAvailable(spotClearinghouse);

  return {
    address: params.address,
    ...native.state,
    assetPositions: params.books.flatMap((book) => book.state.assetPositions),
    spotClearinghouse,
    spotUsdcTotal,
    spotUsdcAvailable,
    abstractionMode,
    firstTransferFeeUsdc: params.firstTransferFeeUsdc,
    spendableUsdcByDex: Object.fromEntries(params.books.map((book) => [
      book.dex,
      formatHyperliquidUsdcAmount(resolveSpendableUsdc({
        abstractionMode,
        isUsdcBook: book.isUsdcBook,
        withdrawableUsdc: book.state.withdrawable,
        spotUsdcAvailable,
      })),
    ])),
  };
}

/**
 * Clearinghouse of every catalogue dex for one address.
 * Overlapping position reads share this and pass the result into `fetchHyperliquidPositions`.
 * A read that starts after this one has answered asks again.
 */
export function loadHyperliquidDexBooks(address: string, source?: 'public'): Promise<HyperliquidDexBooks> {
  if (source) return readDexBooks(address, source);
  const key = address.toLowerCase();
  const current = dexBooksByAddress.get(key);
  if (current) return current;

  const request = readDexBooks(address).finally(() => {
    if (dexBooksByAddress.get(key) === request) dexBooksByAddress.delete(key);
  });
  dexBooksByAddress.set(key, request);
  return request;
}

async function readPublicDexNames(): Promise<string[]> {
  const books = await postHyperliquidInfo({ type: 'perpDexs' }, 'public');
  if (!Array.isArray(books) || books[0] !== null) throw new Error('PerpsIncompleteData'); // eslint-disable-line no-null/no-null
  return ['', ...books.slice(1).map((book: unknown) => {
    if (!book || typeof book !== 'object' || !('name' in book) || typeof book.name !== 'string' || !book.name) {
      throw new Error('PerpsIncompleteData');
    }
    return book.name;
  })];
}

async function readDexBooks(address: string, source?: 'public'): Promise<HyperliquidDexBooks> {
  const dexes = source ? await readPublicDexNames() : listPerpsDexes(await getPerpsAssets());
  const [states, usdcBooks] = await Promise.all([
    Promise.all(dexes.map((dex) => postHyperliquidInfo(clearinghouseBody(address, dex), source))),
    readUsdcBooks(dexes, source),
  ]);
  return { dexes, states, usdcBooks };
}

/** Spot, abstraction mode and the first-transfer fee. The dex books are the ones already read for this address. */
export async function fetchHyperliquidPositions(
  address: string,
  dexBooks: HyperliquidDexBooks,
  source?: 'public',
): Promise<ApiPerpsClearinghouseState> {
  const [spot, abstraction] = await Promise.all([
    postHyperliquidInfo({ type: 'spotClearinghouseState', user: address }, source),
    postHyperliquidInfo({ type: 'userAbstraction', user: address }, source),
  ]);
  const books = dexBooks.dexes.map((dex, index) => ({
    dex,
    isUsdcBook: dexBooks.usdcBooks.has(dex),
    state: readClearinghouseState(dexBooks.states[index]),
  }));
  const holdsFunds = accountHoldsFunds(books, spot);

  return buildHyperliquidPositions({
    address,
    books,
    spot,
    abstraction,
    firstTransferFeeUsdc: await readFirstTransferFeeUsdc(address, holdsFunds),
  });
}

function listPerpsDexes(assets: ApiPerpsGetAssetsResult): string[] {
  const dexes = new Set((assets.assetsByChain.hyperliquid ?? []).map((asset) => asset.dex));
  dexes.add('');
  return [...dexes].sort((left, right) => left.localeCompare(right));
}

function clearinghouseBody(address: string, dex: string): Record<string, unknown> {
  return dex === ''
    ? { type: 'clearinghouseState', user: address }
    : { type: 'clearinghouseState', user: address, dex };
}

/** The native book is always USDC. A HIP-3 book is USDC when its meta says so, and is remembered for an hour. */
async function readUsdcBooks(dexes: string[], source?: 'public'): Promise<Set<string>> {
  const cache = source ? publicCollateralByDex : collateralByDex;
  const now = Date.now();
  const missing = dexes.filter((dex) => {
    if (dex === '') return false;
    const cached = cache.get(dex);
    return !cached || cached.expiresAt <= now;
  });

  await Promise.all(missing.map(async (dex) => {
    try {
      const meta = await postHyperliquidInfo({ type: 'meta', dex }, source);
      const token = meta && typeof meta === 'object'
        ? (meta as Record<string, unknown>).collateralToken
        : undefined;
      if (typeof token === 'number' && Number.isSafeInteger(token) && token >= 0) {
        cache.set(dex, { token, expiresAt: Date.now() + DEX_COLLATERAL_TTL_MS });
      }
    } catch (err) {
      logDebugError('hyperliquidDexMeta', err);
    }
  }));

  const usdc = new Set<string>();
  if (dexes.includes('')) usdc.add('');
  const freshAt = Date.now();
  for (const dex of dexes) {
    const cached = cache.get(dex);
    if (cached && cached.expiresAt > freshAt && cached.token === USDC_COLLATERAL_TOKEN) usdc.add(dex);
  }
  return usdc;
}

function accountHoldsFunds(books: Array<{ state: ClearinghouseBook['state'] }>, spot: unknown): boolean {
  const spotTotal = parseHyperliquidUsdcAmount(readSpotUsdcTotal(readSpotClearinghouse(spot)));
  return spotTotal > 0 || books.some((book) => (
    parseHyperliquidUsdcAmount(book.state.withdrawable) > 0 || book.state.assetPositions.length > 0
  ));
}

function readFirstTransferFeeUsdc(address: string, holdsFunds: boolean): Promise<string> {
  if (!holdsFunds) return Promise.resolve('0');

  const key = address.toLowerCase();
  const current = firstTransferFeeByAddress.get(key);
  if (current) return current;

  if (firstTransferFeeByAddress.size >= FIRST_TRANSFER_FEE_LIMIT) {
    const oldest = firstTransferFeeByAddress.keys().next().value;
    if (oldest !== undefined) firstTransferFeeByAddress.delete(oldest);
  }

  const request = readTransferFee(address).catch((err: unknown) => {
    if (firstTransferFeeByAddress.get(key) === request) firstTransferFeeByAddress.delete(key);
    throw err;
  });
  firstTransferFeeByAddress.set(key, request);
  return request;
}

async function readTransferFee(address: string): Promise<string> {
  const payload = await postHyperliquidInfo({
    type: 'preTransferCheck',
    user: USDC_SYSTEM_ADDRESS,
    source: address,
  });
  const fee = payload && typeof payload === 'object' ? (payload as Record<string, unknown>).fee : undefined;
  if (typeof fee !== 'string' || !(Number(fee) >= 0)) throw new Error('PerpsIncompleteData');
  return formatHyperliquidUsdcAmount(Number(fee));
}

function readClearinghouseState(value: unknown): ClearinghouseBook['state'] {
  if (!value || typeof value !== 'object') throw new Error('PerpsIncompleteData');
  const state = value as Record<string, unknown>;
  if (!Array.isArray(state.assetPositions)) throw new Error('PerpsIncompleteData');
  if (typeof state.time !== 'number' || !Number.isFinite(state.time)) throw new Error('PerpsIncompleteData');

  return {
    assetPositions: state.assetPositions.map(readAssetPosition),
    crossMaintenanceMarginUsed: readRequiredString(state.crossMaintenanceMarginUsed),
    crossMarginSummary: readMarginSummary(state.crossMarginSummary),
    marginSummary: readMarginSummary(state.marginSummary),
    time: state.time,
    withdrawable: readRequiredString(state.withdrawable),
  };
}

function readAssetPosition(value: unknown): ApiPerpsClearinghouseState['assetPositions'][number] {
  if (!value || typeof value !== 'object') throw new Error('PerpsIncompleteData');
  const entry = value as Record<string, unknown>;
  const position = entry.position;
  if (!position || typeof position !== 'object') throw new Error('PerpsIncompleteData');
  const raw = position as Record<string, unknown>;
  const leverage = raw.leverage;
  if (!leverage || typeof leverage !== 'object') throw new Error('PerpsIncompleteData');
  const leverageRecord = leverage as Record<string, unknown>;
  if (typeof leverageRecord.type !== 'string' || typeof leverageRecord.value !== 'number'
    || !Number.isFinite(leverageRecord.value)) {
    throw new Error('PerpsIncompleteData');
  }

  const mapped: ApiPerpsPosition = {
    coin: readRequiredString(raw.coin),
    entryPx: readNullableString(raw.entryPx),
    leverage: { type: leverageRecord.type, value: leverageRecord.value },
    liquidationPx: readNullableString(raw.liquidationPx),
    marginUsed: readRequiredString(raw.marginUsed),
    maxTradeSzs: readMaxTradeSzs(raw.maxTradeSzs),
    positionValue: readRequiredString(raw.positionValue),
    returnOnEquity: readRequiredString(raw.returnOnEquity),
    szi: readRequiredString(raw.szi),
    unrealizedPnl: readRequiredString(raw.unrealizedPnl),
  };
  const cumFunding = readCumFunding(raw.cumFunding);
  if (cumFunding) mapped.cumFunding = cumFunding;

  return {
    position: mapped,
    type: typeof entry.type === 'string' ? entry.type : 'oneWay',
  };
}

function readCumFunding(value: unknown): ApiPerpsPosition['cumFunding'] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const funding = value as Record<string, unknown>;
  if (typeof funding.allTime !== 'string' || typeof funding.sinceChange !== 'string'
    || typeof funding.sinceOpen !== 'string') {
    return undefined;
  }
  return { allTime: funding.allTime, sinceChange: funding.sinceChange, sinceOpen: funding.sinceOpen };
}

function readMaxTradeSzs(value: unknown): [string, string] {
  if (Array.isArray(value) && typeof value[0] === 'string' && typeof value[1] === 'string') {
    return [value[0], value[1]];
  }
  return ['0', '0'];
}

function readMarginSummary(value: unknown): MarginSummary {
  if (!value || typeof value !== 'object') throw new Error('PerpsIncompleteData');
  const margin = value as Record<string, unknown>;
  return {
    accountValue: readRequiredString(margin.accountValue),
    totalMarginUsed: readRequiredString(margin.totalMarginUsed),
    totalNtlPos: readRequiredString(margin.totalNtlPos),
    totalRawUsd: readRequiredString(margin.totalRawUsd),
  };
}

function readSpotClearinghouse(value: unknown): NonNullable<ApiPerpsClearinghouseState['spotClearinghouse']> {
  if (!value || typeof value !== 'object') throw new Error('PerpsIncompleteData');
  const balances = (value as Record<string, unknown>).balances;
  if (!Array.isArray(balances)) throw new Error('PerpsIncompleteData');

  return {
    balances: balances.flatMap((balance) => {
      if (!balance || typeof balance !== 'object') return [];
      const record = balance as Record<string, unknown>;
      if (typeof record.coin !== 'string') return [];
      return [{
        coin: record.coin,
        ...(typeof record.total === 'string' ? { total: record.total } : {}),
        ...(typeof record.hold === 'string' ? { hold: record.hold } : {}),
      }];
    }),
  };
}

function readSpotUsdcTotal(spot: NonNullable<ApiPerpsClearinghouseState['spotClearinghouse']>): string {
  return spot.balances?.find((balance) => balance.coin === 'USDC')?.total ?? '0';
}

function readSpotUsdcAvailable(spot: NonNullable<ApiPerpsClearinghouseState['spotClearinghouse']>): string {
  const usdc = spot.balances?.find((balance) => balance.coin === 'USDC');
  if (!usdc) return '0';
  const total = parseHyperliquidUsdcAmount(usdc.total);
  const hold = parseHyperliquidUsdcAmount(usdc.hold);
  if (total <= 0) return '0';
  return formatHyperliquidUsdcAmount(Math.max(0, total - hold));
}

function readAbstractionMode(abstraction: unknown): string {
  if (typeof abstraction === 'string') return abstraction;
  if (abstraction && typeof abstraction === 'object') {
    const record = abstraction as Record<string, unknown>;
    if (typeof record.abstraction === 'string') return record.abstraction;
    if (typeof record.mode === 'string') return record.mode;
  }
  return '';
}

/**
 * USDC an order in one book can post without a wallet deposit.
 * Unified and portfolio-margin accounts trade from free spot USDC. Standard accounts use that book's withdrawable.
 */
function resolveSpendableUsdc(params: {
  abstractionMode: string;
  isUsdcBook: boolean;
  withdrawableUsdc: string;
  spotUsdcAvailable: string;
}): number {
  if (!params.isUsdcBook) return 0;
  if (params.abstractionMode === 'unifiedAccount' || params.abstractionMode === 'portfolioMargin') {
    return Math.max(0, parseHyperliquidUsdcAmount(params.spotUsdcAvailable));
  }
  if (params.abstractionMode === 'disabled' || params.abstractionMode === 'default') {
    return Math.max(0, parseHyperliquidUsdcAmount(params.withdrawableUsdc));
  }
  return 0;
}

function readRequiredString(value: unknown): string {
  if (typeof value !== 'string') throw new Error('PerpsIncompleteData');
  return value;
}

function readNullableString(value: unknown): string | null {
  if (typeof value === 'string') return value;
  // Hyperliquid reports an unknown entry or liquidation price as JSON null.
  if (value === null) return null; // eslint-disable-line no-null/no-null
  throw new Error('PerpsIncompleteData');
}
