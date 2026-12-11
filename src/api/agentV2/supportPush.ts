import type { Storage } from '../storages/types';

import { logDebugError } from '../../util/logs';

/** The device's push token, the one the app registers with the wallet backend's notifications */
export interface AgentV2SupportPushToken {
  platform: 'ios' | 'android';
  token: string;
}

// The apps' own wipe of a reset keeps this key and the next one: `KeychainHelper` on iOS and `WSdkInstallationStorage`
// on Android list them by name
const PUSH_TOKEN_STORAGE_KEY = 'agentV2SupportPushToken';
// The token my-agent may hold, as a registration was sent for it, which the device removes there once it has none or
// the wallet resets
export const REGISTERED_PUSH_TOKEN_STORAGE_KEY = 'agentV2SupportPushRegisteredToken';
// The token my-agent answered it holds; a registered token without this answer is sent again on the next start
export const CONFIRMED_PUSH_TOKEN_STORAGE_KEY = 'agentV2SupportPushConfirmedToken';
// A deployment from before support pushes has no such route
const UNSUPPORTED_STATUSES = new Set([404, 405]);
// A registration that failed is tried again after this long
const RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000, 30 * 60_000];

/** Saves the device's push token for the runtimes to come, which register it once a support request is open */
export function saveAgentV2SupportPushToken(storage: Storage, push?: AgentV2SupportPushToken) {
  return push ? storage.setItem(PUSH_TOKEN_STORAGE_KEY, push) : storage.removeItem(PUSH_TOKEN_STORAGE_KEY);
}

/**
 * my-agent's copy of the device's push token, to which it pushes support's replies while the app does not follow
 * support: registered once a support request of the user is open, again for a new token, even one that comes before
 * a request is open in this run if an earlier one registered a token, again on start for a registration an earlier run
 * or identity left unanswered, and again at growing intervals after a failure,
 * by itself or sooner when support opens again;
 * removed once the device has none or before the wallet resets. A deployment without the route is not asked again by
 * this runtime.
 */
export class AgentV2SupportPush {
  private push?: AgentV2SupportPushToken;
  private isPushLoaded = false;
  private registeredToken?: string;
  private hasOpenSupport = false;
  private isUnsupported = false;
  private failedRegistrations = 0;
  private retryAt = 0;
  // The retry waiting for `retryAt`; a new token or a reset drops it, and the runtime's end cancels its wait
  private scheduledRetry?: Promise<void>;
  private queue = Promise.resolve();

  constructor(private readonly dependencies: {
    storage: Storage;
    /** Sends the request and resolves with its status; throws on a failure to reach the server */
    send: (method: 'PUT' | 'DELETE', body: object, timeoutMs?: number) => Promise<number>;
    now: () => number;
    wait: (milliseconds: number) => Promise<void>;
  }) {
    // A registration an earlier run or identity left without the server's answer, as after a reset whose removal
    // failed, is sent again at once, with the token saved then, not when the device next tells it
    this.enqueue(() => this.register());
  }

  /** Support has a request of the user's now, so the token goes to my-agent unless it already has it */
  setHasOpenSupport() {
    this.hasOpenSupport = true;
    const isRegistered = this.isPushLoaded && this.push?.token === this.registeredToken;
    if (this.isUnsupported || isRegistered || this.dependencies.now() < this.retryAt) return;
    this.enqueue(() => this.register());
  }

  /** The device's token changed or went */
  setToken(push?: AgentV2SupportPushToken) {
    this.enqueue(async () => {
      await saveAgentV2SupportPushToken(this.dependencies.storage, push);
      this.push = push;
      this.isPushLoaded = true;
      this.failedRegistrations = 0;
      this.retryAt = 0;
      this.scheduledRetry = undefined;
      await (push ? this.register() : this.removeRegistered());
    });
  }

  /**
   * Removes the registered token before a reset forgets the identity it belongs to; waits no longer than `timeoutMs`
   * for it and for a registration still under way, which the reset then cancels. A token it could not remove stays
   * registered, for the next identity to take over
   */
  async removeBeforeReset(timeoutMs: number) {
    this.scheduledRetry = undefined;
    this.enqueue(() => this.removeRegistered(timeoutMs));
    await Promise.race([this.queue, this.dependencies.wait(timeoutMs)]);
    // The server took the token from the identity the reset forgets, not from the next one
    await this.dependencies.storage.removeItem(CONFIRMED_PUSH_TOKEN_STORAGE_KEY);
  }

  private enqueue(operation: () => Promise<void>) {
    this.queue = this.queue.then(operation).catch((error: unknown) => {
      logDebugError('AgentV2 support push', error);
    });
  }

  private async register() {
    const { storage, send } = this.dependencies;
    if (this.isUnsupported) return;
    if (!this.isPushLoaded) {
      this.push = await storage.getItem(PUSH_TOKEN_STORAGE_KEY);
      this.isPushLoaded = true;
    }
    const { push } = this;
    if (!push || push.token === this.registeredToken) return;
    if (!this.hasOpenSupport) {
      const registeredToken = await storage.getItem(REGISTERED_PUSH_TOKEN_STORAGE_KEY);
      if (!registeredToken || await storage.getItem(CONFIRMED_PUSH_TOKEN_STORAGE_KEY) === push.token) return;
    }
    // Stored before the request goes, so that a reset removes a registration whose answer got lost
    await storage.setItem(REGISTERED_PUSH_TOKEN_STORAGE_KEY, push.token);
    const status = await send('PUT', { protocolVersion: 4, ...push }).catch((error: unknown) => {
      this.deferRetry();
      throw error;
    });
    if (UNSUPPORTED_STATUSES.has(status)) {
      this.isUnsupported = true;
    } else if (status < 200 || status >= 300) {
      this.deferRetry();
    } else {
      this.registeredToken = push.token;
      this.failedRegistrations = 0;
      this.retryAt = 0;
      this.scheduledRetry = undefined;
      await storage.setItem(CONFIRMED_PUSH_TOKEN_STORAGE_KEY, push.token);
    }
  }

  private deferRetry() {
    const delay = RETRY_DELAYS_MS[Math.min(this.failedRegistrations, RETRY_DELAYS_MS.length - 1)];
    this.failedRegistrations += 1;
    this.retryAt = this.dependencies.now() + delay;
    const retry = this.dependencies.wait(delay).then(() => {
      if (this.scheduledRetry !== retry) return;
      this.scheduledRetry = undefined;
      this.enqueue(() => this.register());
    }, () => undefined);
    this.scheduledRetry = retry;
  }

  private async removeRegistered(timeoutMs?: number) {
    if (this.isUnsupported || !await this.dependencies.storage.getItem(REGISTERED_PUSH_TOKEN_STORAGE_KEY)) return;
    const status = await this.dependencies.send('DELETE', { protocolVersion: 4 }, timeoutMs);
    if (UNSUPPORTED_STATUSES.has(status)) this.isUnsupported = true;
    if (status >= 300 && !UNSUPPORTED_STATUSES.has(status)) return;
    this.registeredToken = undefined;
    await this.dependencies.storage.removeItem(REGISTERED_PUSH_TOKEN_STORAGE_KEY);
    await this.dependencies.storage.removeItem(CONFIRMED_PUSH_TOKEN_STORAGE_KEY);
  }
}
