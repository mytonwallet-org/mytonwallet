import type MockSocket from '../../util/__mocks__/reconnectingWebsocket';

jest.mock('../../util/reconnectingWebsocket');

type BookModule = typeof import('./hyperliquidBook');

const BOOK = {
  bids: [{ px: '99', sz: '1', n: 1 }, { px: '98', sz: '3', n: 2 }],
  asks: [{ px: '100', sz: '1', n: 1 }, { px: '101', sz: '2', n: 3 }],
};

let book: BookModule;
let instances: MockSocket[];

function receiveBook(socket: MockSocket, coin = 'BTC') {
  socket.receive({ channel: 'l2Book', data: { coin, time: Date.now(), levels: [BOOK.bids, BOOK.asks] } });
}

function readSocket() {
  expect(instances).toHaveLength(1);
  return instances[0];
}

function subscription(method: 'subscribe' | 'unsubscribe', coin = 'BTC') {
  return { method, subscription: { type: 'l2Book', coin, fast: true } };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.resetModules();
  book = jest.requireActual('./hyperliquidBook');
  ({ instances } = jest.requireMock('../../util/reconnectingWebsocket').default as { instances: MockSocket[] });
});

afterEach(() => {
  jest.useRealTimers();
});

it('reads nothing until the fast book of the coin arrives on the one socket it opens', () => {
  expect(book.readHyperliquidBookPrice('BTC')).toBeUndefined();
  const socket = readSocket();
  expect(socket.url).toBe('wss://api.hyperliquid.xyz/ws');

  socket.connect();
  expect(socket.send).toHaveBeenCalledWith(subscription('subscribe'));

  expect(book.readHyperliquidBookPrice('ETH')).toBeUndefined();
  expect(instances).toHaveLength(1);
  expect(socket.send).toHaveBeenCalledWith(subscription('subscribe', 'ETH'));

  receiveBook(socket);
  expect(book.readHyperliquidBookPrice('BTC')).toBe('99.5');
  expect(book.readHyperliquidBookPrice('ETH')).toBeUndefined();
});

it('prices an order at the average of the asks it buys or the bids it sells', () => {
  book.readHyperliquidBookPrice('BTC');
  const socket = readSocket();
  socket.connect();
  receiveBook(socket);

  // 1 at 100 and 1 at 101
  expect(book.readHyperliquidBookPrice('BTC', { isBuying: true, size: '2' })).toBe('100.5');
  // 1 at 99 and 2 at 98
  expect(book.readHyperliquidBookPrice('BTC', { isBuying: false, size: '3' })).toBe('98.333333');
  expect(book.readHyperliquidBookPrice('BTC', { isBuying: true, size: '0.5' })).toBe('100');
});

it('reads no price for an order deeper than the book or from a book older than two seconds', () => {
  book.readHyperliquidBookPrice('BTC');
  const socket = readSocket();
  socket.connect();
  receiveBook(socket);

  expect(book.readHyperliquidBookPrice('BTC', { isBuying: true, size: '3.5' })).toBeUndefined();
  expect(book.readHyperliquidBookPrice('BTC', { isBuying: false, size: '4.1' })).toBeUndefined();

  jest.advanceTimersByTime(2_100);
  expect(book.readHyperliquidBookPrice('BTC')).toBeUndefined();

  receiveBook(socket);
  expect(book.readHyperliquidBookPrice('BTC')).toBe('99.5');
});

it('subscribes the watched coins again after a reconnect', () => {
  book.readHyperliquidBookPrice('BTC');
  book.readHyperliquidBookPrice('xyz:TSLA');
  const socket = readSocket();
  socket.connect();
  socket.send.mockClear();

  socket.disconnect();
  socket.connect();

  expect(socket.send.mock.calls).toEqual([
    [subscription('subscribe')],
    [subscription('subscribe', 'xyz:TSLA')],
  ]);
});

it('stops watching a coin half a minute after its last read and closes the socket with the last one', () => {
  book.readHyperliquidBookPrice('BTC');
  const socket = readSocket();
  socket.connect();
  jest.advanceTimersByTime(20_000);
  book.readHyperliquidBookPrice('ETH');

  jest.advanceTimersByTime(15_000);
  expect(socket.send).toHaveBeenCalledWith(subscription('unsubscribe'));
  expect(socket.send).not.toHaveBeenCalledWith(subscription('unsubscribe', 'ETH'));
  expect(socket.close).not.toHaveBeenCalled();

  jest.advanceTimersByTime(20_000);
  expect(socket.send).toHaveBeenCalledWith(subscription('unsubscribe', 'ETH'));
  expect(socket.close).toHaveBeenCalled();

  book.readHyperliquidBookPrice('BTC');
  expect(instances).toHaveLength(2);
});

it('waits for the first book of a coin, but no longer than asked', async () => {
  const waited = book.waitForHyperliquidBookPrice('BTC', { isBuying: true, size: '2' }, 1_500);
  const socket = readSocket();
  socket.connect();
  await jest.advanceTimersByTimeAsync(500);
  receiveBook(socket);
  await expect(waited).resolves.toBe('100.5');

  const timedOut = book.waitForHyperliquidBookPrice('ETH', undefined, 1_500);
  await jest.advanceTimersByTimeAsync(1_500);
  await expect(timedOut).resolves.toBeUndefined();
});
