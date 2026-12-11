import type { HyperliquidMessage } from './hyperliquidSocket';

import { Big } from '../../lib/big.js';
import { SEC } from '../constants';
import { subscribeHyperliquid } from './hyperliquidSocket';

export type HyperliquidBookOrder = {
  /** Buys from the asks, sells to the bids */
  isBuying: boolean;
} & ({ size: string } | { notional: string; szDecimals: number });

type BookLevel = { px: string; sz: string };

type Book = { bids: BookLevel[]; asks: BookLevel[]; receivedAt: number };

type Watch = {
  readAt: number;
  book?: Book;
  waiters: Set<NoneToVoidFunction>;
  unsubscribe: NoneToVoidFunction;
};

/** A coin is watched until this long after its last read */
const WATCH_DURATION = 30 * SEC;
/** A fast book is pushed every half a second, so an older one means the stream has stalled */
const BOOK_MAX_AGE = 2 * SEC;
const EXPIRY_INTERVAL = 5 * SEC;
/** Significant digits of an average price, more than any market quotes */
const AVERAGE_PRICE_PRECISION = 8;

const watches = new Map<string, Watch>();
let expiry: ReturnType<typeof setInterval> | undefined;

/**
 * The price of `coin` on its live order book, which this read starts or keeps watching for half a minute. With an
 * order, the average price its size fills at from the asks when buying or from the bids when selling; without one,
 * the mid. Absent until the book arrives, when it is more than two seconds old, or when it cannot fill the size.
 */
export function readHyperliquidBookPrice(coin: string, order?: HyperliquidBookOrder): string | undefined {
  const book = getFreshBook(watchCoin(coin));
  return book && priceBook(book, order);
}

function getFreshBook({ book }: Watch) {
  return book && Date.now() - book.receivedAt <= BOOK_MAX_AGE ? book : undefined;
}

/** Waits up to `timeout` for a fresh book. A fresh book with insufficient depth needs no wait. */
export async function waitForHyperliquidBookPrice(
  coin: string, order: HyperliquidBookOrder | undefined, timeout: number,
): Promise<string | undefined> {
  const watch = watchCoin(coin);
  const book = getFreshBook(watch);
  if (book) return priceBook(book, order);

  await new Promise<void>((resolve) => {
    const timer = setTimeout(finish, timeout);
    watch.waiters.add(finish);

    function finish() {
      clearTimeout(timer);
      watch.waiters.delete(finish);
      resolve();
    }
  });

  return readHyperliquidBookPrice(coin, order);
}

function watchCoin(coin: string): Watch {
  const now = Date.now();
  const watch = watches.get(coin);

  if (watch) {
    watch.readAt = now;
    return watch;
  }

  const created: Watch = { readAt: now, waiters: new Set(), unsubscribe: () => undefined };
  watches.set(coin, created);
  expiry ??= setInterval(expireWatches, EXPIRY_INTERVAL);
  created.unsubscribe = subscribeHyperliquid({ type: 'l2Book', coin, fast: true }, {
    onMessage: (message) => handleMessage(coin, created, message),
    onDisconnect: () => {
      created.book = undefined;
    },
  });

  return created;
}

function handleMessage(coin: string, watch: Watch, message: HyperliquidMessage) {
  if (message.channel !== 'l2Book') return;

  const data = message.data as { coin?: unknown; levels?: unknown } | undefined;
  const levels = data?.levels;
  if (data?.coin !== coin || !Array.isArray(levels) || levels.length !== 2) return;

  const [bids, asks] = levels.map(readLevels);
  if (!bids || !asks) return;

  watch.book = { bids, asks, receivedAt: Date.now() };
  watch.waiters.forEach((resolve) => resolve());
}

/** Ends the watches nobody read for half a minute */
function expireWatches() {
  const now = Date.now();

  for (const [coin, watch] of watches) {
    if (now - watch.readAt < WATCH_DURATION) continue;
    watches.delete(coin);
    watch.unsubscribe();
  }

  if (!watches.size) {
    clearInterval(expiry);
    expiry = undefined;
  }
}

function priceBook({ bids, asks }: Book, order?: HyperliquidBookOrder): string | undefined {
  if (!order || ('size' in order && !Big(order.size).gt(0))) {
    return bids.length && asks.length ? Big(bids[0].px).plus(asks[0].px).div(2).toFixed() : undefined;
  }

  const target = Big('size' in order ? order.size : order.notional);
  let size = Big(0);
  let cost = Big(0);

  for (const { px, sz } of order.isBuying ? asks : bids) {
    const levelCost = Big(sz).mul(px);
    const remaining = target.minus('size' in order ? size : cost);
    if (remaining.lte('size' in order ? sz : levelCost)) {
      // An open spends the credited margin times leverage. Only whole lots contribute to its average.
      const taken = 'size' in order ? remaining : remaining.div(px).round(order.szDecimals, Big.roundDown);
      size = size.plus(taken);
      if (!size.gt(0)) return undefined;
      const average = cost.plus(taken.mul(px)).div(size);
      if ('size' in order) return average.prec(AVERAGE_PRICE_PRECISION).toFixed();

      // The backend floors the notional divided by this price. Rounding up can lose a whole lot.
      const price = average.prec(AVERAGE_PRICE_PRECISION, Big.roundDown);
      return target.div(price).round(order.szDecimals, Big.roundDown).eq(size) ? price.toFixed() : undefined;
    }
    size = size.plus(sz);
    cost = cost.plus(levelCost);
  }

  return undefined;
}

function readLevels(levels: unknown): BookLevel[] | undefined {
  if (!Array.isArray(levels)) return undefined;

  const result: BookLevel[] = [];
  for (const level of levels) {
    const { px, sz } = (level ?? {}) as { px?: unknown; sz?: unknown };
    if (typeof px !== 'string' || typeof sz !== 'string' || !isPositiveDecimal(px) || !isPositiveDecimal(sz)) {
      return undefined;
    }
    result.push({ px, sz });
  }

  return result;
}

function isPositiveDecimal(value: string) {
  return /^\d+(\.\d+)?$/.test(value) && Big(value).gt(0);
}
