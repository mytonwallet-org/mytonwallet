import { HYPERLIQUID_WS_URL } from '../../config';
import ReconnectingWebSocket from '../../util/reconnectingWebsocket';
import { SEC } from '../constants';

export type HyperliquidSubscription = { type: string } & Record<string, unknown>;

export type HyperliquidMessage = { channel?: unknown; data?: unknown };

export type HyperliquidListener = {
  onMessage(message: HyperliquidMessage): void;
  /** The socket dropped, so everything the stream had pushed is stale until it pushes again */
  onDisconnect?: NoneToVoidFunction;
};

type OutMessage = {
  method: 'subscribe' | 'unsubscribe';
  subscription: HyperliquidSubscription;
} | { method: 'ping' };

type Entry = { subscription: HyperliquidSubscription; listeners: Set<HyperliquidListener> };

const HOUSEKEEPING_INTERVAL = 5 * SEC;
/** Hyperliquid drops a socket that sends nothing for a minute */
const PING_INTERVAL = 30 * SEC;
/** Every ping is answered, so a socket this long without a message has hung */
const SILENCE_TIMEOUT = 2 * PING_INTERVAL;

const entries = new Map<string, Entry>();
let socket: ReconnectingWebSocket<OutMessage, HyperliquidMessage> | undefined;
let housekeeping: ReturnType<typeof setInterval> | undefined;
let lastMessageAt = 0;
let lastPingAt = 0;

/**
 * Subscribes `listener` to a stream of the Hyperliquid WebSocket. All streams share one socket, which subscribes them
 * again after a reconnect and closes with the last unsubscription. Every message of the socket reaches every listener.
 */
export function subscribeHyperliquid(
  subscription: HyperliquidSubscription, listener: HyperliquidListener,
): NoneToVoidFunction {
  const key = JSON.stringify(subscription);
  let entry = entries.get(key);

  if (!entry) {
    entry = { subscription, listeners: new Set() };
    entries.set(key, entry);

    if (!socket) {
      openSocket();
    } else if (socket.isConnected) {
      socket.send({ method: 'subscribe', subscription });
    }
  }

  entry.listeners.add(listener);

  return () => unsubscribe(key, listener);
}

function unsubscribe(key: string, listener: HyperliquidListener) {
  const entry = entries.get(key);
  if (!entry?.listeners.delete(listener) || entry.listeners.size) return;

  entries.delete(key);
  if (socket?.isConnected) socket.send({ method: 'unsubscribe', subscription: entry.subscription });
  if (!entries.size) closeSocket();
}

function openSocket() {
  const opened = new ReconnectingWebSocket<OutMessage, HyperliquidMessage>(HYPERLIQUID_WS_URL);
  socket = opened;
  lastMessageAt = Date.now();
  lastPingAt = lastMessageAt;

  opened.onConnect(() => {
    lastMessageAt = Date.now();
    for (const { subscription } of entries.values()) opened.send({ method: 'subscribe', subscription });
  });
  opened.onDisconnect(() => {
    forEachListener((listener) => listener.onDisconnect?.());
  });
  opened.onMessage((message) => {
    lastMessageAt = Date.now();
    forEachListener((listener) => listener.onMessage(message));
  });

  housekeeping = setInterval(keepSocket, HOUSEKEEPING_INTERVAL);
}

function forEachListener(callback: (listener: HyperliquidListener) => void) {
  for (const { listeners } of [...entries.values()]) {
    for (const listener of [...listeners]) callback(listener);
  }
}

function keepSocket() {
  if (!socket?.isConnected) return;

  const now = Date.now();
  if (now - lastMessageAt >= SILENCE_TIMEOUT) {
    lastMessageAt = now;
    socket.reconnect();
  } else if (now - lastPingAt >= PING_INTERVAL) {
    lastPingAt = now;
    socket.send({ method: 'ping' });
  }
}

function closeSocket() {
  clearInterval(housekeeping);
  housekeeping = undefined;
  socket?.close();
  socket = undefined;
}
