import { io, type Socket } from 'socket.io-client';

import type { ApiNetwork } from '../types';
import type {
  AccountInitData,
  BackendTransportPushEvent,
  BackendTransportPushEventMap,
  BackendTransportRpcMap,
  BackendTransportRpcMethod,
} from './types';

import { getBackendTransportUrl, TRANSPORT_VERSION } from './config';
import { logDebugError } from '../../util/logs';
import { decodeFromTransport, encodeForTransport } from './bigintJson';

const RPC_EVENT = 'rpc';
const SUBSCRIBE_EVENT = 'subscribe';
const UNSUBSCRIBE_EVENT = 'unsubscribe';
const CONNECT_TIMEOUT_MS = 15_000;
const RPC_TIMEOUT_MS = 30_000;
/**
 * The backend can take longer than an RPC to build the snapshot of a wallet with thousands of tokens, and a subscribe
 * sent again replaces the one it is building. A reconnection subscribes the account anew without waiting for this one.
 */
const SUBSCRIBE_TIMEOUT_MS = 120_000;

type RpcRequestPayload = {
  method: BackendTransportRpcMethod;
  params: unknown;
};

type RpcAckPayload = {
  ok: boolean;
  result?: unknown;
  error?: string;
};

type SubscribeAckPayload = {
  ok: boolean;
  initData?: AccountInitData;
  error?: string;
};

export type TransportSocketPushListener<E extends BackendTransportPushEvent> = (
  payload: BackendTransportPushEventMap[E],
) => void;

/**
 * The one connection of a network to the backend transport. socket.io comes back by itself after a drop and keeps
 * retrying a connect that failed, so the socket is never replaced: the listeners of the subscriptions stay on it and
 * hear the `connect` of every reconnection.
 */
export class BackendTransportSocket {
  #network: ApiNetwork;
  #socket?: Socket;
  /** Ends the wait of each `ensureConnected` that is still waiting, with an error */
  #connectWaiters = new Set<(err: Error) => void>();

  constructor(network: ApiNetwork) {
    this.#network = network;
  }

  get isConnected() {
    return Boolean(this.#socket?.connected);
  }

  /**
   * Resolves once the socket is connected, and starts it if nothing is connecting it: it was never started, was closed
   * by `disconnect`, or the backend refused it. Rejects after `CONNECT_TIMEOUT_MS`, at once when the backend refuses
   * the connection, which socket.io does not retry, and at once on `disconnect`; the socket goes on reconnecting by
   * itself otherwise.
   */
  ensureConnected() {
    const socket = this.#getSocket();
    if (socket.connected) return Promise.resolve();

    if (!socket.active) socket.connect();

    const waiters = this.#connectWaiters;

    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => {
        finish(new Error('Backend transport: connect timed out'));
      }, CONNECT_TIMEOUT_MS);

      function handleConnect() {
        finish();
      }

      // An error of a socket that is still active is one attempt of its reconnection
      function handleError(err: Error) {
        if (!socket.active) finish(err);
      }

      function finish(err?: Error) {
        clearTimeout(timer);
        socket.off('connect', handleConnect);
        socket.off('connect_error', handleError);
        waiters.delete(finish);
        if (err) reject(err);
        else resolve();
      }

      socket.on('connect', handleConnect);
      socket.on('connect_error', handleError);
      waiters.add(finish);
    });
  }

  async request<K extends BackendTransportRpcMethod>(
    method: K,
    params: BackendTransportRpcMap[K]['params'],
  ): Promise<BackendTransportRpcMap[K]['result']> {
    await this.ensureConnected();

    const payload: RpcRequestPayload = {
      method,
      params: encodeForTransport(params),
    };

    const ack = await this.#emitWithAck<RpcAckPayload>(RPC_EVENT, payload, RPC_TIMEOUT_MS);

    if (!ack?.ok) {
      throw new Error(ack?.error || `Backend transport RPC failed: ${method}`);
    }

    return decodeFromTransport<BackendTransportRpcMap[K]['result']>(ack.result);
  }

  async subscribe(scope: unknown): Promise<AccountInitData> {
    await this.ensureConnected();

    const ack = await this.#emitWithAck<SubscribeAckPayload>(
      SUBSCRIBE_EVENT,
      encodeForTransport(scope),
      SUBSCRIBE_TIMEOUT_MS,
    );

    if (!ack?.ok || !ack.initData) {
      throw new Error(ack?.error || 'Backend transport subscribe failed');
    }

    return decodeFromTransport<AccountInitData>(ack.initData);
  }

  async unsubscribe(scope: unknown) {
    if (!this.#socket?.connected) {
      return;
    }
    await this.#emitWithAck(UNSUBSCRIBE_EVENT, encodeForTransport(scope), RPC_TIMEOUT_MS);
  }

  /** Closes the connection for good: it does not reconnect by itself, and the next request opens a new one */
  disconnect() {
    this.#socket?.disconnect();

    // socket.io emits nothing when it closes a socket that never connected, so its waiters would wait out the timeout
    for (const finish of [...this.#connectWaiters]) {
      finish(new Error('Backend transport: disconnected'));
    }
  }

  onPush<E extends BackendTransportPushEvent>(event: E, listener: TransportSocketPushListener<E>) {
    const socket = this.#getSocket();

    const wrapped = (raw: unknown) => {
      listener(decodeFromTransport<BackendTransportPushEventMap[E]>(raw));
    };
    // socket.io listener generics intersect reserved events; cast keeps custom push names usable.
    const emitter = socket as unknown as {
      on(eventName: string, cb: (payload: unknown) => void): void;
      off(eventName: string, cb: (payload: unknown) => void): void;
    };

    emitter.on(event, wrapped);

    return () => {
      emitter.off(event, wrapped);
    };
  }

  /** Called on the first connection and on every reconnection */
  onConnect(listener: NoneToVoidFunction) {
    const socket = this.#getSocket();
    socket.on('connect', listener);

    return () => {
      socket.off('connect', listener);
    };
  }

  onDisconnect(listener: NoneToVoidFunction) {
    const socket = this.#getSocket();
    socket.on('disconnect', listener);
    return () => {
      socket.off('disconnect', listener);
    };
  }

  #getSocket() {
    if (!this.#socket) {
      const url = getBackendTransportUrl(this.#network);

      this.#socket = io(url.origin, {
        path: url.pathname,
        transports: ['websocket', 'polling'],
        query: Object.fromEntries(url.searchParams.entries()),
        // Sent again with every reconnect. The `version` of the query is the version of the app.
        auth: { version: TRANSPORT_VERSION },
        autoConnect: false,
        reconnection: true,
        timeout: CONNECT_TIMEOUT_MS,
      });
    }

    return this.#socket;
  }

  async #emitWithAck<T>(event: string, payload: unknown, timeoutMs: number): Promise<T> {
    try {
      return await this.#getSocket().timeout(timeoutMs).emitWithAck(event, payload) as T;
    } catch (err) {
      logDebugError('BackendTransportSocket.emit', event, err);
      throw err;
    }
  }
}
