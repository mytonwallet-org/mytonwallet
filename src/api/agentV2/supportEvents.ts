import type { AgentV2ClientUpdate } from './types';

import { mergeAbortSignals, raceWithAbortSignal } from '../../util/abortSignal';
import { decodeAgentV2SupportStreamFrame } from './protocol/transportContracts';
import { getIsAgentV2NdjsonResponse, readAgentV2NdjsonLines } from './ndjson';

const SUPPORT_EVENTS_RECONNECT_MIN_DELAY_MS = 1_000;
const SUPPORT_EVENTS_RECONNECT_MAX_DELAY_MS = 30_000;
const SUPPORT_EVENTS_SILENCE_TIMEOUT_MS = 45_000;

interface AgentV2SupportEventsDependencies {
  fetch: (
    signal: AbortSignal,
    shouldSkipUnauthorizedRecovery: boolean,
    onUnauthorizedRecovery: NoneToVoidFunction,
  ) => Promise<Response>;
  onUpdate: (update: AgentV2ClientUpdate) => void;
  wait: (milliseconds: number, signal: AbortSignal) => Promise<void>;
}

export class AgentV2SupportEvents {
  private readonly consumers = new Set<string>();
  private controller?: AbortController;
  private completion?: Promise<void>;
  private isOpen = false;

  constructor(private readonly dependencies: AgentV2SupportEventsDependencies) {}

  setRequested(consumerId: string, isRequested: boolean) {
    if (isRequested) this.consumers.add(consumerId);
    else this.consumers.delete(consumerId);
    // Support works without the Agent's consent, and the stream tells only which of the user's own support chats
    // changed, so a support chat follows it whether or not the user has allowed the Agent
    if (!this.consumers.size) this.stop();
    else if (!this.controller) this.start();
    // A newly mounted chat needs the state of a connection another chat already holds
    if (isRequested) this.dependencies.onUpdate({ kind: 'supportEventsState', isOpen: this.isOpen });
  }

  restart() {
    this.stop();
    if (this.consumers.size) this.start();
  }

  async destroy() {
    this.consumers.clear();
    this.stop();
    await this.completion;
  }

  private start() {
    const controller = new AbortController();
    this.controller = controller;
    this.completion = this.follow(controller.signal);
  }

  private stop() {
    this.controller?.abort();
    this.controller = undefined;
    this.setOpen(false);
  }

  private setOpen(isOpen: boolean) {
    if (this.isOpen === isOpen) return;
    this.isOpen = isOpen;
    this.dependencies.onUpdate({ kind: 'supportEventsState', isOpen });
  }

  private async follow(signal: AbortSignal) {
    let delay = SUPPORT_EVENTS_RECONNECT_MIN_DELAY_MS;
    let hasRecoveredAfterUnauthorized = false;
    while (!signal.aborted) {
      const controller = new AbortController();
      const merged = mergeAbortSignals(signal, controller.signal);
      const streamSignal = merged.signal!;
      let silenceTimer: ReturnType<typeof setTimeout>;
      resetSilenceTimer();
      let retryDelay = delay;
      try {
        const response = await raceWithAbortSignal(
          this.dependencies.fetch(streamSignal, hasRecoveredAfterUnauthorized, markUnauthorizedRecovery), streamSignal,
        );
        if (response.status === 401 || response.status === 429 || response.status === 404) {
          retryDelay = SUPPORT_EVENTS_RECONNECT_MAX_DELAY_MS;
        }
        if (response.status !== 200 || !getIsAgentV2NdjsonResponse(response) || !response.body) {
          await response.body?.cancel();
          throw new Error('Agent V2 support stream is unavailable');
        }
        for await (const line of readAgentV2NdjsonLines(response.body, streamSignal)) {
          if (streamSignal.aborted) break;
          const event = decodeAgentV2SupportStreamFrame(JSON.parse(line));
          resetSilenceTimer();
          if (!event) continue;
          if (event.type === 'ready') {
            hasRecoveredAfterUnauthorized = false;
            this.setOpen(true);
          } else if (!this.isOpen) {
            throw new Error('Agent V2 support stream did not start with ready');
          } else if (event.type === 'heartbeat') {
            delay = SUPPORT_EVENTS_RECONNECT_MIN_DELAY_MS;
            retryDelay = delay;
          } else if (event.type === 'support_changed') {
            this.dependencies.onUpdate({ kind: 'supportChanged', threadId: event.threadId });
          }
        }
      } catch {
        // Polling keeps support available while the stream reconnects
      } finally {
        clearTimeout(silenceTimer!);
        controller.abort();
        merged.cleanup();
        if (!signal.aborted) this.setOpen(false);
      }
      if (signal.aborted) return;
      try {
        await this.dependencies.wait(retryDelay, signal);
      } catch {
        return;
      }
      delay = Math.min(retryDelay * 2, SUPPORT_EVENTS_RECONNECT_MAX_DELAY_MS);

      function resetSilenceTimer() {
        clearTimeout(silenceTimer);
        silenceTimer = setTimeout(abortAttempt, SUPPORT_EVENTS_SILENCE_TIMEOUT_MS);
      }

      function abortAttempt() {
        controller.abort();
      }
    }

    function markUnauthorizedRecovery() {
      hasRecoveredAfterUnauthorized = true;
    }
  }
}
