import * as idb from 'idb-keyval';

import type { Storage } from '../storages/types';
import type { ClientTimingEvent } from './developmentTelemetry';
import type {
  AgentRunRequestWireV2,
  AgentSemanticContentV1,
  AgentToolCall,
  AgentToolResultRequestV2,
} from './protocol/types';
import type { AgentWalletSnapshotV1 } from './protocol/types';
import type {
  AgentV2ClientUpdate,
  AgentV2HostContextSnapshot,
  AgentV2RunCommandInput,
} from './types';

import { pauseWithAbortSignal } from '../../util/abortSignal';
import compatibilityFixture from '../../../tests/fixtures/agentV2/client-wire-compatibility.v1.json';
import navigationActionFixture from '../../../tests/fixtures/agentV2/navigation-action-projection.v1.json';
import terminalStructuredOutputFixture from '../../../tests/fixtures/agentV2/terminal-structured-output-stream.v1.json';
import * as environment from '../environment';
import { resetAgentV2 } from '../methods/agentV2Lifecycle';
import contractManifest from './generated/manifest.json';
import { hostUiCapabilities } from './testing/hostUiCapabilities';
import { runSafeAgentV2Operation } from './mutation';
import { AgentV2Runtime, type AgentV2ToolExecutionContext } from './runtime';
import * as service from './service';
import { beginThreadMessagesCacheRequest, cacheMessages, clearThreadCache } from './threadCache';
import { AgentV2WalletSession } from './walletSession';
import { AgentV2WalletToolDispatcher } from './walletTools';

const TON_USDT_TOKEN_ID = 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
const TON_USDT_PARAM = encodeURIComponent(TON_USDT_TOKEN_ID);
const mockThreadCacheStore = new Map<string, unknown>();
const mockUseThreadCacheStore = jest.fn(mockRunThreadCacheTransaction);
let mockThreadCacheTransactions: Promise<unknown> = Promise.resolve();

jest.mock('idb-keyval', () => ({
  ...jest.requireActual('idb-keyval'),
  createStore() {
    return runTransaction;

    function runTransaction(...args: Parameters<typeof mockUseThreadCacheStore>) {
      return mockUseThreadCacheStore(...args);
    }
  },
  get: jest.fn((key: string) => Promise.resolve(mockThreadCacheStore.get(key))),
  set: jest.fn((key: string, value: unknown) => {
    mockThreadCacheStore.set(key, value);
    return Promise.resolve();
  }),
  clear: () => {
    mockThreadCacheStore.clear();
    return Promise.resolve();
  },
}));

const DEVICE_ID = '11111111-1111-4111-8111-111111111111';
const DEVICE_TOKEN_EXPIRES_AT = '2099-01-01T00:00:00.000Z';
const CLIENT_RUN_ID = '22222222-2222-4222-8222-222222222222';
const CLIENT_RUN_ID_2 = '22222222-2222-4222-8222-222222222223';
const RUN_ID = '33333333-3333-4333-8333-333333333333';
const RUN_ID_2 = '33333333-3333-4333-8333-333333333334';
const THREAD_ID = '44444444-4444-4444-8444-444444444444';
const THREAD_ID_2 = '44444444-4444-4444-8444-444444444445';
const MESSAGE_ID = '55555555-5555-4555-8555-555555555555';
const MESSAGE_ID_2 = '55555555-5555-4555-8555-555555555556';
const MESSAGE_ID_3 = '55555555-5555-4555-8555-555555555557';
const TOOL_CALL_ID = '66666666-6666-4666-8666-666666666666';
const TOOL_RESULT_ID = '77777777-7777-4777-8777-777777777777';
const WALLET_SESSION_ID = '88888888-8888-4888-8888-888888888888';
const SNAPSHOT_INSTANCE_ID = '99999999-9999-4999-8999-999999999999';
const PRIVATE_TOOL_ARGUMENT = 'PRIVATE_TOOL_ARGUMENT';
const PRIVATE_TOOL_REASON = 'PRIVATE_TOOL_REASON';
const PRIVATE_TOOL_STATUS_MESSAGE = 'PRIVATE_TOOL_STATUS_MESSAGE';

type TerminalFixtureEvent =
  | { type: 'run_start' | 'thread'; sequence: number }
  | { type: 'message_start'; sequence: number; messageId: string }
  | { type: 'text_delta'; sequence: number; messageId: string; delta: string }
  | { type: 'action'; sequence: number; messageId: string; structuredId: string }
  | { type: 'semantic_content'; sequence: number; messageId: string }
  | { type: 'message_end'; sequence: number; messageId: string; finishReason: 'complete' | 'cancelled' | 'error' }
  | { type: 'error'; sequence: number; messageId: string };

describe('AgentV2Runtime transport', () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it.each(['active', 'closed', 'noConsent'] as const)(
    'resumes snapshot uploads after wallet context recovery only with eligible chat %s', async (chatState) => {
      jest.useFakeTimers({ now: Date.parse('2026-09-22T12:00:00.000Z') });
      let runtime: AgentV2Runtime | undefined;
      try {
        const storage = createMemoryStorage();
        await storeIdentity(storage);
        const snapshots: AgentWalletSnapshotV1[] = [];
        const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
          const url = getRequestUrl(input);
          if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
          if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
          if (url.endsWith('/wallet-snapshots')) {
            const snapshot = JSON.parse(init!.body as string) as AgentWalletSnapshotV1;
            snapshots.push(snapshot);
            const { instanceId, sessionId, revision, snapshotRevision } = snapshot;
            return Promise.resolve(jsonResponse({
              snapshotRef: { instanceId, sessionId, revision, snapshotRevision },
            }));
          }
          return Promise.reject(new Error(`Unexpected URL ${url}`));
        });
        runtime = new AgentV2Runtime({
          storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
        });
        const host = receiveHost('ton') as AgentV2HostContextSnapshot;
        await runtime.updateHostContext(host);
        if (chatState !== 'noConsent') await runtime.acceptConsent();
        await runtime.getHints();
        await runtime.setChatActive(true);
        await jest.advanceTimersByTimeAsync(0);
        const initialCount = chatState === 'active' || chatState === 'closed' ? 1 : 0;
        expect(snapshots).toHaveLength(initialCount);

        await runtime.updateHostContext();
        if (chatState === 'closed') await runtime.setChatActive(false);
        await jest.advanceTimersByTimeAsync(25_000);
        expect(snapshots).toHaveLength(initialCount);

        await runtime.updateHostContext(host);
        await jest.advanceTimersByTimeAsync(0);
        expect(snapshots).toHaveLength(initialCount + (chatState === 'active' ? 1 : 0));
        await jest.advanceTimersByTimeAsync(20_000);
        expect(snapshots).toHaveLength(initialCount + (chatState === 'active' ? 2 : 0));
        if (chatState === 'active') {
          expect(snapshots[1].revision).toBeGreaterThan(snapshots[0].revision);
          expect(snapshots[2].snapshotRevision).toBeGreaterThan(snapshots[1].snapshotRevision);
        }
      } finally {
        await runtime?.destroy();
        jest.useRealTimers();
      }
    },
  );

  it.each([
    ['missing', undefined, false],
    ['malformed', '{malformed', false],
    ['unknown version', JSON.stringify({ version: 1, accepted: true }), false],
    ['non-accepted', JSON.stringify({ version: 2, accepted: false }), false],
    ['accepted', JSON.stringify({ version: 2, accepted: true }), true],
  ] as const)('reads %s consent strictly', async (_name, stored, expected) => {
    const storage = createMemoryStorage();
    if (stored !== undefined) await storage.setItem('agentV2Consent', stored);
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: jest.fn() as unknown as typeof fetch,
      onUpdate: jest.fn(),
      now: () => Date.parse('2026-08-10T10:00:00.000Z'),
    });

    await expect(runtime.getConsent()).resolves.toBe(expected);
    await runtime.destroy();
  });

  it('keeps background positions only for the same wallet identity', async () => {
    const walletSession = new AgentV2WalletSession();
    const runtime = new AgentV2Runtime({
      walletSession, storage: createMemoryStorage(), baseUrl: 'https://agent.test/api/v2',
      fetch: jest.fn(), onUpdate: jest.fn(),
    });
    const host = stakeHost() as AgentV2HostContextSnapshot;
    const positions = [{
      id: 'nft-1', kind: 'nft' as const, label: 'Collectible', chain: 'ton' as const,
      valuationStatus: 'not_applicable' as const,
    }];
    const asset = host.assetCatalog![0];
    const holding = { asset, balance: '2', fiatPrice: '3', fiatValue: '6', valuationStatus: 'valued' as const };
    const valuedPosition = {
      id: 'stake', kind: 'staking' as const, chain: 'ton' as const, asset, label: 'Stake', quantity: '2',
      fiatValue: '6', valuationStatus: 'valued' as const,
    };
    const account = {
      ...host.accounts[0], label: 'Old name', holdings: [holding], positions: [...positions, valuedPosition],
    };
    await runtime.updateHostContext({ ...host, accounts: [account] });
    const metadata = receiveHost('ton', false) as AgentV2HostContextSnapshot;
    metadata.isTestnet = false;
    await runtime.updateHostContext(metadata, true);
    const kept = walletSession.snapshot().host!;
    expect(kept.accounts[0].positions).toBe(account.positions);
    expect(kept.assetCatalog).toBe(host.assetCatalog);
    expect(kept.accounts[0].label).toBeUndefined();

    await runtime.updateHostContext({ ...metadata, baseCurrency: 'EUR' }, true);
    const changed = walletSession.snapshot().host!.accounts[0];
    expect(changed.holdings).toEqual([{ asset, balance: '2', valuationStatus: 'unpriced' }]);
    expect(changed.positions).toEqual([
      positions[0], { ...valuedPosition, fiatValue: undefined, valuationStatus: 'unpriced' },
    ]);

    await runtime.updateHostContext({
      ...metadata, accounts: [{ ...metadata.accounts[0], addresses: { ton: 'replacement' } }],
    }, true);
    expect(walletSession.snapshot().host!.accounts[0].positions).toBeUndefined();
    await runtime.updateHostContext({ ...metadata, accounts: [] }, true);
    expect(walletSession.snapshot().host!.assetCatalog).toBeUndefined();
    await runtime.destroy();
  });

  it('reads a refused consent again, so consent stored elsewhere shows, and keeps a given one', async () => {
    const storage = createMemoryStorage();
    const runtime = createConsentRuntime(storage);

    await expect(runtime.getConsent()).resolves.toBe(false);
    // As another tab of the app stores it
    await storage.setItem('agentV2Consent', JSON.stringify({ version: 2, accepted: true }));
    await expect(runtime.getConsent()).resolves.toBe(true);
    await storage.removeItem('agentV2Consent');
    await expect(runtime.getConsent()).resolves.toBe(true);
    await runtime.destroy();
  });

  it('reads the consent again after a failed read', async () => {
    const storage = createMemoryStorage();
    await storage.setItem('agentV2Consent', JSON.stringify({ version: 2, accepted: true }));
    const readItem = storage.getItem.bind(storage);
    let isConsentReadFailing = true;
    storage.getItem = (name) => {
      if (name !== 'agentV2Consent' || !isConsentReadFailing) return readItem(name);
      isConsentReadFailing = false;
      return Promise.reject(new Error('Storage unavailable'));
    };
    const runtime = createConsentRuntime(storage);

    await expect(runtime.getConsent()).rejects.toThrow('Storage unavailable');
    await expect(runtime.getConsent()).resolves.toBe(true);
    await runtime.destroy();
  });

  it('keeps consent given while an earlier read was on its way', async () => {
    const storage = createMemoryStorage();
    const readItem = storage.getItem.bind(storage);
    let consentReadCount = 0;
    let releaseRead!: () => void;
    const readMayFinish = new Promise<void>((resolve) => {
      releaseRead = resolve;
    });
    storage.getItem = async (name) => {
      if (name !== 'agentV2Consent') return readItem(name);
      consentReadCount += 1;
      const value = await readItem(name);
      await readMayFinish;
      return value;
    };
    const runtime = createConsentRuntime(storage);

    const earlierRead = runtime.getConsent();
    await runtime.acceptConsent();
    releaseRead();

    // The caller that asked before consent was given hears the refusal, which leaves the given consent in place
    await expect(earlierRead).resolves.toBe(false);
    await expect(runtime.getConsent()).resolves.toBe(true);
    expect(consentReadCount).toBe(1);
    await runtime.destroy();
  });

  it('fails a chat load that gets no response instead of waiting for it', async () => {
    jest.useFakeTimers({ now: Date.parse('2026-09-22T12:00:00.000Z') });
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((_input: string | URL | Request, init?: RequestInit) => new Promise<Response>(
      (_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)),
    )) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(), requestTimeoutMs: 1_000,
    });
    try {
      await runtime.acceptConsent();
      const thread = runSafeAgentV2Operation(() => runtime.getDefaultThread());
      await jest.advanceTimersByTimeAsync(1_000);

      await expect(thread).resolves.toEqual({ ok: false, error: { code: 'network_error', retryable: true } });
    } finally {
      await runtime.destroy();
      jest.useRealTimers();
    }
  });

  it('fails a thread clear and a run cancel that get no response', async () => {
    jest.useFakeTimers({ now: Date.parse('2026-09-22T12:00:00.000Z') });
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: unansweredFetch(),
      onUpdate: jest.fn(),
      requestTimeoutMs: 1_000,
    });
    try {
      await runtime.acceptConsent();
      const clear = runSafeAgentV2Operation(() => runtime.clearThread(THREAD_ID, 1));
      const cancel = runSafeAgentV2Operation(() => runtime.cancelRun(RUN_ID));
      await jest.advanceTimersByTimeAsync(1_000);

      await expect(clear).resolves.toEqual({ ok: false, error: { code: 'network_error', retryable: true } });
      await expect(cancel).resolves.toEqual({ ok: false, error: { code: 'network_error', retryable: true } });
    } finally {
      await runtime.destroy();
      jest.useRealTimers();
    }
  });

  it('checks availability and quota again after a check that got no response', async () => {
    jest.useFakeTimers({ now: Date.parse('2026-09-22T12:00:00.000Z') });
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = unansweredFetch();
    const runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(), requestTimeoutMs: 1_000,
    });
    try {
      await runtime.acceptConsent();
      const availability = runtime.getAvailability();
      const quota = runtime.getUserQuota();
      await jest.advanceTimersByTimeAsync(1_000);

      await expect(availability).resolves.toBeUndefined();
      await expect(quota).resolves.toBeUndefined();
      // These stay unanswered until the runtime is destroyed
      void runtime.getAvailability().catch(() => undefined);
      void runtime.getUserQuota().catch(() => undefined);
      await jest.advanceTimersByTimeAsync(0);
      expect(fetchMock.mock.calls.map(([input]) => getRequestUrl(input))).toEqual([
        'https://agent.test/api/v2/availability',
        'https://agent.test/api/v2/quota',
        'https://agent.test/api/v2/availability',
        'https://agent.test/api/v2/quota',
      ]);
    } finally {
      await runtime.destroy();
      jest.useRealTimers();
    }
  });

  it('starts syncing the wallet of a chat shown before consent once the user allows the Agent', async () => {
    jest.useFakeTimers({ now: Date.parse('2026-09-22T12:00:00.000Z') });
    let runtime: AgentV2Runtime | undefined;
    try {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const snapshots: AgentWalletSnapshotV1[] = [];
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
        if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
        if (url.endsWith('/wallet-snapshots')) {
          const snapshot = JSON.parse(init!.body as string) as AgentWalletSnapshotV1;
          snapshots.push(snapshot);
          const { instanceId, sessionId, revision, snapshotRevision } = snapshot;
          return Promise.resolve(jsonResponse({
            snapshotRef: { instanceId, sessionId, revision, snapshotRevision },
          }));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      });
      runtime = new AgentV2Runtime({
        storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
      });
      await runtime.updateHostContext(receiveHost('ton') as AgentV2HostContextSnapshot);
      await runtime.getHints();
      await runtime.setChatActive(true);
      await jest.advanceTimersByTimeAsync(0);
      expect(snapshots).toHaveLength(0);

      await runtime.acceptConsent();
      await jest.advanceTimersByTimeAsync(0);
      expect(snapshots).toHaveLength(1);
    } finally {
      await runtime?.destroy();
      jest.useRealTimers();
    }
  });

  it('persists one consent decision for the whole Agent runtime', async () => {
    const storage = createMemoryStorage();
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: jest.fn() as unknown as typeof fetch,
      onUpdate: jest.fn(),
      now: () => Date.parse('2026-08-10T10:00:00.000Z'),
    });

    await runtime.acceptConsent();

    await expect(runtime.getConsent()).resolves.toBe(true);
    const storedConsent = JSON.stringify({
      version: 2,
      accepted: true,
      updatedAt: '2026-08-10T10:00:00.000Z',
    });
    await expect(storage.getItem('agentV2Consent')).resolves.toBe(storedConsent);
    await runtime.destroy();
    await expect(storage.getItem('agentV2Consent')).resolves.toBe(storedConsent);
  });

  it('ordinary disposal preserves persistent wallet state', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const clear = jest.fn();
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: jest.fn() as unknown as typeof fetch,
      onUpdate: jest.fn(),
      toolExecutor: {
        execute: jest.fn(),
        discard: jest.fn(),
        clear,
      },
    });
    await runtime.acceptConsent();

    await runtime.destroy();

    expect(clear).toHaveBeenCalledWith();
  });

  it('does not start a run after runtime disposal during capability loading', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let resolveCapabilities!: (response: Response) => void;
    let markCapabilitiesRequested!: () => void;
    const capabilitiesRequested = new Promise<void>((resolve) => {
      markCapabilitiesRequested = resolve;
    });
    const capabilitiesResponse = new Promise<Response>((resolve) => {
      resolveCapabilities = resolve;
    });
    const requestedUrls: string[] = [];
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      requestedUrls.push(url);
      if (url.endsWith('/capabilities')) {
        markCapabilitiesRequested();
        return capabilitiesResponse;
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    const run = runtime.startRun({
      expectedThreadRevision: 0,
      input: { kind: 'append', text: 'Wallet balance' },
    });
    await capabilitiesRequested;
    await runtime.destroy({ shouldClearPersistentIdentity: true });
    resolveCapabilities(featureCapabilitiesResponse('disabled'));

    await expect(run).rejects.toThrow('Agent V2 runtime is destroyed');
    expect(requestedUrls).not.toContain('https://agent.test/api/v2/runs');
  });

  it('ignores delayed control-plane responses after disposal', async () => {
    jest.useFakeTimers();
    try {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const updates: AgentV2ClientUpdate[] = [];
      const pendingResponses = new Map<string, (response: Response) => void>();
      const requested = new Set<string>();
      let markAllRequested!: () => void;
      const allRequested = new Promise<void>((resolve) => {
        markAllRequested = resolve;
      });
      const fetchMock = jest.fn((input: string | URL | Request) => {
        const url = getRequestUrl(input);
        const operation = new Promise<Response>((resolve) => {
          pendingResponses.set(url, resolve);
          requested.add(url);
          if (requested.size === 2) markAllRequested();
        });
        return operation;
      }) as unknown as typeof fetch;
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock,
        onUpdate: (update) => updates.push(update),
      });
      await runtime.acceptConsent();

      const quota = runtime.getUserQuota();
      const availability = runtime.getAvailability();
      await allRequested;
      expect(requested).toEqual(new Set([
        'https://agent.test/api/v2/quota',
        'https://agent.test/api/v2/availability',
      ]));

      await runtime.destroy();
      pendingResponses.get('https://agent.test/api/v2/quota')!(jsonResponse({
        protocolVersion: 4,
        quota: {
          limit: 20,
          used: 5,
          remaining: 15,
          resetAt: '2026-08-12T00:00:00.000Z',
        },
      }));
      pendingResponses.get('https://agent.test/api/v2/availability')!(jsonResponse({
        protocolVersion: 4,
        state: 'capacity_exhausted',
        resetAt: '2026-08-12T00:00:00.000Z',
      }));
      const results = await Promise.allSettled([quota, availability]);

      expect(results).toEqual([
        { status: 'rejected', reason: new Error('Agent V2 runtime is destroyed') },
        { status: 'rejected', reason: new Error('Agent V2 runtime is destroyed') },
      ]);
      expect(updates).toEqual([]);
      expect(jest.getTimerCount()).toBe(0);
      expect(() => runtime.getConsent()).toThrow('Agent V2 runtime is destroyed');
      expect(() => runtime.resolveAction(MESSAGE_ID, 'action')).toThrow('Agent V2 runtime is destroyed');
    } finally {
      jest.useRealTimers();
    }
  });

  it('aborts an active tool and skips terminal quota refresh during disposal', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let quotaRequests = 0;
    let executionSignal: AbortSignal | undefined;
    let markExecutionStarted!: () => void;
    const executionStarted = new Promise<void>((resolve) => {
      markExecutionStarted = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/quota')) {
        quotaRequests += 1;
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          quota: {
            limit: 20,
            used: quotaRequests,
            remaining: 20 - quotaRequests,
            resetAt: '2026-08-12T00:00:00.000Z',
          },
        }));
      }
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          toolCallEvent(2),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift()!,
      toolExecutor: {
        execute: jest.fn((_call, context) => {
          executionSignal = context.signal;
          markExecutionStarted();
          return new Promise(() => undefined);
        }),
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();
    await runtime.getUserQuota();

    const run = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Search for TON' },
    });
    await executionStarted;
    await runtime.destroy();

    await expect(run).resolves.toMatchObject({ state: 'interrupted' });
    expect(executionSignal?.aborted).toBe(true);
    expect(quotaRequests).toBe(2);
  });

  it('rechecks availability when a known reset is reached', async () => {
    jest.useFakeTimers();
    let now = Date.parse('2026-07-29T12:00:00.000Z');
    const resetAt = now + 60_000;
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: unknown[] = [];
    let availabilityRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/availability')) {
        availabilityRequests += 1;
        return Promise.resolve(jsonResponse(availabilityRequests === 1
          ? {
            protocolVersion: 4,
            state: 'capacity_exhausted',
            resetAt: new Date(resetAt).toISOString(),
          }
          : { protocolVersion: 4, state: 'available' }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      now: () => now,
    });
    await runtime.acceptConsent();

    await runtime.getAvailability();
    expect(updates).toContainEqual({
      kind: 'availabilityChanged',
      availability: { state: 'capacity_exhausted', resetAt },
    });

    now = resetAt;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(availabilityRequests).toBe(2);
    expect(updates).toContainEqual({
      kind: 'availabilityChanged',
      availability: { state: 'available' },
    });

    await runtime.destroy();
    jest.useRealTimers();
  });

  it('refreshes availability after a successful run and clears stale capacity without a reset', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    let availabilityRequests = 0;
    let resolveStaleAvailability!: (response: Response) => void;
    const staleAvailability = new Promise<Response>((resolve) => {
      resolveStaleAvailability = resolve;
    });
    let markStaleAvailabilityRequested!: () => void;
    const staleAvailabilityRequested = new Promise<void>((resolve) => {
      markStaleAvailabilityRequested = resolve;
    });
    let resolveTerminalAvailabilityRefreshed!: () => void;
    const terminalAvailabilityRefreshed = new Promise<void>((resolve) => {
      resolveTerminalAvailabilityRefreshed = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/availability')) {
        availabilityRequests += 1;
        if (availabilityRequests === 1) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, state: 'capacity_exhausted' }));
        }
        if (availabilityRequests === 2) {
          markStaleAvailabilityRequested();
          return staleAvailability;
        }
        return Promise.resolve(jsonResponse({ protocolVersion: 4, state: 'available' }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          textDelta('Ready'),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (
          update.kind === 'availabilityChanged'
          && update.availability.state === 'available'
          && availabilityRequests === 3
        ) {
          resolveTerminalAvailabilityRefreshed();
        }
      },
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    await runtime.getAvailability();
    expect(updates.at(-1)).toEqual({
      kind: 'availabilityChanged',
      availability: { state: 'capacity_exhausted' },
    });

    const staleProbe = runtime.getAvailability();
    await staleAvailabilityRequested;
    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Ready?' },
    })).resolves.toMatchObject({ state: 'completed' });
    resolveStaleAvailability(jsonResponse({ protocolVersion: 4, state: 'capacity_exhausted' }));
    await staleProbe;
    await terminalAvailabilityRefreshed;

    expect(availabilityRequests).toBe(3);
    expect(updates.filter(({ kind }) => kind === 'availabilityChanged')).toEqual([
      { kind: 'availabilityChanged', availability: { state: 'capacity_exhausted' } },
      { kind: 'availabilityChanged', availability: { state: 'available' } },
    ]);
    await runtime.destroy();
  });

  it('keeps a local capacity failure authoritative over an older in-flight availability probe', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    let availabilityRequests = 0;
    let resolveStaleAvailability!: (response: Response) => void;
    const staleAvailability = new Promise<Response>((resolve) => {
      resolveStaleAvailability = resolve;
    });
    let markStaleAvailabilityRequested!: () => void;
    const staleAvailabilityRequested = new Promise<void>((resolve) => {
      markStaleAvailabilityRequested = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/availability')) {
        availabilityRequests += 1;
        if (availabilityRequests === 1) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, state: 'available' }));
        }
        markStaleAvailabilityRequested();
        return staleAvailability;
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          event({
            type: 'error',
            sequence: 2,
            code: 'agent_capacity_exhausted',
            retryable: true,
          }),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    await runtime.getAvailability();
    const staleProbe = runtime.getAvailability();
    await staleAvailabilityRequested;
    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Try now' },
    })).resolves.toMatchObject({ state: 'failed' });

    expect(availabilityRequests).toBe(2);
    expect(updates.filter(({ kind }) => kind === 'availabilityChanged').at(-1)).toEqual({
      kind: 'availabilityChanged',
      availability: { state: 'capacity_exhausted' },
    });

    resolveStaleAvailability(jsonResponse({ protocolVersion: 4, state: 'available' }));
    await staleProbe;
    await Promise.resolve();

    expect(availabilityRequests).toBe(2);
    expect(updates.filter(({ kind }) => kind === 'availabilityChanged')).toEqual([
      { kind: 'availabilityChanged', availability: { state: 'available' } },
      { kind: 'availabilityChanged', availability: { state: 'capacity_exhausted' } },
    ]);
    await runtime.destroy();
  });

  it('refreshes weighted user quota after admission and completion, then resets without retry', async () => {
    jest.useFakeTimers();
    let now = Date.parse('2026-07-29T23:59:00.000Z');
    const resetAt = now + 60_000;
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: unknown[] = [];
    const runRequests: Record<string, any>[] = [];
    let quotaRequests = 0;
    let resolveTerminalQuotaRefreshed!: () => void;
    const terminalQuotaRefreshed = new Promise<void>((resolve) => {
      resolveTerminalQuotaRefreshed = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/quota')) {
        quotaRequests += 1;
        const isAfterReset = now >= resetAt;
        const used = quotaRequests === 1 ? 1 : 5;
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          quota: {
            limit: 20,
            used: isAfterReset ? 0 : used,
            remaining: isAfterReset ? 20 : 20 - used,
            resetAt: new Date(isAfterReset ? resetAt + 24 * 60 * 60_000 : resetAt).toISOString(),
          },
        }));
      }
      if (url.endsWith('/runs')) {
        runRequests.push(JSON.parse(init?.body as string));
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          textDelta('Done'),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'userQuotaChanged' && update.quota?.used === 5 && quotaRequests === 3) {
          resolveTerminalQuotaRefreshed();
        }
      },
      now: () => now,
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    await runtime.getUserQuota();
    expect(updates).toContainEqual({
      kind: 'userQuotaChanged',
      quota: {
        limit: 20,
        used: 1,
        remaining: 19,
        resetAt: new Date(resetAt).toISOString(),
      },
    });

    await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Use quota' },
    });
    await terminalQuotaRefreshed;
    expect(quotaRequests).toBe(3);
    expect(updates).toContainEqual(expect.objectContaining({
      kind: 'userQuotaChanged',
      quota: expect.objectContaining({ used: 5, remaining: 15 }),
    }));

    now = resetAt;
    await jest.advanceTimersByTimeAsync(60_000);
    expect(quotaRequests).toBe(4);
    expect(updates).toContainEqual(expect.objectContaining({
      kind: 'userQuotaChanged',
      quota: expect.objectContaining({ used: 0, remaining: 20 }),
    }));
    expect(runRequests).toHaveLength(1);

    await runtime.destroy();
    jest.useRealTimers();
  });

  it('refreshes quota after admission even when the initial probe is still pending', async () => {
    const resetAt = '2026-07-30T00:00:00.000Z';
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: unknown[] = [];
    let resolveTerminalQuotaRefreshed!: () => void;
    const terminalQuotaRefreshed = new Promise<void>((resolve) => {
      resolveTerminalQuotaRefreshed = resolve;
    });
    let resolveQuotaRequested!: () => void;
    const quotaRequested = new Promise<void>((resolve) => {
      resolveQuotaRequested = resolve;
    });
    let quotaRequests = 0;
    let resolveInitialQuota!: (response: Response) => void;
    const initialQuota = new Promise<Response>((resolve) => {
      resolveInitialQuota = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/quota')) {
        quotaRequests += 1;
        if (quotaRequests === 1) {
          resolveQuotaRequested();
          return initialQuota;
        }
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          quota: { limit: 20, used: 1, remaining: 19, resetAt },
        }));
      }
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          textDelta('Done'),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'userQuotaChanged' && update.quota?.used === 1 && quotaRequests === 3) {
          resolveTerminalQuotaRefreshed();
        }
      },
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    const initialProbe = runtime.getUserQuota();
    await quotaRequested;
    expect(quotaRequests).toBe(1);
    await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Use quota during probe' },
    });

    resolveInitialQuota(jsonResponse({
      protocolVersion: 4,
      quota: { limit: 20, used: 0, remaining: 20, resetAt },
    }));
    await initialProbe;
    await terminalQuotaRefreshed;

    expect(quotaRequests).toBe(3);
    expect(updates.at(-1)).toEqual({
      kind: 'userQuotaChanged',
      quota: { limit: 20, used: 1, remaining: 19, resetAt },
    });

    await runtime.destroy();
  });

  it('refreshes authoritative user quota after a terminal stream error', async () => {
    const now = Date.parse('2026-07-29T12:00:00.000Z');
    const resetAt = '2026-07-30T00:00:00.000Z';
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    let quotaRequests = 0;
    let resolveTerminalQuotaRefreshed!: () => void;
    const terminalQuotaRefreshed = new Promise<void>((resolve) => {
      resolveTerminalQuotaRefreshed = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/quota')) {
        quotaRequests += 1;
        const used = quotaRequests < 3 ? 1 : 5;
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          quota: { limit: 20, used, remaining: 20 - used, resetAt },
        }));
      }
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          event({ type: 'error', sequence: 2, code: 'provider_unavailable', retryable: true }),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'userQuotaChanged' && update.quota?.used === 5) {
          resolveTerminalQuotaRefreshed();
        }
      },
      now: () => now,
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();
    await runtime.getUserQuota();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Analyze price' },
    })).resolves.toMatchObject({ state: 'failed' });
    await terminalQuotaRefreshed;

    expect(quotaRequests).toBe(3);
    expect(updates).toContainEqual({
      kind: 'userQuotaChanged',
      quota: { limit: 20, used: 5, remaining: 15, resetAt },
    });
    await runtime.destroy();
  });

  it('reuses the original run and message IDs for a manual retry after HTTP 429', async () => {
    const now = Date.parse('2026-07-29T12:00:00.000Z');
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: unknown[] = [];
    const runRequests: Record<string, any>[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        runRequests.push(JSON.parse(init?.body as string));
        if (runRequests.length === 1) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4,
            error: {
              code: 'rate_limited',
              retryable: true,
              retryAfterMs: 5_000,
            },
          }, 429));
        }
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          textDelta('Done'),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      now: () => now,
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({
      clientRunId: CLIENT_RUN_ID,
      inputMessageId: MESSAGE_ID,
      state: 'failed',
    });
    expect(updates).toContainEqual(expect.objectContaining({
      kind: 'runFailed',
      clientRunId: CLIENT_RUN_ID,
      code: 'rate_limited',
      resetAt: now + 5_000,
    }));
    await expect(runtime.retryRun(CLIENT_RUN_ID)).resolves.toMatchObject({
      clientRunId: CLIENT_RUN_ID,
      inputMessageId: MESSAGE_ID,
      state: 'completed',
    });
    expect(runRequests).toHaveLength(2);
    expect(runRequests[1]).toMatchObject({
      clientRunId: CLIENT_RUN_ID,
      input: {
        kind: 'append',
        message: { id: MESSAGE_ID, text: 'Hello' },
      },
    });
  });

  describe('a run a limit held across a wallet authority change', () => {
    const OTHER_ACCOUNT_ID = 'other-account';

    async function setUp() {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const runRequests: Record<string, any>[] = [];
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
        if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
        if (url.endsWith('/runs')) {
          runRequests.push(JSON.parse(init?.body as string));
          if (runRequests.length === 1) {
            return Promise.resolve(jsonResponse({
              protocolVersion: 4,
              error: { code: 'rate_limited', retryable: true, retryAfterMs: 5_000 },
            }, 429));
          }
          return Promise.resolve(ndjsonResponse([
            runStart(),
            messageStart(),
            textDelta('Done'),
            threadEvent(4),
            messageEnd(5),
          ]));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      }) as unknown as typeof fetch;
      const ids = [CLIENT_RUN_ID, MESSAGE_ID];
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock,
        onUpdate: jest.fn(),
        now: () => Date.parse('2026-07-29T12:00:00.000Z'),
        randomUuid: () => ids.shift() ?? DEVICE_ID,
      });
      await runtime.acceptConsent();
      await runtime.updateHostContext(receiveHost('ton'));
      const failedRun = await runtime.startRun({
        threadId: THREAD_ID,
        expectedThreadRevision: 1,
        input: { kind: 'append', text: 'Held by a limit' },
      });
      expect(failedRun.state).toBe('failed');
      return { runtime, runRequests, clientRunId: failedRun.clientRunId };
    }

    function otherAccountHost() {
      const host = receiveHost('ton');
      return {
        ...host,
        activeAccountId: OTHER_ACCOUNT_ID,
        accounts: [...host.accounts, {
          ...host.accounts[0], accountId: OTHER_ACCOUNT_ID, addresses: { ton: 'EQ-other', tron: 'T-other' },
        }],
      };
    }

    it('keeps it when the same account is published again, and sends it bound to the wallet context now', async () => {
      const { runtime, runRequests, clientRunId } = await setUp();

      await expect(runtime.updateHostContext(receiveHost('tron'))).resolves.toBe(true);
      await expect(runtime.retryRun(clientRunId)).resolves.toMatchObject({ clientRunId, state: 'completed' });
      expect(runRequests).toHaveLength(2);
      expect(runRequests[1]).toMatchObject({
        clientRunId,
        input: runRequests[0].input,
        walletContext: { mode: 'wallet', activeNetwork: 'tron' },
      });
      expect(runRequests[0].walletContext).toMatchObject({ activeNetwork: 'ton' });
      await runtime.destroy();
    });

    it.each([
      ['another account becomes active', false],
      ['another account becomes active and the first comes back', true],
    ])('drops it once %s', async (_name, isSwitchedBack) => {
      const { runtime, runRequests, clientRunId } = await setUp();

      await runtime.updateHostContext(otherAccountHost());
      if (isSwitchedBack) await runtime.updateHostContext(receiveHost('ton'));
      await expect(runtime.retryRun(clientRunId)).resolves.toBeUndefined();
      expect(runRequests).toHaveLength(1);
      await runtime.destroy();
    });
  });

  it('retains a pre-admission network failure for an exact manual retry', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const runRequests: Record<string, any>[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        runRequests.push(JSON.parse(init?.body as string));
        if (runRequests.length <= 3) return Promise.reject(new TypeError('Failed to fetch'));
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          textDelta('Recovered'),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Retry after reconnect' },
    })).resolves.toMatchObject({
      clientRunId: CLIENT_RUN_ID,
      inputMessageId: MESSAGE_ID,
      state: 'failed',
    });
    await expect(runtime.retryRun(CLIENT_RUN_ID)).resolves.toMatchObject({
      clientRunId: CLIENT_RUN_ID,
      inputMessageId: MESSAGE_ID,
      state: 'completed',
    });
    expect(runRequests).toHaveLength(4);
    expect(runRequests[3]).toEqual(runRequests[0]);
    await runtime.destroy();
  });

  it.each([false, true])('holds a quota request only until support is admitted: admitted=%s', async (
    isSupportAdmitted,
  ) => {
    const now = Date.parse('2026-07-29T12:00:00.000Z');
    const resetAt = new Date(now + 60_000).toISOString();
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const requests: AgentRunRequestWireV2[] = [];
    const updates: AgentV2ClientUpdate[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        const request = JSON.parse(init!.body as string) as AgentRunRequestWireV2;
        requests.push(request);
        if (request.entryPoint?.kind === 'supportRequest') {
          if (!isSupportAdmitted) return Promise.reject(new TypeError('Failed to fetch'));
          return Promise.resolve(ndjsonResponse([
            boundEvent(RUN_ID_2, {
              type: 'run_start', sequence: 1, clientRunId: request.clientRunId,
              threadId: THREAD_ID, threadRevision: 2,
            }),
            boundEvent(RUN_ID_2, {
              type: 'thread', sequence: 2, thread: { ...threadSummary({ revision: 2 }), support: { state: 'waiting' } },
            }),
            boundEvent(RUN_ID_2, {
              type: 'message_start', sequence: 3, messageId: MESSAGE_ID_3, role: 'assistant', contentKind: 'markdown',
            }),
            boundEvent(RUN_ID_2, {
              type: 'message_end', sequence: 4, messageId: MESSAGE_ID_3, finishReason: 'complete',
            }),
          ]));
        }
        if (requests.length === 1) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4,
            error: {
              code: 'user_quota_exhausted', retryable: true, resetAt,
              quota: { limit: 20, used: 20, remaining: 0, resetAt },
            },
          }, 429));
        }
        return Promise.resolve(ndjsonResponse([
          runStart(), messageStart(), textDelta('Recovered'), threadEvent(4), messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    });
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, CLIENT_RUN_ID_2, MESSAGE_ID_2];
    const runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock as unknown as typeof fetch,
      onUpdate: (update) => updates.push(update), now: () => now,
      randomUuid: () => ids.shift() ?? DEVICE_ID, wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();
    try {
      const held = await runtime.startRun({
        threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Held question' },
      });
      expect(held.state).toBe('failed');
      expect(updates).toContainEqual(expect.objectContaining({ kind: 'runFailed', code: 'user_quota_exhausted' }));
      const support = await runtime.startRun({
        threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Contact support' },
        entryPoint: { kind: 'supportRequest', source: 'header' },
      });
      if (isSupportAdmitted) {
        expect(support.state).toBe('completed');
        expect(updates).toContainEqual(expect.objectContaining({
          kind: 'threadChanged', thread: expect.objectContaining({ support: { state: 'waiting' } }),
        }));
        const requestCount = requests.length;
        await expect(runtime.retryRun(held.clientRunId)).resolves.toBeUndefined();
        expect(requests).toHaveLength(requestCount);
        return;
      }
      expect(support.state).toBe('failed');
      expect(updates).toContainEqual(expect.objectContaining({
        kind: 'runFailed', clientRunId: support.clientRunId, code: 'network_error',
      }));

      const requestCount = requests.length;
      await expect(runtime.retryRun(support.clientRunId)).resolves.toBeUndefined();
      expect(requests).toHaveLength(requestCount);
      await expect(runtime.retryRun(held.clientRunId)).resolves.toMatchObject({
        clientRunId: held.clientRunId, state: 'completed',
      });
      expect(requests).toHaveLength(requestCount + 1);
      expect(requests.at(-1)).toEqual(requests[0]);
    } finally {
      await runtime.destroy();
    }
  });

  it('removes an unclaimed failed-run request when its retry window expires', async () => {
    jest.useFakeTimers();
    try {
      let now = Date.parse('2026-07-29T12:00:00.000Z');
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const fetchMock = jest.fn((input: string | URL | Request) => {
        const url = getRequestUrl(input);
        if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
        if (url.endsWith('/runs')) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4,
            error: {
              code: 'rate_limited',
              retryable: true,
              retryAfterMs: 5_000,
            },
          }, 429));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      }) as unknown as typeof fetch;
      const ids = [CLIENT_RUN_ID, MESSAGE_ID];
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock,
        onUpdate: jest.fn(),
        now: () => now,
        randomUuid: () => ids.shift() ?? DEVICE_ID,
      });
      await runtime.acceptConsent();
      await runtime.startRun({
        threadId: THREAD_ID,
        expectedThreadRevision: 1,
        input: { kind: 'append', text: 'Retry later' },
      });
      now += 5_000 + 5 * 60_000;
      jest.advanceTimersByTime(5_000 + 5 * 60_000);

      await expect(runtime.retryRun(CLIENT_RUN_ID)).resolves.toBeUndefined();
      await runtime.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('removes a thread-owned failed-run request when the thread is cleared', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          error: {
            code: 'rate_limited',
            retryable: true,
            retryAfterMs: 5_000,
          },
        }, 429));
      }
      if (url.endsWith(`/threads/${THREAD_ID}/clear`)) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary({ revision: 2 }),
          duplicate: false,
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, '66666666-6666-4666-8666-666666666666'];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();
    await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Retry later' },
    });
    await runtime.clearThread(THREAD_ID, 1);

    await expect(runtime.retryRun(CLIENT_RUN_ID)).resolves.toBeUndefined();
    await runtime.destroy();
  });

  it.each(['clear', 'delete'] as const)(
    'retains independent failed-run requests and preserves the other retry after a thread %s', async (operation) => {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const requests: Array<{ clientRunId: string; threadId: string }> = [];
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
        if (url.endsWith('/runs')) {
          const request = JSON.parse(init!.body as string) as (typeof requests)[number];
          requests.push(request);
          if (requests.filter(({ clientRunId }) => clientRunId === request.clientRunId).length === 1) {
            return Promise.resolve(jsonResponse({
              protocolVersion: 4,
              error: { code: 'rate_limited', retryable: true, retryAfterMs: 5_000 },
            }, 429));
          }
          const isFirstThread = request.threadId === THREAD_ID;
          const runId = isFirstThread ? RUN_ID : RUN_ID_2;
          const messageId = isFirstThread ? MESSAGE_ID : MESSAGE_ID_2;
          return Promise.resolve(ndjsonResponse([
            boundEvent(runId, {
              type: 'run_start', sequence: 1, clientRunId: request.clientRunId,
              threadId: request.threadId, threadRevision: 1,
            }),
            boundEvent(runId, {
              type: 'message_start', sequence: 2, messageId, role: 'assistant', contentKind: 'markdown',
            }),
            boundEvent(runId, { type: 'text_delta', sequence: 3, messageId, delta: 'Recovered' }),
            boundEvent(runId, { type: 'message_end', sequence: 4, messageId, finishReason: 'complete' }),
          ]));
        }
        if (url.endsWith(`/threads/${THREAD_ID}/clear`)) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, thread: threadSummary({ revision: 2 }), duplicate: false,
          }));
        }
        if (url.endsWith(`/threads/${THREAD_ID}/delete`)) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, threadId: THREAD_ID, duplicate: false }));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      });
      const ids = [CLIENT_RUN_ID, MESSAGE_ID, CLIENT_RUN_ID_2, MESSAGE_ID_2, TOOL_CALL_ID, MESSAGE_ID_3];
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock as unknown as typeof fetch,
        onUpdate: jest.fn(),
        randomUuid: () => ids.shift() ?? DEVICE_ID,
      });
      await runtime.acceptConsent();

      const firstRun = await runtime.startRun({
        threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Retry later' },
      });
      const otherRun = await runtime.startRun({
        threadId: THREAD_ID_2, expectedThreadRevision: 1, input: { kind: 'append', text: 'Retry later' },
      });
      expect(firstRun.state).toBe('failed');
      expect(otherRun.state).toBe('failed');
      expect(requests[0]).toMatchObject({ clientRunId: firstRun.clientRunId, threadId: THREAD_ID });
      expect(requests[1]).toMatchObject({ clientRunId: otherRun.clientRunId, threadId: THREAD_ID_2 });
      await expect(runtime.retryRun(firstRun.clientRunId)).resolves.toMatchObject({
        clientRunId: firstRun.clientRunId, state: 'completed',
      });
      const failedRun = await runtime.startRun({
        threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Another failure' },
      });
      expect(failedRun.state).toBe('failed');
      expect(requests[3]).toMatchObject({ clientRunId: failedRun.clientRunId, threadId: THREAD_ID });
      if (operation === 'clear') await runtime.clearThread(THREAD_ID, 1);
      else await runtime.deleteThread(THREAD_ID);
      await expect(runtime.retryRun(failedRun.clientRunId)).resolves.toBeUndefined();
      expect(requests).toHaveLength(4);
      await expect(runtime.retryRun(otherRun.clientRunId)).resolves.toMatchObject({
        clientRunId: otherRun.clientRunId, state: 'completed',
      });
      expect(requests).toHaveLength(5);
      expect(requests[2]).toEqual(requests[0]);
      expect(requests[4]).toEqual(requests[1]);
      await runtime.destroy();
    },
  );

  it('deletes only the target thread runs, retained actions and tool state', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    const clear = jest.fn();
    const reconnectSignals = new Map<string, AbortSignal>();
    let resolveOtherRun!: (response: Response) => void;
    let markBothReconnecting!: () => void;
    const bothReconnecting = new Promise<void>((resolve) => {
      markBothReconnecting = resolve;
    });
    const action = { ...navigationActionFixture.projectionCases[0].expectedPersisted, title: 'Open link' };
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.includes('/messages?')) {
        const threadId = url.includes(THREAD_ID_2) ? THREAD_ID_2 : THREAD_ID;
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary({ id: threadId }),
          messages: [{
            id: threadId === THREAD_ID ? MESSAGE_ID : MESSAGE_ID_2,
            threadId,
            role: 'assistant',
            status: 'complete',
            content: { kind: 'markdown', text: 'Open link' },
            createdAt: '2026-08-11T12:00:00.000Z',
            actions: [action],
          }],
        }));
      }
      if (url.endsWith('/runs')) {
        const request = JSON.parse(init!.body as string) as {
          clientRunId: string; threadId: string; resumeAfterSequence?: number;
        };
        if (!request.resumeAfterSequence) {
          return Promise.resolve(ndjsonResponse([boundEvent(request.threadId === THREAD_ID ? RUN_ID : RUN_ID_2, {
            type: 'run_start', sequence: 1, clientRunId: request.clientRunId,
            threadId: request.threadId, threadRevision: 1,
          })]));
        }
        reconnectSignals.set(request.threadId, init!.signal!);
        if (reconnectSignals.size === 2) markBothReconnecting();
        return new Promise<Response>((resolve, reject) => {
          if (request.threadId === THREAD_ID_2) resolveOtherRun = resolve;
          init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
        });
      }
      if (url.endsWith(`/threads/${THREAD_ID}/delete`)) {
        expect(reconnectSignals.get(THREAD_ID)!.aborted).toBe(false);
        expect(reconnectSignals.get(THREAD_ID_2)!.aborted).toBe(false);
        return Promise.resolve(jsonResponse({ protocolVersion: 4, threadId: THREAD_ID, duplicate: false }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    });
    const ids = [CLIENT_RUN_ID, MESSAGE_ID_3, CLIENT_RUN_ID_2, TOOL_RESULT_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
      wait: () => Promise.resolve(),
      toolExecutor: { execute: jest.fn(), discard: jest.fn(), clear },
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));
    clear.mockClear();
    await runtime.getMessages(THREAD_ID);
    await runtime.getMessages(THREAD_ID_2);
    expect(runtime.resolveAction(MESSAGE_ID, action.id)).toEqual({ kind: 'openDapp', url: action.url });
    expect(runtime.resolveAction(MESSAGE_ID_2, action.id)).toEqual({ kind: 'openDapp', url: action.url });

    const firstRun = runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'First chat' },
    });
    const otherRun = runtime.startRun({
      threadId: THREAD_ID_2, expectedThreadRevision: 1, input: { kind: 'append', text: 'Other chat' },
    });
    await bothReconnecting;
    await runtime.deleteThread(THREAD_ID);

    await expect(firstRun).resolves.toMatchObject({ clientRunId: CLIENT_RUN_ID, runId: RUN_ID, state: 'cancelled' });
    expect(reconnectSignals.get(THREAD_ID)!.aborted).toBe(true);
    expect(reconnectSignals.get(THREAD_ID_2)!.aborted).toBe(false);
    expect(clear.mock.calls).toEqual([[THREAD_ID]]);
    expect(runtime.resolveAction(MESSAGE_ID, action.id)).toEqual({ kind: 'inactive' });
    expect(runtime.resolveAction(MESSAGE_ID_2, action.id)).toEqual({ kind: 'openDapp', url: action.url });
    expect(updates.filter(({ kind }) => kind === 'runCancelled')).toEqual([{
      kind: 'runCancelled', clientRunId: CLIENT_RUN_ID, runId: RUN_ID, threadId: THREAD_ID,
    }]);
    resolveOtherRun(ndjsonResponse([
      boundEvent(RUN_ID_2, {
        type: 'message_start', sequence: 2, messageId: MESSAGE_ID_3, role: 'assistant', contentKind: 'markdown',
      }),
      boundEvent(RUN_ID_2, { type: 'text_delta', sequence: 3, messageId: MESSAGE_ID_3, delta: 'Other chat answer' }),
      boundEvent(RUN_ID_2, { type: 'message_end', sequence: 4, messageId: MESSAGE_ID_3, finishReason: 'complete' }),
    ]));
    await expect(otherRun).resolves.toMatchObject({
      clientRunId: CLIENT_RUN_ID_2, runId: RUN_ID_2, state: 'completed',
    });
    await runtime.destroy();
  });

  it.each(['network', 'http'] as const)(
    'keeps a reconnecting answer active after a %s deletion failure', async (failure) => {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const updates: AgentV2ClientUpdate[] = [];
      let reconnectSignal!: AbortSignal;
      let resolveRun!: (response: Response) => void;
      let markReconnecting!: () => void;
      let clientRunId!: string;
      const reconnecting = new Promise<void>((resolve) => {
        markReconnecting = resolve;
      });
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
        if (url.endsWith('/runs')) {
          const request = JSON.parse(init!.body as string) as { clientRunId: string; resumeAfterSequence?: number };
          clientRunId = request.clientRunId;
          if (!request.resumeAfterSequence) {
            return Promise.resolve(ndjsonResponse([boundEvent(RUN_ID, {
              type: 'run_start', sequence: 1, clientRunId, threadId: THREAD_ID, threadRevision: 1,
            })]));
          }
          reconnectSignal = init!.signal!;
          markReconnecting();
          return new Promise<Response>((resolve, reject) => {
            resolveRun = resolve;
            reconnectSignal.addEventListener('abort', () => reject(reconnectSignal.reason));
          });
        }
        if (url.endsWith(`/threads/${THREAD_ID}/delete`)) {
          if (failure === 'network') return Promise.reject(new TypeError('Failed to fetch'));
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, error: { code: 'internal_error', retryable: true },
          }, 503));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      });
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock as unknown as typeof fetch,
        onUpdate: (update) => updates.push(update),
        wait: () => Promise.resolve(),
      });
      try {
        await runtime.acceptConsent();
        const run = runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Continue answering' },
        });
        await reconnecting;
        await expect(runSafeAgentV2Operation(() => runtime.deleteThread(THREAD_ID)))
          .resolves.toMatchObject({ ok: false });

        expect(reconnectSignal.aborted).toBe(false);
        expect(updates.filter(({ kind }) => kind === 'runCancelled')).toEqual([]);
        resolveRun(ndjsonResponse([
          boundEvent(RUN_ID, {
            type: 'message_start', sequence: 2, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
          }),
          boundEvent(RUN_ID, { type: 'text_delta', sequence: 3, messageId: MESSAGE_ID, delta: 'Finished answer' }),
          boundEvent(RUN_ID, { type: 'message_end', sequence: 4, messageId: MESSAGE_ID, finishReason: 'complete' }),
        ]));
        await expect(run).resolves.toMatchObject({ clientRunId, runId: RUN_ID, state: 'completed' });
      } finally {
        await runtime.destroy();
      }
    },
  );

  it('cancels a reconnecting answer before its clear and clears past the revision the answer moved', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    const clearRevisions: number[] = [];
    let reconnectSignal: AbortSignal | undefined;
    let markReconnecting!: () => void;
    const reconnecting = new Promise<void>((resolve) => {
      markReconnecting = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        if (!JSON.parse(init!.body as string).resumeAfterSequence) {
          return Promise.resolve(ndjsonResponse([runStart(), messageStart(), textDelta('Partial ')]));
        }
        reconnectSignal = init!.signal!;
        markReconnecting();
        return new Promise<Response>((_resolve, reject) => {
          reconnectSignal!.addEventListener('abort', () => reject(reconnectSignal!.reason));
        });
      }
      if (url.endsWith(`/threads/${THREAD_ID}/clear`)) {
        clearRevisions.push(JSON.parse(init!.body as string).expectedThreadRevision);
        return Promise.resolve(clearRevisions.length === 1
          ? jsonResponse({
            protocolVersion: 4,
            error: {
              code: 'thread_revision_conflict',
              retryable: true,
              threadId: THREAD_ID,
              currentThread: threadSummary({ revision: 3, messageCount: 2 }),
            },
          }, 409)
          : jsonResponse({ protocolVersion: 4, thread: threadSummary({ revision: 4 }), duplicate: false }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    const run = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 0,
      input: { kind: 'append', text: 'Hello' },
    });
    await reconnecting;
    await expect(runtime.clearThread(THREAD_ID, 1)).resolves.toMatchObject({ thread: { revision: 4 } });

    await expect(run).resolves.toMatchObject({ clientRunId: CLIENT_RUN_ID, runId: RUN_ID, state: 'cancelled' });
    expect(reconnectSignal!.aborted).toBe(true);
    expect(clearRevisions).toEqual([1, 3]);
    const cancelledIndex = updates.findIndex(({ kind }) => kind === 'runCancelled');
    expect(updates[cancelledIndex]).toEqual({
      kind: 'runCancelled', clientRunId: CLIENT_RUN_ID, runId: RUN_ID, threadId: THREAD_ID,
    });
    expect(updates.slice(cancelledIndex + 1).filter(({ clientRunId }) => clientRunId)).toEqual([]);
    expect(updates.at(-1)).toMatchObject({ kind: 'threadChanged', thread: { revision: 4 } });
    await runtime.destroy();
  });

  it('keeps a clear that cancelled no answer bound to the revision its caller read', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn(() => Promise.resolve(jsonResponse({
      protocolVersion: 4,
      error: {
        code: 'thread_revision_conflict',
        retryable: true,
        threadId: THREAD_ID,
        currentThread: threadSummary({ revision: 3 }),
      },
    }, 409))) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    await expect(runtime.clearThread(THREAD_ID, 1)).rejects.toMatchObject({ code: 'thread_revision_conflict' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await runtime.destroy();
  });

  it('reports a problem with a trimmed comment and repeats an unanswered report under the same id', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const report = jsonResponse({ protocolVersion: 4, reportId: RUN_ID, duplicate: false });
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(report))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const ids = [CLIENT_RUN_ID, CLIENT_RUN_ID_2];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift()!,
    });
    await runtime.acceptConsent();

    const answer = { messageId: MESSAGE_ID, comment: '  Wrong balance  ' };
    await expect(runtime.reportProblem(THREAD_ID, answer)).rejects.toThrow();
    await expect(runtime.reportProblem(THREAD_ID, answer))
      .resolves.toEqual({ protocolVersion: 4, reportId: RUN_ID, duplicate: false });
    await runtime.reportProblem(THREAD_ID, { comment: '   ' });

    const [[url, lostInit], [, retryInit], [, blankCommentInit]] = fetchMock.mock.calls;
    expect(getRequestUrl(url)).toBe(`https://agent.test/api/v2/threads/${THREAD_ID}/reports`);
    expect(retryInit!.method).toBe('POST');
    expect(JSON.parse(retryInit!.body as string)).toEqual({
      protocolVersion: 4, clientOperationId: CLIENT_RUN_ID, messageId: MESSAGE_ID, comment: 'Wrong balance',
    });
    expect(lostInit!.body).toBe(retryInit!.body);
    expect(JSON.parse(blankCommentInit!.body as string))
      .toEqual({ protocolVersion: 4, clientOperationId: CLIENT_RUN_ID_2 });
    await runtime.destroy();
  });

  it.each(['clear', 'delete'] as const)(
    'isolates unanswered problem reports across a thread %s', async (operation) => {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const reports: Array<{ threadId: string; clientOperationId: string }> = [];
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        if (url.endsWith('/reports')) {
          const { clientOperationId } = JSON.parse(init!.body as string) as { clientOperationId: string };
          reports.push({ threadId: url.includes(THREAD_ID_2) ? THREAD_ID_2 : THREAD_ID, clientOperationId });
          if (reports.length <= 3) return Promise.reject(new TypeError('Failed to fetch'));
          return Promise.resolve(jsonResponse({ protocolVersion: 4, reportId: RUN_ID, duplicate: false }));
        }
        if (url.endsWith('/clear')) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, thread: threadSummary({ revision: 2 }), duplicate: false,
          }));
        }
        if (url.endsWith('/delete')) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, threadId: THREAD_ID, duplicate: false }));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      });
      const ids = [CLIENT_RUN_ID, CLIENT_RUN_ID_2, MESSAGE_ID, TOOL_RESULT_ID];
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock as unknown as typeof fetch,
        onUpdate: jest.fn(),
        randomUuid: () => ids.shift()!,
      });
      await runtime.acceptConsent();

      await expect(runtime.reportProblem(THREAD_ID, { comment: 'First chat' })).rejects.toThrow();
      await expect(runtime.reportProblem(THREAD_ID_2, { comment: 'Other chat' })).rejects.toThrow();
      await expect(runtime.reportProblem(THREAD_ID, { comment: 'First chat' })).rejects.toThrow();
      if (operation === 'clear') await runtime.clearThread(THREAD_ID, 1);
      else await runtime.deleteThread(THREAD_ID);
      await runtime.reportProblem(THREAD_ID_2, { comment: 'Other chat' });
      await runtime.reportProblem(THREAD_ID, { comment: 'First chat' });

      expect(reports.map(({ threadId }) => threadId))
        .toEqual([THREAD_ID, THREAD_ID_2, THREAD_ID, THREAD_ID_2, THREAD_ID]);
      expect(reports[0].clientOperationId).not.toBe(reports[1].clientOperationId);
      expect(reports[2]).toEqual(reports[0]);
      expect(reports[3]).toEqual(reports[1]);
      if (operation === 'clear') expect(reports[4]).toEqual(reports[0]);
      else expect(reports[4].clientOperationId).not.toBe(reports[0].clientOperationId);
      await runtime.destroy();
    },
  );

  // A recording goes to the Agent's speech providers, which the consent names, so a chat with support that needs no
  // consent still asks for it before dictating
  it('refuses a transcription before consent, sending nothing, and transcribes once allowed', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse({ protocolVersion: 4, outcome: 'transcribed', text: 'Help with my transfer' }),
    ));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    try {
      const recording = { audio: 'GkXfow==', format: 'webm' as const, lang: 'en' };
      await expect(runtime.transcribe(recording)).rejects.toMatchObject({ code: 'consent_required' });
      expect(fetchMock.mock.calls.map(([input]) => getRequestUrl(input)))
        .not.toContain('https://agent.test/api/v2/transcriptions');

      await runtime.acceptConsent();
      await expect(runtime.transcribe(recording))
        .resolves.toEqual({ protocolVersion: 4, outcome: 'transcribed', text: 'Help with my transfer' });
      expect(fetchMock.mock.calls.map(([input]) => getRequestUrl(input))
        .filter((url) => url === 'https://agent.test/api/v2/transcriptions')).toHaveLength(1);
    } finally {
      await runtime.destroy();
    }
  });

  it('transcribes in the app language and keeps the delay an unavailable transcription states', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse({ protocolVersion: 4, outcome: 'transcribed', text: 'Send 5 TON to Pete' }),
    )).mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4,
      error: { code: 'transcription_unavailable', retryable: true, retryAfterMs: 2_000 },
    }, 503));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    const recording = { audio: 'GkXfow==', format: 'webm' as const, lang: 'ru' };
    await expect(runtime.transcribe(recording)).rejects.toMatchObject({
      code: 'transcription_unavailable', retryable: true, retryAfterMs: 2_000,
    });
    await expect(runtime.transcribe(recording))
      .resolves.toEqual({ protocolVersion: 4, outcome: 'transcribed', text: 'Send 5 TON to Pete' });

    const [[url, init]] = fetchMock.mock.calls;
    expect(getRequestUrl(url)).toBe('https://agent.test/api/v2/transcriptions');
    expect(init!.method).toBe('POST');
    expect(JSON.parse(init!.body as string)).toEqual({
      protocolVersion: 4, audio: 'GkXfow==', format: 'webm', lang: 'ru',
    });
    await runtime.destroy();
  });

  it('opens a Futures form from history only for its original wallet, including a cached page', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const walletSession = new AgentV2WalletSession();
    const host = { ...receiveHost('ton', false), isTestnet: false };
    host.uiCapabilities.supportsFuturesOpenLink = true;
    walletSession.update(host);
    const { sessionId, accountRefs } = walletSession.snapshot();
    const account = accountRefs.get(host.activeAccountId);
    const url = `mtw://futures/edit/hyperliquid%3Ahl%3AETH?side=long&session=${sessionId}&account=${account}`;
    const link = { textOffset: 0, textLength: 4, url };
    const page = { protocolVersion: 4, thread: threadSummary({ messageCount: 1 }), messages: [{
      id: MESSAGE_ID, threadId: THREAD_ID, role: 'assistant', status: 'complete',
      content: { kind: 'markdown', text: 'Edit', links: [link] }, createdAt: '2026-08-15T12:00:00.000Z',
    }] };
    const runtime = new AgentV2Runtime({
      storage, walletSession, baseUrl: 'https://agent.test/api/v2',
      fetch: jest.fn(() => Promise.resolve(jsonResponse(page))), onUpdate: jest.fn(),
    });
    try {
      const original = await runtime.getMessages(THREAD_ID);
      expect(original.messages[0].content).toEqual(page.messages[0].content);
      await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toMatchObject({
        messages: [{ content: { links: [link] } }],
      });
      walletSession.update({ ...host, activeAccountId: 'another', accounts: [
        ...host.accounts, { ...host.accounts[0], accountId: 'another' },
      ] });
      const current = await runtime.getMessages(THREAD_ID);
      expect(current.messages[0].content).toEqual({ kind: 'markdown', text: 'Edit' });
      expect((await runtime.getCachedMessages(THREAD_ID))?.messages[0].content).toEqual(current.messages[0].content);
      walletSession.update(host);
      expect((await runtime.getCachedMessages(THREAD_ID))?.messages[0].content).toEqual(page.messages[0].content);
    } finally {
      await runtime.destroy();
    }
  });

  it('uploads a support file raw and asks history for its files', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const attachmentId = '66666666-6666-4666-8666-666666666666';
    const messagesPage = {
      protocolVersion: 4,
      thread: threadSummary({ revision: 2, messageCount: 1, support: { state: 'operator' } }),
      messages: [{
        // A reply of files alone comes without its text
        id: MESSAGE_ID, threadId: THREAD_ID, role: 'operator', status: 'complete',
        createdAt: '2026-08-18T12:00:00.000Z', author: { operatorId: 'operator-id', name: 'Alice' },
        attachments: [
          {
            id: attachmentId, kind: 'image', mime: 'image/jpeg', byteSize: 3, width: 1, height: 1,
            url: `/api/v2/attachments/${attachmentId}?exp=1&sig=ab`, urlExpiresAt: '2026-08-18T13:00:00.000Z',
          },
          {
            id: MESSAGE_ID_2, kind: 'video', mime: 'video/quicktime', byteSize: 3,
            width: 4, height: 2, durationMs: 1500, isRemoved: true,
            url: `/api/v2/attachments/${MESSAGE_ID_2}?exp=1&sig=cd`, urlExpiresAt: '2026-08-18T13:00:00.000Z',
          },
          {
            id: THREAD_ID, kind: 'audio', mime: 'audio/mpeg', byteSize: 3,
            url: `/api/v2/attachments/${THREAD_ID}`, urlExpiresAt: '2026-08-18T13:00:00.000Z',
          },
          {
            id: MESSAGE_ID, kind: 'image', mime: 'image/png', byteSize: 3,
            url: 'https://elsewhere.test/pixel.png', urlExpiresAt: '2026-08-18T13:00:00.000Z',
          },
        ],
      }],
    };
    const fetchMock = jest.fn((input: string | URL | Request, _init?: RequestInit) => {
      const url = getRequestUrl(input);
      return Promise.resolve(url.endsWith('/support/attachments')
        ? jsonResponse({ attachmentId }, 201)
        : url.endsWith('/capabilities')
          ? jsonResponse({
            protocolVersion: 4, walletQuery: { status: 'disabled' }, supportHandoff: { status: 'available' },
            supportAttachments: { status: 'available' },
          })
          : jsonResponse(messagesPage));
    });
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });

    await expect(runtime.getSupportAttachmentsStatus()).resolves.toBe('available');
    await expect(runtime.uploadSupportAttachment({
      threadId: THREAD_ID, kind: 'logs', mime: 'application/zip', fileName: 'mw logs.zip', dataBase64: 'AQID',
    })).resolves.toEqual({ attachmentId });
    const [uploadUrl, uploadInit] = fetchMock.mock.calls.find(([url]) => getRequestUrl(url).endsWith('/attachments'))!;
    expect(getRequestUrl(uploadUrl)).toBe(`https://agent.test/api/v2/threads/${THREAD_ID}/support/attachments`);
    expect(uploadInit!.method).toBe('POST');
    expect(Array.from(uploadInit!.body as Uint8Array)).toEqual([1, 2, 3]);
    const uploadHeaders = new Headers(uploadInit!.headers);
    expect(uploadHeaders.get('Content-Type')).toBe('application/zip');
    expect(uploadHeaders.get('X-Agent-Attachment-Kind')).toBe('logs');
    expect(uploadHeaders.get('X-Agent-Attachment-Name')).toBe('mw%20logs.zip');

    // The host's context has not come yet, as on a page just loaded
    const { messages } = await runtime.getMessages(THREAD_ID);
    const messagesRequest = fetchMock.mock.calls.filter(([url]) => getRequestUrl(url).includes('/messages')).at(-1)!;
    expect(new Headers(messagesRequest[1]!.headers).get('X-Agent-Client-Features'))
      .toBe('supportAttachments,supportUserClose,futuresOpenLink,futuresPositionLink');
    // A relative link is resolved on the agent's origin, and a file of an unknown kind or on another host is dropped
    expect(messages[0].attachments).toEqual([
      expect.objectContaining({
        id: attachmentId, url: `https://agent.test/api/v2/attachments/${attachmentId}?exp=1&sig=ab`,
      }),
      expect.objectContaining({
        id: MESSAGE_ID_2, kind: 'video', mime: 'video/quicktime', durationMs: 1500, isRemoved: true,
        url: `https://agent.test/api/v2/attachments/${MESSAGE_ID_2}?exp=1&sig=cd`,
      }),
    ]);
    await runtime.destroy();
  });

  it('uploads a support video in raw chunks and throws when a chunk is refused', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const uploadId = '77777777-7777-4777-8777-777777777777';
    const attachmentId = '66666666-6666-4666-8666-666666666666';
    const uploadsUrl = `https://agent.test/api/v2/threads/${THREAD_ID}/support/uploads`;
    const fetchMock = jest.fn((input: string | URL | Request, _init?: RequestInit) => {
      const url = getRequestUrl(input);
      return Promise.resolve(url === uploadsUrl
        ? jsonResponse({ uploadId, chunkSize: 8_388_608, chunkCount: 2 }, 201)
        : url.endsWith('/complete')
          ? jsonResponse({ attachmentId }, 201)
          : url.endsWith('/chunks/1')
            ? jsonResponse({ protocolVersion: 4, error: { code: 'invalid_request', retryable: false } }, 400)
            : noContentResponse());
    });
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });

    await expect(runtime.beginSupportUpload({
      threadId: THREAD_ID, kind: 'video', mime: 'video/mp4', fileName: 'clip.mp4', byteSize: 8_388_611,
      width: 1080, height: 1920, durationMs: 4200,
    })).resolves.toEqual({ uploadId, chunkSize: 8_388_608, chunkCount: 2 });
    const [, beginInit] = fetchMock.mock.calls.at(-1)!;
    expect(beginInit!.method).toBe('POST');
    expect(JSON.parse(beginInit!.body as string)).toEqual({
      kind: 'video', mime: 'video/mp4', fileName: 'clip.mp4', byteSize: 8_388_611,
      width: 1080, height: 1920, durationMs: 4200,
    });

    await expect(runtime.uploadSupportChunk({ threadId: THREAD_ID, uploadId, index: 0, dataBase64: 'AQID' }))
      .resolves.toBeUndefined();
    const [chunkUrl, chunkInit] = fetchMock.mock.calls.at(-1)!;
    expect(getRequestUrl(chunkUrl)).toBe(`${uploadsUrl}/${uploadId}/chunks/0`);
    expect(chunkInit!.method).toBe('PUT');
    expect(new Headers(chunkInit!.headers).get('Content-Type')).toBe('application/octet-stream');
    expect(Array.from(chunkInit!.body as Uint8Array)).toEqual([1, 2, 3]);

    await expect(runtime.uploadSupportChunk({ threadId: THREAD_ID, uploadId, index: 1, dataBase64: 'BA==' }))
      .rejects.toMatchObject({ status: 400, code: 'invalid_request' });

    await expect(runtime.completeSupportUpload({ threadId: THREAD_ID, uploadId })).resolves.toEqual({ attachmentId });
    const [completeUrl, completeInit] = fetchMock.mock.calls.at(-1)!;
    expect(getRequestUrl(completeUrl)).toBe(`${uploadsUrl}/${uploadId}/complete`);
    expect(completeInit!.method).toBe('POST');
    await runtime.destroy();
  });

  it('reads a message\'s files alone with new links on the agent\'s origin', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(jsonResponse({
      attachments: [
        {
          id: MESSAGE_ID, kind: 'image', mime: 'image/jpeg', byteSize: 3, width: 1, height: 1,
          url: `/api/v2/attachments/${MESSAGE_ID}?exp=2&sig=ef`, urlExpiresAt: '2026-08-18T14:00:00.000Z',
        },
        {
          id: THREAD_ID, kind: 'audio', mime: 'audio/mpeg', byteSize: 3,
          url: `/api/v2/attachments/${THREAD_ID}`, urlExpiresAt: '2026-08-18T14:00:00.000Z',
        },
      ],
    })));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });

    await expect(runtime.getMessageAttachments(THREAD_ID, MESSAGE_ID)).resolves.toEqual([expect.objectContaining({
      id: MESSAGE_ID, url: `https://agent.test/api/v2/attachments/${MESSAGE_ID}?exp=2&sig=ef`,
    })]);
    const [url] = fetchMock.mock.calls.at(-1)!;
    expect(getRequestUrl(url))
      .toBe(`https://agent.test/api/v2/threads/${THREAD_ID}/messages/${MESSAGE_ID}/attachments`);
    await runtime.destroy();
  });
  it('sets an answer rating, then withdraws it with an explicit null only after the rating is saved', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let resolveLike!: (response: Response) => void;
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse({ protocolVersion: 4 }),
    )).mockReturnValueOnce(new Promise<Response>((resolve) => {
      resolveLike = resolve;
    }));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    const like = runtime.setMessageFeedback(THREAD_ID, MESSAGE_ID, 'like');
    const withdrawal = runtime.setMessageFeedback(THREAD_ID, MESSAGE_ID);
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveLike(jsonResponse({ protocolVersion: 4, feedback: 'like' }));

    await expect(like).resolves.toEqual({ protocolVersion: 4, feedback: 'like' });
    await expect(withdrawal).resolves.toEqual({ protocolVersion: 4 });

    const [[url, likeInit], [, withdrawInit]] = fetchMock.mock.calls;
    expect(getRequestUrl(url)).toBe(`https://agent.test/api/v2/threads/${THREAD_ID}/messages/${MESSAGE_ID}/feedback`);
    expect(likeInit!.method).toBe('POST');
    expect(JSON.parse(likeInit!.body as string)).toEqual({ protocolVersion: 4, feedback: 'like' });
    expect(withdrawInit!.body).toBe('{"protocolVersion":4,"feedback":null}');
    await runtime.destroy();
  });

  it('removes a recovery phrase from a problem report comment', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse({ protocolVersion: 4, reportId: RUN_ID, duplicate: false }),
    ));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
      randomUuid: () => CLIENT_RUN_ID,
    });
    await runtime.acceptConsent();

    await runtime.reportProblem(THREAD_ID, {
      comment: 'It cannot restore scheme spot photo card baby mountain device kick cradle pact join borrow',
    });

    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({
      protocolVersion: 4,
      clientOperationId: CLIENT_RUN_ID,
      comment: 'It cannot restore [secret words removed and not sent]',
    });
    await runtime.destroy();
  });

  it('keeps a later report retryable when an earlier one settles, and asks again whether reports are on', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const reports: Array<{ clientOperationId: string; messageId?: string }> = [];
    let resolveEarlier: ((response: Response) => void) | undefined;
    let capabilityRequestCount = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      if (getRequestUrl(input).endsWith('/capabilities')) {
        capabilityRequestCount += 1;
        return Promise.resolve(featureCapabilitiesResponse('disabled'));
      }
      const report = JSON.parse(init!.body as string) as (typeof reports)[number];
      reports.push(report);
      if (report.messageId) {
        return new Promise<Response>((resolve) => {
          resolveEarlier = resolve;
        });
      }
      if (reports.length === 2) return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve(jsonResponse({ protocolVersion: 4, reportId: RUN_ID_2, duplicate: true }));
    });
    const ids = [CLIENT_RUN_ID, CLIENT_RUN_ID_2];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift()!,
    });
    await runtime.acceptConsent();
    await runtime.getProblemReportAvailability();

    const earlier = runtime.reportProblem(THREAD_ID, { messageId: MESSAGE_ID });
    for (let attempt = 0; attempt < 20 && !resolveEarlier; attempt += 1) await Promise.resolve();
    await expect(runtime.reportProblem(THREAD_ID, { comment: 'Later' })).rejects.toThrow();
    resolveEarlier!(jsonResponse({ protocolVersion: 4, reportId: RUN_ID, duplicate: false }));
    await earlier;
    await runtime.reportProblem(THREAD_ID, { comment: 'Later' });
    await runtime.getProblemReportAvailability();

    expect(reports.map(({ clientOperationId }) => clientOperationId))
      .toEqual([CLIENT_RUN_ID, CLIENT_RUN_ID_2, CLIENT_RUN_ID_2]);
    expect(capabilityRequestCount).toBe(2);
    await runtime.destroy();
  });

  it.each([
    ['takes them', () => Promise.resolve(featureCapabilitiesResponse('disabled')), true],
    ['turned them off', () => Promise.resolve(jsonResponse({
      protocolVersion: 4, walletQuery: { status: 'disabled' }, problemReport: { status: 'disabled' },
    })), false],
    ['cannot be reached', () => Promise.reject(new TypeError('Failed to fetch')), false],
  ] as const)('offers problem reports only while the server takes them: it %s', async (_case, respond, expected) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((_input: string | URL | Request) => respond());
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    await expect(runtime.getProblemReportAvailability()).resolves.toBe(expected);
    expect(getRequestUrl(fetchMock.mock.calls[0][0])).toBe('https://agent.test/api/v2/capabilities');
    await runtime.destroy();
  });

  it('cancels a run that a thread clear finds still being prepared', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let resolveCapabilities!: (response: Response) => void;
    let markCapabilitiesRequested!: () => void;
    const capabilitiesRequested = new Promise<void>((resolve) => {
      markCapabilitiesRequested = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/capabilities')) {
        markCapabilitiesRequested();
        return new Promise<Response>((resolve) => {
          resolveCapabilities = resolve;
        });
      }
      if (url.endsWith(`/threads/${THREAD_ID}/clear`)) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary({ revision: 2 }),
          duplicate: false,
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    });
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    const run = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    });
    await capabilitiesRequested;
    await runtime.clearThread(THREAD_ID, 1);
    resolveCapabilities(featureCapabilitiesResponse('disabled'));

    await expect(run).resolves.toEqual({
      clientRunId: CLIENT_RUN_ID,
      inputMessageId: MESSAGE_ID,
      state: 'cancelled',
    });
    expect(fetchMock.mock.calls.some(([input]) => getRequestUrl(input).endsWith('/runs'))).toBe(false);
    await runtime.destroy();
  });

  it('keeps the loaded hint pool and picks up to five starter hints anew on each call', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const pool = compatibilityFixture.fixtures.find(({ schema }) => schema === 'AgentHintPoolResponseV2')!.values[0];
    const nextPool = {
      protocolVersion: 4,
      catalogVersion: 'agent-starter-hints-v2',
      items: [
        { id: 'news.today', group: 'market' },
        { id: 'learn.security', group: 'learn' },
        { id: 'action.swap', group: 'action', requiredActions: ['swap'] },
        { id: 'action.send', group: 'action', requiredActions: ['send'] },
      ],
    };
    let poolRequestCount = 0;
    let capabilitiesRequestCount = 0;
    let now = 0;
    let resolveCapabilities!: (response: Response) => void;
    const pendingCapabilities = new Promise<Response>((resolve) => {
      resolveCapabilities = resolve;
    });
    let resolveDelayedPool!: () => void;
    let markDelayedPoolRequested!: () => void;
    const delayedPoolRequested = new Promise<void>((resolve) => {
      markDelayedPoolRequested = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/hints/pool')) {
        poolRequestCount += 1;
        if (poolRequestCount === 1 || poolRequestCount === 4) return Promise.reject(new Error('offline'));
        if (poolRequestCount === 3) {
          markDelayedPoolRequested();
          return new Promise<Response>((resolve) => {
            resolveDelayedPool = () => resolve(jsonResponse(nextPool));
          });
        }
        return Promise.resolve(jsonResponse(pool));
      }
      if (url.endsWith('/capabilities')) {
        capabilitiesRequestCount += 1;
        if (capabilitiesRequestCount === 1) return pendingCapabilities;
        if (capabilitiesRequestCount === 2 || capabilitiesRequestCount === 4) {
          return Promise.reject(new Error('offline'));
        }
        return Promise.resolve(featureCapabilitiesResponse('disabled'));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      now: () => now,
    });
    await runtime.updateHostContext(receiveHost('ton'));
    const randomSpy = jest.spyOn(Math, 'random');

    try {
      const status = runtime.getSupportHandoffStatus();
      await expect(runtime.getStarterHints('funded')).rejects.toThrow();
      randomSpy.mockReturnValue(0);
      const first = await runtime.getStarterHints('funded');
      randomSpy.mockReturnValue(0.99);
      const second = await runtime.getStarterHints('funded');

      expect(poolRequestCount).toBe(2);
      expect(capabilitiesRequestCount).toBe(1);
      expect(first).toEqual({
        catalogVersion: 'agent-starter-hints-v2',
        items: [
          { id: 'wallet.assets', group: 'wallet' },
          { id: 'market.today', group: 'market' },
          { id: 'staking.yield', group: 'learn' },
          { id: 'action.send', group: 'action' },
          { id: 'wallet.spending', group: 'wallet' },
        ],
      });
      expect(second.items.map(({ id }) => id)).toEqual([
        'wallet.last_transfer', 'market.price', 'learn.fun_fact', 'receive.tokens', 'wallet.assets',
      ]);
      // eslint-disable-next-line no-null/no-null
      const coldHints = (await runtime.getStarterHints(undefined, null)).items;
      expect(coldHints).toHaveLength(5);
      expect(new Set(coldHints.map(({ id }) => id)).size).toBe(5);
      expect(new Set(coldHints.map(({ group }) => group))).toEqual(new Set(['market', 'learn']));

      // Hints can fail or load while the independent handoff probe is still pending
      resolveCapabilities(jsonResponse({
        protocolVersion: 4, walletQuery: { status: 'disabled' }, supportHandoff: { status: 'disabled' },
      }));
      await expect(status).resolves.toBe('disabled');

      now = 5 * 60_000;
      randomSpy.mockReturnValue(0);
      const allHints = await runtime.getStarterHints('funded', undefined, true);
      expect(capabilitiesRequestCount).toBe(1);
      expect(allHints).not.toHaveProperty('supportHandoffStatus');
      expect(allHints.items.slice(0, 5)).toEqual(first.items);
      expect(allHints.items.length).toBeGreaterThan(first.items.length);
      expect(new Set(allHints.items.map(({ id }) => id)).size).toBe(allHints.items.length);

      now = 10 * 60_000 - 1;
      await expect(runtime.getStarterHints('funded')).resolves.toEqual(first);
      expect(poolRequestCount).toBe(2);
      await expect(runtime.getSupportHandoffStatus()).resolves.toBe('disabled');
      expect(capabilitiesRequestCount).toBe(2);
      now = 10 * 60_000;
      randomSpy.mockReturnValue(0);
      const delayed = runtime.getStarterHints('funded');
      await delayedPoolRequested;
      await runtime.updateHostContext(stakeHost());
      resolveDelayedPool();
      expect((await delayed).items.map(({ id }) => id)).toEqual(['news.today', 'learn.security', 'action.send']);
      expect((await runtime.getStarterHints('funded')).items.map(({ id }) => id))
        .toEqual(['news.today', 'learn.security', 'action.swap', 'action.send']);
      expect(poolRequestCount).toBe(3);
      expect(capabilitiesRequestCount).toBe(2);

      now = 15 * 60_000;
      await expect(runtime.getSupportHandoffStatus()).resolves.toBeNull();
      expect(capabilitiesRequestCount).toBe(3);

      now = 20 * 60_000;
      await expect(runtime.getStarterHints('funded')).rejects.toThrow();
      expect(poolRequestCount).toBe(4);
      await expect(runtime.getSupportHandoffStatus()).resolves.toBeNull();
      expect(capabilitiesRequestCount).toBe(4);
    } finally {
      randomSpy.mockRestore();
      await runtime.destroy();
    }
  });

  it('reads the account actions of starter hints from a context passed with the call', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const pool = {
      protocolVersion: 4,
      catalogVersion: 'agent-starter-hints-v2',
      items: [
        { id: 'news.today', group: 'market' },
        { id: 'receive.tokens', group: 'action', requiredActions: ['receive'] },
      ],
    };
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: jest.fn(() => Promise.resolve(jsonResponse(pool))) as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });

    try {
      // No chat has published a context yet
      expect((await runtime.getStarterHints('funded', receiveHost('ton'))).items.map(({ id }) => id))
        .toEqual(['news.today', 'receive.tokens']);
      expect((await runtime.getStarterHints('funded')).items.map(({ id }) => id)).toEqual(['news.today']);
      const invalidHost = { ...receiveHost('ton'), accounts: undefined } as unknown as ReturnType<typeof receiveHost>;
      expect((await runtime.getStarterHints('funded', invalidHost)).items.map(({ id }) => id))
        .toEqual(['news.today']);

      // A chat has published a context, and the host then reports that it has none
      await runtime.updateHostContext(receiveHost('ton'));
      // eslint-disable-next-line no-null/no-null
      expect((await runtime.getStarterHints(null, null)).items.map(({ id }) => id)).toEqual(['news.today']);
      expect((await runtime.getStarterHints()).items.map(({ id }) => id)).toEqual(['news.today', 'receive.tokens']);
    } finally {
      await runtime.destroy();
    }
  });

  it('keeps generic hints when wallet capabilities are unavailable', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        return Promise.resolve(starterHintsResponse([
          { id: 'learn.security' },
          { id: 'agent.capabilities', requiredCapabilities: ['wallet_read'] },
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    await expect(runtime.getHints('en')).resolves.toMatchObject({
      items: [{ id: 'learn.security' }],
    });
    await runtime.destroy();
  });

  it('keeps wallet-read hints when the server offers the pinned wallet filter catalog', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        return Promise.resolve(starterHintsResponse([
          { id: 'agent.capabilities', requiredCapabilities: ['wallet_read'] },
        ]));
      }
      if (url.endsWith('/capabilities')) {
        return Promise.resolve(featureCapabilitiesResponse('available'));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));

    await expect(runtime.getHints('en')).resolves.toMatchObject({
      items: [{ id: 'agent.capabilities', requiredCapabilities: ['wallet_read'] }],
    });
    await runtime.destroy();
  });

  it.each([
    ['disabled wallet-query feature', 'disabled', undefined],
    ['mismatched wallet-query catalog digest', 'available', '0'.repeat(64)],
  ] as const)('removes wallet-read hints for a %s', async (_name, walletQuery, digest) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        return Promise.resolve(starterHintsResponse([
          { id: 'agent.capabilities', requiredCapabilities: ['wallet_read'] },
          { id: 'learn.security' },
        ]));
      }
      if (url.endsWith('/capabilities')) {
        return Promise.resolve(featureCapabilitiesResponse(walletQuery, digest));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));

    await expect(runtime.getHints()).resolves.toMatchObject({
      items: [{ id: 'learn.security' }],
    });
    await runtime.destroy();
  });

  it('removes receive hints when the latest wallet context does not advertise receive', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        return Promise.resolve(starterHintsResponse([
          { id: 'receive.tokens', requiredCapabilities: ['receive_action'] },
          { id: 'learn.security' },
        ]));
      }
      if (url.endsWith('/capabilities')) {
        return Promise.resolve(featureCapabilitiesResponse('disabled'));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext({ ...receiveHost('ton'), activeAccountId: undefined });

    await expect(runtime.getHints()).resolves.toMatchObject({
      items: [{ id: 'learn.security' }],
    });
    await runtime.destroy();
  });

  it('treats combined hint capability requirements as all-of', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        return Promise.resolve(starterHintsResponse([
          { id: 'receive.tokens', requiredCapabilities: ['receive_action'] },
          { id: 'learn.swap', requiredCapabilities: ['wallet_read', 'receive_action'] },
        ]));
      }
      if (url.endsWith('/capabilities')) {
        return Promise.resolve(featureCapabilitiesResponse('disabled'));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));

    await expect(runtime.getHints()).resolves.toMatchObject({
      items: [{ id: 'receive.tokens', requiredCapabilities: ['receive_action'] }],
    });
    await runtime.destroy();
  });

  it('preserves catalog, order, and requirement metadata while filtering hints', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const responseItems = [
      { id: 'learn.security' },
      { id: 'agent.capabilities', requiredCapabilities: ['wallet_read'] },
      { id: 'receive.tokens', requiredCapabilities: ['receive_action'] },
      { id: 'learn.swap' },
    ];
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        return Promise.resolve(starterHintsResponse(responseItems));
      }
      if (url.endsWith('/capabilities')) {
        return Promise.resolve(featureCapabilitiesResponse('disabled'));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));

    await expect(runtime.getHints()).resolves.toEqual({
      protocolVersion: 4,
      catalogVersion: 'agent-starter-hints-v1',
      items: [
        { id: 'learn.security' },
        { id: 'receive.tokens', requiredCapabilities: ['receive_action'] },
        { id: 'learn.swap' },
      ],
    });
    await runtime.destroy();
  });

  it('filters delayed hints against the latest wallet context', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let resolveHints!: (response: Response) => void;
    let markHintsRequested!: () => void;
    const hintsRequested = new Promise<void>((resolve) => {
      markHintsRequested = resolve;
    });
    const hintsResponse = new Promise<Response>((resolve) => {
      resolveHints = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        markHintsRequested();
        return hintsResponse;
      }
      if (url.endsWith('/capabilities')) {
        return Promise.resolve(featureCapabilitiesResponse('disabled'));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext({ ...receiveHost('ton'), activeAccountId: undefined });

    const hints = runtime.getHints();
    await hintsRequested;
    await runtime.updateHostContext(receiveHost('ton'));
    resolveHints(starterHintsResponse([
      { id: 'receive.tokens', requiredCapabilities: ['receive_action'] },
    ]));

    await expect(hints).resolves.toMatchObject({
      items: [{ id: 'receive.tokens', requiredCapabilities: ['receive_action'] }],
    });
    await runtime.destroy();
  });

  it('uses Android feature capabilities while filtering delayed hints', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let resolveHints!: (response: Response) => void;
    let markHintsRequested!: () => void;
    const hintsRequested = new Promise<void>((resolve) => {
      markHintsRequested = resolve;
    });
    const hintsResponse = new Promise<Response>((resolve) => {
      resolveHints = resolve;
    });
    let featureCapabilityRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        markHintsRequested();
        return hintsResponse;
      }
      if (url.endsWith('/capabilities')) {
        featureCapabilityRequests += 1;
        return Promise.resolve(featureCapabilitiesResponse('available'));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext({
      ...receiveHost('ton'),
      platform: 'android', uiCapabilities: hostUiCapabilities('android'),
      client: 'native',
    });

    const hints = runtime.getHints();
    await hintsRequested;
    expect(featureCapabilityRequests).toBe(1);
    await runtime.updateHostContext(receiveHost('ton'));
    resolveHints(starterHintsResponse([
      { id: 'agent.capabilities', requiredCapabilities: ['wallet_read'] },
    ]));

    await expect(hints).resolves.toMatchObject({
      items: [{ id: 'agent.capabilities', requiredCapabilities: ['wallet_read'] }],
    });
    expect(featureCapabilityRequests).toBe(1);
    await runtime.destroy();
  });

  it('shares one feature-capability request across concurrent hint filtering', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let featureCapabilityRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) {
        return Promise.resolve(starterHintsResponse([{ id: 'learn.security' }]));
      }
      if (url.endsWith('/capabilities')) {
        featureCapabilityRequests += 1;
        return Promise.resolve(featureCapabilitiesResponse('disabled'));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));

    await expect(Promise.all([
      runtime.getHints('en'),
      runtime.getHints('ru'),
    ])).resolves.toEqual([
      expect.objectContaining({ items: [{ id: 'learn.security' }] }),
      expect.objectContaining({ items: [{ id: 'learn.security' }] }),
    ]);
    expect(featureCapabilityRequests).toBe(1);
    await runtime.destroy();
  });

  it('runs the feature-capability preflight before a direct Classic V2 run', async () => {
    const walletSession = new AgentV2WalletSession();
    const requestedUrls: string[] = [];
    let runRequest: Record<string, unknown> | undefined;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      requestedUrls.push(url);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: DEVICE_ID,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      if (url.endsWith('/runs')) {
        runRequest = JSON.parse(init?.body as string);
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          textDelta('Answer'),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
      walletSession,
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 0,
      input: { kind: 'append', text: 'Search current news' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(requestedUrls.findIndex((url) => url.endsWith('/capabilities')))
      .toBeLessThan(requestedUrls.findIndex((url) => url.endsWith('/runs')));
    expect(runRequest).toHaveProperty('context.permissions', { agentConsentAccepted: true });
    expect(runRequest).toMatchObject({
      capabilities: {
        protocolVersion: 4,
        features: ['followups', 'sendRecipientWithoutAsset'],
      },
    });
  });

  it('removes a recovery phrase from a run request before it leaves the device', async () => {
    // The BIP39 test vector for entropy c0ba5a8e914111210f2bd131f3d5e08d, a public value that guards no funds
    const phrase = 'scheme spot photo card baby mountain device kick cradle pact join borrow';
    const runRequests: string[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: DEVICE_ID,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        runRequests.push(init?.body as string);
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          textDelta('Never share these words'),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: `My words: ${phrase}. Is my wallet safe?` },
      entryPoint: { kind: 'agentTab' },
    })).resolves.toMatchObject({ state: 'completed' });
    // The stream answers with the first run's ids, so only the edit's request is checked
    await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 2,
      input: { kind: 'edit', targetUserMessageId: MESSAGE_ID, text: phrase.toUpperCase() },
    });

    expect(runRequests.map((body) => JSON.parse(body).input)).toEqual([
      {
        kind: 'append',
        message: { id: MESSAGE_ID, text: 'My words: [secret words removed and not sent]. Is my wallet safe?' },
      },
      {
        kind: 'edit',
        targetUserMessageId: MESSAGE_ID,
        message: { id: expect.any(String), text: '[secret words removed and not sent]' },
      },
    ]);
    for (const body of runRequests) expect(body.toLowerCase()).not.toContain('cradle pact');
    await runtime.destroy();
  });

  it('serializes a follow-up reference as the only run origin', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let runRequest: Record<string, unknown> | undefined;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        runRequest = JSON.parse(init?.body as string);
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          messageEnd(3),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Continue' },
      followupOf: {
        messageId: MESSAGE_ID_2,
        followupId: 'followup-1',
      },
    });

    expect(runRequest).toMatchObject({
      followupOf: {
        messageId: MESSAGE_ID_2,
        followupId: 'followup-1',
      },
      input: {
        kind: 'append',
        message: { id: MESSAGE_ID, text: 'Continue' },
      },
    });
    expect(runRequest).not.toHaveProperty('entryPoint');
  });

  it.each(['valid', 'delayed-text', 'unknown', 'duplicate', 'offset', 'after-end'] as const)(
    'handles inline table stream references: %s', async (mode) => {
      const table = { id: 't1', content: { kind: 'display', headers: ['Name', 'Network', 'Address'], notes: [],
        rows: [['Contact', 'ton', 'abcd…1234']] } };
      const reference = { tableId: mode === 'unknown' ? 't9' : 't1', textOffset: mode === 'offset' ? 1000 : 4 };
      const updates: AgentV2ClientUpdate[] = [];
      const events = [runStart(), event({ type: 'message_start', sequence: 2,
        messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown' }),
      event({ type: 'table_data', sequence: 3, messageId: MESSAGE_ID, table }),
      ...(mode === 'delayed-text' ? [event({ type: 'table_reference', sequence: 4,
        messageId: MESSAGE_ID, reference })] : []),
      event({ type: 'text_delta', sequence: 4, messageId: MESSAGE_ID, delta: '🪙\n\n' }),
      ...(mode === 'after-end' ? [event({ type: 'message_content_end', sequence: 5, messageId: MESSAGE_ID })] : []),
      ...(mode !== 'delayed-text' ? [event({ type: 'table_reference', sequence: mode === 'after-end' ? 6 : 5,
        messageId: MESSAGE_ID, reference })] : []),
      ...(mode === 'duplicate'
        ? [event({ type: 'table_reference', sequence: 6, messageId: MESSAGE_ID, reference })] : []),
      event({ type: 'text_delta', sequence: 7, messageId: MESSAGE_ID, delta: 'After' }), messageEnd(8)];
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        if (url.endsWith('/device-token')) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4,
            deviceId: JSON.parse(init?.body as string).deviceId, deviceToken: `adt_v2.${'a'.repeat(43)}`,
            expiresAt: DEVICE_TOKEN_EXPIRES_AT }));
        }
        if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
        if (url.endsWith('/runs')) {
          return Promise.resolve(ndjsonResponse(events.map((item, index) => ({ ...item, sequence: index + 1 }))));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      }) as unknown as typeof fetch;
      const ids = [CLIENT_RUN_ID, MESSAGE_ID];
      const runtime = new AgentV2Runtime({ storage: createMemoryStorage(), baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock, onUpdate: (update) => updates.push(update), randomUuid: () => ids.shift() ?? DEVICE_ID });
      await runtime.acceptConsent();
      const result = await runtime.startRun({ threadId: THREAD_ID, expectedThreadRevision: 0,
        input: { kind: 'append', text: 'Show contacts' } });
      if (mode === 'valid' || mode === 'delayed-text') {
        expect(result.state).toBe('completed');
        expect(updates.filter(({ kind }) => kind === 'answerTablesChanged')).toEqual([
          expect.objectContaining({ tables: [table], tableReferences: [] }),
          expect.objectContaining({ tables: [table], tableReferences: [reference] }),
        ]);
        expect(updates.findIndex((update) => update.kind === 'answerTablesChanged'
          && update.tableReferences.length === 1)).toBeLessThan(
          updates.findIndex((update) => update.kind === 'textDelta' && update.delta === 'After'),
        );
      } else {
        expect(updates).toContainEqual(expect.objectContaining({ kind: 'runFailed', code: 'invalid_event' }));
      }
      await runtime.destroy();
    },
  );

  it('publishes the answer links it can place and completes the answer without the others', async () => {
    const link = { textOffset: 4, textLength: 4, url: 'https://help.mywallet.io/backup' };
    const updates: AgentV2ClientUpdate[] = [];
    const events = [runStart(), event({ type: 'message_start', sequence: 2,
      messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown' }),
    event({ type: 'text_link', sequence: 3, messageId: MESSAGE_ID, link }),
    event({ type: 'text_link', sequence: 4, messageId: MESSAGE_ID, link: { ...link, textOffset: 6 } }),
    event({ type: 'text_link', sequence: 5, messageId: MESSAGE_ID,
      link: { ...link, textOffset: 9, url: 'http://help.mywallet.io' } }),
    event({ type: 'text_delta', sequence: 6, messageId: MESSAGE_ID, delta: 'See Help or Docs' }),
    event({ type: 'message_content_end', sequence: 7, messageId: MESSAGE_ID }), messageEnd(8)];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({ protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId, deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse(events.map((item, index) => ({ ...item, sequence: index + 1 }))));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({ storage: createMemoryStorage(), baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock, onUpdate: (update) => updates.push(update), randomUuid: () => ids.shift() ?? DEVICE_ID });
    await runtime.acceptConsent();
    const result = await runtime.startRun({ threadId: THREAD_ID, expectedThreadRevision: 0,
      input: { kind: 'append', text: 'Where is the backup guide?' } });

    expect(result.state).toBe('completed');
    expect(updates.filter(({ kind }) => kind === 'answerLinkAdded'))
      .toEqual([expect.objectContaining({ messageId: MESSAGE_ID, link })]);
    expect(updates.findIndex(({ kind }) => kind === 'answerLinkAdded'))
      .toBeLessThan(updates.findIndex(({ kind }) => kind === 'textDelta'));
    await runtime.destroy();
  });

  it('publishes an operational notice atomically without text deltas', async () => {
    const content: AgentSemanticContentV1 = { kind: 'notice', schemaVersion: 1, code: 'content_over_budget' };
    const updates: AgentV2ClientUpdate[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          event({
            type: 'message_start',
            sequence: 2,
            messageId: MESSAGE_ID,
            role: 'assistant',
            contentKind: 'semantic',
          }),
          event({
            type: 'semantic_content',
            sequence: 3,
            messageId: MESSAGE_ID,
            content,
          }),
          messageEnd(4),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 0,
      input: { kind: 'append', text: 'Show my transactions' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(updates.filter(({ kind }) => kind === 'semanticContentAvailable')).toEqual([
      expect.objectContaining({
        kind: 'semanticContentAvailable',
        messageId: MESSAGE_ID,
        content,
      }),
    ]);
    expect(updates.filter(({ kind }) => kind === 'textDelta')).toEqual([]);
  });

  it('publishes semantic failure content but drops actions when the tool is unavailable', async () => {
    const content: AgentSemanticContentV1 = {
      kind: 'notice',
      schemaVersion: 1,
      code: 'agent_unavailable',
    };
    const updates: AgentV2ClientUpdate[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          event({
            type: 'message_start',
            sequence: 2,
            messageId: MESSAGE_ID,
            role: 'assistant',
            contentKind: 'semantic',
          }),
          event({
            type: 'semantic_content',
            sequence: 3,
            messageId: MESSAGE_ID,
            content,
          }),
          actionEvent(4),
          threadEvent(5),
          event({
            type: 'message_end',
            sequence: 6,
            messageId: MESSAGE_ID,
            finishReason: 'tool_unavailable',
          }),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      toolExecutor: {
        execute: jest.fn(),
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Отправь 10 USDT маме' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(updates.filter(({ kind }) => kind === 'semanticContentAvailable')).toEqual([
      expect.objectContaining({
        kind: 'semanticContentAvailable',
        messageId: MESSAGE_ID,
        content,
      }),
    ]);
    expect(updates.some(({ kind }) => kind === 'actionAvailable')).toBe(false);
    expect(updates.filter(({ kind }) => kind === 'messageCompleted')).toEqual([
      expect.objectContaining({ finishReason: 'tool_unavailable' }),
    ]);
  });

  it('drops a pending action after an error and ignores trailing completion events', async () => {
    const updates: AgentV2ClientUpdate[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          actionEvent(3),
          event({
            type: 'error',
            sequence: 4,
            messageId: MESSAGE_ID,
            code: 'provider_unavailable',
            retryable: true,
          }),
          threadEvent(5),
          messageEnd(6),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      toolExecutor: {
        execute: jest.fn(),
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Receive' },
    })).resolves.toMatchObject({ state: 'failed' });

    expect(updates.some(({ kind }) => kind === 'actionAvailable')).toBe(false);
    expect(updates.some(({ kind }) => kind === 'messageCompleted')).toBe(false);
    expect(runtime.resolveAction(MESSAGE_ID, TOOL_CALL_ID)).toEqual({ kind: 'inactive' });
  });

  it('resolves a live Bitcoin Swap action against the current wallet without executing a tool', async () => {
    const walletSession = new AgentV2WalletSession();
    walletSession.update(stakeHost());
    const snapshot = walletSession.snapshot();
    const swapAction = {
      ...liveSwapAction(),
      url: 'https://my.tt/swap?in=ton%3Anative&out=bitcoin%3Anative&amount=10',
      destinationAsset: { tokenId: 'bitcoin:native', chain: 'bitcoin', symbol: 'BTC', decimals: 8 },
      contextBinding: {
        sessionId: snapshot.sessionId,
        revision: snapshot.revision,
        activeAccountRef: snapshot.accountRefs.get('view-account')!,
      },
    };
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          event({ type: 'action', sequence: 3, messageId: MESSAGE_ID, action: swapAction }),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const execute = jest.fn();
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift()!,
      walletSession,
      toolExecutor: {
        execute,
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();
    await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Swap 10 TON to BTC' },
    });

    expect(execute).not.toHaveBeenCalled();
    expect(runtime.resolveAction(MESSAGE_ID, swapAction.id)).toEqual({
      kind: 'openSwap',
      url: 'https://my.tt/swap?in=ton%3Anative&out=bitcoin%3Anative&amount=10',
      tokenInId: 'ton:native',
      tokenOutId: 'bitcoin:native',
      amount: '10',
      amountSide: 'source',
    });
  });

  it('revalidates a hydrated Bitcoin Swap action against the current wallet', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const persistedAction = {
      ...persistedSwapAction(),
      url: `https://my.tt/swap?in=${TON_USDT_PARAM}&out=bitcoin%3Anative&amount=10`,
      destinationAsset: { tokenId: 'bitcoin:native', chain: 'bitcoin', symbol: 'BTC', decimals: 8 },
      amount: { value: '10', valueType: 'decimal' as const, side: 'source' as const },
    };
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary(),
          messages: [{
            id: MESSAGE_ID,
            threadId: THREAD_ID,
            role: 'assistant',
            status: 'complete',
            content: { kind: 'markdown', text: 'Open Swap' },
            createdAt: '2026-08-18T12:00:00.000Z',
            actions: [persistedAction],
          }],
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      toolExecutor: {
        execute: jest.fn(),
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(stakeHost());
    await runtime.getMessages(THREAD_ID);

    expect(runtime.resolveAction(MESSAGE_ID, persistedAction.id)).toEqual({
      kind: 'openSwap',
      url: `https://my.tt/swap?in=${TON_USDT_PARAM}&out=bitcoin%3Anative&amount=10`,
      tokenInId: TON_USDT_TOKEN_ID,
      tokenOutId: 'bitcoin:native',
      amount: '10',
      amountSide: 'source',
    });
    await runtime.updateHostContext({ ...stakeHost(), isTestnet: true });
    expect(runtime.resolveAction(MESSAGE_ID, persistedAction.id)).toEqual({ kind: 'inactive' });
  });

  it('gives operator photos by their full address on the agent origin and drops malformed ones', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const relativeUrl = '/api/v2/support/operators/operator-id/avatar?v=hash';
    const absoluteUrl = 'https://cdn.test/operators/operator-id.png';
    const operatorMessage = (id: string, avatarUrl: string) => ({
      id,
      threadId: THREAD_ID,
      role: 'operator',
      status: 'complete',
      text: 'Hello',
      createdAt: '2026-08-18T12:00:00.000Z',
      author: { operatorId: 'operator-id', name: 'Alice', avatarUrl },
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary(),
          messages: [
            {
              id: MESSAGE_ID,
              threadId: THREAD_ID,
              role: 'event',
              status: 'complete',
              code: 'operator_joined',
              createdAt: '2026-08-18T12:00:00.000Z',
              author: { operatorId: 'operator-id', name: 'Alice', avatarUrl: relativeUrl },
            },
            operatorMessage(MESSAGE_ID_2, absoluteUrl),
            operatorMessage(MESSAGE_ID_3, 'http://['),
            operatorMessage(TOOL_CALL_ID, 'javascript:alert(1)'),
            operatorMessage(TOOL_RESULT_ID, ' '),
          ],
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    const { messages } = await runtime.getMessages(THREAD_ID);

    expect(messages.map(({ author }) => author)).toEqual([
      { operatorId: 'operator-id', name: 'Alice', avatarUrl: `https://agent.test${relativeUrl}` },
      { operatorId: 'operator-id', name: 'Alice', avatarUrl: absoluteUrl },
      { operatorId: 'operator-id', name: 'Alice' },
      { operatorId: 'operator-id', name: 'Alice' },
      { operatorId: 'operator-id', name: 'Alice' },
    ]);
  });

  it('keeps a hydrated Send review inactive without an in-memory draft', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const persistedAction = persistedSendAction();
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary(),
          messages: [{
            id: MESSAGE_ID,
            threadId: THREAD_ID,
            role: 'assistant',
            status: 'complete',
            content: { kind: 'markdown', text: 'Review transfer' },
            createdAt: '2026-08-18T12:00:00.000Z',
            actions: [persistedAction],
          }],
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      toolExecutor: {
        execute: jest.fn(),
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();
    await runtime.getMessages(THREAD_ID);

    expect(runtime.getActionPresentation(MESSAGE_ID, persistedAction.id)).toEqual({ kind: 'inactive' });
  });

  it.each(['complete', 'cancelled'] as const)(
    'isolates a malformed action while preserving valid siblings and terminal %s',
    async (finishReason) => {
      const updates: AgentV2ClientUpdate[] = [];
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        onUpdate: (update) => updates.push(update),
        fetch: jest.fn((input: string | URL | Request) => {
          if (getRequestUrl(input).includes('/hints')) return Promise.resolve(disabledHintsResponse());
          return Promise.resolve(ndjsonResponse([
            runStart(),
            event({ type: 'message_start', sequence: 2, messageId: MESSAGE_ID,
              role: 'assistant', contentKind: 'markdown' }),
            textDelta('Valid answer', 3),
            actionEvent(4),
            event({ type: 'action', sequence: 5, messageId: MESSAGE_ID, action: { kind: 'receive' } }),
            event({ type: 'message_end', sequence: 6, messageId: MESSAGE_ID, finishReason }),
          ]));
        }) as unknown as typeof fetch,
        randomUuid: () => CLIENT_RUN_ID,
      });
      await runtime.acceptConsent();
      const result = await runtime.startRun({ threadId: THREAD_ID, expectedThreadRevision: 1,
        input: { kind: 'append', text: 'Show receive' } });
      expect(result.state).toBe(finishReason === 'cancelled' ? 'cancelled' : 'failed');
      expect(updates.filter(({ kind }) => kind === 'actionAvailable'))
        .toHaveLength(finishReason === 'complete' ? 1 : 0);
      expect(updates.some(({ kind }) => kind === 'runCancelled')).toBe(finishReason === 'cancelled');
      if (finishReason === 'complete') {
        expect(updates).toContainEqual(expect.objectContaining({ kind: 'runFailed',
          code: 'invalid_event', retryable: false }));
      }
      expect(updates).toContainEqual(expect.objectContaining({ kind: 'messageCompleted',
        finishReason: finishReason === 'complete' ? 'error' : finishReason }));
    },
  );

  it.each(terminalStructuredOutputFixture.cases)(
    'executes the backend terminal fixture $id through the runtime state machine',
    async (fixtureCase) => {
      const updates: AgentV2ClientUpdate[] = [];
      const streamEvents = (fixtureCase.events as TerminalFixtureEvent[]).map((fixtureEvent) => {
        switch (fixtureEvent.type) {
          case 'run_start':
            return runStart();
          case 'message_start':
            return event({
              type: 'message_start',
              sequence: fixtureEvent.sequence,
              messageId: MESSAGE_ID,
              role: 'assistant',
              contentKind: fixtureCase.events.some(({ type }) => type === 'semantic_content')
                ? 'semantic'
                : 'markdown',
            });
          case 'text_delta':
            return textDelta(fixtureEvent.delta, fixtureEvent.sequence);
          case 'action':
            return actionEvent(fixtureEvent.sequence);
          case 'semantic_content':
            return event({
              type: 'semantic_content',
              sequence: fixtureEvent.sequence,
              messageId: MESSAGE_ID,
              content: {
                kind: 'notice',
                schemaVersion: 1,
                code: 'agent_unavailable',
              },
            });
          case 'thread':
            return threadEvent(fixtureEvent.sequence);
          case 'message_end':
            return event({
              type: 'message_end',
              sequence: fixtureEvent.sequence,
              messageId: MESSAGE_ID,
              finishReason: fixtureEvent.finishReason,
            });
          case 'error':
            return event({
              type: 'error',
              sequence: fixtureEvent.sequence,
              messageId: MESSAGE_ID,
              code: 'provider_unavailable',
              retryable: true,
            });
          default:
            return assertFixtureEvent(fixtureEvent);
        }
      });
      const fetchMock = jest.fn((input: string | URL | Request) => {
        const url = getRequestUrl(input);
        if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
        if (url.endsWith('/runs')) return Promise.resolve(ndjsonResponse(streamEvents));
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      }) as unknown as typeof fetch;
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const ids = [CLIENT_RUN_ID, MESSAGE_ID];
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock,
        onUpdate: (update) => updates.push(update),
        randomUuid: () => ids.shift() ?? DEVICE_ID,
        toolExecutor: {
          execute: jest.fn(),
          discard: jest.fn(),
        },
      });
      await runtime.acceptConsent();

      const result = await runtime.startRun({
        threadId: THREAD_ID,
        expectedThreadRevision: 1,
        input: { kind: 'append', text: fixtureCase.id },
      });

      expect(result.state).toBe(fixtureCase.terminalOutcome === 'complete'
        ? 'completed'
        : fixtureCase.terminalOutcome === 'error'
          ? 'failed'
          : fixtureCase.terminalOutcome);
      expect(updates.filter(({ kind }) => kind === 'actionAvailable')).toHaveLength(
        fixtureCase.expectedHydration.actionIds.length,
      );
      expect(updates.filter(({ kind }) => kind === 'semanticContentAvailable')).toHaveLength(
        fixtureCase.expectedHydration.semanticContentCount,
      );
      expect(updates.filter(({ kind }) => kind === 'messageCompleted')).toHaveLength(
        fixtureCase.terminalOutcome === 'error' ? 0 : 1,
      );
    },
  );

  it('drops semantic content when text arrives after the structured bundle starts', async () => {
    const content: AgentSemanticContentV1 = {
      kind: 'notice',
      schemaVersion: 1,
      code: 'agent_unavailable',
    };
    const updates: AgentV2ClientUpdate[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          event({
            type: 'message_start',
            sequence: 2,
            messageId: MESSAGE_ID,
            role: 'assistant',
            contentKind: 'semantic',
          }),
          event({
            type: 'semantic_content',
            sequence: 3,
            messageId: MESSAGE_ID,
            content,
          }),
          textDelta('Late content', 4),
          threadEvent(5),
          messageEnd(6),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Show results' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(updates.filter(({ kind }) => kind === 'semanticContentAvailable')).toEqual([]);
    expect(updates.filter(({ kind }) => kind === 'textDelta')).toEqual([
      expect.objectContaining({
        kind: 'textDelta',
        messageId: MESSAGE_ID,
        delta: 'Late content',
      }),
    ]);
  });

  it('publishes a staged action only after a successful message end', async () => {
    const updates: AgentV2ClientUpdate[] = [];
    let markThreadChanged!: () => void;
    const threadChanged = new Promise<void>((resolve) => {
      markThreadChanged = resolve;
    });
    const stream = openNdjsonResponse([
      runStart(),
      messageStart(),
      actionEvent(3),
      threadEvent(4),
    ]);
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) return Promise.resolve(stream.response);
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'threadChanged') markThreadChanged();
      },
      randomUuid: () => ids.shift()!,
      toolExecutor: {
        execute: jest.fn(),
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();

    const run = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Receive' },
    });
    await threadChanged;

    expect(updates.some(({ kind }) => kind === 'actionAvailable')).toBe(false);

    stream.finish([messageEnd(5)]);
    await expect(run).resolves.toMatchObject({ state: 'completed' });

    const actionUpdateIndex = updates.findIndex(({ kind }) => kind === 'actionAvailable');
    const completionUpdateIndex = updates.findIndex(({ kind }) => kind === 'messageCompleted');
    expect(actionUpdateIndex).toBeGreaterThan(-1);
    expect(completionUpdateIndex).toBeGreaterThan(actionUpdateIndex);
  });

  it('reconnects with the same client run and emits only safe updates', async () => {
    const storage = createMemoryStorage();
    const updates: unknown[] = [];
    const timings: ClientTimingEvent[] = [];
    const runRequests: Record<string, unknown>[] = [];
    const runHeaders: Headers[] = [];
    let runFetch = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: DEVICE_ID,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        runRequests.push(JSON.parse(init?.body as string));
        runHeaders.push(new Headers(init?.headers));
        runFetch += 1;
        return Promise.resolve(ndjsonResponse(runFetch === 1 ? [
          runStart(),
          messageStart(),
          textDelta('Hello '),
        ] : [
          textDelta('again', 4),
          threadEvent(5),
          messageEnd(6),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      telemetrySink: (batch) => timings.push(...batch),
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
      now: () => Date.parse('2026-07-16T00:00:00.000Z'),
      wait: async () => {},
    });
    await runtime.acceptConsent();

    const result = await runtime.startRun({
      expectedThreadRevision: 0,
      input: { kind: 'append', text: 'Hello' },
      entryPoint: {
        kind: 'emptyState',
        surface: 'agentTab',
        hintId: 'learn.staking',
        catalogVersion: 'agent-starter-hints-v1',
      },
    });

    expect(result).toMatchObject({
      clientRunId: CLIENT_RUN_ID,
      runId: RUN_ID,
      inputMessageId: MESSAGE_ID,
      state: 'completed',
    });
    expect(timings).toEqual(expect.arrayContaining([
      expect.objectContaining({ operation: 'client_reconnect_wait', outcome: 'success' }),
      expect.objectContaining({ operation: 'client_request', outcome: 'success' }),
      expect.objectContaining({ operation: 'client_first_text' }),
    ]));
    expect(timings.filter((event) => event.operation === 'client_first_text')).toHaveLength(1);
    const traceId = timings[0].traceId;
    expect(runHeaders.every((headers) => headers.get('x-agent-trace-id') === traceId)).toBe(true);
    expect(runHeaders.every((headers) => (
      /^[a-f0-9]{16}$/.test(headers.get('x-agent-parent-span-id') ?? '')
    ))).toBe(true);
    expect(JSON.stringify(timings)).not.toMatch(/Hello|adt_v2/);
    expect(runRequests).toHaveLength(2);
    expect(runRequests[0]).toMatchObject({
      input: { kind: 'append', message: { text: 'Hello' } },
      entryPoint: {
        kind: 'emptyState',
        surface: 'agentTab',
        hintId: 'learn.staking',
        catalogVersion: 'agent-starter-hints-v1',
      },
    });
    expect(runRequests[1]).toMatchObject({ clientRunId: CLIENT_RUN_ID, resumeAfterSequence: 3 });
    expect(updates.filter((update: any) => update.kind === 'runStarted')).toHaveLength(1);
    expect(updates).toContainEqual(expect.objectContaining({
      kind: 'runStarted', inputMessageId: MESSAGE_ID,
    }));
    expect(updates.filter((update: any) => update.kind === 'textDelta')).toHaveLength(2);
    expect(updates.filter((update: any) => update.runId)).toEqual(expect.arrayContaining([
      expect.objectContaining({ clientRunId: CLIENT_RUN_ID, threadId: THREAD_ID }),
    ]));
    expect(updates.filter((update: any) => update.runId).every((update: any) => (
      update.clientRunId === CLIENT_RUN_ID && update.threadId === THREAD_ID
    ))).toBe(true);
    expect(JSON.stringify(updates)).not.toContain('adt_v2');
  });

  it('stops reconnecting when an admitted run replay has expired', async () => {
    const updates: unknown[] = [];
    const runRequests: Record<string, unknown>[] = [];
    const wait = jest.fn(() => Promise.resolve());
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: DEVICE_ID,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        runRequests.push(JSON.parse(init?.body as string));
        return Promise.resolve(runRequests.length === 1
          ? ndjsonResponse([
            runStart(),
            messageStart(),
            textDelta('Partial response'),
          ])
          : jsonResponse({
            protocolVersion: 4,
            error: {
              code: 'run_replay_expired',
              retryable: false,
            },
          }, 409));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
      wait,
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Continue' },
    })).resolves.toMatchObject({
      clientRunId: CLIENT_RUN_ID,
      runId: RUN_ID,
      state: 'interrupted',
    });

    expect(runRequests).toHaveLength(2);
    expect(runRequests[1]).toMatchObject({
      clientRunId: CLIENT_RUN_ID,
      threadId: THREAD_ID,
      resumeAfterSequence: 3,
    });
    expect(wait).toHaveBeenCalledTimes(1);
    expect(updates.at(-1)).toMatchObject({
      kind: 'runFailed',
      clientRunId: CLIENT_RUN_ID,
      runId: RUN_ID,
      threadId: THREAD_ID,
      code: 'run_replay_expired',
      retryable: false,
    });
  });

  it('emits safe tool activity before execution and forwards the public status', async () => {
    const updates: unknown[] = [];
    let resolveExecution!: (result: AgentToolResultRequestV2) => void;
    let notifyExecutionStarted!: () => void;
    const executionStarted = new Promise<void>((resolve) => {
      notifyExecutionStarted = resolve;
    });
    const execution = new Promise<AgentToolResultRequestV2>((resolve) => {
      resolveExecution = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: DEVICE_ID,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/tool-results')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          runId: RUN_ID,
          toolCallId: TOOL_CALL_ID,
          clientToolResultId: TOOL_RESULT_ID,
          accepted: true,
          duplicate: false,
        }));
      }
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          privateToolCallEvent(2),
          toolStatusEvent(3, 'complete'),
          event({
            type: 'message_start', sequence: 4, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
          }),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const execute = jest.fn(() => {
      notifyExecutionStarted();
      return execution;
    });
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      toolExecutor: {
        execute,
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();

    const run = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Search privately' },
    });
    await executionStarted;

    expect(execute).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ messageId: MESSAGE_ID }),
    );

    expect(updates.filter((update: any) => update.kind === 'toolActivityChanged')).toEqual([{
      kind: 'toolActivityChanged',
      clientRunId: CLIENT_RUN_ID,
      runId: RUN_ID,
      threadId: THREAD_ID,
      toolCallId: TOOL_CALL_ID,
      toolName: 'wallet.data.query',
      operation: 'assets.search',
      status: 'running',
    }]);

    resolveExecution({
      protocolVersion: 4,
      runId: RUN_ID,
      threadId: THREAD_ID,
      toolCallId: TOOL_CALL_ID,
      clientToolResultId: TOOL_RESULT_ID,
      completedAt: '2026-07-16T00:00:00.000Z',
      walletContextSession: {
        sessionId: WALLET_SESSION_ID,
        revision: 1,
        accountScope: 'current',
        activeAccountRef: 'current',
        activeNetwork: 'ton',
      },
      toolName: 'wallet.data.query',
      status: 'rejected',
      error: {
        code: 'tool_unsupported',
        retryable: false,
      },
    });
    await expect(run).resolves.toMatchObject({ state: 'completed' });

    const toolActivityUpdates = updates.filter((update: any) => update.kind === 'toolActivityChanged');
    expect(toolActivityUpdates).toEqual([
      expect.objectContaining({ toolName: 'wallet.data.query', status: 'running' }),
      expect.objectContaining({ toolName: 'wallet.data.query', status: 'complete' }),
    ]);
    expect(JSON.stringify(toolActivityUpdates)).not.toContain(PRIVATE_TOOL_ARGUMENT);
    expect(JSON.stringify(toolActivityUpdates)).not.toContain(PRIVATE_TOOL_REASON);
    expect(JSON.stringify(toolActivityUpdates)).not.toContain(PRIVATE_TOOL_STATUS_MESSAGE);
  });

  it('keeps the tool-result protocol running when a progress update cannot be delivered', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const toolResultRequests: AgentToolResultRequestV2[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/tool-results')) {
        const request = JSON.parse(init?.body as string) as AgentToolResultRequestV2;
        toolResultRequests.push(request);
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          runId: RUN_ID,
          toolCallId: TOOL_CALL_ID,
          clientToolResultId: request.clientToolResultId,
          accepted: true,
          duplicate: false,
        }));
      }
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          toolCallEvent(2),
          toolStatusEvent(3, 'complete'),
          event({
            type: 'message_start', sequence: 4, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
          }),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const execute = jest.fn((
      call: AgentToolCall,
      context: AgentV2ToolExecutionContext,
    ): Promise<AgentToolResultRequestV2> => Promise.resolve({
      protocolVersion: 4,
      runId: context.runId,
      threadId: context.threadId,
      toolCallId: call.id,
      clientToolResultId: TOOL_RESULT_ID,
      completedAt: '2026-07-16T00:00:00.000Z',
      ...(call.name === 'wallet.directory.query'
        ? { directorySession: call.directorySession, toolName: call.name }
        : { walletContextSession: call.walletContextSession, toolName: call.name }),
      status: 'rejected',
      error: { code: 'tool_unsupported', retryable: false },
    }));
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate(update) {
        if (update.kind === 'toolActivityChanged') throw new Error('update channel is unavailable');
      },
      randomUuid: () => ids.shift()!,
      toolExecutor: { execute, discard: jest.fn() },
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Search for TON' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(execute).toHaveBeenCalledTimes(1);
    expect(toolResultRequests).toHaveLength(1);
  });

  it('rejects a tool it does not know as unsupported and completes the run', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const toolResultRequests: AgentToolResultRequestV2[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/tool-results')) {
        const request = JSON.parse(init?.body as string) as AgentToolResultRequestV2;
        toolResultRequests.push(request);
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          runId: RUN_ID,
          toolCallId: TOOL_CALL_ID,
          clientToolResultId: request.clientToolResultId,
          accepted: true,
          duplicate: false,
        }));
      }
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          event({
            type: 'tool_call',
            sequence: 2,
            toolCall: {
              id: TOOL_CALL_ID,
              name: 'wallet.future.query',
              scopes: ['wallet.future.read'],
              timeoutMs: 1_000,
              futureSession: { sessionId: WALLET_SESSION_ID },
              arguments: {},
            },
          }),
          toolStatusEvent(3, 'rejected'),
          event({
            type: 'message_start', sequence: 4, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
          }),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const execute = jest.fn();
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, SNAPSHOT_INSTANCE_ID, TOOL_RESULT_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift()!,
      toolExecutor: { execute, discard: jest.fn() },
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Search for TON' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(execute).not.toHaveBeenCalled();
    expect(toolResultRequests).toEqual([{
      protocolVersion: 4,
      runId: RUN_ID,
      threadId: THREAD_ID,
      toolCallId: TOOL_CALL_ID,
      clientToolResultId: TOOL_RESULT_ID,
      toolName: 'wallet.future.query',
      status: 'rejected',
      completedAt: expect.any(String),
      error: { code: 'tool_unsupported', retryable: false },
    }]);
  });

  it.each<{ title: 'admits' | 'rejects'; source: string; command: AgentV2RunCommandInput }>([
    {
      title: 'rejects',
      source: 'a different user message',
      command: { input: { kind: 'append', text: 'Show all wallets' } },
    },
    {
      title: 'rejects',
      source: 'a regenerated request without its question',
      command: { input: { kind: 'regenerate', targetAssistantMessageId: MESSAGE_ID_3 } },
    },
    {
      title: 'rejects',
      source: 'a question other than the regenerated one',
      command: { input: { kind: 'regenerate', targetAssistantMessageId: MESSAGE_ID_3, userMessageId: MESSAGE_ID } },
    },
    {
      title: 'admits',
      source: 'the question a regenerated request answers',
      command: { input: { kind: 'regenerate', targetAssistantMessageId: MESSAGE_ID_3, userMessageId: MESSAGE_ID_2 } },
    },
  ])('$title cross-wallet intent from $source', async ({ title, command }) => {
    const isAdmitted = title === 'admits';
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let markExecutionStarted!: () => void;
    const executionStarted = new Promise<void>((resolve) => {
      markExecutionStarted = resolve;
    });
    const execute = jest.fn(() => {
      markExecutionStarted();
      return new Promise<never>(() => undefined);
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/runs')) {
        return Promise.resolve(ndjsonResponse([
          runStart(),
          event({
            type: 'tool_call',
            sequence: 2,
            toolCall: {
              id: TOOL_CALL_ID,
              name: 'wallet.data.query',
              arguments: {
                operation: 'account.inventory',
                accountSelector: { kind: 'explicitAll' },
                chains: [],
              },
              scopes: ['wallet.data.read'],
              timeoutMs: 1_000,
              walletContextSession: {
                sessionId: WALLET_SESSION_ID,
                revision: 1,
                accountScope: 'explicitAll',
                activeAccountRef: 'current',
                activeNetwork: 'ton',
              },
              intentSource: { kind: 'userMessage', messageId: MESSAGE_ID_2 },
              scopeIntent: { messageId: MESSAGE_ID_2, reason: 'explicit_all_wallet_query' },
            },
          }),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift()!,
      toolExecutor: { execute, discard: jest.fn() },
    });
    await runtime.acceptConsent();

    const run = runtime.startRun({ ...command, threadId: THREAD_ID, expectedThreadRevision: 1 });
    if (isAdmitted) {
      await Promise.race([executionStarted, run]);
      await runtime.destroy();
    }
    await expect(run).resolves.toMatchObject({ state: isAdmitted ? 'interrupted' : 'failed' });
    expect(execute).toHaveBeenCalledTimes(isAdmitted ? 1 : 0);
  });

  it('submits a timeout result when tool execution does not settle before its deadline', async () => {
    jest.useFakeTimers();
    try {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      let executionSignal: AbortSignal | undefined;
      let resultSignal: AbortSignal | null | undefined;
      let toolResultRequest: AgentToolResultRequestV2 | undefined;
      let notifyExecutionStarted!: () => void;
      const executionStarted = new Promise<void>((resolve) => {
        notifyExecutionStarted = resolve;
      });
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        if (url.endsWith('/tool-results')) {
          const request = JSON.parse(init?.body as string) as AgentToolResultRequestV2;
          toolResultRequest = request;
          resultSignal = init?.signal;
          return Promise.resolve(jsonResponse({
            protocolVersion: 4,
            runId: RUN_ID,
            toolCallId: TOOL_CALL_ID,
            clientToolResultId: request.clientToolResultId,
            accepted: true,
            duplicate: false,
          }));
        }
        if (url.endsWith('/runs')) {
          return Promise.resolve(ndjsonResponse([
            runStart(),
            toolCallEvent(2),
            toolStatusEvent(3, 'complete'),
            event({
              type: 'message_start', sequence: 4, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
            }),
            messageEnd(5),
          ]));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      }) as unknown as typeof fetch;
      const discard = jest.fn();
      const ids = [CLIENT_RUN_ID, MESSAGE_ID, SNAPSHOT_INSTANCE_ID, TOOL_RESULT_ID];
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock,
        onUpdate: jest.fn(),
        randomUuid: () => ids.shift()!,
        toolExecutor: {
          execute: jest.fn((_call, context) => {
            executionSignal = context.signal;
            notifyExecutionStarted();
            return new Promise(() => undefined);
          }),
          discard,
        },
      });
      await runtime.acceptConsent();

      const run = runtime.startRun({
        threadId: THREAD_ID,
        expectedThreadRevision: 1,
        input: { kind: 'append', text: 'Search for TON' },
      });
      await executionStarted;
      await jest.advanceTimersByTimeAsync(834);

      await expect(run).resolves.toMatchObject({ state: 'completed' });
      expect(toolResultRequest).toMatchObject({
        clientToolResultId: TOOL_RESULT_ID,
        status: 'error',
        error: { code: 'tool_timeout', retryable: true },
      });
      expect(executionSignal?.aborted).toBe(true);
      expect(resultSignal).not.toBe(executionSignal);
      expect(resultSignal?.aborted).toBe(false);
      expect(discard).toHaveBeenCalledWith(TOOL_CALL_ID);
    } finally {
      jest.useRealTimers();
    }
  });

  it('retries a tool result submission that gets no response', async () => {
    // A stored identity and a fixed clock keep the short deadline to the tool result alone
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let runFetch = 0;
    let resultFetch = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/tool-results')) {
        resultFetch += 1;
        if (resultFetch === 1) {
          return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal!.reason));
          });
        }
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          runId: RUN_ID,
          toolCallId: TOOL_CALL_ID,
          clientToolResultId: TOOL_RESULT_ID,
          accepted: true,
          duplicate: false,
        }));
      }
      if (url.endsWith('/runs')) {
        runFetch += 1;
        return Promise.resolve(ndjsonResponse(runFetch === 1 ? [runStart(), toolCallEvent(2)] : [
          toolCallEvent(2),
          event({
            type: 'message_start', sequence: 3, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
          }),
          messageEnd(4),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const execute = jest.fn((
      call: AgentToolCall,
      context: AgentV2ToolExecutionContext,
    ): Promise<AgentToolResultRequestV2> => Promise.resolve({
      protocolVersion: 4,
      runId: context.runId,
      threadId: context.threadId,
      toolCallId: call.id,
      clientToolResultId: TOOL_RESULT_ID,
      completedAt: '2026-07-16T00:00:00.000Z',
      ...(call.name === 'wallet.directory.query'
        ? { directorySession: call.directorySession, toolName: call.name }
        : { walletContextSession: call.walletContextSession, toolName: call.name }),
      status: 'rejected',
      error: { code: 'tool_unsupported', retryable: false },
    }));
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      now: () => Date.parse('2026-09-22T12:00:00.000Z'),
      randomUuid: () => ids.shift()!,
      wait: () => Promise.resolve(),
      requestTimeoutMs: 20,
      toolExecutor: { execute, discard: jest.fn() },
    });
    try {
      await runtime.acceptConsent();

      await expect(runtime.startRun({
        threadId: THREAD_ID,
        expectedThreadRevision: 1,
        input: { kind: 'append', text: 'Search for TON' },
      })).resolves.toMatchObject({ state: 'completed' });
      expect(resultFetch).toBe(2);
    } finally {
      await runtime.destroy();
    }
  });

  it('stops a run locally when its cancel gets no response', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    const stream = openNdjsonResponse([runStart(), messageStart()]);
    const unanswered = unansweredFetch();
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => (
      getRequestUrl(input).endsWith('/runs') ? Promise.resolve(stream.response) : unanswered(input, init)
    )) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'runStarted') markStarted();
      },
      now: () => Date.parse('2026-09-22T12:00:00.000Z'),
      randomUuid: () => ids.shift() ?? TOOL_RESULT_ID,
      requestTimeoutMs: 50,
    });
    try {
      await runtime.acceptConsent();
      const run = runtime.startRun({
        threadId: THREAD_ID,
        expectedThreadRevision: 1,
        input: { kind: 'append', text: 'Start response' },
      });
      await started;

      await expect(runSafeAgentV2Operation(() => runtime.cancelRun(RUN_ID)))
        .resolves.toEqual({ ok: false, error: { code: 'network_error', retryable: true } });
      stream.finish([textDelta('After the stop')]);
      await run;
      expect(updates.some((update) => update.kind === 'textDelta')).toBe(false);
    } finally {
      await runtime.destroy();
    }
  });

  it('replays a pending tool call and retries its byte-identical runtime result', async () => {
    const updates: unknown[] = [];
    const runRequests: Record<string, unknown>[] = [];
    const toolResultRequests: Record<string, unknown>[] = [];
    let runFetch = 0;
    let resultFetch = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: DEVICE_ID,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/tool-results')) {
        resultFetch += 1;
        toolResultRequests.push(JSON.parse(init?.body as string));
        if (resultFetch <= 3) return Promise.reject(new TypeError('offline'));
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          runId: RUN_ID,
          toolCallId: TOOL_CALL_ID,
          clientToolResultId: TOOL_RESULT_ID,
          accepted: true,
          duplicate: false,
        }));
      }
      if (url.endsWith('/runs')) {
        runRequests.push(JSON.parse(init?.body as string));
        runFetch += 1;
        return Promise.resolve(ndjsonResponse(runFetch === 1 ? [
          runStart(),
          toolCallEvent(2),
        ] : [
          toolCallEvent(2),
          event({
            type: 'message_start', sequence: 3, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
          }),
          messageEnd(4),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const execute = jest.fn((
      call: AgentToolCall,
      context: AgentV2ToolExecutionContext,
    ): Promise<AgentToolResultRequestV2> => {
      return Promise.resolve({
        protocolVersion: 4,
        runId: context.runId,
        threadId: context.threadId,
        toolCallId: call.id,
        clientToolResultId: TOOL_RESULT_ID,
        completedAt: '2026-07-16T00:00:00.000Z',
        ...(call.name === 'wallet.directory.query'
          ? { directorySession: call.directorySession, toolName: call.name }
          : { walletContextSession: call.walletContextSession, toolName: call.name }),
        status: 'rejected',
        error: {
          code: 'tool_unsupported',
          retryable: false,
        },
      });
    });
    const discard = jest.fn();
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      wait: () => Promise.resolve(),
      toolExecutor: { execute, discard },
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Search for TON' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(runRequests).toHaveLength(2);
    expect(runRequests[1]).toMatchObject({ resumeAfterSequence: 1 });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(updates.filter((update: any) => update.kind === 'toolActivityChanged')).toEqual([
      expect.objectContaining({ toolCallId: TOOL_CALL_ID, status: 'running' }),
    ]);
    expect(toolResultRequests).toHaveLength(4);
    expect(toolResultRequests.every((request) => (
      JSON.stringify(request) === JSON.stringify(toolResultRequests[0])
    ))).toBe(true);
    expect(discard).not.toHaveBeenCalled();
  });

  it.each(['html413', 'typedSizeError', 'errorResult413', 'conflict409', 'precondition412'] as const)(
    'recovers only explicit size refusal and preserves replacement identity through lost ACK: %s', async (failure) => {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const walletSession = new AgentV2WalletSession();
      const host: AgentV2HostContextSnapshot = { ...stakeHost(), timeZone: 'UTC', currencyRate: '1' };
      host.accounts[0].domainStates = { fungible: { state: 'fresh' } };
      host.accounts[0].holdings = [{ asset: { tokenId: 'ton:native', chain: 'ton', symbol: 'TON', decimals: 9 },
        balance: '7', valuationStatus: 'unpriced' }];
      walletSession.update(host);
      const snapshot = walletSession.snapshot();
      const call: AgentToolCall = {
        id: TOOL_CALL_ID, name: 'wallet.data.query', scopes: ['wallet.data.read'],
        timeoutMs: 1_000, maxResultBytes: 98_304,
        intentSource: { kind: 'userMessage', messageId: MESSAGE_ID }, arguments: {
          operation: 'positions.list', accountSelector: { kind: 'current' },
          chains: [], assetSelectors: [], positionKinds: ['fungible'], riskMode: 'all',
          visibilityMode: 'all', includeZero: false, sort: 'wallet_order', pageSize: 100,
        }, walletContextSession: {
          sessionId: snapshot.sessionId, revision: snapshot.revision, accountScope: 'current' as const,
          activeAccountRef: snapshot.accountRefs.get('view-account')!, activeNetwork: 'ton' as const,
        } };
      const updates: AgentV2ClientUpdate[] = [];
      const requests: AgentToolResultRequestV2[] = [];
      let runFetch = 0;
      const isSizeFailure = failure === 'html413' || failure === 'typedSizeError' || failure === 'errorResult413';
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => Promise.resolve().then(() => {
        const url = getRequestUrl(input);
        if (url.includes('/hints')) return disabledHintsResponse();
        if (url.endsWith('/capabilities')) return featureCapabilitiesResponse('available');
        if (url.endsWith('/tool-results')) {
          const result = JSON.parse(init!.body as string) as AgentToolResultRequestV2;
          requests.push(result);
          if (requests.length === 1 || failure === 'errorResult413') {
            if (failure === 'typedSizeError') {
              return jsonResponse({ protocolVersion: 4,
                error: { code: 'tool_result_too_large', retryable: false } }, 400);
            }
            if (failure === 'conflict409') {
              return jsonResponse({ protocolVersion: 4, error: { code: 'invalid_request', retryable: false } }, 409);
            }
            return { ...jsonResponse({}, isSizeFailure ? 413 : 412),
              json: () => Promise.reject(new SyntaxError('Unexpected HTML')) };
          }
          if (requests.length <= 4) throw new TypeError('offline');
          return jsonResponse({ protocolVersion: 4, runId: RUN_ID, toolCallId: TOOL_CALL_ID,
            clientToolResultId: result.clientToolResultId, accepted: true, duplicate: true });
        }
        if (url.endsWith('/runs')) {
          runFetch += 1;
          return ndjsonResponse(runFetch === 1 ? [
            runStart(),
            event({ type: 'message_start', sequence: 2, messageId: MESSAGE_ID,
              role: 'assistant', contentKind: 'markdown' }),
            event({ type: 'text_delta', sequence: 3, messageId: MESSAGE_ID, delta: 'Already visible answer.' }),
            event({ type: 'tool_call', sequence: 4, toolCall: call }),
            messageEnd(5),
          ] : [event({ type: 'tool_call', sequence: 4, toolCall: call }), messageEnd(5)]);
        }
        throw new Error(`Unexpected URL ${url}`);
      }));
      const ids = [CLIENT_RUN_ID, MESSAGE_ID, SNAPSHOT_INSTANCE_ID, CLIENT_RUN_ID_2];
      const dispatcher = new AgentV2WalletToolDispatcher({
        session: walletSession, getConsent: () => Promise.resolve(true), randomUuid: () => TOOL_RESULT_ID,
      });
      const execute = jest.fn(dispatcher.execute.bind(dispatcher));
      const discard = jest.fn();
      const runtime = new AgentV2Runtime({
        storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock,
        onUpdate: (update) => updates.push(update), walletSession,
        randomUuid: () => ids.shift()!, wait: () => Promise.resolve(), toolExecutor: { execute, discard },
      });
      try {
        await runtime.acceptConsent();
        const outcome = await runtime.startRun({ threadId: THREAD_ID, expectedThreadRevision: 1,
          input: { kind: 'append', text: 'Find TON' } });
        expect(outcome).toMatchObject({
          state: isSizeFailure && failure !== 'errorResult413' ? 'completed' : 'failed',
        });
        expect(execute).toHaveBeenCalledTimes(1);
        expect(requests[0].status).toBe('success');
        expect(requests).toHaveLength(isSizeFailure ? (failure === 'errorResult413' ? 2 : 5) : 1);
        expect(JSON.stringify(updates)).toContain('Already visible answer.');
        if (isSizeFailure) {
          expect(runFetch).toBe(failure === 'errorResult413' ? 1 : 2);
          expect(requests[1]).toMatchObject({
            toolCallId: call.id, walletContextSession: call.walletContextSession,
            status: 'error', error: { code: 'result_too_large', retryable: false },
          });
          expect(requests[1]).not.toHaveProperty('result');
          expect(requests[1].clientToolResultId).not.toBe(requests[0].clientToolResultId);
          expect(requests.slice(1).every((value) => JSON.stringify(value) === JSON.stringify(requests[1]))).toBe(true);
          expect(discard).toHaveBeenCalledWith(call.id);
        }
      } finally {
        await runtime.destroy();
      }
    },
  );

  it('discards an unacknowledged tool result after an invalid acknowledgement', async () => {
    const updates: unknown[] = [];
    const rawResultMarker = 'PRIVATE_WALLET_RESULT';
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/tool-results')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          runId: RUN_ID,
          toolCallId: TOOL_CALL_ID,
          clientToolResultId: '77777777-7777-4777-8777-777777777778',
          accepted: true,
          duplicate: false,
        }));
      }
      return Promise.resolve(ndjsonResponse([runStart(), toolCallEvent(2)]));
    }) as unknown as typeof fetch;
    const execute = jest.fn((
      call: AgentToolCall,
      context: AgentV2ToolExecutionContext,
    ): Promise<AgentToolResultRequestV2> => Promise.resolve({
      protocolVersion: 4,
      runId: context.runId,
      threadId: context.threadId,
      toolCallId: call.id,
      clientToolResultId: TOOL_RESULT_ID,
      completedAt: '2026-07-16T00:00:00.000Z',
      ...(call.name === 'wallet.directory.query'
        ? { directorySession: call.directorySession, toolName: call.name }
        : { walletContextSession: call.walletContextSession, toolName: call.name }),
      status: 'rejected',
      error: {
        code: 'tool_failed',
        retryable: false,
      },
    }));
    const discard = jest.fn();
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      wait: () => Promise.resolve(),
      toolExecutor: { execute, discard },
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Search for TON' },
    })).resolves.toMatchObject({ state: 'failed' });

    expect(discard).toHaveBeenCalledTimes(1);
    expect(discard).toHaveBeenCalledWith(TOOL_CALL_ID);
    expect(JSON.stringify(updates)).not.toContain(rawResultMarker);
  });

  it('keeps independent threads streaming while another thread completes in the background', async () => {
    const storage = createMemoryStorage();
    await storage.setItem('agentV2DeviceIdentity', JSON.stringify({
      version: 1,
      deviceId: DEVICE_ID,
      deviceToken: `adt_v2.${'a'.repeat(43)}`,
      expiresAt: DEVICE_TOKEN_EXPIRES_AT,
    }));
    const firstStream = openNdjsonResponse([
      boundEvent(RUN_ID, {
        type: 'run_start', sequence: 1, clientRunId: CLIENT_RUN_ID, threadId: THREAD_ID, threadRevision: 1,
      }),
      boundEvent(RUN_ID, {
        type: 'message_start', sequence: 2, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
      }),
      boundEvent(RUN_ID, { type: 'text_delta', sequence: 3, messageId: MESSAGE_ID, delta: 'Still running' }),
    ]);
    const updates: any[] = [];
    let markFirstText!: () => void;
    const firstTextSeen = new Promise<void>((resolve) => {
      markFirstText = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(init?.body as string);
      if (body.threadId === THREAD_ID) return Promise.resolve(firstStream.response);
      return Promise.resolve(ndjsonResponse([
        boundEvent(RUN_ID_2, {
          type: 'run_start', sequence: 1, clientRunId: CLIENT_RUN_ID_2, threadId: THREAD_ID_2, threadRevision: 1,
        }),
        boundEvent(RUN_ID_2, {
          type: 'message_start', sequence: 2, messageId: MESSAGE_ID_2, role: 'assistant', contentKind: 'markdown',
        }),
        boundEvent(RUN_ID_2, { type: 'text_delta', sequence: 3, messageId: MESSAGE_ID_2, delta: 'Done' }),
        boundEvent(RUN_ID_2, { type: 'message_end', sequence: 4, messageId: MESSAGE_ID_2, finishReason: 'complete' }),
      ]));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, CLIENT_RUN_ID_2, MESSAGE_ID_2];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'textDelta' && update.clientRunId === CLIENT_RUN_ID) markFirstText();
      },
      randomUuid: () => ids.shift()!,
    });
    await runtime.acceptConsent();

    let firstSettled = false;
    const first = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'First' },
    }).finally(() => {
      firstSettled = true;
    });
    const second = runtime.startRun({
      threadId: THREAD_ID_2,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Second' },
    });

    await firstTextSeen;
    await expect(second).resolves.toMatchObject({ clientRunId: CLIENT_RUN_ID_2, state: 'completed' });
    expect(firstSettled).toBe(false);
    firstStream.finish([
      boundEvent(RUN_ID, { type: 'message_end', sequence: 4, messageId: MESSAGE_ID, finishReason: 'complete' }),
    ]);
    await expect(first).resolves.toMatchObject({ clientRunId: CLIENT_RUN_ID, state: 'completed' });
    expect(updates.filter((update) => update.kind === 'textDelta')).toEqual(expect.arrayContaining([
      expect.objectContaining({ clientRunId: CLIENT_RUN_ID, threadId: THREAD_ID, delta: 'Still running' }),
      expect.objectContaining({ clientRunId: CLIENT_RUN_ID_2, threadId: THREAD_ID_2, delta: 'Done' }),
    ]));
  });

  it('degrades an incompatible critical host context to no-wallet and accepts recovery', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let requestBody: any;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        requestBody = JSON.parse(init?.body as string);
        return Promise.resolve(ndjsonResponse([runStart(), messageStart(), messageEnd(3)]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID];
        return () => values.shift()!;
      })(),
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));

    const incompatibleHost = {
      ...receiveHost('tron'),
      accounts: undefined,
    } as unknown as AgentV2HostContextSnapshot;
    await expect(runtime.updateHostContext(incompatibleHost)).resolves.toBe(true);
    await expect(runtime.startRun({
      expectedThreadRevision: 0,
      input: { kind: 'append', text: 'Explain staking' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(requestBody.walletContext).toEqual({ mode: 'none', reason: 'noWallet' });
    expect(requestBody).not.toHaveProperty('walletBucketHash');
    expect(requestBody.capabilities.features).toEqual([]);

    await expect(runtime.updateHostContext(receiveHost('tron'))).resolves.toBe(true);
    const internals = runtime as unknown as { walletSession: AgentV2WalletSession };
    expect(internals.walletSession.buildContext({ isAgentConsentAccepted: true }).walletContext).toMatchObject({
      mode: 'wallet',
      activeNetwork: 'tron',
    });
    await runtime.destroy();
  });

  it('keeps Receive valid across unrelated revisions and rejects relevant authority drift', async () => {
    const storage = createMemoryStorage();
    let requestBody: any;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        const body = JSON.parse(init?.body as string);
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: body.deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        requestBody = JSON.parse(init?.body as string);
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          event({
            type: 'action',
            sequence: 3,
            messageId: MESSAGE_ID,
            action: {
              id: '66666666-6666-4666-8666-666666666666',
              kind: 'receive',
              labelCode: 'open_receive',
              title: 'Review prepared action',
              effect: 'open_receive',
              contextBinding: {
                sessionId: requestBody.walletContext.sessionId,
                revision: requestBody.walletContext.revision,
                activeAccountRef: requestBody.walletContext.activeAccount.accountRef,
                activeNetwork: 'ton',
              },
              localDraftRequired: false,
              requiresConfirmation: false,
            },
          }),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: () => {},
      wait: () => Promise.resolve(),
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
        return () => values.shift()!;
      })(),
    });
    await runtime.acceptConsent();
    const host = receiveHost('ton');
    await expect(runtime.updateHostContext(host)).resolves.toBe(true);
    await expect(runtime.updateHostContext({ ...host, theme: 'dark' })).resolves.toBe(false);
    await runtime.startRun({ expectedThreadRevision: 0, input: { kind: 'append', text: 'Receive' } });

    expect(runtime.resolveAction(MESSAGE_ID, '66666666-6666-4666-8666-666666666666')).toEqual({
      kind: 'openReceive', chain: 'ton',
    });
    await expect(runtime.updateHostContext({
      ...host,
    })).resolves.toBe(false);
    expect(runtime.resolveAction(MESSAGE_ID, '66666666-6666-4666-8666-666666666666')).toEqual({
      kind: 'openReceive', chain: 'ton',
    });
    await runtime.updateHostContext(receiveHost('tron'));
    expect(runtime.resolveAction(MESSAGE_ID, '66666666-6666-4666-8666-666666666666'))
      .toEqual({ kind: 'inactive' });
  });

  it('opens Staking only from a live action bound to the current local eligibility', async () => {
    const storage = createMemoryStorage();
    let requestBody: any;
    const actionId = '69696969-6969-4969-8969-696969696969';
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        const body = JSON.parse(init?.body as string);
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: body.deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        requestBody = JSON.parse(init?.body as string);
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          event({
            type: 'action',
            sequence: 3,
            messageId: MESSAGE_ID,
            action: {
              id: actionId,
              schemaVersion: 2,
              kind: 'stake',
              labelCode: 'open_staking',
              title: 'Review prepared action',
              effect: 'open_staking',
              contextBinding: {
                sessionId: requestBody.walletContext.sessionId,
                revision: requestBody.walletContext.revision,
                activeAccountRef: requestBody.walletContext.activeAccount.accountRef,
              },
              productId: 'liquid',
              asset: { tokenId: 'ton:native', chain: 'ton', symbol: 'TON', decimals: 9 },
              amount: { kind: 'exact', value: '10' },
              localDraftRequired: false,
              requiresConfirmation: false,
            },
          }),
          threadEvent(4),
          messageEnd(5),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: () => {},
      wait: () => Promise.resolve(),
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
        return () => values.shift()!;
      })(),
    });
    await runtime.acceptConsent();
    const host = {
      ...stakeHost(), platform: 'ios' as const, uiCapabilities: hostUiCapabilities('ios'), client: 'native' as const,
    };
    await expect(runtime.updateHostContext(host)).resolves.toBe(true);
    await runtime.startRun({ expectedThreadRevision: 0, input: { kind: 'append', text: 'Stake' } });

    expect(requestBody).not.toHaveProperty('walletBucketHash');
    expect(requestBody.capabilities.supportedActions).toContain('stake');
    expect(requestBody.walletContext.activeAccount.supportedActions).toContain('stake');
    expect(runtime.resolveAction(MESSAGE_ID, actionId)).toEqual({
      kind: 'openStaking',
      productId: 'liquid',
      tokenId: 'ton:native',
      amount: { kind: 'exact', value: '10' },
    });

    const refreshedHost = {
      ...host,
    };
    await expect(runtime.updateHostContext(refreshedHost)).resolves.toBe(false);
    expect(runtime.resolveAction(MESSAGE_ID, actionId)).toEqual({
      kind: 'openStaking',
      productId: 'liquid',
      tokenId: 'ton:native',
      amount: { kind: 'exact', value: '10' },
    });

    await expect(runtime.updateHostContext({
      ...refreshedHost,
      platform: 'android', uiCapabilities: hostUiCapabilities('android'),
    })).resolves.toBe(false);
    expect(runtime.resolveAction(MESSAGE_ID, actionId)).toEqual({
      kind: 'openStaking',
      productId: 'liquid',
      tokenId: 'ton:native',
      amount: { kind: 'exact', value: '10' },
    });

    await expect(runtime.updateHostContext({
      ...refreshedHost,
      accounts: [...refreshedHost.accounts, {
        ...refreshedHost.accounts[0],
        accountId: 'secondary-account',
        addresses: { ton: 'EQ-secondary-address' },
      }],
      activeAccountId: 'secondary-account',
    })).resolves.toBe(true);
    expect(runtime.resolveAction(MESSAGE_ID, actionId)).toEqual({
      kind: 'openStaking',
      productId: 'liquid',
      tokenId: 'ton:native',
      amount: { kind: 'exact', value: '10' },
    });

    await expect(runtime.updateHostContext(refreshedHost)).resolves.toBe(true);

    await expect(runtime.updateHostContext({
      ...refreshedHost,
      accounts: [...refreshedHost.accounts, {
        ...refreshedHost.accounts[0],
        accountId: 'view-only-account',
        accountType: 'viewOnly' as const,
        isViewOnly: true,
        addresses: { ton: 'EQ-view-only-address' },
      }],
      activeAccountId: 'view-only-account',
    })).resolves.toBe(true);
    expect(runtime.resolveAction(MESSAGE_ID, actionId)).toEqual({ kind: 'inactive', reason: 'viewOnlyWallet' });

    await expect(runtime.updateHostContext(refreshedHost)).resolves.toBe(true);
    expect(runtime.resolveAction(MESSAGE_ID, actionId)).toEqual({
      kind: 'openStaking',
      productId: 'liquid',
      tokenId: 'ton:native',
      amount: { kind: 'exact', value: '10' },
    });

    const ineligibleHost = { ...refreshedHost, isStakingDisabled: true };
    await expect(runtime.updateHostContext(ineligibleHost)).resolves.toBe(false);
    expect(runtime.resolveAction(MESSAGE_ID, actionId)).toEqual({ kind: 'inactive' });

    await expect(runtime.updateHostContext(refreshedHost)).resolves.toBe(false);
    expect(runtime.resolveAction(MESSAGE_ID, actionId)).toEqual({
      kind: 'openStaking',
      productId: 'liquid',
      tokenId: 'ton:native',
      amount: { kind: 'exact', value: '10' },
    });
  });

  it('revalidates current local staking eligibility for a hydrated action', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const walletSession = new AgentV2WalletSession();
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary(),
          messages: [{
            id: MESSAGE_ID,
            threadId: THREAD_ID,
            role: 'assistant',
            status: 'complete',
            content: { kind: 'markdown', text: 'Open Staking' },
            createdAt: '2026-08-13T12:00:00.000Z',
            actions: [{
              id: TOOL_CALL_ID,
              schemaVersion: 2,
              kind: 'stake',
              labelCode: 'open_staking',
              title: 'Review prepared action',
              effect: 'open_staking',
              productId: 'liquid',
              asset: { tokenId: 'ton:native', chain: 'ton', symbol: 'TON', decimals: 9 },
              amount: { kind: 'all' },
              localDraftRequired: false,
              requiresConfirmation: false,
            }],
          }],
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      walletSession,
    });
    await runtime.acceptConsent();
    const host = stakeHost();
    await runtime.updateHostContext(host);
    await runtime.getMessages(THREAD_ID);

    expect(runtime.resolveAction(MESSAGE_ID, TOOL_CALL_ID)).toEqual({
      kind: 'openStaking',
      productId: 'liquid',
      tokenId: 'ton:native',
      amount: { kind: 'all' },
    });

    await runtime.updateHostContext({
      ...host,
      isStakingDisabled: true,
    });
    expect(runtime.resolveAction(MESSAGE_ID, TOOL_CALL_ID)).toEqual({ kind: 'inactive' });

    const ineligibleHost = { ...host, accounts: host.accounts.map((account) => ({ ...account, isViewOnly: true })) };
    await runtime.updateHostContext(ineligibleHost);
    expect(runtime.resolveAction(MESSAGE_ID, TOOL_CALL_ID)).toEqual({ kind: 'inactive', reason: 'viewOnlyWallet' });
  });

  it('opens targeted Receive V3 on an inactive account-supported network', async () => {
    const storage = createMemoryStorage();
    let requestBody: any;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        const body = JSON.parse(init?.body as string);
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: body.deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        requestBody = JSON.parse(init?.body as string);
        return Promise.resolve(ndjsonResponse([
          runStart(),
          messageStart(),
          event({
            type: 'action',
            sequence: 3,
            messageId: MESSAGE_ID,
            action: {
              id: '67676767-6767-4767-8767-676767676767',
              schemaVersion: 3,
              kind: 'receive',
              labelCode: 'open_receive',
              title: 'Review prepared action',
              effect: 'open_receive',
              contextBinding: {
                sessionId: requestBody.walletContext.sessionId,
                revision: requestBody.walletContext.revision,
                activeAccountRef: requestBody.walletContext.activeAccount.accountRef,
                activeNetwork: 'tron',
              },
              targetNetwork: 'ton',
              localDraftRequired: false,
              requiresConfirmation: false,
            },
          }),
          event({
            type: 'action',
            sequence: 4,
            messageId: MESSAGE_ID,
            action: {
              id: '68686868-6868-4868-8868-686868686868',
              schemaVersion: 3,
              kind: 'receive',
              labelCode: 'open_receive',
              title: 'Review prepared action',
              effect: 'open_receive',
              contextBinding: {
                sessionId: requestBody.walletContext.sessionId,
                revision: requestBody.walletContext.revision,
                activeAccountRef: requestBody.walletContext.activeAccount.accountRef,
                activeNetwork: 'tron',
              },
              targetNetwork: 'bitcoin',
              localDraftRequired: false,
              requiresConfirmation: false,
            },
          }),
          threadEvent(5),
          messageEnd(6),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: () => {},
      wait: () => Promise.resolve(),
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
        return () => values.shift()!;
      })(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('tron', false));
    await runtime.startRun({ expectedThreadRevision: 0, input: { kind: 'append', text: 'Receive GRAM' } });

    expect(runtime.resolveAction(MESSAGE_ID, '67676767-6767-4767-8767-676767676767')).toEqual({
      kind: 'openReceive', chain: 'ton',
    });
    expect(runtime.resolveAction(MESSAGE_ID, '68686868-6868-4868-8868-686868686868'))
      .toEqual({ kind: 'inactive' });
  });

  it('preserves a targeted Receive network through message hydration', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const walletSession = new AgentV2WalletSession();
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary(),
          messages: [{
            id: MESSAGE_ID,
            threadId: THREAD_ID,
            role: 'assistant',
            status: 'complete',
            content: { kind: 'markdown', text: 'Receive on TRON' },
            createdAt: '2026-08-13T12:00:00.000Z',
            actions: [{
              id: TOOL_CALL_ID,
              schemaVersion: 3,
              kind: 'receive',
              labelCode: 'open_receive',
              title: 'Review prepared action',
              effect: 'open_receive',
              targetNetwork: 'tron',
              localDraftRequired: false,
              requiresConfirmation: false,
            }],
          }],
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      walletSession,
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton', false));

    await runtime.getMessages(THREAD_ID);

    expect(runtime.resolveAction(MESSAGE_ID, TOOL_CALL_ID)).toEqual({
      kind: 'openReceive', chain: 'tron',
    });
    expect(walletSession.snapshot().host?.activeNetwork).toBe('ton');

    await runtime.updateHostContext(receiveHost('ton'));
    expect(runtime.resolveAction(MESSAGE_ID, TOOL_CALL_ID)).toEqual({ kind: 'inactive', reason: 'viewOnlyWallet' });
  });

  it('invalidates thread-bound local actions before edit or regenerate admission', async () => {
    const clear = jest.fn();
    const updates: any[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      return Promise.resolve(ndjsonResponse([
        runStart(),
        messageStart(),
        messageEnd(3),
      ]));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
        return () => values.shift()!;
      })(),
      toolExecutor: {
        execute: jest.fn(),
        discard: jest.fn(),
        clear,
      },
    });
    await runtime.acceptConsent();

    await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'edit', targetUserMessageId: MESSAGE_ID_2, text: 'Edited' },
    });

    expect(clear).toHaveBeenCalledWith(THREAD_ID);
    expect(updates).toContainEqual({ kind: 'walletAuthorityChanged', threadId: THREAD_ID });
  });

  it('announces wallet selection without retiring the active response', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    let markTextReceived!: () => void;
    const textReceived = new Promise<void>((resolve) => {
      markTextReceived = resolve;
    });
    const stream = openNdjsonResponse([runStart(), messageStart(), textDelta('Before')]);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) return Promise.resolve(stream.response);
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    });
    const runtime = new AgentV2Runtime({
      storage,
      randomUuid: () => CLIENT_RUN_ID,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'textDelta') markTextReceived();
      },
      walletSession: new AgentV2WalletSession({ randomUuid: () => WALLET_SESSION_ID }),
    });
    const host = receiveHost('ton');
    host.accounts.push({
      ...host.accounts[0],
      accountId: 'secondary-account',
      addresses: { ton: 'EQ-secondary', tron: 'T-secondary' },
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(host);
    const run = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Start response' },
    });
    await textReceived;
    updates.length = 0;

    await runtime.updateHostContext({ ...host, activeAccountId: 'secondary-account' });
    expect(updates).toEqual([{ kind: 'walletAuthorityChanged', preservesActiveRuns: true }]);
    stream.finish([textDelta(' after', 4), actionEvent(5), messageEnd(6)]);
    await expect(run).resolves.toMatchObject({ state: 'completed' });
    expect(updates).toContainEqual(expect.objectContaining({ kind: 'textDelta', delta: ' after' }));
    expect(updates).toContainEqual(expect.objectContaining({ kind: 'messageCompleted', finishReason: 'complete' }));
    expect(updates).toContainEqual(expect.objectContaining({ kind: 'actionAvailable', messageId: MESSAGE_ID }));
    expect(runtime.resolveAction(MESSAGE_ID, TOOL_CALL_ID)).toEqual({ kind: 'openReceive', chain: 'ton' });
    expect(fetchMock.mock.calls.some(([input]) => getRequestUrl(input).endsWith('/cancel'))).toBe(false);
    await runtime.destroy();
  });

  it('establishes the local authority barrier before remote cancellation settles', async () => {
    let resolveCancel!: () => void;
    const cancelPending = new Promise<void>((resolve) => {
      resolveCancel = resolve;
    });
    const discard = jest.fn();
    const clear = jest.fn();
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: jest.fn() as unknown as typeof fetch,
      onUpdate: jest.fn(),
      toolExecutor: {
        execute: jest.fn(),
        discard,
        clear,
      },
    });
    const host = receiveHost('ton');
    await runtime.updateHostContext({
      ...host,
      accounts: [...host.accounts, {
        ...host.accounts[0],
        accountId: 'secondary-account',
        addresses: { ton: 'EQ-secondary-address' },
      }],
    });
    clear.mockClear();

    const controller = new AbortController();
    const pendingToolCallIds = new Set([TOOL_CALL_ID]);
    const pendingToolResults = new Map([
      [TOOL_CALL_ID, { toolCallId: TOOL_CALL_ID } as AgentToolResultRequestV2],
    ]);
    const internals = runtime as unknown as {
      cancelRunRemotely: (runId: string) => Promise<void>;
      runs: Map<string, {
        binding: { runId: string };
        controller: AbortController;
        pendingToolCallIds: Set<string>;
        pendingToolResults: Map<string, AgentToolResultRequestV2>;
      }>;
    };
    const cancelRunRemotely = jest.fn(() => cancelPending);
    internals.cancelRunRemotely = cancelRunRemotely;
    internals.runs.set(CLIENT_RUN_ID, {
      binding: { runId: RUN_ID },
      controller,
      pendingToolCallIds,
      pendingToolResults,
    });

    await runtime.updateHostContext({
      ...host,
      accounts: host.accounts.map((account) => (
        account.accountId === host.activeAccountId
          ? { ...account, addresses: { ...account.addresses, ton: 'EQ-new-active-address' } }
          : account
      )),
    });

    expect(controller.signal.aborted).toBe(true);
    expect(pendingToolCallIds.size).toBe(0);
    expect(pendingToolResults.size).toBe(0);
    expect(discard).toHaveBeenCalledWith(TOOL_CALL_ID);
    expect(cancelRunRemotely).toHaveBeenCalledWith(RUN_ID);
    expect(clear).toHaveBeenCalledWith();

    resolveCancel();
    await Promise.resolve();
  });

  it.each(['direct', 'background'] as const)(
    'applies the authoritative thread returned by %s cancellation',
    async (cancellationKind) => {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const thread = threadSummary({ revision: 3, messageCount: 2 });
      const updates: AgentV2ClientUpdate[] = [];
      const fetchMock = jest.fn(() => Promise.resolve(jsonResponse({
        protocolVersion: 4,
        runId: RUN_ID,
        state: 'cancelled',
        lastSequence: 5,
        thread,
      }))) as unknown as typeof fetch;
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock,
        onUpdate: (update) => updates.push(update),
        randomUuid: () => CLIENT_RUN_ID,
      });

      if (cancellationKind === 'direct') {
        await expect(runtime.cancelRun(RUN_ID)).resolves.toMatchObject({ thread });
      } else {
        const internals = runtime as unknown as {
          cancelRunRemotely: (runId: string) => Promise<void>;
        };
        await internals.cancelRunRemotely(RUN_ID);
      }

      expect(updates).toEqual([{ kind: 'threadChanged', threadId: THREAD_ID, thread }]);
      await runtime.destroy();
    },
  );

  it('ignores late stream output after an authority change without waiting for remote cancellation', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    let markThreadChanged!: () => void;
    const threadChanged = new Promise<void>((resolve) => {
      markThreadChanged = resolve;
    });
    let resolveCancel!: () => void;
    const cancelPending = new Promise<void>((resolve) => {
      resolveCancel = resolve;
    });
    const stream = openNdjsonResponse([
      runStart(),
      messageStart(),
      actionEvent(3),
      threadEvent(4),
    ]);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) return Promise.resolve(stream.response);
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'threadChanged') markThreadChanged();
      },
      randomUuid: () => ids.shift() ?? DEVICE_ID,
      toolExecutor: {
        execute: jest.fn(),
        discard: jest.fn(),
      },
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));
    const internals = runtime as unknown as {
      cancelRunRemotely: (runId: string) => Promise<void>;
    };
    const cancelRunRemotely = jest.fn(() => cancelPending);
    internals.cancelRunRemotely = cancelRunRemotely;

    const run = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Receive' },
    });
    await threadChanged;
    const updatesBeforeSwitch = updates.length;

    await expect(runtime.updateHostContext(receiveHost('tron'))).resolves.toBe(true);
    expect(cancelRunRemotely).toHaveBeenCalledWith(RUN_ID);
    stream.finish([messageEnd(5)]);

    await expect(run).resolves.toMatchObject({ state: 'cancelled', inputMessageId: MESSAGE_ID });
    expect(updates.slice(updatesBeforeSwitch).map(({ kind }) => kind)).toEqual([
      'walletAuthorityChanged',
    ]);

    resolveCancel();
    await Promise.resolve();
  });

  it('continues an active run when the local swap policy changes', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    let markThreadChanged!: () => void;
    const threadChanged = new Promise<void>((resolve) => {
      markThreadChanged = resolve;
    });
    const stream = openNdjsonResponse([
      runStart(),
      messageStart(),
      threadEvent(3),
    ]);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) return Promise.resolve(stream.response);
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        updates.push(update);
        if (update.kind === 'threadChanged') markThreadChanged();
      },
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
        return () => values.shift()!;
      })(),
    });
    await runtime.acceptConsent();
    const host = {
      ...receiveHost('ton', false),
      isTestnet: false,
      swapAssetCatalog: [
        { tokenId: 'ton:native', chain: 'ton' as const, symbol: 'TON', decimals: 9 },
        { tokenId: TON_USDT_TOKEN_ID, chain: 'ton' as const, symbol: 'USDT', decimals: 6 },
      ],
    };
    await runtime.updateHostContext(host);

    const run = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Explain swaps' },
    });
    await threadChanged;
    const updatesBeforeRefresh = updates.length;

    await expect(runtime.updateHostContext({
      ...host,
      swapAssetCatalog: host.swapAssetCatalog.slice(0, 1),
    })).resolves.toBe(false);
    stream.finish([textDelta('Answer', 4), messageContentEnd(5), messageEnd(6)]);

    await expect(run).resolves.toMatchObject({ state: 'completed' });
    expect(updates.slice(updatesBeforeRefresh)).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'textDelta', delta: 'Answer' }),
      expect.objectContaining({ kind: 'messageContentEnded', messageId: MESSAGE_ID }),
      expect.objectContaining({ kind: 'messageCompleted' }),
    ]));
    expect(updates.findIndex(({ kind }) => kind === 'messageContentEnded'))
      .toBeLessThan(updates.findIndex(({ kind }) => kind === 'messageCompleted'));
  });

  it.each([
    { from: undefined, to: false, acceptsHistory: true },
    { from: false, to: undefined, acceptsHistory: true },
    { from: false, to: true, acceptsHistory: false },
    { from: true, to: false, acceptsHistory: false },
    { from: undefined, to: true, acceptsHistory: false },
    { from: true, to: undefined, acceptsHistory: false },
  ])('accepts delayed history=$acceptsHistory when isTestnet changes from $from to $to', async ({
    from, to, acceptsHistory,
  }) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let resolveMessages!: (response: Response) => void;
    let markMessagesRequested!: () => void;
    const messagesRequested = new Promise<void>((resolve) => {
      markMessagesRequested = resolve;
    });
    const messagesPending = new Promise<Response>((resolve) => {
      resolveMessages = resolve;
    });
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: jest.fn((input: string | URL | Request) => {
        const url = getRequestUrl(input);
        if (url.includes('/messages?')) {
          markMessagesRequested();
          return messagesPending;
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      }) as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    const host = { ...receiveHost('ton'), isTestnet: from };
    await runtime.updateHostContext(host);
    const hydration = runtime.getMessages(THREAD_ID);
    await messagesRequested;
    await runtime.updateHostContext({ ...host, isTestnet: to });
    resolveMessages(jsonResponse({
      protocolVersion: 4,
      thread: threadSummary(),
      messages: [{
        id: MESSAGE_ID,
        threadId: THREAD_ID,
        role: 'assistant',
        status: 'complete',
        content: { kind: 'markdown', text: 'Saved answer' },
        createdAt: '2026-08-11T12:00:00.000Z',
      }],
    }));

    if (acceptsHistory) {
      await expect(hydration).resolves.toMatchObject({ messages: [{ id: MESSAGE_ID }] });
    } else {
      await expect(hydration).rejects.toMatchObject({ code: 'wallet_context_changed' });
    }
  });

  it('rejects delayed message hydration before it restores persisted actions after authority change', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let resolveMessages!: (response: Response) => void;
    let markMessagesRequested!: () => void;
    const messagesRequested = new Promise<void>((resolve) => {
      markMessagesRequested = resolve;
    });
    const messagesPending = new Promise<Response>((resolve) => {
      resolveMessages = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        markMessagesRequested();
        return messagesPending;
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));

    const hydration = runtime.getMessages(THREAD_ID);
    await messagesRequested;
    await runtime.updateHostContext(receiveHost('tron'));
    resolveMessages(jsonResponse({
      protocolVersion: 4,
      thread: threadSummary(),
      messages: [{
        id: MESSAGE_ID,
        threadId: THREAD_ID,
        role: 'assistant',
        status: 'complete',
        content: { kind: 'markdown', text: 'Receive' },
        createdAt: '2026-08-11T12:00:00.000Z',
        actions: [{
          id: TOOL_CALL_ID,
          kind: 'receive',
          labelCode: 'open_receive',
          title: 'Review prepared action',
          effect: 'open_receive',
          localDraftRequired: false,
          requiresConfirmation: false,
        }],
      }],
    }));

    await expect(hydration).rejects.toMatchObject({ code: 'wallet_context_changed' });
    expect(runtime.resolveAction(MESSAGE_ID, TOOL_CALL_ID)).toEqual({ kind: 'inactive' });
  });

  it('does not restore actions from delayed message hydration after the thread is cleared', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let resolveMessages!: (response: Response) => void;
    let markMessagesRequested!: () => void;
    const messagesRequested = new Promise<void>((resolve) => {
      markMessagesRequested = resolve;
    });
    const messagesPending = new Promise<Response>((resolve) => {
      resolveMessages = resolve;
    });
    const action = {
      id: TOOL_CALL_ID,
      schemaVersion: 3 as const,
      kind: 'openUrl' as const,
      labelCode: 'open_external_link' as const,
      title: 'Review prepared action',
      url: 'https://example.com/help',
      requiresConfirmation: true,
    };
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        markMessagesRequested();
        return messagesPending;
      }
      if (url.endsWith(`/threads/${THREAD_ID}/clear`)) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary({ revision: 2 }),
          duplicate: false,
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    const hydration = runtime.getMessages(THREAD_ID);
    await messagesRequested;
    await runtime.clearThread(THREAD_ID, 1);
    resolveMessages(jsonResponse({
      protocolVersion: 4,
      thread: threadSummary(),
      messages: [{
        id: MESSAGE_ID,
        threadId: THREAD_ID,
        role: 'assistant',
        status: 'complete',
        content: { kind: 'markdown', text: 'Open help' },
        createdAt: '2026-08-11T12:00:00.000Z',
        actions: [action],
      }],
    }));

    await expect(hydration).rejects.toMatchObject({ code: 'invalid_event' });
    expect(runtime.resolveAction(MESSAGE_ID, action.id)).toEqual({ kind: 'inactive' });
  });

  it.each(['clear', 'delete', 'update'] as const)(
    'preserves delayed history hydration for another thread during a thread %s', async (operation) => {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      let resolveMessages!: (response: Response) => void;
      let markMessagesRequested!: () => void;
      const messagesRequested = new Promise<void>((resolve) => {
        markMessagesRequested = resolve;
      });
      const fetchMock = jest.fn((input: string | URL | Request) => {
        const url = getRequestUrl(input);
        if (url.includes(`/threads/${THREAD_ID_2}/messages?`)) {
          markMessagesRequested();
          return new Promise<Response>((resolve) => {
            resolveMessages = resolve;
          });
        }
        if (url.endsWith(`/threads/${THREAD_ID}/clear`)) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, thread: threadSummary({ revision: 2 }), duplicate: false,
          }));
        }
        if (url.endsWith(`/threads/${THREAD_ID}/delete`)) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, threadId: THREAD_ID, duplicate: false }));
        }
        if (url.endsWith(`/threads/${THREAD_ID}/update`)) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, thread: threadSummary({ title: 'Renamed chat' }),
          }));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      });
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock as unknown as typeof fetch,
        onUpdate: jest.fn(),
      });
      await runtime.acceptConsent();

      const hydration = runtime.getMessages(THREAD_ID_2);
      await messagesRequested;
      if (operation === 'clear') await runtime.clearThread(THREAD_ID, 1);
      else if (operation === 'delete') await runtime.deleteThread(THREAD_ID);
      else await runtime.updateThread(THREAD_ID, { title: 'Renamed chat' });
      const thread = threadSummary({ id: THREAD_ID_2 });
      resolveMessages(jsonResponse({ protocolVersion: 4, thread, messages: [] }));

      await expect(hydration).resolves.toEqual({ thread, messages: [], nextCursor: undefined });
      await runtime.destroy();
    },
  );

  it('hydrates executable V3 navigation targets', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const persistedActions = navigationActionFixture.projectionCases
      .map(({ expectedPersisted }) => ({ ...expectedPersisted, title: 'Review prepared action' }));
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary(),
          messages: [{
            id: MESSAGE_ID,
            threadId: THREAD_ID,
            role: 'assistant',
            status: 'complete',
            content: { kind: 'markdown', text: 'Open' },
            createdAt: '2026-08-11T12:00:00.000Z',
            actions: persistedActions,
          }],
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
    const host: AgentV2HostContextSnapshot = { ...receiveHost('ton'), isTestnet: false };
    await runtime.updateHostContext(host);

    await runtime.getMessages(THREAD_ID);

    expect(persistedActions.map(({ id }) => runtime.resolveAction(MESSAGE_ID, id))).toEqual([
      { kind: 'openDapp', url: 'https://fragment.com/' },
    ]);

    await runtime.updateHostContext({
      ...host,
      swapAssetCatalog: [
        { tokenId: 'ton:native', chain: 'ton', symbol: 'TON', decimals: 9 },
        { tokenId: TON_USDT_TOKEN_ID, chain: 'ton', symbol: 'USDT', decimals: 6 },
      ],
    });
    expect(runtime.resolveAction(MESSAGE_ID, persistedActions[0].id)).toEqual({
      kind: 'openDapp', url: 'https://fragment.com/',
    });
  });

  it('rejects retry admission when wallet authority changes during capability setup', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const runRequests: unknown[] = [];
    let now = Date.now();
    let resolveCapabilities!: (response: Response) => void;
    let markCapabilitiesStarted!: () => void;
    const capabilitiesStarted = new Promise<void>((resolve) => {
      markCapabilitiesStarted = resolve;
    });
    const capabilitiesPending = new Promise<Response>((resolve) => {
      resolveCapabilities = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/capabilities')) {
        if (!runRequests.length) return Promise.resolve(featureCapabilitiesResponse('disabled'));
        markCapabilitiesStarted();
        return capabilitiesPending;
      }
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        runRequests.push(JSON.parse(init?.body as string));
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          error: {
            code: 'rate_limited',
            retryable: true,
            retryAfterMs: 5_000,
          },
        }, 429));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      now: () => now,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift() ?? DEVICE_ID,
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton'));
    await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Retry me' },
    });

    now += 5 * 60_000;
    const retry = runtime.retryRun(CLIENT_RUN_ID);
    await capabilitiesStarted;
    await runtime.updateHostContext(receiveHost('tron'));
    resolveCapabilities(featureCapabilitiesResponse('disabled'));

    await expect(retry).rejects.toMatchObject({
      code: 'wallet_context_changed',
      retryable: false,
    });
    expect(runRequests).toHaveLength(1);
  });

  it('bounds best-effort remote cancellation to three seconds', async () => {
    jest.useFakeTimers();
    try {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const fetchMock = jest.fn((_input: string | URL | Request, init?: RequestInit) => (
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true });
        })
      )) as unknown as typeof fetch;
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock,
        onUpdate: jest.fn(),
      });
      const internals = runtime as unknown as {
        cancelRunRemotely: (runId: string) => Promise<void>;
      };

      const cancellation = internals.cancelRunRemotely(RUN_ID);
      const cancellationExpectation = expect(cancellation).rejects.toMatchObject({ name: 'TimeoutError' });
      await jest.advanceTimersByTimeAsync(3_000);

      await cancellationExpectation;
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await runtime.destroy();
    } finally {
      jest.useRealTimers();
    }
  });

  it('maps unknown finish reasons to interruption without reporting completion', async () => {
    const storage = createMemoryStorage();
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: DEVICE_ID,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      return Promise.resolve(ndjsonResponse([
        runStart(),
        messageStart(),
        event({ type: 'message_end', sequence: 3, messageId: MESSAGE_ID, finishReason: 'future_finish' }),
      ]));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: () => {},
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
        return () => values.shift()!;
      })(),
    });
    await runtime.acceptConsent();

    const result = await runtime.startRun({ expectedThreadRevision: 0, input: { kind: 'append', text: 'Hi' } });

    expect(result).toMatchObject({ state: 'interrupted', inputMessageId: MESSAGE_ID });
  });

  it('omits a duplicate user message when regenerating', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (url.endsWith('/runs')) {
        expect(JSON.parse(init?.body as string).input).toEqual({
          kind: 'regenerate', targetAssistantMessageId: MESSAGE_ID,
        });
        return Promise.resolve(ndjsonResponse([runStart(), messageStart(), messageEnd(3)]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => CLIENT_RUN_ID,
    });
    await runtime.updateHostContext(receiveHost('ton'));
    await runtime.acceptConsent();

    const result = await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'regenerate', targetAssistantMessageId: MESSAGE_ID, userMessageId: MESSAGE_ID_2 },
    });

    expect(result.state).toBe('completed');
    expect(result).not.toHaveProperty('inputMessageId');
    expect(updates.find(({ kind }) => kind === 'runStarted')).not.toHaveProperty('inputMessageId');
  });

  it('stops reconnecting after a terminal stream error and keeps thread routing', async () => {
    const updates: any[] = [];
    let runRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      runRequests += 1;
      return Promise.resolve(ndjsonResponse([
        runStart(),
        event({
          type: 'error',
          sequence: 2,
          code: 'provider_unavailable',
          retryable: true,
        }),
      ]));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ state: 'failed' });
    expect(runRequests).toBe(1);
    expect(updates).toContainEqual({
      kind: 'runFailed',
      clientRunId: CLIENT_RUN_ID,
      runId: RUN_ID,
      threadId: THREAD_ID,
      code: 'provider_unavailable',
      retryable: true,
    });
  });

  it.each([false, true])('bounds protocol retries despite transient activity, with journal progress: %s', async (
    shouldAdvance,
  ) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    const cursors: (number | undefined)[] = [];
    const wait = jest.fn<Promise<void>, [number]>(() => Promise.resolve());
    let runRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
      if (!url.endsWith('/runs')) return Promise.reject(new Error(`Unexpected URL ${url}`));
      runRequests += 1;
      cursors.push((JSON.parse(init?.body as string) as { resumeAfterSequence?: number }).resumeAfterSequence);
      const sequence = shouldAdvance && runRequests >= 3 ? 3 : 2;
      if (runRequests >= 5) return Promise.resolve(ndjsonResponse([messageEnd(sequence + 1)]));
      return Promise.resolve(ndjsonResponse([
        ...(runRequests === 1 ? [runStart(), messageStart()] : []),
        ...(shouldAdvance && runRequests === 3 ? [textDelta('Recovered', 3)] : []),
        event({ type: 'run_activity', sequence, ephemeral: true, code: 'web.searching', status: 'active' }),
        textDelta('Gap', sequence + 2),
      ]));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      wait,
    });
    await runtime.acceptConsent();

    const result = await runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    });
    await runtime.destroy();

    expect(result.state).toBe(shouldAdvance ? 'completed' : 'failed');
    expect(cursors).toEqual(shouldAdvance ? [undefined, 2, 2, 3, 3] : [undefined, 2, 2]);
    expect(wait.mock.calls.map(([delay]) => delay)).toEqual(shouldAdvance ? [500, 1000, 500, 1000] : [500, 1000]);
    expect(updates.filter(({ kind }) => kind === 'runActivityChanged')).toHaveLength(shouldAdvance ? 4 : 3);
    if (!shouldAdvance) {
      expect(updates).toContainEqual(expect.objectContaining({
        kind: 'runFailed', code: 'invalid_event', retryable: false,
      }));
    }
  });

  it('surfaces a malformed replay event as a terminal safe failure', async () => {
    const updates: any[] = [];
    let runRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      runRequests += 1;
      return Promise.resolve(rawNdjsonResponse(`${JSON.stringify(runStart())}\n{malformed\n`));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ state: 'failed' });
    expect(runRequests).toBe(1);
    expect(updates).toContainEqual({
      kind: 'runFailed',
      clientRunId: CLIENT_RUN_ID,
      runId: RUN_ID,
      threadId: THREAD_ID,
      code: 'invalid_event',
      retryable: false,
    });
  });

  it('does not reconnect after an unexpected consumer programming error', async () => {
    const updates: any[] = [];
    let runRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      runRequests += 1;
      return Promise.resolve(ndjsonResponse([runStart()]));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => {
        if (update.kind === 'runStarted') throw new Error('consumer programming error');
        updates.push(update);
      },
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
        return () => values.shift()!;
      })(),
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ state: 'failed' });

    expect(runRequests).toBe(1);
    expect(updates).toContainEqual(expect.objectContaining({
      kind: 'runFailed', code: 'internal_error', retryable: false,
    }));
  });

  it('retries a browser network exception before run admission', async () => {
    let runRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      runRequests += 1;
      if (runRequests === 1) return Promise.reject(new DOMException('Offline', 'NetworkError'));
      return Promise.resolve(ndjsonResponse([
        runStart(),
        event({ type: 'error', sequence: 2, code: 'provider_unavailable', retryable: true }),
      ]));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift()!,
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ state: 'failed' });
    expect(runRequests).toBe(2);
  });

  it.each([
    { status: 503, body: JSON.stringify({
      protocolVersion: 4,
      error: { code: 'provider_unavailable', retryable: true },
    }) },
    { status: 502, body: '<html>Bad Gateway</html>' },
    { status: 503, body: JSON.stringify({ error: 'Service unavailable' }) },
    { status: 408, body: '' },
  ])('retries pre-admission HTTP $status ($body) within the bounded attempt budget', async ({ status, body }) => {
    const updates: any[] = [];
    let runRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      runRequests += 1;
      if (runRequests < 3) {
        return Promise.resolve({
          ...jsonResponse(undefined, status),
          json: () => Promise.resolve().then(() => JSON.parse(body)),
        });
      }
      return Promise.resolve(ndjsonResponse([runStart(), messageStart(), messageEnd(3)]));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: (() => {
        const values = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
        return () => values.shift()!;
      })(),
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ state: 'completed' });

    expect(runRequests).toBe(3);
    expect(updates.some(({ kind }) => kind === 'runFailed')).toBe(false);
  });

  it('ignores an unknown optional event without reconnecting or failing the run', async () => {
    const updates: any[] = [];
    let runRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      runRequests += 1;
      return Promise.resolve(ndjsonResponse([
        runStart(),
        event({ type: 'run_activity', sequence: 2, code: 'web.searching', status: 'active' }),
        event({
          type: 'message_start', sequence: 3, messageId: MESSAGE_ID,
          role: 'assistant', contentKind: 'markdown',
        }),
        event({ type: 'future_optional', sequence: 4 }),
        event({ type: 'text_delta', sequence: 5, messageId: MESSAGE_ID, delta: 'Still running' }),
        messageEnd(6),
      ]));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ state: 'completed' });
    expect(runRequests).toBe(1);
    expect(updates.some(({ kind }) => kind === 'runFailed')).toBe(false);
    expect(updates).toContainEqual(expect.objectContaining({
      kind: 'textDelta',
      delta: 'Still running',
    }));
    expect(updates).toContainEqual(expect.objectContaining({
      kind: 'runActivityChanged',
      event: expect.objectContaining({ code: 'web.searching', status: 'active' }),
    }));
  });

  it('routes a pre-admission failure by client run and requested thread', async () => {
    const updates: any[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      return Promise.resolve(jsonResponse({
        protocolVersion: 4,
        error: {
          code: 'thread_not_found',
          retryable: false,
          threadId: THREAD_ID,
        },
      }, 404));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ clientRunId: CLIENT_RUN_ID, state: 'failed' });
    expect(updates).toContainEqual({
      kind: 'runFailed',
      clientRunId: CLIENT_RUN_ID,
      threadId: THREAD_ID,
      code: 'thread_not_found',
      retryable: false,
    });
  });

  it('surfaces retryable semantic admission conflicts instead of replaying the same stale request', async () => {
    const updates: any[] = [];
    let runRequests = 0;
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      runRequests += 1;
      return Promise.resolve(jsonResponse({
        protocolVersion: 4,
        error: {
          code: 'thread_revision_conflict',
          retryable: true,
          threadId: THREAD_ID,
          currentThread: threadSummary({ revision: 2 }),
        },
      }, 409));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
      wait: () => Promise.resolve(),
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ clientRunId: CLIENT_RUN_ID, state: 'failed' });
    expect(runRequests).toBe(1);
    expect(updates).toContainEqual(expect.objectContaining({
      kind: 'runFailed',
      clientRunId: CLIENT_RUN_ID,
      threadId: THREAD_ID,
      code: 'thread_revision_conflict',
      retryable: true,
    }));
  });

  it('rejects a run_start that changes an explicitly requested thread binding', async () => {
    const updates: any[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      return Promise.resolve(ndjsonResponse([
        boundEvent(RUN_ID, {
          type: 'run_start',
          sequence: 1,
          clientRunId: CLIENT_RUN_ID,
          threadId: THREAD_ID_2,
          threadRevision: 1,
        }),
      ]));
    }) as unknown as typeof fetch;
    const ids = [CLIENT_RUN_ID, MESSAGE_ID, DEVICE_ID];
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift()!,
    });
    await runtime.acceptConsent();

    await expect(runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ state: 'failed' });
    expect(updates).toEqual([{
      kind: 'runFailed',
      clientRunId: CLIENT_RUN_ID,
      runId: RUN_ID,
      threadId: THREAD_ID,
      code: 'invalid_event',
      retryable: false,
    }]);
  });

  it('uses only default, message-history and clear thread requests', async () => {
    const requests: { url: string; method?: string; body?: any }[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      requests.push({
        url,
        ...(init?.method ? { method: init.method } : {}),
        ...(init?.body ? { body: JSON.parse(init.body as string) } : {}),
      });
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({ protocolVersion: 4, thread: threadSummary(), messages: [] }));
      }
      if (url.endsWith('/clear')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary({ revision: 2 }),
          duplicate: false,
        }));
      }
      if (url.endsWith('/threads/default')) {
        return Promise.resolve(jsonResponse({ protocolVersion: 4, thread: threadSummary(), created: false }));
      }
      throw new Error(`Unexpected request: ${url}`);
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: () => {},
      randomUuid: () => DEVICE_ID,
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(stakeHost());
    await runtime.getDefaultThread();
    await runtime.getMessages(THREAD_ID, 'older_page', 20);
    await runtime.clearThread(THREAD_ID, 1);
    await runtime.getMessages(THREAD_ID);

    expect(requests).toEqual([
      { url: 'https://agent.test/api/v2/threads/default' },
      { url: `https://agent.test/api/v2/threads/${THREAD_ID}/messages?limit=20&cursor=older_page` },
      {
        url: `https://agent.test/api/v2/threads/${THREAD_ID}/clear`,
        method: 'POST',
        body: {
          protocolVersion: 4,
          expectedThreadRevision: 1,
          clientOperationId: expect.any(String),
        },
      },
      { url: `https://agent.test/api/v2/threads/${THREAD_ID}/messages?limit=100` },
    ]);
  });

  it.each([
    ['a private key', '0123456789abcdef'.repeat(4)],
    ['a part of a recovery phrase', 'abandon ability able about above absent'],
  ])('finds no chats for a search with %s and keeps it on the device', async (_, query) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn(() => Promise.resolve(jsonResponse({ protocolVersion: 4, threads: [] })));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    await expect(runtime.listThreads({ query })).resolves.toEqual({ protocolVersion: 4, threads: [] });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('lists chat threads with an escaped search and cursor, and preserves thread previews', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const threads = [{
      thread: threadSummary({ title: 'TON & staking', icon: '💎', hasCustomTitle: true, isPinned: true }),
      preview: 'Review staking options',
    }, {
      thread: threadSummary({ id: THREAD_ID_2 }),
    }];
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(jsonResponse({
      protocolVersion: 4, threads, nextCursor: 'next_page-token',
    })));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    await expect(runtime.listThreads({ cursor: 'page/+?=&', limit: 20, query: '  TON & staking/💎  ' }))
      .resolves.toEqual({ protocolVersion: 4, threads, nextCursor: 'next_page-token' });
    await runtime.listThreads();
    await runtime.listThreads({ cursor: '', query: '   ' });
    await runtime.listThreads({ query: '' });

    const [[input, init], [defaultInput, defaultInit], [blankInput], [emptyInput]] = fetchMock.mock.calls;
    const url = new URL(getRequestUrl(input));
    expect(url.origin + url.pathname).toBe('https://agent.test/api/v2/threads');
    expect(Object.fromEntries(url.searchParams)).toEqual({
      cursor: 'page/+?=&', limit: '20', query: 'TON & staking/💎',
    });
    expect(init?.method ?? 'GET').toBe('GET');
    expect(init?.body).toBeUndefined();
    const defaultUrl = new URL(getRequestUrl(defaultInput));
    expect(defaultUrl.pathname).toBe('/api/v2/threads');
    expect(defaultUrl.searchParams.has('cursor')).toBe(false);
    expect(defaultUrl.searchParams.has('query')).toBe(false);
    expect(defaultInit?.body).toBeUndefined();
    expect(getRequestUrl(blankInput)).toBe('https://agent.test/api/v2/threads');
    expect(getRequestUrl(emptyInput)).toBe('https://agent.test/api/v2/threads');
    await runtime.destroy();
  });

  it.each([
    ['ru', 'ru'],
    ['ru-RU', 'ru'],
    ['en', 'en'],
    ['en-US', 'en'],
    ['uk', 'en'],
    ['fr', 'en'],
    ['', 'en'],
  ])('reads the news feed for app language %s using locale %s', async (lang, locale) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const items = [{
      eventId: 307,
      deliveredAt: '2026-10-19T09:00:00.000Z',
      headline: 'MyPulse headline',
      body: 'MyPulse publication',
      sources: [{ name: 'MyPulse', url: 'https://t.me/mypulse/307' }],
      discussion: { threadId: THREAD_ID, icon: '📰' },
    }];
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(jsonResponse({
      protocolVersion: 4, locale: 'en', items, nextCursor: 'next-page',
    })));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    try {
      await runtime.acceptConsent();

      await expect(runtime.getNewsFeed({ lang, cursor: 'page/+?=&' }))
        .resolves.toEqual({ locale: 'en', items, nextCursor: 'next-page' });
      await runtime.getNewsFeed({ lang });

      const [[input, init], [defaultInput]] = fetchMock.mock.calls;
      const url = new URL(getRequestUrl(input));
      expect(url.origin + url.pathname).toBe('https://agent.test/api/v2/news-feed');
      expect(Object.fromEntries(url.searchParams)).toEqual({ locale, cursor: 'page/+?=&' });
      expect(init?.method ?? 'GET').toBe('GET');
      expect(init?.body).toBeUndefined();
      expect(new Headers(init?.headers).get('Authorization')).toBe(`Bearer adt_v2.${'a'.repeat(43)}`);
      expect(getRequestUrl(defaultInput)).toBe(`https://agent.test/api/v2/news-feed?locale=${locale}`);
    } finally {
      await runtime.destroy();
    }
  });

  it('sends the digest hour and time zone with every feed page only when both are given', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const digests = [{
      id: 'ru:2026-11-04T08:00:00.000Z',
      deliveredAt: '2026-11-04T08:00:00.000Z',
      top: [{ eventId: 307, headline: 'MyPulse headline' }],
      total: 3,
    }];
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(jsonResponse({
      protocolVersion: 4, locale: 'ru', items: [], digests,
    })));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    try {
      await runtime.acceptConsent();
      const digestParams = { digestHour: 0, timeZone: 'Europe/Moscow' };

      await expect(runtime.getNewsFeed({ lang: 'ru', ...digestParams }))
        .resolves.toEqual({ locale: 'ru', items: [], digests });
      await runtime.getNewsFeed({ lang: 'ru', cursor: 'next-page', ...digestParams });
      await runtime.getNewsFeed({ lang: 'ru', digestHour: 21 });
      await runtime.getNewsFeed({ lang: 'ru', cursor: 'next-page', timeZone: 'Europe/Moscow' });
      await runtime.getNewsFeed({ lang: 'ru', view: 'all', ...digestParams });
      await runtime.getNewsFeed({ lang: 'ru', view: 'digests', ...digestParams });
      await runtime.getNewsFeed({ lang: 'ru', view: 'digests', cursor: 'ndv1:older', ...digestParams });
      await runtime.getNewsFeed({ lang: 'ru', ...digestParams, digestMinute: 0 });
      await runtime.getNewsFeed({ lang: 'ru', ...digestParams, digestMinute: 45 });
      await runtime.getNewsFeed({ lang: 'ru', digestHour: 21, digestMinute: 45 });

      expect(fetchMock.mock.calls.map(([input]) => getRequestUrl(input))).toEqual([
        'https://agent.test/api/v2/news-feed?locale=ru&digestHour=0&timeZone=Europe%2FMoscow',
        'https://agent.test/api/v2/news-feed?locale=ru&cursor=next-page&digestHour=0&timeZone=Europe%2FMoscow',
        'https://agent.test/api/v2/news-feed?locale=ru',
        'https://agent.test/api/v2/news-feed?locale=ru&cursor=next-page',
        'https://agent.test/api/v2/news-feed?locale=ru&digestHour=0&timeZone=Europe%2FMoscow',
        'https://agent.test/api/v2/news-feed?locale=ru&digestHour=0&timeZone=Europe%2FMoscow&view=digests',
        [
          'https://agent.test/api/v2/news-feed?locale=ru&cursor=ndv1%3Aolder',
          '&digestHour=0&timeZone=Europe%2FMoscow&view=digests',
        ].join(''),
        'https://agent.test/api/v2/news-feed?locale=ru&digestHour=0&timeZone=Europe%2FMoscow',
        'https://agent.test/api/v2/news-feed?locale=ru&digestHour=0&digestMinute=45&timeZone=Europe%2FMoscow',
        'https://agent.test/api/v2/news-feed?locale=ru',
      ]);
    } finally {
      await runtime.destroy();
    }
  });

  it.each([
    {
      status: 503,
      response: { protocolVersion: 4, error: { code: 'news_unavailable', retryable: true } },
      error: { code: 'news_unavailable' },
    },
    {
      status: 200,
      response: { protocolVersion: 4, locale: 'ru', items: [], digests: [{}] },
      error: { name: 'AgentV2ContractError' },
    },
  ])('rejects a news feed page after an HTTP $status response', async ({ status, response, error }) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse(response, status),
    ));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    try {
      await runtime.acceptConsent();
      await expect(runtime.getNewsFeed({ lang: 'ru', digestHour: 9, timeZone: 'UTC' })).rejects.toMatchObject(error);
    } finally {
      await runtime.destroy();
    }
  });

  it('reads the news feed and opens a discussion before consent, sending nothing about the wallet', async () => {
    const storage = createMemoryStorage();
    const news = { eventId: 307, headline: 'Headline', publishedAt: '2026-10-19T08:00:00.000Z' };
    const thread = threadSummary({ news, messageCount: 1 });
    const fetchMock = jest.fn((input: string | URL | Request, _init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4, deviceId: DEVICE_ID, deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      if (url.endsWith('/threads')) {
        return Promise.resolve(jsonResponse({ protocolVersion: 4, thread, created: true }));
      }
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({ protocolVersion: 4, thread, messages: [] }));
      }
      return Promise.resolve(jsonResponse({ protocolVersion: 4, locale: 'ru', items: [] }));
    });
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
      randomUuid: () => DEVICE_ID,
    });
    try {
      await runtime.updateHostContext(receiveHost('ton') as AgentV2HostContextSnapshot);
      await runtime.setChatActive(true);

      await expect(runtime.getNewsFeed({ lang: 'ru' })).resolves.toEqual({ locale: 'ru', items: [] });
      await expect(runtime.createThread({ news: { eventId: 307, locale: 'ru' } }))
        .resolves.toMatchObject({ thread: { id: THREAD_ID } });
      await expect(runtime.getMessages(THREAD_ID)).resolves.toMatchObject({ messages: [] });

      const requests = fetchMock.mock.calls.map(([input, init]) => ({ url: getRequestUrl(input), init }));
      expect(requests.map(({ url }) => url)).toEqual([
        'https://agent.test/api/v2/device-token',
        'https://agent.test/api/v2/news-feed?locale=ru',
        'https://agent.test/api/v2/threads',
        `https://agent.test/api/v2/threads/${THREAD_ID}/messages?limit=100`,
      ]);
      // The device registers with its random id alone, the discussion with its news reference alone, and the feed and
      // the messages are read without a body
      expect(JSON.parse(requests[0].init!.body as string)).toEqual({ protocolVersion: 4, deviceId: DEVICE_ID });
      expect(requests[1].init?.body).toBeUndefined();
      expect(JSON.parse(requests[2].init!.body as string)).toEqual({
        protocolVersion: 4, news: { eventId: 307, locale: 'ru' },
      });
      expect(requests[3].init?.body).toBeUndefined();
      const sent = JSON.stringify(requests.map(({ url, init }) => [
        url, init?.body, [...new Headers(init?.headers).entries()],
      ]));
      ['view-account', 'EQ-view', 'T-view'].forEach((walletValue) => expect(sent).not.toContain(walletValue));
      // The Agent's own state stays behind consent
      await expect(runtime.getAvailability()).rejects.toMatchObject({ code: 'consent_required' });
      await expect(runtime.getUserQuota()).rejects.toMatchObject({ code: 'consent_required' });
      await expect(runtime.getProblemReportAvailability()).rejects.toMatchObject({ code: 'consent_required' });
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      await runtime.destroy();
    }
  });

  it('opens a digest discussion and reads its post before consent, and nothing else', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const digest = {
      id: 'ru:2026-11-04T08:00:00.000Z',
      windowEnd: '2026-11-04T08:00:00.000Z',
      total: 24,
      top: [{ eventId: 42, headline: 'TON network update' }],
    };
    const thread = threadSummary({ digest, messageCount: 1 });
    const post = {
      id: MESSAGE_ID,
      threadId: THREAD_ID,
      role: 'assistant',
      status: 'complete',
      content: { kind: 'markdown', text: '- TON network update' },
      createdAt: '2026-11-04T09:00:00.000Z',
      newsPost: true,
    };
    const fetchMock = jest.fn((input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      getRequestUrl(input).includes('/messages?')
        ? jsonResponse({ protocolVersion: 4, thread, messages: [post] })
        : jsonResponse({ protocolVersion: 4, thread, created: true }),
    ));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    try {
      await expect(runtime.createThread({ digest: { id: digest.id } })).resolves.toMatchObject({ thread: { digest } });
      await expect(runtime.getMessages(THREAD_ID)).resolves.toMatchObject({ thread: { digest }, messages: [post] });

      expect(fetchMock.mock.calls.map(([input, init]) => [getRequestUrl(input), init?.body])).toEqual([
        ['https://agent.test/api/v2/threads', JSON.stringify({ protocolVersion: 4, digest: { id: digest.id } })],
        [`https://agent.test/api/v2/threads/${THREAD_ID}/messages?limit=100`, undefined],
      ]);
      await expect(runtime.getAvailability()).rejects.toMatchObject({ code: 'consent_required' });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      await runtime.destroy();
    }
  });

  it('reads the messages of any thread before consent, taking their actions', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const news = { eventId: 307, headline: 'Headline', publishedAt: '2026-10-19T08:00:00.000Z' };
    const action = { ...navigationActionFixture.projectionCases[0].expectedPersisted, title: 'Open link' };
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      const isNews = url.includes(THREAD_ID_2);
      const threadId = isNews ? THREAD_ID_2 : THREAD_ID;
      return Promise.resolve(jsonResponse({
        protocolVersion: 4,
        thread: threadSummary({ id: threadId, ...(isNews && { news, messageCount: 1 }) }),
        messages: [{
          id: isNews ? MESSAGE_ID_2 : MESSAGE_ID,
          threadId,
          role: 'assistant',
          status: 'complete',
          content: { kind: 'markdown', text: 'Open link' },
          createdAt: '2026-08-11T12:00:00.000Z',
          actions: [action],
        }],
      }));
    });
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
      randomUuid: () => DEVICE_ID,
    });
    try {
      await runtime.updateHostContext(receiveHost('ton'));
      await expect(runtime.getMessages(THREAD_ID)).resolves.toMatchObject({ thread: { id: THREAD_ID } });
      expect(runtime.resolveAction(MESSAGE_ID, action.id)).toEqual({ kind: 'openDapp', url: action.url });
      await expect(runtime.getMessages(THREAD_ID_2)).resolves.toMatchObject({ thread: { news } });
      expect(runtime.resolveAction(MESSAGE_ID_2, action.id)).toEqual({ kind: 'openDapp', url: action.url });
    } finally {
      await runtime.destroy();
    }
  });

  describe('support without consent', () => {
    const THREAD_ID_3 = '44444444-4444-4444-8444-444444444446';
    const OPERATOR_MESSAGE_ID = '55555555-5555-4555-8555-555555555558';
    const NO_CONSENT_REQUEST = {
      context: { permissions: { agentConsentAccepted: false } },
      capabilities: {
        protocolVersion: 4, supportedActions: ['openDapp'],
        features: ['followups', 'supportHandoff', 'supportTicketOpenElsewhere'],
      },
      walletContext: { mode: 'none', reason: 'noConsent' },
    };

    function supportHost() {
      const host: AgentV2HostContextSnapshot = { ...receiveHost('ton'), timeZone: 'UTC' };
      host.uiCapabilities.supportsSupportHandoff = true;
      host.uiCapabilities.supportsSupportTicketOpenElsewhere = true;
      return host;
    }

    // Answers a run the way the server does: a support request through the Agent, any other run as a message delivered
    // to support
    function supportRunResponse(request: AgentRunRequestWireV2, runId: string) {
      const threadId = request.threadId ?? THREAD_ID;
      const messageId = request.input.kind === 'regenerate' ? MESSAGE_ID_3 : request.input.message.id;
      const start = boundEvent(runId, {
        type: 'run_start', sequence: 1, clientRunId: request.clientRunId, threadId, threadRevision: 2,
      });
      if (request.entryPoint?.kind !== 'supportRequest') {
        return ndjsonResponse([start, boundEvent(runId, {
          type: 'message_end', sequence: 2, messageId, finishReason: 'delivered_to_support',
        })]);
      }
      return ndjsonResponse([
        start,
        boundEvent(runId, {
          type: 'tool_call',
          sequence: 2,
          toolCall: {
            id: TOOL_CALL_ID,
            name: 'wallet.data.query',
            arguments: {
              operation: 'account.inventory', accountSelector: { kind: 'current' }, chains: [],
              includePublicAddressReason: 'support_handoff',
            },
            scopes: ['wallet.data.read'],
            timeoutMs: 1_000,
            walletContextSession: {
              sessionId: WALLET_SESSION_ID, revision: 1, accountScope: 'current',
              activeAccountRef: 'current', activeNetwork: 'ton',
            },
            intentSource: { kind: 'userMessage', messageId },
          },
        }),
        boundEvent(runId, {
          type: 'thread',
          sequence: 3,
          thread: threadSummary({ id: threadId, revision: 3, support: { state: 'waiting' } }),
        }),
        boundEvent(runId, {
          type: 'message_start', sequence: 4, messageId: MESSAGE_ID_3, role: 'assistant', contentKind: 'markdown',
        }),
        boundEvent(runId, { type: 'message_end', sequence: 5, messageId: MESSAGE_ID_3, finishReason: 'complete' }),
      ]);
    }

    async function setup(threads: Record<string, unknown>[], {
      runResponse = supportRunResponse,
      capabilitiesResponse = () => featureCapabilitiesResponse('available'),
      now,
      wait,
    }: {
      runResponse?: typeof supportRunResponse;
      capabilitiesResponse?: () => Response;
      now?: () => number;
      wait?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
    } = {}) {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const requests: { url: string; body?: string }[] = [];
      const runRequests: AgentRunRequestWireV2[] = [];
      const toolResults: AgentToolResultRequestV2[] = [];
      let messagesPage: unknown;
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        const body = init?.body as string | undefined;
        requests.push({ url, body });
        if (url.endsWith('/capabilities')) return Promise.resolve(capabilitiesResponse());
        if (url.includes('/hints')) return Promise.resolve(disabledHintsResponse());
        if (url.endsWith('/wallet-snapshots')) return Promise.reject(new Error('The wallet is synchronized'));
        if (url.endsWith('/threads') && init?.method === 'POST') {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, thread: threadSummary(), created: true }));
        }
        if (url.endsWith('/threads')) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, threads: threads.map((thread) => ({ thread })) }));
        }
        if (url.includes('/messages?')) return Promise.resolve(jsonResponse(messagesPage));
        if (url.endsWith('/feedback')) return Promise.resolve(jsonResponse({ protocolVersion: 4, feedback: 'like' }));
        if (url.endsWith('/update')) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, thread: threadSummary({ title: 'Support', hasCustomTitle: true, isPinned: true }),
          }));
        }
        if (url.endsWith('/clear')) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, thread: threadSummary({ revision: 2 }), duplicate: false,
          }));
        }
        if (url.endsWith('/delete')) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, threadId: THREAD_ID, duplicate: false }));
        }
        if (url.endsWith('/tool-results')) {
          const result = JSON.parse(body!) as AgentToolResultRequestV2;
          toolResults.push(result);
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, runId: result.runId, toolCallId: result.toolCallId,
            clientToolResultId: result.clientToolResultId, accepted: true, duplicate: false,
          }));
        }
        if (url.endsWith('/runs')) {
          const request = JSON.parse(body!) as AgentRunRequestWireV2;
          runRequests.push(request);
          return Promise.resolve(runResponse(request, runRequests.length === 1 ? RUN_ID : RUN_ID_2));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      });
      const walletSession = new AgentV2WalletSession();
      const onUpdate = jest.fn();
      const runtime = new AgentV2Runtime({
        storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock as unknown as typeof fetch,
        onUpdate, walletSession, wait: wait ?? (() => Promise.resolve()), now,
      });
      // Wired as the SDK wires it
      runtime.setToolExecutor(new AgentV2WalletToolDispatcher({
        session: walletSession, getConsent: () => runtime.getConsent(), randomUuid: () => TOOL_RESULT_ID,
      }));
      await runtime.updateHostContext(supportHost());
      await runtime.getHints();
      await runtime.setChatActive(true);
      return {
        runtime, fetchMock, requests, runRequests, toolResults, storage, walletSession, onUpdate,
        setMessagesPage(page: unknown) {
          messagesPage = page;
        },
      };
    }

    it('refuses opening support when disabled and delivers replies to existing support', async () => {
      let isSupportHandoffEnabled = true;
      const capabilitiesResponse = jest.fn(() => jsonResponse({
        protocolVersion: 4,
        walletQuery: { status: 'disabled' },
        supportHandoff: { status: isSupportHandoffEnabled ? 'available' : 'disabled' },
      }));
      const { runtime, onUpdate, runRequests } = await setup([
        threadSummary({ id: THREAD_ID_2, support: { state: 'waiting' } }),
      ], { capabilitiesResponse, now: () => 0 });
      try {
        await runtime.listThreads();
        await expect(runtime.getSupportHandoffStatus()).resolves.toBe('available');
        expect(capabilitiesResponse).toHaveBeenCalledTimes(1);
        isSupportHandoffEnabled = false;

        await expect(runtime.startRun({
          expectedThreadRevision: 1, entryPoint: { kind: 'supportRequest', source: 'menu' },
          input: { kind: 'append', text: 'Contact support.' },
        })).resolves.toMatchObject({ state: 'failed' });
        expect(runRequests).toHaveLength(0);
        expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
          kind: 'runFailed', code: 'invalid_request', retryable: false,
        }));

        await expect(runtime.startRun({
          threadId: THREAD_ID_2, expectedThreadRevision: 1, input: { kind: 'append', text: 'Are you there?' },
        })).resolves.toMatchObject({ state: 'completed' });
        expect(runRequests.map(({ threadId }) => threadId)).toEqual([THREAD_ID_2]);
        expect(capabilitiesResponse).toHaveBeenCalledTimes(2);
      } finally {
        await runtime.destroy();
      }
    });

    it('routes a support ticket conflict through the source chat with its destination thread', async () => {
      const { runtime, onUpdate } = await setup([], {
        runResponse: () => jsonResponse({
          protocolVersion: 4,
          error: { code: 'support_ticket_open_elsewhere', retryable: false, threadId: THREAD_ID_2 },
        }, 409),
      });
      try {
        await expect(runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1,
          entryPoint: { kind: 'supportRequest', source: 'menu' },
          input: { kind: 'append', text: 'Contact support.' },
        })).resolves.toMatchObject({ state: 'failed', runId: undefined });
        expect(onUpdate).toHaveBeenCalledWith(expect.objectContaining({
          kind: 'runFailed', threadId: THREAD_ID, supportThreadId: THREAD_ID_2,
          code: 'support_ticket_open_elsewhere', retryable: false,
        }));
      } finally {
        await runtime.destroy();
      }
    });

    it('asks support, writes to it and rates its answer, telling it nothing about the wallet', async () => {
      const { runtime, requests, runRequests, toolResults, walletSession, setMessagesPage } = await setup([
        threadSummary({ id: THREAD_ID_2, revision: 4, messageCount: 3, support: { state: 'operator' } }),
      ]);
      try {
        await expect(runtime.listThreads()).resolves.toMatchObject({ threads: [{ thread: { id: THREAD_ID_2 } }] });
        await expect(runtime.createThread()).resolves.toMatchObject({ thread: { id: THREAD_ID } });
        await expect(runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, entryPoint: { kind: 'supportRequest', source: 'menu' },
          input: { kind: 'append', text: 'I need help' },
        })).resolves.toMatchObject({ state: 'completed' });
        // The support request's run left the thread waiting for an operator
        await expect(runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 3, input: { kind: 'append', text: 'Are you there?' },
        })).resolves.toMatchObject({ state: 'completed' });
        // The chat list told that an operator answers this one
        await expect(runtime.startRun({
          threadId: THREAD_ID_2, expectedThreadRevision: 4, input: { kind: 'append', text: 'Thank you' },
        })).resolves.toMatchObject({ state: 'completed' });
        setMessagesPage({
          protocolVersion: 4,
          thread: threadSummary({ revision: 5, messageCount: 4, support: { state: 'operator' } }),
          messages: [
            {
              id: MESSAGE_ID, threadId: THREAD_ID, role: 'event', status: 'complete', code: 'support_requested',
              createdAt: '2026-08-18T11:00:00.000Z',
            },
            {
              id: MESSAGE_ID_2, threadId: THREAD_ID, role: 'event', status: 'complete', code: 'operator_joined',
              createdAt: '2026-08-18T11:59:00.000Z', author: { operatorId: 'operator-id', name: 'Alice' },
            },
            {
              id: OPERATOR_MESSAGE_ID, threadId: THREAD_ID, role: 'operator', status: 'complete', text: 'Hello',
              createdAt: '2026-08-18T12:00:00.000Z', author: { operatorId: 'operator-id', name: 'Alice' },
            },
          ],
        });
        await expect(runtime.getMessages(THREAD_ID)).resolves.toMatchObject({ messages: [
          { role: 'event', code: 'support_requested' },
          { role: 'event', code: 'operator_joined' },
          { role: 'operator', text: 'Hello' },
        ] });
        await expect(runtime.setMessageFeedback(THREAD_ID, OPERATOR_MESSAGE_ID, 'like'))
          .resolves.toEqual({ protocolVersion: 4, feedback: 'like' });
        expect(requests).toContainEqual({
          url: `https://agent.test/api/v2/threads/${THREAD_ID}/messages/${OPERATOR_MESSAGE_ID}/feedback`,
          body: JSON.stringify({ protocolVersion: 4, feedback: 'like' }),
        });
        await settle();

        expect(runRequests.map(({ threadId, entryPoint }) => [threadId, entryPoint?.kind])).toEqual([
          [THREAD_ID, 'supportRequest'], [THREAD_ID, undefined], [THREAD_ID_2, undefined],
        ]);
        // Only the support request tells the operator about the app
        expect(runRequests[0].context).toMatchObject({
          supportContext: { network: 'mainnet', recentErrors: expect.any(Array) },
        });
        expect(runRequests[1].context).not.toHaveProperty('supportContext');
        runRequests.forEach((request) => {
          expect(request.context.permissions).toEqual(NO_CONSENT_REQUEST.context.permissions);
          expect(request.walletContext).toEqual(NO_CONSENT_REQUEST.walletContext);
          expect(request.capabilities).toEqual(NO_CONSENT_REQUEST.capabilities);
          expect(request).not.toHaveProperty('walletSnapshotRef');
          expect(request.context).not.toHaveProperty('activeWalletChains');
          expect(request.context).not.toHaveProperty('timeZone');
        });
        // The wallet query that would give support the wallet's addresses is refused
        expect(toolResults).toEqual([expect.objectContaining({
          toolCallId: TOOL_CALL_ID, status: 'rejected', error: { code: 'consent_required', retryable: false },
        })]);
        expect(requests.map(({ url }) => url)).not.toContain('https://agent.test/api/v2/wallet-snapshots');
        const sent = JSON.stringify(requests);
        ['view-account', 'EQ-view', 'T-view'].forEach((walletValue) => expect(sent).not.toContain(walletValue));

        // With the consent a support request goes with the wallet
        await runtime.acceptConsent();
        await expect(runtime.startRun({
          threadId: THREAD_ID_2, expectedThreadRevision: 4, entryPoint: { kind: 'supportRequest', source: 'menu' },
          input: { kind: 'append', text: 'I need help again' },
        })).resolves.toMatchObject({ state: 'completed' });
        expect(runRequests[3]).toMatchObject({
          entryPoint: { kind: 'supportRequest' },
          context: { permissions: { agentConsentAccepted: true }, timeZone: 'UTC' },
        });
        const wallet = walletSession.snapshot();
        expect(runRequests[3].walletContext).toEqual({
          mode: 'wallet',
          sessionId: wallet.sessionId,
          revision: wallet.revision,
          activeAccount: {
            accountRef: wallet.accountRefs.get('view-account'),
            state: 'active',
            isViewOnly: true,
            chains: ['ton', 'tron'],
            supportedActions: ['send', 'receive'],
          },
          activeNetwork: 'ton',
        });
      } finally {
        await runtime.destroy();
      }
    });

    it.each([
      ['a new chat', { input: { kind: 'append', text: 'Hello' } }],
      ['a starter hint', {
        entryPoint: { kind: 'emptyState', surface: 'agentTab', hintId: 'wallet.assets' },
        input: { kind: 'append', text: 'What do I hold?' },
      }],
      ['a chat without support', { threadId: THREAD_ID, input: { kind: 'append', text: 'Hello' } }],
      ['a chat whose support closed', { threadId: THREAD_ID_2, input: { kind: 'append', text: 'Hello' } }],
      ['a chat not read yet', {
        threadId: '44444444-4444-4444-8444-444444444447', input: { kind: 'append', text: 'Hello' },
      }],
      ['an edit in a chat with support', {
        threadId: THREAD_ID_3, input: { kind: 'edit', targetUserMessageId: MESSAGE_ID, text: 'Hello' },
      }],
      ['a regenerated answer in a chat with support', {
        threadId: THREAD_ID_3, input: { kind: 'regenerate', targetAssistantMessageId: MESSAGE_ID },
      }],
    ] as const)('asks for consent before a run to the Agent from %s, sending nothing', async (_name, command) => {
      const { runtime, fetchMock, runRequests } = await setup([
        threadSummary(),
        threadSummary({ id: THREAD_ID_2, support: { state: 'closed' } }),
        threadSummary({ id: THREAD_ID_3, support: { state: 'waiting' } }),
      ]);
      try {
        await runtime.listThreads();
        fetchMock.mockClear();

        await expect(runtime.startRun({ expectedThreadRevision: 1, ...command }))
          .rejects.toMatchObject({ code: 'consent_required' });
        await settle();
        expect(fetchMock).not.toHaveBeenCalled();

        // With the consent the same run goes with the wallet
        await runtime.acceptConsent();
        await expect(runtime.startRun({ expectedThreadRevision: 1, ...command }))
          .resolves.toMatchObject({ state: 'completed' });
        expect(runRequests).toEqual([expect.objectContaining({
          context: expect.objectContaining({ permissions: { agentConsentAccepted: true }, timeZone: 'UTC' }),
          walletContext: expect.objectContaining({ mode: 'wallet', activeNetwork: 'ton' }),
        })]);
      } finally {
        await runtime.destroy();
      }
    });

    it('refuses an automatic retry of a message to support that closed while the retry waited', async () => {
      let closeSupport!: () => Promise<void>;
      const { runtime, runRequests, setMessagesPage } = await setup(
        [threadSummary({ support: { state: 'waiting' } })],
        {
          runResponse: () => {
            throw new TypeError('Failed to fetch');
          },
          wait: () => closeSupport(),
        },
      );
      try {
        setMessagesPage({
          protocolVersion: 4, thread: threadSummary({ revision: 2, support: { state: 'closed' } }), messages: [],
        });
        closeSupport = () => runtime.getMessages(THREAD_ID).then(() => undefined);
        await runtime.listThreads();

        await expect(runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
        })).rejects.toMatchObject({ code: 'consent_required' });
        await settle();
        expect(runRequests).toHaveLength(1);
      } finally {
        await runtime.destroy();
      }
    });

    it('reads on a message to support whose stream broke before its first event, once support has closed', async () => {
      let closeSupport!: () => Promise<void>;
      const { runtime, runRequests, setMessagesPage } = await setup(
        [threadSummary({ support: { state: 'waiting' } })],
        {
          // The server answers the request, and its stream ends before any event
          runResponse: (request, runId) => (runRequests.length === 1
            ? ndjsonResponse([])
            : supportRunResponse(request, runId)),
          wait: () => closeSupport(),
        },
      );
      try {
        setMessagesPage({
          protocolVersion: 4, thread: threadSummary({ revision: 2, support: { state: 'closed' } }), messages: [],
        });
        closeSupport = () => runtime.getMessages(THREAD_ID).then(() => undefined);
        await runtime.listThreads();

        // The server may have taken the message, so its run is read on rather than refused
        await expect(runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
        })).resolves.toMatchObject({ state: 'completed' });
        expect(runRequests).toHaveLength(2);
        expect(runRequests[1].clientRunId).toBe(runRequests[0].clientRunId);
      } finally {
        await runtime.destroy();
      }
    });

    it('retries a message to support whose request the server answered, once support has closed', async () => {
      let isOffline = false;
      const { runtime, runRequests, setMessagesPage } = await setup(
        [threadSummary({ support: { state: 'waiting' } })],
        {
          // The server answers the request and its stream ends before any event; the reconnections then fail
          runResponse: (request, runId) => {
            if (runRequests.length === 1) {
              isOffline = true;
              return ndjsonResponse([]);
            }
            if (isOffline) throw new TypeError('Failed to fetch');
            return supportRunResponse(request, runId);
          },
        },
      );
      try {
        await runtime.listThreads();
        const failed = await runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
        });
        expect(failed.state).toBe('failed');
        setMessagesPage({
          protocolVersion: 4, thread: threadSummary({ revision: 2, support: { state: 'closed' } }), messages: [],
        });
        await runtime.getMessages(THREAD_ID);
        isOffline = false;
        const requestCountBeforeRetry = runRequests.length;

        // The server may have taken the message, so Retry reads its run on rather than refusing it
        await expect(runtime.retryRun(failed.clientRunId)).resolves.toMatchObject({ state: 'completed' });
        expect(runRequests.length).toBeGreaterThan(requestCountBeforeRetry);
        expect(runRequests.at(-1)!.clientRunId).toBe(failed.clientRunId);
      } finally {
        await runtime.destroy();
      }
    });

    it.each(['consentRead', 'capabilities', 'token'] as const)(
      'refuses a message to support built without consent once the user allows the Agent during its %s',
      async (moment) => {
        // The stored token expires at `DEVICE_TOKEN_EXPIRES_AT` and is renewed in its last minute
        let now = moment === 'token'
          ? Date.parse(DEVICE_TOKEN_EXPIRES_AT) - 3 * 60_000
          : Date.parse('2026-09-22T12:00:00.000Z');
        const { runtime, fetchMock, runRequests, storage } = await setup(
          [threadSummary({ support: { state: 'waiting' } })], { now: () => now },
        );
        const answer = fetchMock.getMockImplementation()!;
        const uploads: { value: AgentWalletSnapshotV1; resolve: (response: Response) => void }[] = [];
        let finishPreparation: (() => void) | undefined;
        fetchMock.mockImplementation((input, init) => {
          const url = getRequestUrl(input);
          if (url.endsWith('/wallet-snapshots')) {
            return new Promise((resolve) => {
              uploads.push({ value: JSON.parse(init!.body as string) as AgentWalletSnapshotV1, resolve });
            });
          }
          if (url.endsWith('/device-token')) {
            return new Promise((resolve) => {
              finishPreparation = () => resolve(jsonResponse({
                protocolVersion: 4, deviceId: DEVICE_ID, deviceToken: `adt_v2.${'b'.repeat(43)}`,
                expiresAt: '2099-01-02T00:00:00.000Z',
              }));
            });
          }
          return answer(input, init);
        });
        try {
          await runtime.listThreads();
          if (moment === 'consentRead') {
            const readItem = storage.getItem.bind(storage);
            jest.spyOn(storage, 'getItem').mockImplementationOnce(async (name) => {
              const value = await readItem(name);
              await new Promise<void>((resolve) => {
                finishPreparation = resolve;
              });
              return value;
            });
          } else if (moment === 'capabilities') {
            // The feature capabilities read with the hints are read again
            now += 5 * 60_000 + 1_000;
            fetchMock.mockImplementationOnce(() => new Promise((resolve) => {
              finishPreparation = () => resolve(featureCapabilitiesResponse('available'));
            }));
          } else {
            now += 150_000;
          }
          const command = {
            threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
          } as const;
          const run = runtime.startRun(command);
          await settle();
          expect(finishPreparation).toBeDefined();
          await runtime.acceptConsent();
          finishPreparation!();

          await expect(run).rejects.toMatchObject({ code: 'consent_required' });
          await settle();
          expect(runRequests).toHaveLength(0);

          // The run asked again is built with the consent, and waits for the wallet snapshot it allows
          const next = runtime.startRun(command);
          await settle();
          expect(uploads).toHaveLength(1);
          expect(runRequests).toHaveLength(0);
          const { instanceId, sessionId, revision, snapshotRevision } = uploads[0].value;
          const snapshotRef = { instanceId, sessionId, revision, snapshotRevision };
          uploads[0].resolve(jsonResponse({ snapshotRef }));
          await expect(next).resolves.toMatchObject({ state: 'completed' });
          expect(runRequests).toEqual([expect.objectContaining({
            context: expect.objectContaining({ permissions: { agentConsentAccepted: true } }),
            walletContext: expect.objectContaining({ mode: 'wallet', activeNetwork: 'ton' }),
            walletSnapshotRef: snapshotRef,
          })]);
        } finally {
          await runtime.destroy();
        }
      },
    );

    it('refuses a message to support that closed while its expiring token was renewed', async () => {
      // The stored token expires at `DEVICE_TOKEN_EXPIRES_AT` and is renewed in its last minute
      let now = Date.parse(DEVICE_TOKEN_EXPIRES_AT) - 3 * 60_000;
      const { runtime, fetchMock, runRequests, setMessagesPage } = await setup(
        [threadSummary({ support: { state: 'waiting' } })], { now: () => now },
      );
      const answer = fetchMock.getMockImplementation()!;
      let resolveToken: ((response: Response) => void) | undefined;
      let finishHistory: (() => void) | undefined;
      fetchMock.mockImplementation((input, init) => {
        const url = getRequestUrl(input);
        if (url.endsWith('/device-token')) {
          return new Promise((resolve) => {
            resolveToken = resolve;
          });
        }
        if (url.includes('/messages?')) {
          return new Promise((resolve) => {
            finishHistory = () => resolve(answer(input, init));
          });
        }
        return answer(input, init);
      });
      try {
        await runtime.listThreads();
        // The history is asked for with the current token and tells of the closed support only later
        const history = runtime.getMessages(THREAD_ID);
        await settle();
        now += 150_000;
        const run = runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
        });
        await settle();
        expect(resolveToken).toBeDefined();
        setMessagesPage({
          protocolVersion: 4, thread: threadSummary({ revision: 2, support: { state: 'closed' } }), messages: [],
        });
        finishHistory!();
        await history;
        resolveToken!(jsonResponse({
          protocolVersion: 4, deviceId: DEVICE_ID, deviceToken: `adt_v2.${'b'.repeat(43)}`,
          expiresAt: '2099-01-02T00:00:00.000Z',
        }));

        await expect(run).rejects.toMatchObject({ code: 'consent_required' });
        await settle();
        expect(runRequests).toHaveLength(0);
      } finally {
        await runtime.destroy();
      }
    });

    it('refuses a message to support that closed while its token was renewed after a 401', async () => {
      const { runtime, fetchMock, runRequests, setMessagesPage } = await setup(
        [threadSummary({ support: { state: 'waiting' } })],
      );
      const answer = fetchMock.getMockImplementation()!;
      let resolveToken!: (response: Response) => void;
      let isTokenRequested = false;
      fetchMock.mockImplementation((input, init) => {
        const url = getRequestUrl(input);
        if (url.endsWith('/device-token')) {
          isTokenRequested = true;
          return new Promise((resolve) => {
            resolveToken = resolve;
          });
        }
        if (url.endsWith('/runs') && !runRequests.length) {
          runRequests.push(JSON.parse(init!.body as string) as AgentRunRequestWireV2);
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, error: { code: 'device_token_invalid', retryable: false },
          }, 401));
        }
        return answer(input, init);
      });
      try {
        await runtime.listThreads();
        const run = runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
        });
        await settle();
        expect(isTokenRequested).toBe(true);
        setMessagesPage({
          protocolVersion: 4, thread: threadSummary({ revision: 2, support: { state: 'closed' } }), messages: [],
        });
        await runtime.getMessages(THREAD_ID);
        resolveToken(jsonResponse({
          protocolVersion: 4, deviceId: DEVICE_ID, deviceToken: `adt_v2.${'b'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));

        await expect(run).rejects.toMatchObject({ code: 'consent_required' });
        await settle();
        expect(runRequests).toHaveLength(1);
      } finally {
        await runtime.destroy();
      }
    });

    it('learns from a revision conflict that support closed and keeps it over an older summary', async () => {
      const { runtime, runRequests, setMessagesPage } = await setup(
        [threadSummary({ support: { state: 'waiting' } })],
        {
          runResponse: () => jsonResponse({
            protocolVersion: 4,
            error: {
              code: 'thread_revision_conflict', retryable: true, threadId: THREAD_ID,
              currentThread: threadSummary({ revision: 2, support: { state: 'closed' } }),
            },
          }, 409),
        },
      );
      try {
        await runtime.listThreads();
        // The server refused the message, and its support has closed: the message needs the consent now
        await expect(runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
        })).rejects.toMatchObject({ code: 'consent_required' });
        // A history read before the conflict answers late with the support still waiting
        setMessagesPage({
          protocolVersion: 4, thread: threadSummary({ revision: 1, support: { state: 'waiting' } }), messages: [],
        });
        await runtime.getMessages(THREAD_ID);

        await expect(runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 2, input: { kind: 'append', text: 'Hello' },
        })).rejects.toMatchObject({ code: 'consent_required' });
        await settle();
        expect(runRequests).toHaveLength(1);
      } finally {
        await runtime.destroy();
      }
    });

    it('lists the chats, but sends no search query to the Agent until the user allows it', async () => {
      const { runtime, fetchMock } = await setup([threadSummary()]);
      try {
        fetchMock.mockClear();
        for (const query of ['staking', 'x']) {
          await expect(runtime.listThreads({ query })).rejects.toMatchObject({ code: 'consent_required' });
        }
        expect(fetchMock).not.toHaveBeenCalled();

        await expect(runtime.listThreads()).resolves.toMatchObject({ threads: [{ thread: { id: THREAD_ID } }] });
        expect(fetchMock.mock.calls.map(([input]) => getRequestUrl(input))).toEqual([
          'https://agent.test/api/v2/threads',
        ]);
      } finally {
        await runtime.destroy();
      }
    });

    it('renames, pins, clears and deletes a chat without consent', async () => {
      const { runtime, fetchMock } = await setup([threadSummary()]);
      try {
        fetchMock.mockClear();
        await expect(runtime.updateThread(THREAD_ID, { title: 'Support', isPinned: true }))
          .resolves.toMatchObject({ thread: { title: 'Support', isPinned: true } });
        await expect(runtime.clearThread(THREAD_ID, 1)).resolves.toMatchObject({ thread: { revision: 2 } });
        await expect(runtime.deleteThread(THREAD_ID)).resolves.toMatchObject({ threadId: THREAD_ID });

        expect(fetchMock.mock.calls.map(([input]) => getRequestUrl(input))).toEqual([
          `https://agent.test/api/v2/threads/${THREAD_ID}/update`,
          `https://agent.test/api/v2/threads/${THREAD_ID}/clear`,
          `https://agent.test/api/v2/threads/${THREAD_ID}/delete`,
        ]);
      } finally {
        await runtime.destroy();
      }
    });

    it('retries a message to active support after the wallet context changes, still without the wallet', async () => {
      let isOffline = true;
      const { runtime, runRequests } = await setup([threadSummary({ support: { state: 'waiting' } })], {
        runResponse: (request, runId) => {
          if (isOffline) throw new TypeError('Failed to fetch');
          return supportRunResponse(request, runId);
        },
      });
      try {
        await runtime.listThreads();
        const failed = await runtime.startRun({
          threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
        });
        expect(failed.state).toBe('failed');
        const original = runRequests.at(-1)!;
        // The same wallet renamed moves the wallet context on, as a new run would see it
        const host = supportHost();
        host.accounts[0].label = 'Renamed';
        await runtime.updateHostContext(host);
        isOffline = false;
        const requestCountBeforeRetry = runRequests.length;

        await expect(runtime.retryRun(failed.clientRunId)).resolves.toMatchObject({ state: 'completed' });
        // The retry's own request, sent after the context changed
        expect(runRequests).toHaveLength(requestCountBeforeRetry + 1);
        const retried = runRequests[requestCountBeforeRetry];
        expect(retried.clientRunId).toBe(failed.clientRunId);
        // The same message to the same revision of the thread
        expect(retried).toMatchObject({
          threadId: original.threadId,
          expectedThreadRevision: original.expectedThreadRevision,
          input: original.input,
        });
        // Nothing of the wallet goes with it, as nothing went with the original
        expect(retried.context).toEqual(original.context);
        expect(retried.context).not.toHaveProperty('activeWalletChains');
        expect(retried.walletContext).toEqual(original.walletContext);
        expect(retried.capabilities).toEqual(original.capabilities);
        expect(retried).toMatchObject(NO_CONSENT_REQUEST);
        expect(retried).not.toHaveProperty('walletSnapshotRef');
      } finally {
        await runtime.destroy();
      }
    });

    it.each(['before', 'while'] as const)(
      'refuses a retry of a message to support that closed %s the retry prepares',
      async (moment) => {
        let now = Date.parse('2026-09-22T12:00:00.000Z');
        let isOffline = true;
        const { runtime, fetchMock, runRequests, setMessagesPage } = await setup(
          [threadSummary({ support: { state: 'waiting' } })],
          {
            runResponse: (request, runId) => {
              if (isOffline) throw new TypeError('Failed to fetch');
              return supportRunResponse(request, runId);
            },
            now: () => now,
          },
        );
        try {
          await runtime.listThreads();
          // The question outlives the feature capabilities read with the hints, which the retry reads again
          now += 60_000;
          const failed = await runtime.startRun({
            threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
          });
          expect(failed.state).toBe('failed');
          expect(runRequests.at(-1)).toMatchObject(NO_CONSENT_REQUEST);
          now += 4 * 60_000 + 1_000;
          setMessagesPage({
            protocolVersion: 4, thread: threadSummary({ revision: 2, support: { state: 'closed' } }), messages: [],
          });
          isOffline = false;
          let retry: Promise<unknown>;
          if (moment === 'before') {
            await runtime.getMessages(THREAD_ID);
            fetchMock.mockClear();
            retry = runtime.retryRun(failed.clientRunId);
          } else {
            let resolveCapabilities!: (response: Response) => void;
            fetchMock.mockImplementationOnce(() => new Promise((resolve) => {
              resolveCapabilities = resolve;
            }));
            retry = runtime.retryRun(failed.clientRunId);
            await settle();
            expect(getRequestUrl(fetchMock.mock.calls.at(-1)![0])).toBe('https://agent.test/api/v2/capabilities');
            await runtime.getMessages(THREAD_ID);
            fetchMock.mockClear();
            resolveCapabilities(featureCapabilitiesResponse('available'));
          }

          await expect(retry).rejects.toMatchObject({ code: 'consent_required' });
          // The refused request is gone, so a later Retry of it has nothing to send
          await expect(runtime.retryRun(failed.clientRunId)).resolves.toBeUndefined();
          await settle();
          if (moment === 'before') {
            // Refused at once, before even the feature capabilities it would read again
            expect(fetchMock).not.toHaveBeenCalled();
          } else {
            expect(fetchMock.mock.calls.map(([input]) => getRequestUrl(input)))
              .not.toContain('https://agent.test/api/v2/runs');
          }
        } finally {
          await runtime.destroy();
        }
      },
    );
  });

  describe('chat list without untouched news discussions', () => {
    const news = { eventId: 307, headline: 'Headline', publishedAt: '2026-10-19T08:00:00.000Z' };
    const makeId = (index: number) => `11111111-1111-4111-8111-${String(index).padStart(12, '0')}`;
    const makeChat = (index: number) => ({ thread: threadSummary({ id: makeId(index), messageCount: 2 }) });
    const makeUntouched = (index: number) => ({ thread: threadSummary({ id: makeId(index), news, messageCount: 1 }) });
    const makeDiscussed = (index: number) => ({ thread: threadSummary({ id: makeId(index), news, messageCount: 3 }) });

    async function listWith(
      respond: (cursor: string) => Response,
      run: (runtime: AgentV2Runtime, fetchMock: jest.Mock) => Promise<void>,
    ) {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const fetchMock = jest.fn((input: string | URL | Request) => Promise.resolve(
        respond(new URL(getRequestUrl(input)).searchParams.get('cursor') ?? 'first'),
      ));
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock as unknown as typeof fetch,
        onUpdate: jest.fn(),
      });
      try {
        await runtime.acceptConsent();
        await run(runtime, fetchMock);
      } finally {
        await runtime.destroy();
      }
    }

    it('collects the following pages\' chats up to the limit, with the cursor of the next unread page', async () => {
      const pages: Record<string, unknown> = {
        first: { protocolVersion: 4, threads: [makeUntouched(1), makeChat(2)], nextCursor: 'second' },
        second: { protocolVersion: 4, threads: [makeDiscussed(3), makeUntouched(4)], nextCursor: 'third' },
        third: { protocolVersion: 4, threads: [makeChat(5), makeUntouched(6), makeChat(7)], nextCursor: 'fourth' },
        fourth: { protocolVersion: 4, threads: [makeChat(8)] },
      };
      await listWith((cursor) => jsonResponse(pages[cursor]), async (runtime, fetchMock) => {
        // The third page joins whole, past the limit, so its last chat isn't lost
        await expect(runtime.listThreads({ limit: 3 })).resolves.toEqual({
          protocolVersion: 4,
          threads: [makeChat(2), makeDiscussed(3), makeChat(5), makeChat(7)],
          nextCursor: 'fourth',
        });
        expect(fetchMock).toHaveBeenCalledTimes(3);
        // The next request goes on from the page after them, to the end of the list
        await expect(runtime.listThreads({ cursor: 'fourth', limit: 3 }))
          .resolves.toEqual({ protocolVersion: 4, threads: [makeChat(8)] });
        expect(fetchMock).toHaveBeenCalledTimes(4);

        // Without a limit, a chat is enough
        await expect(runtime.listThreads())
          .resolves.toEqual({ protocolVersion: 4, threads: [makeChat(2)], nextCursor: 'second' });
        // A page of untouched discussions alone at the end of the list leaves the chats found before it
        await expect(runtime.listThreads({ cursor: 'second', limit: 10 })).resolves.toEqual({
          protocolVersion: 4, threads: [makeDiscussed(3), makeChat(5), makeChat(7), makeChat(8)],
        });
      });
    });

    it('leaves out a digest discussion with only its post and keeps one the user wrote in', async () => {
      const digest = {
        id: 'ru:2026-11-04T08:00:00.000Z',
        windowEnd: '2026-11-04T08:00:00.000Z',
        total: 24,
        top: [{ eventId: 42, headline: 'TON network update' }],
      };
      const makeDigest = (index: number, messageCount: number) => ({
        thread: threadSummary({ id: makeId(index), digest, messageCount }),
      });
      const page = { protocolVersion: 4, threads: [makeDigest(1, 1), makeDigest(2, 2), makeChat(3)] };
      await listWith(() => jsonResponse(page), async (runtime) => {
        await expect(runtime.listThreads({ limit: 3 }))
          .resolves.toEqual({ ...page, threads: [makeDigest(2, 2), makeChat(3)] });
      });
    });

    it('returns a page without untouched news discussions as the server gave it, after one request', async () => {
      const page = { protocolVersion: 4, threads: [makeChat(1)], nextCursor: 'second' };
      await listWith(() => jsonResponse(page), async (runtime, fetchMock) => {
        await expect(runtime.listThreads({ limit: 3 })).resolves.toEqual(page);
        expect(fetchMock).toHaveBeenCalledTimes(1);
      });
    });

    it('stops after its page limit with the chats it has and the cursor of the next page', async () => {
      await listWith((cursor) => {
        const index = cursor === 'first' ? 0 : Number(cursor);
        const threads = index ? [makeUntouched(index)] : [makeChat(100), makeUntouched(101)];
        return jsonResponse({ protocolVersion: 4, threads, nextCursor: String(index + 1) });
      }, async (runtime, fetchMock) => {
        await expect(runtime.listThreads({ limit: 3 }))
          .resolves.toEqual({ protocolVersion: 4, threads: [makeChat(100)], nextCursor: '11' });
        expect(fetchMock).toHaveBeenCalledTimes(11);
        await expect(runtime.listThreads({ cursor: '11', limit: 3 }))
          .resolves.toEqual({ protocolVersion: 4, threads: [], nextCursor: '22' });
        expect(new URL(getRequestUrl(fetchMock.mock.calls[11][0])).searchParams.get('cursor')).toBe('11');
      });
    });

    it('fails when a following page fails, rather than returning the chats found so far', async () => {
      await listWith((cursor) => (cursor === 'first'
        ? jsonResponse({ protocolVersion: 4, threads: [makeChat(1), makeUntouched(2)], nextCursor: 'second' })
        : jsonResponse({ protocolVersion: 4, error: { code: 'internal_error', retryable: false } }, 500)
      ), async (runtime, fetchMock) => {
        await expect(runtime.listThreads({ limit: 3 })).rejects.toThrow();
        expect(fetchMock).toHaveBeenCalledTimes(2);
      });
    });
  });

  it('creates and loads a news thread with its server post without starting a run', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const news = {
      eventId: 307,
      headline: '  Thread headline\nwith exact whitespace  ',
      body: 'The **full publication**.',
      sources: [{ name: 'MyPulse', url: 'https://t.me/mypulse/307' }],
      publishedAt: '2026-10-19T08:00:00.000Z',
    };
    const response = { protocolVersion: 4, thread: threadSummary({ news, messageCount: 1 }), created: true };
    const post = {
      id: MESSAGE_ID,
      threadId: THREAD_ID,
      role: 'assistant',
      status: 'complete',
      content: { kind: 'markdown', text: `**${news.headline}**\n\n${news.body}` },
      createdAt: news.publishedAt,
      newsPost: true,
    };
    const requests: { url: string; method?: string; body?: unknown }[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      requests.push({
        url,
        ...(init?.method && { method: init.method }),
        ...(init?.body && { body: JSON.parse(init.body as string) }),
      });
      if (url.includes('/news-feed?')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          locale: 'en',
          items: [{
            eventId: news.eventId,
            deliveredAt: '2026-10-19T09:00:00.000Z',
            headline: 'A different feed headline',
            body: 'MyPulse publication',
            sources: [],
          }],
        }));
      }
      if (url.endsWith('/threads')) return Promise.resolve(jsonResponse(response));
      if (url.endsWith(`/threads/${THREAD_ID}/messages?limit=100`)) {
        return Promise.resolve(jsonResponse({ protocolVersion: 4, thread: response.thread, messages: [post] }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    });
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    try {
      await runtime.acceptConsent();
      const feed = await runtime.getNewsFeed({ lang: 'ru' });
      const item = feed.items[0];
      const created = await runtime.createThread({ news: { eventId: item.eventId, locale: feed.locale } });
      expect(created).toEqual(response);
      expect(created.thread.news!.headline).not.toBe(item.headline);
      await expect(runtime.getMessages(created.thread.id)).resolves.toEqual({
        thread: response.thread, messages: [post], nextCursor: undefined,
      });

      expect(requests.find(({ url }) => url.endsWith('/threads'))).toEqual({
        url: 'https://agent.test/api/v2/threads',
        method: 'POST',
        body: { protocolVersion: 4, news: { eventId: news.eventId, locale: 'en' } },
      });
      expect(requests.filter(({ url }) => url.endsWith('/runs'))).toHaveLength(0);
    } finally {
      await runtime.destroy();
    }
  });

  it('creates a digest thread with its tapped follow-up and rejects a missing digest as unavailable', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const digest = {
      id: 'ru:2026-11-04T08:00:00.000Z',
      windowEnd: '2026-11-04T08:00:00.000Z',
      total: 24,
      top: [{ eventId: 42, headline: 'TON network update' }],
    };
    const response = { protocolVersion: 4, thread: threadSummary({ digest, messageCount: 1 }), created: true };
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse({ protocolVersion: 4, error: { code: 'digest_unavailable', retryable: false } }, 404),
    )).mockResolvedValueOnce(jsonResponse(response));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    try {
      await runtime.acceptConsent();

      await expect(runtime.createThread({ digest: { id: digest.id, followup: 'What changed?' } }))
        .resolves.toEqual(response);
      await expect(runtime.createThread({ digest: { id: 'ru:2026-11-05T08:00:00.000Z' } }))
        .rejects.toMatchObject({ name: 'AgentV2HttpError', code: 'digest_unavailable', retryable: false });

      expect(fetchMock.mock.calls.map(([input, init]) => [getRequestUrl(input), JSON.parse(init!.body as string)]))
        .toEqual([
          [
            'https://agent.test/api/v2/threads',
            { protocolVersion: 4, digest: { id: digest.id, followup: 'What changed?' } },
          ],
          ['https://agent.test/api/v2/threads', { protocolVersion: 4, digest: { id: 'ru:2026-11-05T08:00:00.000Z' } }],
        ]);
    } finally {
      await runtime.destroy();
    }
  });

  it.each([true, false])('creates or reuses an empty chat thread with created=%s', async (created) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const response = { protocolVersion: 4, thread: threadSummary(), created };
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse(response),
    ));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    await expect(runtime.createThread()).resolves.toEqual(response);

    const [[input, init]] = fetchMock.mock.calls;
    expect(getRequestUrl(input)).toBe('https://agent.test/api/v2/threads');
    expect(init!.method).toBe('POST');
    expect(new Headers(init!.headers).get('Content-Type')).toBe('application/json');
    expect(JSON.parse(init!.body as string)).toEqual({ protocolVersion: 4 });
    await runtime.destroy();
  });

  it('updates a chat title and pin, and sends null and false when resetting them', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const onUpdate = jest.fn();
    const updatedThread = threadSummary({ title: 'My chat', icon: '💎', hasCustomTitle: true, isPinned: true });
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(jsonResponse({
      protocolVersion: 4, thread: updatedThread,
    })));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate,
    });
    await runtime.acceptConsent();

    await expect(runtime.updateThread(THREAD_ID, { title: 'My chat', isPinned: true }))
      .resolves.toEqual({ protocolVersion: 4, thread: updatedThread });
    expect(onUpdate).toHaveBeenCalledWith({ kind: 'threadChanged', threadId: THREAD_ID, thread: updatedThread });
    // eslint-disable-next-line no-null/no-null -- A null title resets the custom chat title
    await runtime.updateThread(THREAD_ID, { title: null, isPinned: false });

    expect(fetchMock.mock.calls.map(([input]) => getRequestUrl(input))).toEqual([
      `https://agent.test/api/v2/threads/${THREAD_ID}/update`,
      `https://agent.test/api/v2/threads/${THREAD_ID}/update`,
    ]);
    expect(fetchMock.mock.calls.map(([, init]) => ({ method: init!.method, body: JSON.parse(init!.body as string) })))
      .toEqual([
        { method: 'POST', body: { protocolVersion: 4, title: 'My chat', isPinned: true } },
        // eslint-disable-next-line no-null/no-null -- A null title resets the custom chat title
        { method: 'POST', body: { protocolVersion: 4, title: null, isPinned: false } },
      ]);
    await runtime.destroy();
  });

  it.each(['clear', 'delete'] as const)(
    'returns a delayed thread update after a thread %s without publishing its stale summary', async (operation) => {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const onUpdate = jest.fn();
      let resolveUpdate!: (response: Response) => void;
      let markUpdateRequested!: () => void;
      const updateRequested = new Promise<void>((resolve) => {
        markUpdateRequested = resolve;
      });
      const fetchMock = jest.fn((input: string | URL | Request) => {
        const url = getRequestUrl(input);
        if (url.endsWith(`/threads/${THREAD_ID}/update`)) {
          markUpdateRequested();
          return new Promise<Response>((resolve) => {
            resolveUpdate = resolve;
          });
        }
        if (url.endsWith(`/threads/${THREAD_ID}/clear`)) {
          return Promise.resolve(jsonResponse({
            protocolVersion: 4, thread: threadSummary({ revision: 2 }), duplicate: false,
          }));
        }
        if (url.endsWith(`/threads/${THREAD_ID}/delete`)) {
          return Promise.resolve(jsonResponse({ protocolVersion: 4, threadId: THREAD_ID, duplicate: false }));
        }
        return Promise.reject(new Error(`Unexpected URL ${url}`));
      });
      const runtime = new AgentV2Runtime({
        storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock as unknown as typeof fetch, onUpdate,
      });
      await runtime.acceptConsent();

      const update = runtime.updateThread(THREAD_ID, { title: 'Renamed chat', isPinned: true });
      await updateRequested;
      if (operation === 'clear') await runtime.clearThread(THREAD_ID, 1);
      else await runtime.deleteThread(THREAD_ID);
      const publishedChanges = onUpdate.mock.calls.filter(([event]) => event.kind === 'threadChanged');
      const response = {
        protocolVersion: 4,
        thread: threadSummary({ title: 'Renamed chat', hasCustomTitle: true, isPinned: true }),
      };
      resolveUpdate(jsonResponse(response));

      await expect(update).resolves.toEqual(response);
      expect(onUpdate.mock.calls.filter(([event]) => event.kind === 'threadChanged')).toEqual(publishedChanges);
      await runtime.destroy();
    },
  );

  it.each([false, true])('deletes a chat thread with a client operation id and duplicate=%s', async (duplicate) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const response = { protocolVersion: 4, threadId: THREAD_ID, duplicate };
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse(response),
    ));
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
      randomUuid: () => CLIENT_RUN_ID,
    });
    await runtime.acceptConsent();

    await expect(runtime.deleteThread(THREAD_ID)).resolves.toEqual(response);

    const [[input, init]] = fetchMock.mock.calls;
    expect(getRequestUrl(input)).toBe(`https://agent.test/api/v2/threads/${THREAD_ID}/delete`);
    expect(init!.method).toBe('POST');
    expect(JSON.parse(init!.body as string)).toEqual({ protocolVersion: 4, clientOperationId: CLIENT_RUN_ID });
    await runtime.destroy();
  });

  it.each(['network error', 'timeout'] as const)(
    'reuses an unanswered delete operation after a %s independently of another thread', async (failure) => {
      if (failure === 'timeout') jest.useFakeTimers();
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const requests: Array<{ threadId: string; clientOperationId: string }> = [];
      const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
        const url = getRequestUrl(input);
        const threadId = url.includes(THREAD_ID_2) ? THREAD_ID_2 : THREAD_ID;
        const { clientOperationId } = JSON.parse(init!.body as string) as { clientOperationId: string };
        requests.push({ threadId, clientOperationId });
        const attempt = requests.filter((request) => request.threadId === threadId).length;
        if (threadId === THREAD_ID && attempt === 1) {
          if (failure === 'network error') return Promise.reject(new TypeError('Failed to fetch'));
          return new Promise<Response>((_resolve, reject) => {
            init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason));
          });
        }
        return Promise.resolve(jsonResponse({ protocolVersion: 4, threadId, duplicate: attempt === 2 }));
      });
      const ids = [CLIENT_RUN_ID, CLIENT_RUN_ID_2, MESSAGE_ID];
      const runtime = new AgentV2Runtime({
        storage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: fetchMock as unknown as typeof fetch,
        onUpdate: jest.fn(),
        randomUuid: () => ids.shift()!,
        requestTimeoutMs: 1_000,
      });
      try {
        await runtime.acceptConsent();
        const deletion = runSafeAgentV2Operation(() => runtime.deleteThread(THREAD_ID));
        if (failure === 'timeout') await jest.advanceTimersByTimeAsync(1_000);
        await expect(deletion).resolves.toEqual({ ok: false, error: { code: 'network_error', retryable: true } });
        await runtime.deleteThread(THREAD_ID_2);
        await expect(runtime.deleteThread(THREAD_ID)).resolves.toEqual({
          protocolVersion: 4, threadId: THREAD_ID, duplicate: true,
        });
        await runtime.deleteThread(THREAD_ID);

        expect(requests.map(({ threadId }) => threadId)).toEqual([THREAD_ID, THREAD_ID_2, THREAD_ID, THREAD_ID]);
        expect(requests[1].clientOperationId).not.toBe(requests[0].clientOperationId);
        expect(requests[2]).toEqual(requests[0]);
        expect(requests[3].clientOperationId).not.toBe(requests[0].clientOperationId);
      } finally {
        await runtime.destroy();
        if (failure === 'timeout') jest.useRealTimers();
      }
    },
  );

  it.each([
    {
      status: 503,
      response: { protocolVersion: 4, error: { code: 'internal_error', retryable: true } },
      error: { code: 'internal_error' },
    },
    { status: 400, response: { protocolVersion: 4 }, error: { name: 'AgentV2ContractError' } },
  ])('discards an unanswered delete operation after an HTTP $status response', async ({ status, response, error }) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(jsonResponse({
      protocolVersion: 4, threadId: THREAD_ID, duplicate: false,
    })))
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce(jsonResponse(response, status));
    const ids = [CLIENT_RUN_ID, CLIENT_RUN_ID_2];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: jest.fn(),
      randomUuid: () => ids.shift()!,
    });
    await runtime.acceptConsent();

    await expect(runtime.deleteThread(THREAD_ID)).rejects.toThrow();
    await expect(runtime.deleteThread(THREAD_ID)).rejects.toMatchObject(error);
    await runtime.deleteThread(THREAD_ID);

    const requests = fetchMock.mock.calls.map(([, init]) => JSON.parse(init!.body as string) as {
      clientOperationId: string;
    });
    expect(requests[1]).toEqual(requests[0]);
    expect(requests[2].clientOperationId).not.toBe(requests[0].clientOperationId);
    await runtime.destroy();
  });

  it('restores persisted capacity failures from message history', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn((input: string | URL | Request) => {
      const url = getRequestUrl(input);
      if (url.includes('/messages?')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary(),
          messages: [{
            id: MESSAGE_ID,
            threadId: THREAD_ID,
            role: 'user',
            status: 'complete',
            content: { kind: 'markdown', text: 'Try the Agent' },
            createdAt: '2026-08-15T12:00:00.000Z',
          }, {
            id: MESSAGE_ID_2,
            threadId: THREAD_ID,
            role: 'assistant',
            status: 'error',
            runId: RUN_ID,
            error: { code: 'agent_capacity_exhausted', retryable: true },
            createdAt: '2026-08-15T12:00:01.000Z',
          }, {
            id: MESSAGE_ID_3,
            threadId: THREAD_ID,
            role: 'assistant',
            status: 'error',
            runId: RUN_ID_2,
            error: { code: 'provider_error', retryable: true },
            createdAt: '2026-08-15T12:00:02.000Z',
          }],
        }));
      }
      return Promise.reject(new Error(`Unexpected request: ${url}`));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();

    const hydration = await runtime.getMessages(THREAD_ID);

    expect(hydration.messages.map(({ id }) => id)).toEqual([MESSAGE_ID, MESSAGE_ID_2, MESSAGE_ID_3]);
  });

  it('rejects message hydration that changes the requested thread binding', async () => {
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          deviceId: JSON.parse(init?.body as string).deviceId,
          deviceToken: `adt_v2.${'a'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      return Promise.resolve(jsonResponse({
        protocolVersion: 4,
        thread: threadSummary({ id: THREAD_ID_2 }),
        messages: [],
      }));
    }) as unknown as typeof fetch;
    const runtime = new AgentV2Runtime({
      storage: createMemoryStorage(),
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: () => {},
      randomUuid: () => DEVICE_ID,
    });
    await runtime.acceptConsent();

    await expect(runtime.getMessages(THREAD_ID)).rejects.toMatchObject({
      code: 'invalid_event',
      retryable: false,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('AgentV2Runtime support events', () => {
  let runtime: AgentV2Runtime;
  let fetchMock: jest.MockedFunction<typeof fetch>;
  let updates: AgentV2ClientUpdate[];
  let storage: Storage;

  beforeEach(async () => {
    jest.useFakeTimers();
    sessionStorage.clear();
    storage = createMemoryStorage();
    await storeIdentity(storage);
    updates = [];
    fetchMock = jest.fn();
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock,
      onUpdate: (update) => updates.push(update), wait: pauseWithAbortSignal,
    });
    await runtime.acceptConsent();
    await runtime.updateHostContext(receiveHost('ton') as AgentV2HostContextSnapshot);
    updates.length = 0;
  });

  afterEach(async () => {
    await runtime.destroy();
    jest.useRealTimers();
  });

  it('opens after ready, ignores unknown events and shares one connection until the last consumer leaves', async () => {
    const stream = openNdjsonResponse([]);
    fetchMock.mockResolvedValue(stream.response);
    runtime.setSupportEventsRequested('first-chat', true);
    runtime.setSupportEventsRequested('second-chat', true);
    await jest.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://agent.test/api/v2/threads/support-events');
    expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get('Authorization'))
      .toBe(`Bearer adt_v2.${'a'.repeat(43)}`);
    expect(updates).not.toContainEqual({ kind: 'supportEventsState', isOpen: true });

    stream.send([
      { type: 'ready' },
      { type: 'future_support_event', payload: { optional: true } },
      { type: 'support_changed', threadId: THREAD_ID },
      { type: 'heartbeat' },
    ]);
    await jest.advanceTimersByTimeAsync(0);
    expect(updates.filter((update) => update.kind === 'supportChanged'))
      .toEqual([{ kind: 'supportChanged', threadId: THREAD_ID }]);
    expect(updates).toContainEqual({ kind: 'supportEventsState', isOpen: true });

    runtime.setSupportEventsRequested('first-chat', false);
    await jest.advanceTimersByTimeAsync(1000);
    expect(stream.getIsCancelled()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    runtime.setSupportEventsRequested('second-chat', false);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(stream.getIsCancelled()).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(updates.at(-1)).toEqual({ kind: 'supportEventsState', isOpen: false });
  });

  it.each(['disconnect', 'network', 'status', 'contentType'] as const)(
    'reconnects after %s only after its retry delay', async (failure) => {
      if (failure === 'network') fetchMock.mockRejectedValue(new TypeError('Network unavailable'));
      else if (failure === 'disconnect') fetchMock.mockResolvedValue(ndjsonResponse([]));
      else fetchMock.mockResolvedValue(jsonResponse({}, failure === 'status' ? 503 : 200));
      runtime.setSupportEventsRequested('chat', true);
      await jest.advanceTimersByTimeAsync(0);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    },
  );

  it.each(['network failure', 'ready-only EOF'])(
    'increases reconnect delays from one second and caps them at thirty seconds after %s', async (failure) => {
      if (failure === 'network failure') fetchMock.mockRejectedValue(new TypeError('Network unavailable'));
      else fetchMock.mockImplementation(() => Promise.resolve(ndjsonResponse([{ type: 'ready' }])));
      runtime.setSupportEventsRequested('chat', true);
      await jest.advanceTimersByTimeAsync(0);
      let requestCount = 1;
      for (const delay of [1000, 2000, 4000, 8000, 16_000, 30_000, 30_000]) {
        await jest.advanceTimersByTimeAsync(delay - 1);
        expect(fetchMock).toHaveBeenCalledTimes(requestCount);
        await jest.advanceTimersByTimeAsync(1);
        requestCount += 1;
        expect(fetchMock).toHaveBeenCalledTimes(requestCount);
      }
    },
  );

  it('resets reconnect delay after a heartbeat on an opened stream', async () => {
    const stream = openNdjsonResponse([{ type: 'ready' }]);
    fetchMock.mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockRejectedValueOnce(new TypeError('Network unavailable'))
      .mockResolvedValueOnce(stream.response)
      .mockImplementation(() => Promise.resolve(ndjsonResponse([{ type: 'ready' }])));
    runtime.setSupportEventsRequested('chat', true);
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(1000);
    await jest.advanceTimersByTimeAsync(2000);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(20_000);
    stream.finish([{ type: 'heartbeat' }]);
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    await jest.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it.each([404, 429])('retries HTTP %s no sooner than thirty seconds', async (status) => {
    fetchMock.mockResolvedValue(jsonResponse({}, status));
    runtime.setSupportEventsRequested('chat', true);
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(29_999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('closes after forty-five seconds without a frame and reconnects after the delay', async () => {
    const first = openNdjsonResponse([{ type: 'ready' }]);
    const second = openNdjsonResponse([{ type: 'ready' }]);
    fetchMock.mockResolvedValueOnce(first.response).mockResolvedValue(second.response);
    runtime.setSupportEventsRequested('chat', true);
    await jest.advanceTimersByTimeAsync(20_000);
    first.send([{ type: 'heartbeat' }]);
    await jest.advanceTimersByTimeAsync(0);
    await jest.advanceTimersByTimeAsync(44_999);
    expect(first.getIsCancelled()).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(updates.at(-1)).toEqual({ kind: 'supportEventsState', isOpen: true });
    await jest.advanceTimersByTimeAsync(1);
    expect(first.getIsCancelled()).toBe(true);
    expect(updates.at(-1)).toEqual({ kind: 'supportEventsState', isOpen: false });
    await jest.advanceTimersByTimeAsync(999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await jest.advanceTimersByTimeAsync(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(updates.at(-1)).toEqual({ kind: 'supportEventsState', isOpen: true });
  });

  it('refreshes an unauthorized bearer token through device-token issuance', async () => {
    const stream = openNdjsonResponse([{ type: 'ready' }]);
    const authorizations: (string | null)[] = [];
    fetchMock.mockImplementation((input, init) => {
      if (getRequestUrl(input).endsWith('/device-token')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4, deviceId: DEVICE_ID, deviceToken: `adt_v2.${'b'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      authorizations.push(new Headers(init?.headers).get('Authorization'));
      return Promise.resolve(authorizations.length === 1 ? jsonResponse({}, 401) : stream.response);
    });
    runtime.setSupportEventsRequested('chat', true);
    await jest.advanceTimersByTimeAsync(0);
    expect(authorizations).toEqual([`Bearer adt_v2.${'a'.repeat(43)}`, `Bearer adt_v2.${'b'.repeat(43)}`]);
    expect(fetchMock.mock.calls.filter(([input]) => getRequestUrl(input).endsWith('/device-token'))).toHaveLength(1);
    expect(updates.at(-1)).toEqual({ kind: 'supportEventsState', isOpen: true });
  });

  it('limits unauthorized recovery until ready and spaces repeated 401 responses by thirty seconds', async () => {
    let tokenCount = 0;
    const attemptTimes: number[] = [];
    let shouldAcceptStream = false;
    const stream = openNdjsonResponse([{ type: 'ready' }]);
    fetchMock.mockImplementation((input) => {
      if (getRequestUrl(input).endsWith('/device-token')) {
        tokenCount += 1;
        return Promise.resolve(jsonResponse({
          protocolVersion: 4, deviceId: DEVICE_ID, deviceToken: `adt_v2.${'b'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      attemptTimes.push(Date.now());
      return Promise.resolve(shouldAcceptStream ? stream.response : jsonResponse({}, 401));
    });
    runtime.setSupportEventsRequested('chat', true);
    await jest.advanceTimersByTimeAsync(180_000);
    expect(tokenCount).toBe(1);
    expect(attemptTimes).toHaveLength(8);
    expect(attemptTimes.slice(2).map((time, index) => time - attemptTimes[index + 1]))
      .toEqual([30_000, 30_000, 30_000, 30_000, 30_000, 30_000]);
    shouldAcceptStream = true;
    await jest.advanceTimersByTimeAsync(30_000);
    expect(updates.at(-1)).toEqual({ kind: 'supportEventsState', isOpen: true });
    shouldAcceptStream = false;
    stream.finish([]);
    await jest.advanceTimersByTimeAsync(30_000);
    expect(tokenCount).toBe(2);
    await jest.advanceTimersByTimeAsync(60_000);
    expect(tokenCount).toBe(2);
  });

  it('does not repeat token recovery if an authorized stream fails before ready', async () => {
    let tokenCount = 0;
    let streamCount = 0;
    fetchMock.mockImplementation((input) => {
      if (getRequestUrl(input).endsWith('/device-token')) {
        tokenCount += 1;
        return Promise.resolve(jsonResponse({
          protocolVersion: 4, deviceId: DEVICE_ID, deviceToken: `adt_v2.${'b'.repeat(43)}`,
          expiresAt: DEVICE_TOKEN_EXPIRES_AT,
        }));
      }
      streamCount += 1;
      return Promise.resolve(streamCount === 2 ? ndjsonResponse([]) : jsonResponse({}, 401));
    });
    runtime.setSupportEventsRequested('chat', true);
    await jest.advanceTimersByTimeAsync(180_000);
    expect(tokenCount).toBe(1);
  });

  it('opens for a support chat before the Agent consent and closes the stream on resetAgentV2', async () => {
    await runtime.destroy({ shouldClearPersistentIdentity: true });
    await storeIdentity(storage);
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock,
      onUpdate: (update) => updates.push(update), wait: pauseWithAbortSignal,
    });
    const stream = openNdjsonResponse([{ type: 'ready' }]);
    fetchMock.mockResolvedValue(stream.response);
    // Support works without the Agent's consent, so its replies come live before the user allows the Agent
    runtime.setSupportEventsRequested('chat', true);
    await jest.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe('https://agent.test/api/v2/threads/support-events');
    await runtime.acceptConsent();
    await jest.advanceTimersByTimeAsync(0);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const destroy = jest.spyOn(service, 'destroyAgentV2').mockImplementation((options) => runtime.destroy(options));
    const getEnvironment = jest.spyOn(environment, 'getEnvironment')
      .mockReturnValue({ ...environment.getEnvironment(), isAgentV2Enabled: false });
    try {
      await resetAgentV2();
      await jest.advanceTimersByTimeAsync(60_000);
      expect(stream.getIsCancelled()).toBe(true);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      destroy.mockRestore();
      getEnvironment.mockRestore();
    }
  });

  it.each(['authority', 'walletContext'] as const)(
    'reopens for authority changes and keeps the connection for wallet context changes: %s', async (context) => {
      const first = openNdjsonResponse([{ type: 'ready' }]);
      const second = openNdjsonResponse([{ type: 'ready' }]);
      fetchMock.mockResolvedValueOnce(first.response).mockResolvedValue(second.response);
      runtime.setSupportEventsRequested('chat', true);
      await jest.advanceTimersByTimeAsync(0);
      const host = receiveHost(context === 'authority' ? 'tron' : 'ton') as AgentV2HostContextSnapshot;
      if (context === 'walletContext') host.accounts[0].label = 'Updated wallet';
      await runtime.updateHostContext(host);
      await jest.advanceTimersByTimeAsync(1000);
      const hasAuthorityChanged = context === 'authority';
      expect(first.getIsCancelled()).toBe(hasAuthorityChanged);
      expect(fetchMock).toHaveBeenCalledTimes(hasAuthorityChanged ? 2 : 1);
      expect(updates.filter((update) => update.kind === 'supportEventsState')).toEqual(hasAuthorityChanged ? [
        { kind: 'supportEventsState', isOpen: false },
        { kind: 'supportEventsState', isOpen: true },
        { kind: 'supportEventsState', isOpen: false },
        { kind: 'supportEventsState', isOpen: true },
      ] : [
        { kind: 'supportEventsState', isOpen: false },
        { kind: 'supportEventsState', isOpen: true },
      ]);
    },
  );
});

describe('AgentV2Runtime thread cache', () => {
  let runtime: AgentV2Runtime;
  let fetchMock: jest.MockedFunction<typeof fetch>;

  beforeEach(async () => {
    await clearThreadCache();
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    fetchMock = jest.fn();
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    await runtime.acceptConsent();
  });

  afterEach(async () => {
    await runtime.destroy();
    await clearThreadCache();
    jest.mocked(idb.get).mockClear();
    jest.mocked(idb.set).mockClear();
    mockUseThreadCacheStore.mockClear();
  });

  it('persists each news view for offline restart without caching failures or older pages', async () => {
    const request = { lang: 'en-US', digestHour: 9, digestMinute: 0 as const, timeZone: 'UTC' };
    for (const view of ['all', 'digests'] as const) {
      fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, locale: 'en', items: [], digests: [] }));
      const page = await runtime.getNewsFeed({ ...request, view });
      await expect(runtime.getCachedNewsFeed({ ...request, view })).resolves.toEqual(page);
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
    fetchMock.mockRejectedValue(new TypeError('Load failed'));
    await expect(runtime.getNewsFeed(request)).rejects.toThrow('Load failed');
    await expect(runtime.getCachedNewsFeed(request)).resolves.toEqual({ locale: 'en', items: [], digests: [] });
    await expect(runtime.getCachedNewsFeed({ ...request, lang: 'ru' })).resolves.toBeUndefined();
    await expect(runtime.getCachedNewsFeed({ ...request, digestHour: 10 })).resolves.toBeUndefined();
    await expect(runtime.getCachedNewsFeed({ ...request, timeZone: 'Europe/Moscow' })).resolves.toBeUndefined();
    await expect(runtime.getCachedNewsFeed({ ...request, cursor: 'older' })).resolves.toBeUndefined();
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, locale: 'en', items: [], nextCursor: 'more' }));
    await runtime.getNewsFeed({ ...request, cursor: 'older' });
    await expect(runtime.getCachedNewsFeed(request)).resolves.toEqual({ locale: 'en', items: [], digests: [] });
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    await runtime.destroy();
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    await expect(runtime.getCachedNewsFeed(request)).resolves.toEqual({ locale: 'en', items: [], digests: [] });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    await runtime.destroy({ shouldClearPersistentIdentity: true });
    await expect(runtime.getCachedNewsFeed(request)).resolves.toBeUndefined();
  });

  it.each(['all', 'digests'] as const)('keeps successful %s news when a newer request fails', async (view) => {
    const request = { lang: 'en', view };
    let resumeFirst!: (response: Response) => void;
    let notifyFirstStarted!: NoneToVoidFunction;
    const firstStarted = new Promise<void>((resolve) => {
      notifyFirstStarted = resolve;
    });
    fetchMock.mockImplementationOnce(() => {
      notifyFirstStarted();
      return new Promise<Response>((resolve) => {
        resumeFirst = resolve;
      });
    });
    fetchMock.mockRejectedValueOnce(new TypeError('Load failed'));
    const first = runtime.getNewsFeed(request);
    await firstStarted;
    await expect(runtime.getNewsFeed(request)).rejects.toThrow('Load failed');
    resumeFirst(jsonResponse({ protocolVersion: 4, locale: 'en', items: [], digests: [] }));
    const page = await first;
    await expect(runtime.getCachedNewsFeed(request)).resolves.toEqual(page);
  });

  it('does not deliver a pending news cache read after the runtime is retired', async () => {
    const request = { lang: 'en' };
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, locale: 'en', items: [] }));
    await runtime.getNewsFeed(request);
    await expect(runtime.getCachedNewsFeed(request)).resolves.toBeDefined();
    let resumeRead!: NoneToVoidFunction;
    let notifyReadStarted!: NoneToVoidFunction;
    const readStarted = new Promise<void>((resolve) => {
      notifyReadStarted = resolve;
    });
    jest.mocked(idb.get).mockImplementationOnce((key) => {
      const record = typeof key === 'string' ? mockThreadCacheStore.get(key) : undefined;
      notifyReadStarted();
      return new Promise((resolve) => {
        resumeRead = () => resolve(record);
      });
    });
    const pending = runtime.getCachedNewsFeed(request);
    await readStarted;
    await runtime.destroy();
    resumeRead();
    await expect(pending).resolves.toBeUndefined();
  });

  it('caches only unfiltered first pages and reads snapshots without network requests', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4,
      threads: [{ thread: threadSummary({ messageCount: 1 }), preview: 'Cached preview' }],
      nextCursor: 'next-threads',
    }));
    const firstPage = await runtime.listThreads();
    await expect(runtime.getCachedThreads()).resolves.toEqual(firstPage.threads);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, thread: threadSummary({ messageCount: 1 }), messages: [{
        id: MESSAGE_ID, threadId: THREAD_ID, role: 'user', status: 'complete',
        content: { kind: 'markdown', text: 'Cached message' }, createdAt: '2026-08-15T12:00:00.000Z',
      }], nextCursor: 'older-messages',
    }));
    const messages = await runtime.getMessages(THREAD_ID);
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toEqual({
      thread: messages.thread, messages: messages.messages, hasOlder: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);

    for (const params of [{ cursor: 'older' }, { query: 'search' }]) {
      fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, threads: [] }));
      await runtime.listThreads(params);
      await expect(runtime.getCachedThreads()).resolves.toEqual(firstPage.threads);
    }
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, thread: threadSummary(), messages: [] }));
    await runtime.getMessages(THREAD_ID, 'older');
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toEqual({
      thread: messages.thread, messages: messages.messages, hasOlder: true,
    });
  });

  it('caches operator photos by the full address the history gives', async () => {
    const author = { operatorId: 'operator-id', name: 'Alice' };
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, thread: threadSummary({ messageCount: 1 }), messages: [{
        id: MESSAGE_ID, threadId: THREAD_ID, role: 'operator', status: 'complete', text: 'Hello',
        createdAt: '2026-08-15T12:00:00.000Z',
        author: { ...author, avatarUrl: '/api/v2/support/operators/operator-id/avatar?v=hash' },
      }],
    }));
    await runtime.getMessages(THREAD_ID);

    const cached = await runtime.getCachedMessages(THREAD_ID);
    expect(cached?.messages.map((message) => message.author)).toEqual([{
      ...author, avatarUrl: 'https://agent.test/api/v2/support/operators/operator-id/avatar?v=hash',
    }]);
  });

  it('gives the operator photos of a stored copy by their full address', async () => {
    const author = { operatorId: 'operator-id', name: 'Alice' };
    const avatarPath = '/api/v2/support/operators/operator-id/avatar?v=hash';
    await cacheMessages(DEVICE_ID, THREAD_ID, {
      thread: threadSummary({ messageCount: 1 }),
      messages: [{
        id: MESSAGE_ID, threadId: THREAD_ID, role: 'operator', status: 'complete', text: 'Hello',
        createdAt: '2026-08-15T12:00:00.000Z', author: { ...author, avatarUrl: avatarPath },
      }],
    }, beginThreadMessagesCacheRequest(THREAD_ID));

    const cached = await runtime.getCachedMessages(THREAD_ID);
    expect(cached?.messages.map((message) => message.author)).toEqual([{
      ...author, avatarUrl: `https://agent.test${avatarPath}`,
    }]);
  });

  it.each(['news', 'digest'] as const)('caches the joined list after filtering %s discussions', async (kind) => {
    const reference = kind === 'news'
      ? { news: { eventId: 307, headline: 'Headline', publishedAt: '2026-10-19T08:00:00.000Z' } }
      : { digest: {
        id: 'ru:2026-11-06T08:00:00.000Z', windowEnd: '2026-11-06T08:00:00.000Z',
        total: 1, top: [{ eventId: 307, headline: 'Headline' }],
      } };
    const untouched = { thread: threadSummary({ ...reference, messageCount: 1 }) };
    const discussed = {
      thread: threadSummary({ id: THREAD_ID_2, ...reference, messageCount: 3 }), preview: 'Discussed',
    };
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, threads: [untouched], nextCursor: 'second',
    })).mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, threads: [untouched, discussed], nextCursor: 'third',
    }));

    const result = await runtime.listThreads({ limit: 1 });

    expect(result).toEqual({ protocolVersion: 4, threads: [discussed], nextCursor: 'third' });
    await expect(runtime.getCachedThreads()).resolves.toEqual(result.threads);
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, threads: [untouched, discussed] }));
    const singlePage = await runtime.listThreads();
    await expect(runtime.getCachedThreads()).resolves.toEqual(singlePage.threads);
    expect(singlePage.threads).toEqual([discussed]);
  });

  it.each(['chat', 'news', 'digest'] as const)('caches %s history before consent only for a chat', async (kind) => {
    await runtime.destroy();
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    const reference = kind === 'news'
      ? { news: { eventId: 307, headline: 'Headline', publishedAt: '2026-10-19T08:00:00.000Z' } }
      : kind === 'digest'
        ? { digest: {
          id: 'ru:2026-11-06T08:00:00.000Z', windowEnd: '2026-11-06T08:00:00.000Z',
          total: 1, top: [{ eventId: 307, headline: 'Headline' }],
        } }
        : {};
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, thread: threadSummary(reference), messages: [],
    }));

    if (kind === 'chat') {
      await expect(runtime.getMessages(THREAD_ID)).resolves.toMatchObject({ thread: threadSummary() });
      await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toMatchObject({ thread: threadSummary() });
    } else {
      await expect(runtime.getMessages(THREAD_ID)).resolves.toMatchObject({ thread: threadSummary(reference) });
      await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toBeUndefined();
      await runtime.acceptConsent();
      fetchMock.mockResolvedValueOnce(jsonResponse({
        protocolVersion: 4, thread: threadSummary(reference), messages: [],
      }));
      await runtime.getMessages(THREAD_ID);
      await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toBeUndefined();
      expect(mockThreadCacheStore.has(`messages:${THREAD_ID}`)).toBe(false);
    }
    expect(fetchMock).toHaveBeenCalledTimes(kind === 'chat' ? 1 : 2);
  });

  it('keeps full histories and their pending writes when a short-limit refresh completes', async () => {
    let resolveFull!: (response: Response) => void;
    let markRequested!: () => void;
    const requested = new Promise<void>((resolve) => {
      markRequested = resolve;
    });
    fetchMock.mockImplementationOnce(() => {
      markRequested();
      return new Promise<Response>((resolve) => {
        resolveFull = resolve;
      });
    });
    const fullRequest = runtime.getMessages(THREAD_ID, undefined, 50);
    await requested;
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, thread: threadSummary(), messages: [], nextCursor: 'older',
    }));
    await runtime.getMessages(THREAD_ID, undefined, 1);
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toBeUndefined();
    resolveFull(jsonResponse({ protocolVersion: 4, thread: threadSummary({ revision: 2 }), messages: [] }));
    const full = await fullRequest;
    const snapshot = { thread: full.thread, messages: full.messages, hasOlder: false };
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toEqual(snapshot);

    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, thread: threadSummary({ revision: 3 }), messages: [], nextCursor: 'older',
    }));
    await runtime.getMessages(THREAD_ID, undefined, 1);
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toEqual(snapshot);
  });

  it('reads an ordinary cached history without consent', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, thread: threadSummary(), messages: [] }));
    await runtime.getMessages(THREAD_ID);
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toBeDefined();
    await runtime.destroy();
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });

    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toMatchObject({ thread: threadSummary() });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reads the cached thread list without consent', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, threads: [{ thread: threadSummary() }] }));
    await runtime.listThreads();
    await expect(runtime.getCachedThreads()).resolves.toHaveLength(1);
    await runtime.destroy();
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });

    await expect(runtime.getCachedThreads()).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reaches the support of cached chats without consent before they load again', async () => {
    const operatorMessage = {
      id: MESSAGE_ID, threadId: THREAD_ID, role: 'operator', status: 'complete', text: 'Hello',
      createdAt: '2026-08-15T12:00:00.000Z', author: { operatorId: 'operator-id', name: 'Alice' },
    };
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4,
      threads: [{ thread: threadSummary({ id: THREAD_ID_2, messageCount: 2, support: { state: 'waiting' } }) }],
    })).mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4,
      thread: threadSummary({ messageCount: 2, support: { state: 'operator' } }),
      messages: [operatorMessage],
    }));
    await runtime.listThreads();
    await runtime.getMessages(THREAD_ID);
    await runtime.destroy();
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    const runRequests: AgentRunRequestWireV2[] = [];
    fetchMock.mockReset().mockImplementation((input, init) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      if (url.endsWith('/feedback')) return Promise.resolve(jsonResponse({ protocolVersion: 4, feedback: 'like' }));
      if (url.endsWith('/runs')) {
        const request = JSON.parse(init!.body as string) as AgentRunRequestWireV2;
        runRequests.push(request);
        const messageId = request.input.kind === 'append' ? request.input.message.id : MESSAGE_ID_3;
        return Promise.resolve(ndjsonResponse([
          event({
            type: 'run_start', sequence: 1, clientRunId: request.clientRunId,
            threadId: request.threadId, threadRevision: 2,
          }),
          event({ type: 'message_end', sequence: 2, messageId, finishReason: 'delivered_to_support' }),
        ]));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    });

    await expect(runtime.getCachedThreads()).resolves.toHaveLength(1);
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toMatchObject({ messages: [{ role: 'operator' }] });
    await expect(runtime.setMessageFeedback(THREAD_ID, MESSAGE_ID, 'like'))
      .resolves.toEqual({ protocolVersion: 4, feedback: 'like' });
    for (const threadId of [THREAD_ID, THREAD_ID_2]) {
      await expect(runtime.startRun({
        threadId, expectedThreadRevision: 1, input: { kind: 'append', text: 'Are you there?' },
      })).resolves.toMatchObject({ state: 'completed' });
    }
    expect(runRequests.map(({ threadId, context }) => [threadId, context.permissions])).toEqual([
      [THREAD_ID, { agentConsentAccepted: false }], [THREAD_ID_2, { agentConsentAccepted: false }],
    ]);
  });

  it('returns fresh responses before an IndexedDB write completes', async () => {
    let resolveWrite!: () => void;
    const write = new Promise<void>((resolve) => {
      resolveWrite = resolve;
    });
    jest.mocked(idb.set).mockImplementationOnce(() => write);
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, threads: [] }));

    const request = runtime.listThreads();
    try {
      const hasReturned = await Promise.race([
        request.then(() => true),
        new Promise<boolean>((resolve) => {
          setTimeout(() => resolve(false), 0);
        }),
      ]);
      expect(hasReturned).toBe(true);
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 0);
      });
      expect(idb.set).toHaveBeenCalled();
    } finally {
      resolveWrite();
      await request;
    }
    await runtime.getCachedThreads();
  });

  it('keeps the fresh thread page when an earlier request finishes last', async () => {
    let resolveFirst!: (response: Response) => void;
    let markRequested!: () => void;
    const requested = new Promise<void>((resolve) => {
      markRequested = resolve;
    });
    fetchMock.mockImplementationOnce(() => {
      markRequested();
      return new Promise<Response>((resolve) => {
        resolveFirst = resolve;
      });
    });
    const earlier = runtime.listThreads();
    await requested;
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, threads: [{ thread: threadSummary({ revision: 2 }), preview: 'Fresh preview' }],
    }));
    const fresh = await runtime.listThreads();
    resolveFirst(jsonResponse({ protocolVersion: 4, threads: [{ thread: threadSummary() }] }));
    await earlier;

    await expect(runtime.getCachedThreads()).resolves.toEqual(fresh.threads);
  });

  it('keeps a newer history when an earlier request reports thread_not_found', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, threads: [{ thread: threadSummary({ revision: 2 }) }],
    }));
    const list = await runtime.listThreads();
    await runtime.getCachedThreads();
    let resolveEarlier!: (response: Response) => void;
    let markRequested!: () => void;
    const requested = new Promise<void>((resolve) => {
      markRequested = resolve;
    });
    fetchMock.mockImplementationOnce(() => {
      markRequested();
      return new Promise<Response>((resolve) => {
        resolveEarlier = resolve;
      });
    });
    const earlier = runSafeAgentV2Operation(() => runtime.getMessages(THREAD_ID));
    await requested;
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, thread: threadSummary({ revision: 2 }), messages: [],
    }));
    const fresh = await runtime.getMessages(THREAD_ID);
    resolveEarlier(jsonResponse({
      protocolVersion: 4, error: { code: 'thread_not_found', retryable: false, threadId: THREAD_ID },
    }, 404));
    await earlier;

    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toEqual({
      thread: fresh.thread, messages: fresh.messages, hasOlder: false,
    });
    await expect(runtime.getCachedThreads()).resolves.toEqual(list.threads);
  });

  it('updates cached list and history summaries after renaming and pinning a thread', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4, threads: [{ thread: threadSummary({ messageCount: 1 }), preview: 'Preserved preview' }],
    })).mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, thread: threadSummary(), messages: [] }));
    await runtime.listThreads();
    await runtime.getMessages(THREAD_ID);
    await runtime.getCachedMessages(THREAD_ID);
    fetchMock.mockResolvedValueOnce(jsonResponse({
      protocolVersion: 4,
      thread: threadSummary({ title: 'Renamed chat', isPinned: true, revision: 2, messageCount: 1 }),
    }));

    const result = await runtime.updateThread(THREAD_ID, { title: 'Renamed chat', isPinned: true });

    await expect(runtime.getCachedThreads()).resolves.toEqual([
      { thread: result.thread, preview: 'Preserved preview' },
    ]);
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toEqual({
      thread: result.thread, messages: [], hasOlder: false,
    });
  });

  it('closes and rates the support of a thread without consent, announcing the thread each time', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    const closed = threadSummary({ revision: 4, support: { state: 'closed' } });
    const rated = threadSummary({ revision: 4, support: { state: 'closed', rating: 'like' } });
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, thread: closed }))
      .mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, thread: rated }))
      .mockResolvedValueOnce(jsonResponse({
        protocolVersion: 4, error: { code: 'support_rating_unavailable', retryable: false },
      }, 409));
    const supportRuntime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: (update) => updates.push(update),
    });

    await expect(supportRuntime.closeSupport(THREAD_ID)).resolves.toEqual({ protocolVersion: 4, thread: closed });
    await expect(supportRuntime.rateSupport(THREAD_ID, 'like')).resolves.toEqual({ protocolVersion: 4, thread: rated });
    await expect(supportRuntime.rateSupport(THREAD_ID, 'dislike')).rejects.toMatchObject({
      code: 'support_rating_unavailable',
    });

    const threadUrl = `https://agent.test/api/v2/threads/${THREAD_ID}/support`;
    expect(fetchMock.mock.calls.map(([url, init]: [string, RequestInit]) => [url, init.method, init.body])).toEqual([
      [`${threadUrl}/close`, 'POST', '{"protocolVersion":4}'],
      [`${threadUrl}/rating`, 'POST', '{"protocolVersion":4,"value":"like"}'],
      [`${threadUrl}/rating`, 'POST', '{"protocolVersion":4,"value":"dislike"}'],
    ]);
    expect(updates).toEqual([
      { kind: 'threadChanged', threadId: THREAD_ID, thread: closed },
      { kind: 'threadChanged', threadId: THREAD_ID, thread: rated },
    ]);
    await supportRuntime.destroy();
  });

  it('announces no closing the server answers after a newer change of the thread came', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    const closed = threadSummary({ revision: 5, support: { state: 'closed' } });
    const reopened = threadSummary({ revision: 6, support: { state: 'waiting' } });
    let answerClose!: (response: Response) => void;
    const fetchMock = jest.fn((url: string | URL | Request) => (getRequestUrl(url).endsWith('/support/close')
      ? new Promise<Response>((resolve) => {
        answerClose = resolve;
      })
      : Promise.resolve(jsonResponse({ protocolVersion: 4, threads: [{ thread: reopened }] }))));
    const supportRuntime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: (update) => updates.push(update),
    });

    const close = supportRuntime.closeSupport(THREAD_ID);
    await flushMicrotasks();
    await supportRuntime.listThreads();
    answerClose(jsonResponse({ protocolVersion: 4, thread: closed }));

    await expect(close).resolves.toEqual({ protocolVersion: 4, thread: closed });
    expect(updates.filter(({ kind }) => kind === 'threadChanged')).toEqual([]);
    await supportRuntime.destroy();
  });

  it('sends a rating changed in a hurry once the server has the one before, so the last one stays', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const liked = threadSummary({ revision: 4, support: { state: 'closed', rating: 'like' } });
    const disliked = threadSummary({ revision: 5, support: { state: 'closed', rating: 'dislike' } });
    let resolveLike!: (response: Response) => void;
    const fetchMock = jest.fn((_input: string | URL | Request, _init?: RequestInit) => Promise.resolve(
      jsonResponse({ protocolVersion: 4, thread: disliked }),
    )).mockReturnValueOnce(new Promise<Response>((resolve) => {
      resolveLike = resolve;
    }));
    const supportRuntime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock as unknown as typeof fetch, onUpdate: jest.fn(),
    });

    const like = supportRuntime.rateSupport(THREAD_ID, 'like');
    const dislike = supportRuntime.rateSupport(THREAD_ID, 'dislike');
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    resolveLike(jsonResponse({ protocolVersion: 4, thread: liked }));

    await expect(like).resolves.toEqual({ protocolVersion: 4, thread: liked });
    await expect(dislike).resolves.toEqual({ protocolVersion: 4, thread: disliked });
    expect(fetchMock.mock.calls.map(([, init]) => init!.body)).toEqual([
      '{"protocolVersion":4,"value":"like"}',
      '{"protocolVersion":4,"value":"dislike"}',
    ]);
    await supportRuntime.destroy();
  });

  it('registers the push token once a support request is open, and removes it once the device has none', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const pushRequests: [string, string][] = [];
    const fetchMock = jest.fn((url: string | URL | Request, init?: RequestInit) => {
      if (getRequestUrl(url).endsWith('/support/push-token')) {
        pushRequests.push([init!.method!, init!.body as string]);
        return Promise.resolve(jsonResponse(undefined, 204));
      }
      return Promise.resolve(jsonResponse({
        protocolVersion: 4, threads: [{ thread: threadSummary({ messageCount: 1, support: { state: 'waiting' } }) }],
      }));
    });
    const pushRuntime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    const settle = flushMicrotasks;

    pushRuntime.setSupportPushToken({ platform: 'android', token: 'token-1' });
    await settle();
    expect(pushRequests).toEqual([]);

    await pushRuntime.listThreads();
    await pushRuntime.listThreads();
    await settle();
    pushRuntime.setSupportPushToken({ platform: 'android', token: 'token-2' });
    await settle();
    pushRuntime.setSupportPushToken(undefined);
    await settle();

    expect(pushRequests).toEqual([
      ['PUT', '{"protocolVersion":4,"platform":"android","token":"token-1"}'],
      ['PUT', '{"protocolVersion":4,"platform":"android","token":"token-2"}'],
      ['DELETE', '{"protocolVersion":4}'],
    ]);
    await pushRuntime.destroy();
  });

  it('asks a server without support pushes no more, and removes a registered token before a reset', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let pushStatus = 404;
    const pushMethods: string[] = [];
    const fetchMock = jest.fn((url: string | URL | Request, init?: RequestInit) => {
      if (getRequestUrl(url).endsWith('/support/push-token')) {
        pushMethods.push(init!.method!);
        return Promise.resolve(jsonResponse(undefined, pushStatus));
      }
      return Promise.resolve(jsonResponse({
        protocolVersion: 4, threads: [{ thread: threadSummary({ messageCount: 1, support: { state: 'operator' } }) }],
      }));
    });
    const createRuntime = () => new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    const settle = flushMicrotasks;
    const olderServer = createRuntime();

    olderServer.setSupportPushToken({ platform: 'ios', token: 'token-1' });
    await olderServer.listThreads();
    await settle();
    olderServer.setSupportPushToken({ platform: 'ios', token: 'token-2' });
    await settle();
    expect(pushMethods).toEqual(['PUT']);
    await olderServer.destroy();

    pushStatus = 204;
    const newerServer = createRuntime();
    await newerServer.listThreads();
    await settle();
    await newerServer.destroy({ shouldClearPersistentIdentity: true });

    expect(pushMethods).toEqual(['PUT', 'PUT', 'DELETE']);
  });

  function createPushServer(answerPush: (method: string) => Promise<Response>, hasOpenSupport = true) {
    const pushRequests: string[] = [];
    const fetchMock = jest.fn((url: string | URL | Request, init?: RequestInit) => {
      if (getRequestUrl(url).endsWith('/support/push-token')) {
        const { method } = init!;
        const { token } = JSON.parse(init!.body as string) as { token?: string };
        pushRequests.push(token ? `${method} ${token}` : method!);
        return answerPush(method!);
      }
      return Promise.resolve(jsonResponse({
        protocolVersion: 4,
        threads: [{
          thread: threadSummary({ messageCount: 1, ...(hasOpenSupport && { support: { state: 'operator' } }) }),
        }],
      }));
    });
    return { fetchMock, pushRequests };
  }

  it('replaces a token an earlier run registered once the device has a new one, before support opens', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const { fetchMock, pushRequests } = createPushServer(() => Promise.resolve(jsonResponse(undefined, 204)));
    const createRuntime = () => new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    const earlierRun = createRuntime();
    earlierRun.setSupportPushToken({ platform: 'ios', token: 'token-1' });
    await earlierRun.listThreads();
    await flushMicrotasks();
    await earlierRun.destroy();

    const laterRun = createRuntime();
    laterRun.setSupportPushToken({ platform: 'ios', token: 'token-1' });
    await flushMicrotasks();
    laterRun.setSupportPushToken({ platform: 'ios', token: 'token-2' });
    await flushMicrotasks();

    expect(pushRequests).toEqual(['PUT token-1', 'PUT token-2']);
    await laterRun.destroy();
  });

  it('registers again on its own once the wait after a failure is over, with nothing else to start it', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const statuses = [503, 204];
    const { fetchMock, pushRequests } = createPushServer(
      () => Promise.resolve(jsonResponse(undefined, statuses.shift() ?? 204)),
    );
    const waits: { milliseconds: number; resolve: () => void }[] = [];
    const pushRuntime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      wait: (milliseconds) => new Promise<void>((resolve) => {
        waits.push({ milliseconds, resolve });
      }),
    });
    pushRuntime.setSupportPushToken({ platform: 'android', token: 'token-1' });
    await pushRuntime.listThreads();
    await flushMicrotasks();
    expect(pushRequests).toEqual(['PUT token-1']);

    const retry = waits.find(({ milliseconds }) => milliseconds === 30_000)!;
    retry.resolve();
    await flushMicrotasks();

    expect(pushRequests).toEqual(['PUT token-1', 'PUT token-1']);
    expect(waits.filter(({ milliseconds }) => milliseconds !== 30_000)).toEqual([]);
    await pushRuntime.destroy();
  });

  it('registers on the next start a token whose registration an earlier run did not finish', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const statuses = [503, 204];
    const { fetchMock, pushRequests } = createPushServer(
      () => Promise.resolve(jsonResponse(undefined, statuses.shift() ?? 204)),
    );
    const createRuntime = () => new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    const earlierRun = createRuntime();
    earlierRun.setSupportPushToken({ platform: 'ios', token: 'token-1' });
    await earlierRun.listThreads();
    await flushMicrotasks();
    await earlierRun.destroy();

    const laterRun = createRuntime();
    laterRun.setSupportPushToken({ platform: 'ios', token: 'token-1' });
    await flushMicrotasks();
    const thirdRun = createRuntime();
    await laterRun.destroy();
    thirdRun.setSupportPushToken({ platform: 'ios', token: 'token-1' });
    await flushMicrotasks();

    expect(pushRequests).toEqual(['PUT token-1', 'PUT token-1']);
    await thirdRun.destroy();
  });

  it('registers again a while after a registration failed, and stops once it is in', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const statuses = [503, 204];
    const { fetchMock, pushRequests } = createPushServer(
      () => Promise.resolve(jsonResponse(undefined, statuses.shift() ?? 204)),
    );
    let now = Date.parse('2026-12-03T10:00:00.000Z');
    const pushRuntime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(), now: () => now,
    });
    pushRuntime.setSupportPushToken({ platform: 'android', token: 'token-1' });

    await pushRuntime.listThreads();
    await flushMicrotasks();
    await pushRuntime.listThreads();
    await flushMicrotasks();
    expect(pushRequests).toEqual(['PUT token-1']);

    now += 60_000;
    await pushRuntime.listThreads();
    await flushMicrotasks();
    now += 60 * 60_000;
    await pushRuntime.listThreads();
    await flushMicrotasks();

    expect(pushRequests).toEqual(['PUT token-1', 'PUT token-1']);
    await pushRuntime.destroy();
  });

  it('removes before a reset a token whose registration got no answer', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const { fetchMock, pushRequests } = createPushServer((method) => (
      method === 'PUT'
        ? Promise.reject(new TypeError('Network request failed'))
        : Promise.resolve(jsonResponse(undefined, 204))
    ));
    const pushRuntime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
    });
    pushRuntime.setSupportPushToken({ platform: 'android', token: 'token-1' });
    await pushRuntime.listThreads();
    await flushMicrotasks();

    await pushRuntime.destroy({ shouldClearPersistentIdentity: true });

    expect(pushRequests).toEqual(['PUT token-1', 'DELETE']);
  });

  it('has the next identity take over a token the reset could not remove, but not one it removed', async () => {
    for (const deleteStatus of [503, 204]) {
      const storage = createMemoryStorage();
      await storeIdentity(storage);
      const earlierServer = createPushServer((method) => (
        Promise.resolve(jsonResponse(undefined, method === 'DELETE' ? deleteStatus : 204))
      ));
      const earlierRun = new AgentV2Runtime({
        storage, baseUrl: 'https://agent.test/api/v2', fetch: earlierServer.fetchMock, onUpdate: jest.fn(),
      });
      earlierRun.setSupportPushToken({ platform: 'android', token: 'token-1' });
      await earlierRun.listThreads();
      await flushMicrotasks();
      await earlierRun.destroy({ shouldClearPersistentIdentity: true });

      // The iOS and Android apps then wipe the SDK's storage themselves, except for these keys
      const keptStorage = createMemoryStorage();
      for (const key of ['agentV2SupportPushToken', 'agentV2SupportPushRegisteredToken'] as const) {
        await keptStorage.setItem(key, await storage.getItem(key));
      }

      // The next identity has no support open, and the device does not tell its token again; the server takes the
      // token only once it is reached
      await storeIdentity(keptStorage);
      const statuses = [503, 204];
      const laterServer = createPushServer(
        () => Promise.resolve(jsonResponse(undefined, statuses.shift() ?? 204)), false,
      );
      const waits: { milliseconds: number; resolve: () => void }[] = [];
      const laterRun = new AgentV2Runtime({
        storage: keptStorage,
        baseUrl: 'https://agent.test/api/v2',
        fetch: laterServer.fetchMock,
        onUpdate: jest.fn(),
        wait: (milliseconds) => new Promise<void>((resolve) => {
          waits.push({ milliseconds, resolve });
        }),
      });
      await flushMicrotasks();
      waits.find(({ milliseconds }) => milliseconds === 30_000)?.resolve();
      await flushMicrotasks();

      expect(earlierServer.pushRequests).toEqual(['PUT token-1', 'DELETE']);
      expect(laterServer.pushRequests).toEqual(deleteStatus === 503 ? ['PUT token-1', 'PUT token-1'] : []);
      await laterRun.destroy();
    }
  });

  it('resets within its deadline while a registration hangs, which the reset then cancels', async () => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    let pushSignal: AbortSignal | undefined;
    const { fetchMock, pushRequests } = createPushServer(() => new Promise<Response>(() => undefined));
    const pushRuntime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: (url, init) => {
        if (getRequestUrl(url).endsWith('/support/push-token')) pushSignal = init?.signal ?? undefined;
        return fetchMock(url, init);
      },
      onUpdate: jest.fn(),
      // The reset's deadline passes at once
      wait: () => Promise.resolve(),
    });
    pushRuntime.setSupportPushToken({ platform: 'android', token: 'token-1' });
    await pushRuntime.listThreads();
    await flushMicrotasks();

    await pushRuntime.destroy({ shouldClearPersistentIdentity: true });

    expect(pushRequests).toEqual(['PUT token-1']);
    expect(pushSignal?.aborted).toBe(true);
  });

  it.each([
    ['within five minutes for a reply in seconds', replyTimeWire(true, 40), { isOnShift: true, replyMinutes: 5 }],
    ['within whole five minutes, rounded up', replyTimeWire(true, 7 * 60 + 1), { isOnShift: true, replyMinutes: 10 }],
    ['nothing on shift without a typical reply', replyTimeWire(true), undefined],
    ['when the next shift starts', replyTimeWire(false, 300, '2026-11-21T09:00:00.000Z'),
      { isOnShift: false, backAt: Date.parse('2026-11-21T09:00:00.000Z') }],
    ['nothing off shift without a next shift', replyTimeWire(false, 300), undefined],
    ['nothing for a shift that has begun', replyTimeWire(false, 300, '2026-11-20T11:00:00.000Z'), undefined],
    ['nothing without a reply time', undefined, undefined],
  ] as const)('tells when support replies: %s', async (_, replyTime, expected) => {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const fetchMock = jest.fn(() => Promise.resolve(jsonResponse({
      protocolVersion: 4,
      walletQuery: { status: 'disabled' },
      problemReport: { status: 'available' },
      supportHandoff: { status: 'available', ...(replyTime && { replyTime }) },
    })));
    const replyRuntime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock,
      onUpdate: jest.fn(),
      now: () => Date.parse('2026-11-20T12:00:00.000Z'),
    });

    expect(await replyRuntime.getSupportReplyTime() ?? undefined).toEqual(expected);
    await expect(replyRuntime.getSupportHandoffStatus()).resolves.toBe('available');
    await replyRuntime.destroy();
  });

  it.each(['delete', 'clear', 'thread_not_found'] as const)(
    'invalidates cached history after %s', async (operation) => {
      fetchMock.mockResolvedValueOnce(jsonResponse({
        protocolVersion: 4, threads: [{ thread: threadSummary({ messageCount: 1 }) }],
      })).mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, thread: threadSummary(), messages: [] }));
      await runtime.listThreads();
      await runtime.getMessages(THREAD_ID);
      await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toBeDefined();

      if (operation === 'delete') {
        fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, threadId: THREAD_ID, duplicate: false }));
        await runtime.deleteThread(THREAD_ID);
      } else if (operation === 'clear') {
        fetchMock.mockResolvedValueOnce(jsonResponse({
          protocolVersion: 4, thread: threadSummary({ revision: 2, messageCount: 0 }), duplicate: false,
        }));
        await runtime.clearThread(THREAD_ID, 1);
      } else {
        fetchMock.mockResolvedValueOnce(jsonResponse({
          protocolVersion: 4, error: { code: 'thread_not_found', retryable: false, threadId: THREAD_ID },
        }, 404));
        await expect(runtime.getMessages(THREAD_ID)).rejects.toMatchObject({ code: 'thread_not_found' });
      }

      await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toBeUndefined();
      await expect(runtime.getCachedThreads()).resolves.toEqual([]);
    },
  );

  it('clears every cache record when destroying the persistent identity and consent', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, threads: [{ thread: threadSummary() }] }))
      .mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, thread: threadSummary(), messages: [] }));
    await runtime.listThreads();
    await runtime.getMessages(THREAD_ID);
    await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toBeDefined();

    await runtime.destroy({ shouldClearPersistentIdentity: true });

    expect(mockThreadCacheStore.size).toBe(0);
  });

  it('keeps API responses successful and cache getters empty when IndexedDB is unavailable', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, threads: [{ thread: threadSummary() }] }))
      .mockResolvedValueOnce(jsonResponse({ protocolVersion: 4, thread: threadSummary(), messages: [] }));
    const error = new Error('IndexedDB unavailable');
    jest.mocked(idb.get).mockRejectedValue(error);
    mockUseThreadCacheStore.mockRejectedValue(error);
    try {
      await expect(runSafeAgentV2Operation(() => runtime.listThreads())).resolves.toMatchObject({ ok: true });
      await expect(runSafeAgentV2Operation(() => runtime.getMessages(THREAD_ID))).resolves.toMatchObject({ ok: true });
      await expect(runtime.getCachedThreads()).resolves.toBeUndefined();
      await expect(runtime.getCachedMessages(THREAD_ID)).resolves.toBeUndefined();
    } finally {
      mockUseThreadCacheStore.mockImplementation(mockRunThreadCacheTransaction);
      jest.mocked(idb.get).mockImplementation((key) => Promise.resolve(
        typeof key === 'string' ? mockThreadCacheStore.get(key) : undefined,
      ));
    }
  });
});

describe('AgentV2Runtime wallet snapshot run preparation', () => {
  let runtime: AgentV2Runtime;

  beforeEach(() => {
    jest.useFakeTimers({ now: Date.parse('2026-11-15T12:00:00.000Z') });
  });

  afterEach(async () => {
    await runtime?.destroy();
    jest.clearAllTimers();
    jest.useRealTimers();
  });

  it.each(['acknowledged', 'inactive', 'no snapshot'] as const)(
    'sends immediately with %s snapshot sync without adding timers', async (state) => {
      const harness = await createSnapshotHarness();
      if (state === 'no snapshot') await runtime.updateHostContext();
      if (state !== 'inactive') await runtime.setChatActive(true);
      await jest.advanceTimersByTimeAsync(0);
      if (state === 'acknowledged') {
        harness.acknowledgeUpload(0);
        await jest.advanceTimersByTimeAsync(0);
      }
      const setTimer = jest.spyOn(global, 'setTimeout');
      try {
        const run = harness.startRun();
        for (let step = 0; step < 100; step += 1) await Promise.resolve();
        expect(harness.requests).toHaveLength(1);
        expect(setTimer).not.toHaveBeenCalled();
        expect(harness.requests[0].walletSnapshotRef).toEqual(
          state === 'acknowledged' ? harness.getReference(0) : undefined,
        );
        harness.completeRun();
        await expect(run).resolves.toMatchObject({ state: 'completed' });
      } finally {
        setTimer.mockRestore();
      }
    },
  );

  it('waits for an upload in flight before sending its reference', async () => {
    const harness = await createSnapshotHarness();
    await runtime.setChatActive(true);
    const run = harness.startRun();
    await jest.advanceTimersByTimeAsync(0);
    expect(harness.uploads).toHaveLength(1);
    expect(harness.requests).toHaveLength(0);

    harness.acknowledgeUpload(0);
    await harness.runRequested;
    expect(harness.requests[0].walletSnapshotRef).toEqual(harness.getReference(0));
    expect(harness.uploads).toHaveLength(1);
    harness.completeRun();
    await expect(run).resolves.toMatchObject({ state: 'completed' });
  });

  it.each(['acknowledged', 'retryable failure'] as const)(
    'sends after the first queued attempt is %s using the wallet state after the wait', async (outcome) => {
      const harness = await createSnapshotHarness();
      await runtime.setChatActive(true);
      const host: AgentV2HostContextSnapshot = receiveHost('ton');
      host.savedAddresses = [{ id: 'mum', name: 'Mum', chain: 'ton', address: 'EQ-contact' }];
      await runtime.updateHostContext(host);
      const run = harness.startRun();
      await jest.advanceTimersByTimeAsync(0);
      host.savedAddresses = [{ ...host.savedAddresses[0], name: 'Mother' }];
      await runtime.updateHostContext(host);
      harness.acknowledgeUpload(0);
      await jest.advanceTimersByTimeAsync(0);
      expect(harness.uploads).toHaveLength(2);
      expect(harness.requests).toHaveLength(0);

      if (outcome === 'acknowledged') harness.acknowledgeUpload(1);
      else harness.uploads[1].reject(new TypeError('offline'));
      await jest.advanceTimersByTimeAsync(0);
      expect(harness.requests).toHaveLength(1);
      expect(harness.uploads).toHaveLength(2);
      const { sessionId, revision, activeAccountRef, activeNetwork } = harness.uploads[1].value;
      expect(harness.requests[0]).toMatchObject({
        walletContext: { sessionId, revision, activeAccount: { accountRef: activeAccountRef }, activeNetwork },
      });
      expect(harness.requests[0].walletSnapshotRef).toEqual(
        outcome === 'acknowledged' ? harness.getReference(1) : undefined,
      );
      harness.completeRun();
      await expect(run).resolves.toMatchObject({ state: 'completed' });
    },
  );

  it.each(['rejection', 'retryable failure', 'HTTP 429', 'abort'] as const)(
    'sends without a reference after the first upload attempt ends in %s', async (failure) => {
      const harness = await createSnapshotHarness();
      await runtime.setChatActive(true);
      const run = harness.startRun();
      await jest.advanceTimersByTimeAsync(0);
      expect(harness.requests).toHaveLength(0);
      const upload = harness.uploads[0];
      if (failure === 'retryable failure') upload.reject(new TypeError('offline'));
      else if (failure === 'abort') upload.reject(new DOMException('Aborted', 'AbortError'));
      else {
        upload.resolve(jsonResponse({
          protocolVersion: 4, error: { code: 'invalid_request', retryable: false },
        }, failure === 'HTTP 429' ? 429 : 413));
      }
      await jest.advanceTimersByTimeAsync(0);
      expect(harness.requests).toHaveLength(1);
      expect(harness.uploads).toHaveLength(1);
      expect(harness.requests[0].walletSnapshotRef).toBeUndefined();
      harness.completeRun();
      await expect(run).resolves.toMatchObject({ state: 'completed' });
    },
  );

  it.each(['stop', 'clear', 'authority', 'selection', 'consent', 'destroy'] as const)(
    'ends the snapshot wait promptly on %s with the existing preparation outcome', async (change) => {
      const harness = await createSnapshotHarness();
      await runtime.setChatActive(true);
      const run = harness.startRun().catch((error: unknown) => error);
      await jest.advanceTimersByTimeAsync(0);
      expect(harness.requests).toHaveLength(0);
      if (change === 'stop') await runtime.stopRun(THREAD_ID);
      if (change === 'clear') await runtime.clearThread(THREAD_ID, 1);
      if (change === 'authority') {
        const host = receiveHost('ton');
        host.accounts[0].addresses.ton = 'EQ-changed';
        await runtime.updateHostContext(host);
      }
      if (change === 'selection') {
        await runtime.updateHostContext({
          ...harness.host, activeAccountId: 'other-account', activeNetwork: 'tron',
        });
      }
      if (change === 'consent') {
        jest.spyOn(runtime, 'getConsent').mockResolvedValue(false);
        await runtime.setChatActive(false);
      }
      if (change === 'destroy') await runtime.destroy();
      if (change === 'selection') {
        await harness.runRequested;
        expect(harness.requests[0]).toMatchObject({ walletContext: { activeNetwork: 'tron' } });
        expect(harness.requests[0].walletSnapshotRef).toBeUndefined();
        harness.completeRun();
        await expect(run).resolves.toMatchObject({ state: 'completed' });
      } else {
        if (change === 'stop' || change === 'clear') {
          await expect(run).resolves.toMatchObject({ state: 'cancelled' });
        } else if (change === 'authority') {
          await expect(run).resolves.toMatchObject({ code: 'wallet_context_changed' });
        } else {
          const error = await run;
          expect(error).toBeInstanceOf(Error);
          expect(error).toMatchObject({ message: change === 'consent'
            ? 'Agent V2 consent is required' : 'Agent V2 runtime is destroyed' });
        }
        await jest.advanceTimersByTimeAsync(0);
        expect(harness.requests).toHaveLength(0);
      }
    },
  );

  it('waits for the replacement snapshot before rebinding a manual retry', async () => {
    const harness = await createSnapshotHarness();
    const run = harness.startRun();
    await harness.runRequested;
    harness.resolveRun(jsonResponse({
      protocolVersion: 4, error: { code: 'rate_limited', retryable: true, retryAfterMs: 5_000 },
    }, 429));
    await expect(run).resolves.toMatchObject({ state: 'failed' });
    await runtime.setChatActive(true);
    await runtime.updateHostContext({ ...harness.host,
      savedAddresses: [{ id: 'mum', name: 'Mum', chain: 'ton', address: 'EQ-contact' }],
    });

    const retry = runtime.retryRun(CLIENT_RUN_ID);
    await jest.advanceTimersByTimeAsync(0);
    expect(harness.requests).toHaveLength(1);
    harness.acknowledgeUpload(0);
    await jest.advanceTimersByTimeAsync(0);
    expect(harness.requests).toHaveLength(1);
    harness.acknowledgeUpload(1);
    await expect(retry).resolves.toMatchObject({ state: 'failed' });
    expect(harness.requests).toHaveLength(2);
    expect(harness.requests[1].walletSnapshotRef).toEqual(harness.getReference(1));
    expect(harness.requests[1].walletContext).toMatchObject({ revision: harness.uploads[1].value.revision });
  });

  it('retains a run limited after account selection during the snapshot wait for manual retry', async () => {
    const harness = await createSnapshotHarness();
    await runtime.setChatActive(true);
    const run = harness.startRun();
    await jest.advanceTimersByTimeAsync(0);
    await runtime.updateHostContext({ ...harness.host, activeAccountId: 'other-account' });
    await harness.runRequested;
    harness.resolveRun(jsonResponse({
      protocolVersion: 4, error: { code: 'rate_limited', retryable: true, retryAfterMs: 5_000 },
    }, 429));
    await expect(run).resolves.toMatchObject({ state: 'failed' });

    await expect(runtime.retryRun(CLIENT_RUN_ID)).resolves.toMatchObject({ state: 'failed' });
    expect(harness.requests).toHaveLength(2);
    expect(harness.requests[1]).toEqual(harness.requests[0]);
  });

  async function createSnapshotHarness() {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const uploads: {
      value: AgentWalletSnapshotV1;
      resolve: (response: Response) => void;
      reject: (error: unknown) => void;
    }[] = [];
    const requests: AgentRunRequestWireV2[] = [];
    let markRunRequested!: () => void;
    const runRequested = new Promise<void>((resolve) => {
      markRunRequested = resolve;
    });
    let resolveRun!: (response: Response) => void;
    const runResponse = new Promise<Response>((resolve) => {
      resolveRun = resolve;
    });
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      if (url.endsWith('/capabilities')) return Promise.resolve(featureCapabilitiesResponse('disabled'));
      if (url.endsWith('/wallet-snapshots')) {
        return new Promise<Response>((resolve, reject) => {
          uploads.push({ value: JSON.parse(init!.body as string), resolve, reject });
        });
      }
      if (url.endsWith('/runs')) {
        requests.push(JSON.parse(init!.body as string));
        markRunRequested();
        return runResponse;
      }
      if (url.endsWith('/clear')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4, thread: threadSummary({ revision: 2 }), duplicate: false,
        }));
      }
      return Promise.reject(new Error(`Unexpected URL ${url}`));
    });
    runtime = new AgentV2Runtime({
      storage, baseUrl: 'https://agent.test/api/v2', fetch: fetchMock, onUpdate: jest.fn(),
      randomUuid: () => DEVICE_ID,
    });
    const host = receiveHost('ton');
    host.accounts.push({
      ...host.accounts[0], accountId: 'other-account', addresses: { ton: 'EQ-other', tron: 'T-other' },
    });
    await runtime.updateHostContext(host);
    await runtime.acceptConsent();
    await runtime.getProblemReportAvailability();
    function getReference(index: number) {
      const { instanceId, sessionId, revision, snapshotRevision } = uploads[index].value;
      return { instanceId, sessionId, revision, snapshotRevision };
    }
    return {
      host, uploads, requests, runRequested, getReference, resolveRun,
      acknowledgeUpload: (index: number) => uploads[index].resolve(jsonResponse({ snapshotRef: getReference(index) })),
      completeRun: () => resolveRun(ndjsonResponse([runStart(), messageStart(), messageEnd(3)])),
      startRun: () => runtime.startRun({
        clientRunId: CLIENT_RUN_ID, threadId: THREAD_ID,
        expectedThreadRevision: 1, input: { kind: 'append', text: 'Whose address is this?' },
      }),
    };
  }
});

describe('AgentV2Runtime stopRun', () => {
  const RUN_CANCEL_URL = `https://agent.test/api/v2/runs/${RUN_ID}/cancel`;

  it.each(['cancelled', 'completed'] as const)(
    'stops a running answer at once and reads the thread the %s cancellation returns', async (cancelState) => {
      const stream = openNdjsonResponse([runStart(), messageStart(), textDelta('Partial ')]);
      const { runtime, updates, urls } = await createStopHarness((url) => {
        if (url.endsWith('/runs')) return Promise.resolve(stream.response);
        if (url === RUN_CANCEL_URL) return Promise.resolve(buildRunCancelResponse(cancelState, 2));
        return undefined;
      });
      const textShown = waitForUpdate(updates, 'textDelta');
      const run = runtime.startRun({
        threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
      });
      await textShown;

      await expect(runtime.stopRun(THREAD_ID)).resolves.toBeUndefined();
      await expect(run).resolves.toEqual({
        clientRunId: CLIENT_RUN_ID, runId: RUN_ID, inputMessageId: MESSAGE_ID, state: 'cancelled',
      });
      await runtime.stopRun(THREAD_ID);
      stream.finish([textDelta('Hidden', 4), messageEnd(5)]);
      await settle();

      expect(urls().filter((url) => url.endsWith('/cancel'))).toEqual([RUN_CANCEL_URL]);
      const cancelledIndex = updates.findIndex(({ kind }) => kind === 'runCancelled');
      expect(updates[cancelledIndex]).toEqual({
        kind: 'runCancelled', clientRunId: CLIENT_RUN_ID, runId: RUN_ID, threadId: THREAD_ID,
      });
      expect(updates.slice(cancelledIndex + 1)).toEqual([
        { kind: 'threadChanged', threadId: THREAD_ID, thread: threadSummary({ revision: 2 }) },
      ]);
      await runtime.destroy();
    },
  );

  it('keeps a stopped answer the server has not named out of the chat and cancels it once named', async () => {
    let resolveRun!: (response: Response) => void;
    let runSignal: AbortSignal | undefined;
    const { runtime, updates, urls } = await createStopHarness((url, init) => {
      if (url.endsWith('/runs')) {
        runSignal = init.signal!;
        return new Promise<Response>((resolve) => {
          resolveRun = resolve;
        });
      }
      if (url === RUN_CANCEL_URL) return Promise.resolve(buildRunCancelResponse('cancelled', 2));
      return undefined;
    });
    const run = runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
    });
    await settle();
    expect(resolveRun).toBeDefined();

    await runtime.stopRun(THREAD_ID);
    await expect(run).resolves.toEqual({ clientRunId: CLIENT_RUN_ID, inputMessageId: MESSAGE_ID, state: 'cancelled' });
    expect(runSignal!.aborted).toBe(false);
    expect(urls().some((url) => url.endsWith('/cancel'))).toBe(false);

    resolveRun(ndjsonResponse([runStart(), messageStart(), textDelta('Hidden')]));
    await settle();

    expect(urls().filter((url) => url.endsWith('/cancel'))).toEqual([RUN_CANCEL_URL]);
    expect(updates.filter(({ clientRunId }) => clientRunId)).toEqual([]);
    expect(updates.at(-1)).toEqual({
      kind: 'threadChanged', threadId: THREAD_ID, thread: threadSummary({ revision: 2 }),
    });
    await runtime.destroy();
  });

  it('never sends a run stopped while it is being prepared', async () => {
    let resolveCapabilities!: (response: Response) => void;
    const { runtime, urls } = await createStopHarness((url) => (url.endsWith('/capabilities')
      ? new Promise<Response>((resolve) => {
        resolveCapabilities = resolve;
      })
      : undefined));
    const run = runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
    });
    await settle();
    expect(resolveCapabilities).toBeDefined();

    await runtime.stopRun(THREAD_ID);
    await expect(run).resolves.toEqual({ clientRunId: CLIENT_RUN_ID, inputMessageId: MESSAGE_ID, state: 'cancelled' });
    resolveCapabilities(featureCapabilitiesResponse('disabled'));
    await settle();

    expect(urls().some((url) => url.endsWith('/runs') || url.endsWith('/cancel'))).toBe(false);
    await runtime.destroy();
  });

  it('cancels nothing in a thread without a running answer', async () => {
    const { runtime, updates, urls } = await createStopHarness((url) => (url.endsWith('/runs')
      ? Promise.resolve(ndjsonResponse([runStart(), messageStart(), textDelta('Done'), messageEnd(4)]))
      : undefined));
    await expect(runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
    })).resolves.toMatchObject({ state: 'completed' });
    const updateCount = updates.length;

    await expect(runtime.stopRun(THREAD_ID)).resolves.toBeUndefined();
    await expect(runtime.stopRun(THREAD_ID_2)).resolves.toBeUndefined();
    await settle();

    expect(urls().some((url) => url.endsWith('/cancel'))).toBe(false);
    expect(updates).toHaveLength(updateCount);
    await runtime.destroy();
  });

  it('stops an answer whose cancellation fails without throwing or sending it again', async () => {
    const stream = openNdjsonResponse([runStart(), messageStart(), textDelta('Partial ')]);
    const { runtime, updates, urls } = await createStopHarness((url) => {
      if (url.endsWith('/runs')) return Promise.resolve(stream.response);
      if (url === RUN_CANCEL_URL) return Promise.reject(new TypeError('Failed to fetch'));
      return undefined;
    });
    const textShown = waitForUpdate(updates, 'textDelta');
    const run = runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
    });
    await textShown;

    await expect(runtime.stopRun(THREAD_ID)).resolves.toBeUndefined();
    await expect(run).resolves.toMatchObject({ state: 'cancelled' });
    await settle();

    expect(urls().filter((url) => url.endsWith('/cancel'))).toEqual([RUN_CANCEL_URL]);
    expect(updates.at(-1)).toMatchObject({ kind: 'runCancelled' });
    await runtime.destroy();
  });

  it.each([
    ['sends a run once more with the revision the cancellation returned', 'completed', [1, 3]],
    ['reports a second revision conflict of the run', 'failed', [1, 3]],
  ] as const)('%s', async (_name, expectedState, expectedRevisions) => {
    const stream = openNdjsonResponse([runStart(), messageStart(), textDelta('Partial ')]);
    let resolveCancel!: (response: Response) => void;
    const runRevisions: number[] = [];
    const { runtime, updates, urls } = await createStopHarness((url, init) => {
      if (url.endsWith('/runs')) {
        const body = JSON.parse(init.body as string);
        runRevisions.push(body.expectedThreadRevision);
        if (runRevisions.length === 1) return Promise.resolve(stream.response);
        // The server's current revision differs from the cancellation's, which the run is sent once more with
        if (runRevisions.length === 2 || expectedState === 'failed') {
          return Promise.resolve(buildRevisionConflictResponse(9));
        }
        return Promise.resolve(ndjsonResponse([
          boundEvent(RUN_ID_2, {
            type: 'run_start', sequence: 1, clientRunId: body.clientRunId, threadId: THREAD_ID, threadRevision: 4,
          }),
          boundEvent(RUN_ID_2, { type: 'message_end', sequence: 2, messageId: MESSAGE_ID_3, finishReason: 'complete' }),
        ]));
      }
      if (url === RUN_CANCEL_URL) {
        return new Promise<Response>((resolve) => {
          resolveCancel = resolve;
        });
      }
      return undefined;
    });
    const textShown = waitForUpdate(updates, 'textDelta');
    void runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 0, input: { kind: 'append', text: 'Hello' },
    });
    await textShown;

    await runtime.stopRun(THREAD_ID);
    const nextRun = runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Next' },
    });
    await settle();
    expect(urls().filter((url) => url.endsWith('/runs'))).toHaveLength(1);

    resolveCancel(buildRunCancelResponse('cancelled', 3));
    await expect(nextRun).resolves.toMatchObject({ state: expectedState });
    expect(runRevisions).toEqual([0, ...expectedRevisions]);
    await runtime.destroy();
  });

  it.each([
    ['resends an append to the same active support chat', 'waiting', 1, 'operator', 4, 1, 1, 'completed'],
    ['reports a second support revision conflict', 'operator', 1, 'operator', 4, 2, 1, 'failed'],
    ['reports a support conflict when the revision is unchanged', 'waiting', 1, 'waiting', 1, 1, 1, 'failed'],
    ['reports a support revision conflict after support closes', 'operator', 1, 'closed', 4, 1, 1, 'failed'],
    ['reports the original conflict if the support read fails', 'waiting', 1, undefined, 4, 1, 1, 'failed'],
    ['does not reroute a message to newly opened support', undefined, 1, 'operator', 4, 1, 0, 'failed'],
    ['does not infer the recipient from a newer support state', 'operator', 4, 'operator', 4, 1, 0, 'failed'],
  ] as const)('%s', async (
    _name, originalSupport, originalRevision, freshSupport, freshRevision, conflictCount, expectedReads, expectedState,
  ) => {
    const runBodies: AgentRunRequestWireV2[] = [];
    const { runtime, updates, urls } = await createStopHarness((url, init) => {
      if (url.endsWith('/runs')) {
        runBodies.push(JSON.parse(init.body as string) as AgentRunRequestWireV2);
        return Promise.resolve(runBodies.length <= conflictCount ? buildRevisionConflictResponse() : ndjsonResponse([
          runStart(),
          boundEvent(RUN_ID, {
            type: 'message_end', sequence: 2, messageId: MESSAGE_ID, finishReason: 'delivered_to_support',
          }),
        ]));
      }
      if (url.endsWith('/messages?limit=2')) {
        return Promise.resolve(jsonResponse({
          protocolVersion: 4,
          thread: threadSummary({
            revision: originalRevision, ...(originalSupport && { support: { state: originalSupport } }),
          }),
          messages: [],
        }));
      }
      if (url.endsWith('/messages?limit=1')) {
        return Promise.resolve(freshSupport ? jsonResponse({
          protocolVersion: 4,
          thread: threadSummary({ revision: freshRevision, support: { state: freshSupport } }),
          messages: [],
        }) : jsonResponse({ protocolVersion: 4, error: { code: 'provider_unavailable', retryable: true } }, 503));
      }
      return undefined;
    });
    await runtime.getMessages(THREAD_ID, undefined, 2);

    const result = await runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Question' },
    });
    expect(result.state).toBe(expectedState);
    const shouldResend = expectedState === 'completed' || conflictCount === 2;
    expect(runBodies).toHaveLength(shouldResend ? 2 : 1);
    expect(runBodies[0]).toMatchObject({ clientRunId: CLIENT_RUN_ID, expectedThreadRevision: 1 });
    if (shouldResend) expect(runBodies[1]).toEqual({ ...runBodies[0], expectedThreadRevision: 4 });
    expect(urls().filter((url) => url.endsWith('/messages?limit=1'))).toHaveLength(expectedReads);
    expect(updates.filter(({ kind }) => kind === 'runFailed')).toEqual(expectedState === 'failed' ? [
      expect.objectContaining({ code: 'thread_revision_conflict', clientRunId: CLIENT_RUN_ID }),
    ] : []);
    await runtime.destroy();
  });

  it('aborts the support revision read on stop and immediately admits the next run', async () => {
    let resolveRead!: (response: Response) => void;
    let readSignal: AbortSignal | null | undefined;
    const runBodies: AgentRunRequestWireV2[] = [];
    const initialPage = { protocolVersion: 4, thread: threadSummary({ support: { state: 'waiting' } }), messages: [] };
    const { runtime, updates } = await createStopHarness((url, init) => {
      if (url.endsWith('/messages?limit=2')) return Promise.resolve(jsonResponse(initialPage));
      if (url.endsWith('/messages?limit=1')) {
        readSignal = init.signal;
        return new Promise<Response>((resolve) => {
          resolveRead = resolve;
        });
      }
      if (url.endsWith('/runs')) {
        runBodies.push(JSON.parse(init.body as string) as AgentRunRequestWireV2);
        return Promise.resolve(runBodies.length === 1 ? buildRevisionConflictResponse() : ndjsonResponse([
          event({
            type: 'run_start', sequence: 1, clientRunId: CLIENT_RUN_ID_2, threadId: THREAD_ID, threadRevision: 5,
          }),
          boundEvent(RUN_ID, {
            type: 'message_end', sequence: 2, messageId: MESSAGE_ID_3, finishReason: 'delivered_to_support',
          }),
        ]));
      }
      return undefined;
    });
    await runtime.getMessages(THREAD_ID, undefined, 2);
    const firstRun = runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'First' },
    });
    await settle();
    expect(resolveRead).toBeDefined();

    await runtime.stopRun(THREAD_ID);
    await expect(firstRun).resolves.toMatchObject({ state: 'cancelled' });
    const nextRun = runtime.startRun({
      threadId: THREAD_ID,
      expectedThreadRevision: 4,
      clientRunId: CLIENT_RUN_ID_2,
      input: { kind: 'append', text: 'Next' },
    });
    await settle();
    const sentBeforeReadResolved = runBodies.map(({ clientRunId }) => clientRunId);
    resolveRead(jsonResponse({ ...initialPage, thread: { ...initialPage.thread, revision: 4 } }));
    await expect(nextRun).resolves.toMatchObject({ state: 'completed' });
    await settle();

    expect(readSignal?.aborted).toBe(true);
    expect(sentBeforeReadResolved).toEqual([CLIENT_RUN_ID, CLIENT_RUN_ID_2]);
    expect(runBodies).toHaveLength(2);
    expect(updates.some(({ kind }) => kind === 'runFailed')).toBe(false);
    await runtime.destroy();
  });

  it('starts a run under the id its caller chose and refuses an id that is not new', async () => {
    const stream = openNdjsonResponse([
      event({ type: 'run_start', sequence: 1, clientRunId: CLIENT_RUN_ID_2, threadId: THREAD_ID, threadRevision: 1 }),
      messageStart(),
      textDelta('Partial '),
    ]);
    const runIds: string[] = [];
    const { runtime, updates, urls } = await createStopHarness((url, init) => {
      if (url.endsWith('/runs')) {
        runIds.push(JSON.parse(init.body as string).clientRunId);
        return Promise.resolve(stream.response);
      }
      if (url === RUN_CANCEL_URL) return Promise.resolve(buildRunCancelResponse('cancelled', 2));
      return undefined;
    });
    const textShown = waitForUpdate(updates, 'textDelta');
    const command = {
      clientRunId: CLIENT_RUN_ID_2, threadId: THREAD_ID, expectedThreadRevision: 1,
      input: { kind: 'append' as const, text: 'Hello' },
    };
    const run = runtime.startRun(command);
    await textShown;

    await expect(runtime.startRun({ ...command, threadId: THREAD_ID_2 }))
      .rejects.toMatchObject({ code: 'invalid_request' });
    await expect(runtime.startRun({ ...command, clientRunId: 'run-1' }))
      .rejects.toMatchObject({ code: 'invalid_request' });
    await runtime.stopRun(THREAD_ID);
    await expect(run).resolves.toMatchObject({ clientRunId: CLIENT_RUN_ID_2, runId: RUN_ID, state: 'cancelled' });
    await settle();

    expect(runIds).toEqual([CLIENT_RUN_ID_2]);
    expect(urls().filter((url) => url.endsWith('/cancel'))).toEqual([RUN_CANCEL_URL]);
    const runUpdates = updates.filter(({ clientRunId }) => clientRunId);
    expect(runUpdates.map(({ kind }) => kind)).toEqual(['runStarted', 'messageStarted', 'textDelta', 'runCancelled']);
    expect(runUpdates.every(({ clientRunId }) => clientRunId === CLIENT_RUN_ID_2)).toBe(true);
    await runtime.destroy();
  });

  it('keeps the caller\'s id on a run stopped while its consent is checked', async () => {
    const { runtime, urls } = await createStopHarness(() => undefined);

    const run = runtime.startRun({
      clientRunId: CLIENT_RUN_ID_2, threadId: THREAD_ID, expectedThreadRevision: 1,
      input: { kind: 'append', text: 'Hello' },
    });
    await runtime.stopRun(THREAD_ID);

    await expect(run).resolves.toEqual({ clientRunId: CLIENT_RUN_ID_2, state: 'cancelled' });
    await settle();
    expect(urls()).toEqual([]);
    await runtime.destroy();
  });

  it.each([
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an unavailable server', () => Promise.resolve(jsonResponse({}, 503))],
  ])('reconnects a stopped run the server has not named after %s, to cancel it', async (_name, fail) => {
    let failFirstRun!: () => void;
    let runCount = 0;
    const { runtime, updates, urls } = await createStopHarness((url) => {
      if (url.endsWith('/runs')) {
        runCount += 1;
        if (runCount === 1) {
          return new Promise<void>((resolve) => {
            failFirstRun = resolve;
          }).then(fail);
        }
        return Promise.resolve(ndjsonResponse([runStart(), messageStart(), textDelta('Hidden')]));
      }
      if (url === RUN_CANCEL_URL) return Promise.resolve(buildRunCancelResponse('cancelled', 2));
      return undefined;
    });
    const run = runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
    });
    await settle();

    await runtime.stopRun(THREAD_ID);
    await expect(run).resolves.toMatchObject({ clientRunId: CLIENT_RUN_ID, state: 'cancelled' });
    failFirstRun();
    await settle();

    expect(runCount).toBe(2);
    expect(urls().filter((url) => url.endsWith('/cancel'))).toEqual([RUN_CANCEL_URL]);
    expect(updates.filter(({ clientRunId }) => clientRunId)).toEqual([]);
    expect(updates.at(-1)).toMatchObject({ kind: 'threadChanged', thread: { revision: 2 } });
    await runtime.destroy();
  });

  it('gives up a stopped run the server does not name within the attempts before admission', async () => {
    const runResponses: Array<() => void> = [];
    const { runtime, updates, urls } = await createStopHarness((url) => (url.endsWith('/runs')
      ? new Promise<void>((resolve) => {
        runResponses.push(resolve);
      }).then(() => Promise.reject(new TypeError('Failed to fetch')))
      : undefined));
    void runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
    });
    await settle();
    await runtime.stopRun(THREAD_ID);
    for (let attempt = 0; attempt < 5; attempt++) {
      runResponses.shift()?.();
      await settle();
    }

    expect(urls().filter((url) => url.endsWith('/runs'))).toHaveLength(3);
    expect(urls().some((url) => url.endsWith('/cancel'))).toBe(false);
    expect(updates.filter(({ clientRunId }) => clientRunId)).toEqual([]);
    await runtime.destroy();
  });

  it('sends the next run once a stopped stream that never names its run has had the request timeout', async () => {
    const silentStream = openNdjsonResponse([]);
    let runCount = 0;
    const { runtime, urls } = await createStopHarness((url, init) => {
      if (!url.endsWith('/runs')) return undefined;
      runCount += 1;
      if (runCount === 1) return Promise.resolve(silentStream.response);
      const { clientRunId } = JSON.parse(init.body as string);
      return Promise.resolve(ndjsonResponse([
        boundEvent(RUN_ID_2, { type: 'run_start', sequence: 1, clientRunId, threadId: THREAD_ID, threadRevision: 2 }),
        boundEvent(RUN_ID_2, { type: 'message_end', sequence: 2, messageId: MESSAGE_ID_3, finishReason: 'complete' }),
      ]));
    }, 200);
    void runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Hello' },
    });
    await settle();

    await runtime.stopRun(THREAD_ID);
    const stoppedAt = Date.now();
    const nextRun = runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 1, input: { kind: 'append', text: 'Next' },
    });
    await settle();
    expect(runCount).toBe(1);

    await expect(nextRun).resolves.toMatchObject({ state: 'completed' });
    expect(Date.now() - stoppedAt).toBeLessThan(1_000);
    expect(silentStream.getIsCancelled()).toBe(true);
    expect(urls().some((url) => url.endsWith('/cancel'))).toBe(false);
    await runtime.destroy();
  });

  it('clears a thread after a stop once the answer is cancelled, again with the cancellation revision', async () => {
    const stream = openNdjsonResponse([runStart(), messageStart(), textDelta('Partial ')]);
    let resolveCancel!: (response: Response) => void;
    const clearRevisions: number[] = [];
    const { runtime, updates } = await createStopHarness((url, init) => {
      if (url.endsWith('/runs')) return Promise.resolve(stream.response);
      if (url === RUN_CANCEL_URL) {
        return new Promise<Response>((resolve) => {
          resolveCancel = resolve;
        });
      }
      if (url.endsWith(`/threads/${THREAD_ID}/clear`)) {
        clearRevisions.push(JSON.parse(init.body as string).expectedThreadRevision);
        return Promise.resolve(clearRevisions.length === 1
          ? buildRevisionConflictResponse(9)
          : jsonResponse({ protocolVersion: 4, thread: threadSummary({ revision: 4 }), duplicate: false }));
      }
      return undefined;
    });
    const textShown = waitForUpdate(updates, 'textDelta');
    void runtime.startRun({
      threadId: THREAD_ID, expectedThreadRevision: 0, input: { kind: 'append', text: 'Hello' },
    });
    await textShown;

    await runtime.stopRun(THREAD_ID);
    const clear = runtime.clearThread(THREAD_ID, 1);
    await settle();
    expect(clearRevisions).toEqual([]);

    resolveCancel(buildRunCancelResponse('cancelled', 3));
    await expect(clear).resolves.toMatchObject({ thread: { revision: 4 } });
    expect(clearRevisions).toEqual([1, 3]);
    await runtime.destroy();
  });

  async function createStopHarness(
    handle: (url: string, init: RequestInit) => Promise<Response> | undefined,
    requestTimeoutMs?: number,
  ) {
    const storage = createMemoryStorage();
    await storeIdentity(storage);
    const updates: AgentV2ClientUpdate[] = [];
    const fetchMock = jest.fn((input: string | URL | Request, init?: RequestInit) => {
      const url = getRequestUrl(input);
      return handle(url, init ?? {}) ?? Promise.reject(new Error(`Unexpected URL ${url}`));
    });
    const ids = [CLIENT_RUN_ID, MESSAGE_ID];
    const runtime = new AgentV2Runtime({
      storage,
      baseUrl: 'https://agent.test/api/v2',
      fetch: fetchMock as unknown as typeof fetch,
      onUpdate: (update) => updates.push(update),
      randomUuid: () => ids.shift() ?? TOOL_RESULT_ID,
      wait: () => Promise.resolve(),
      requestTimeoutMs,
    });
    await runtime.acceptConsent();
    return {
      runtime,
      updates,
      urls: () => fetchMock.mock.calls.map(([input]) => getRequestUrl(input)),
    };
  }
});

function buildRunCancelResponse(state: 'cancelled' | 'completed', revision: number) {
  return jsonResponse({
    protocolVersion: 4, runId: RUN_ID, state, lastSequence: 3, thread: threadSummary({ revision }),
  });
}

function buildRevisionConflictResponse(revision?: number) {
  return jsonResponse({
    protocolVersion: 4,
    error: {
      code: 'thread_revision_conflict',
      retryable: true,
      threadId: THREAD_ID,
      ...(revision !== undefined && { currentThread: threadSummary({ revision }) }),
    },
  }, 409);
}

function waitForUpdate(updates: AgentV2ClientUpdate[], kind: AgentV2ClientUpdate['kind']) {
  return new Promise<void>((resolve) => {
    const push = updates.push.bind(updates);
    updates.push = (...items) => {
      const length = push(...items);
      if (items.some((update) => update.kind === kind)) resolve();
      return length;
    };
  });
}

/** Lets the runtime's background work run to its next wait on a request */
async function settle() {
  for (let i = 0; i < 20; i++) {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  }
}

function runStart() {
  return event({
    type: 'run_start', sequence: 1, clientRunId: CLIENT_RUN_ID, threadId: THREAD_ID, threadRevision: 1,
  });
}

function messageStart() {
  return event({
    type: 'message_start', sequence: 2, messageId: MESSAGE_ID, role: 'assistant', contentKind: 'markdown',
  });
}

function textDelta(delta: string, sequence = 3) {
  return event({ type: 'text_delta', sequence, messageId: MESSAGE_ID, delta });
}

function messageContentEnd(sequence: number) {
  return event({ type: 'message_content_end', sequence, messageId: MESSAGE_ID });
}

function actionEvent(sequence: number) {
  return event({
    type: 'action',
    sequence,
    messageId: MESSAGE_ID,
    action: {
      id: TOOL_CALL_ID,
      kind: 'receive',
      labelCode: 'open_receive',
      title: 'Review prepared action',
      effect: 'open_receive',
      contextBinding: {
        sessionId: WALLET_SESSION_ID,
        revision: 1,
        activeAccountRef: 'current',
        activeNetwork: 'ton',
      },
      localDraftRequired: false,
      requiresConfirmation: false,
    },
  });
}

function toolCallEvent(sequence: number) {
  return event({
    type: 'tool_call',
    sequence,
    toolCall: {
      id: TOOL_CALL_ID,
      name: 'wallet.data.query',
      arguments: {
        operation: 'assets.search',
        query: 'TON',
        chains: ['ton'],
        pageSize: 10,
      },
      scopes: ['wallet.data.read'],
      timeoutMs: 1_000,
      walletContextSession: {
        sessionId: WALLET_SESSION_ID,
        revision: 1,
        accountScope: 'current',
        activeAccountRef: 'current',
        activeNetwork: 'ton',
      },
      intentSource: { kind: 'userMessage', messageId: MESSAGE_ID },
    },
  });
}

function privateToolCallEvent(sequence: number) {
  return event({
    type: 'tool_call',
    sequence,
    toolCall: {
      id: TOOL_CALL_ID,
      name: 'wallet.data.query',
      arguments: {
        operation: 'assets.search',
        query: PRIVATE_TOOL_ARGUMENT,
        chains: ['ton'],
        pageSize: 10,
      },
      scopes: ['wallet.data.read'],
      timeoutMs: 1_000,
      walletContextSession: {
        sessionId: WALLET_SESSION_ID,
        revision: 1,
        accountScope: 'current',
        activeAccountRef: 'current',
        activeNetwork: 'ton',
      },
      reason: PRIVATE_TOOL_REASON,
    },
  });
}

function toolStatusEvent(
  sequence: number,
  status: 'complete' | 'failed' | 'timeout' | 'rejected' | 'cancelled',
) {
  return event({ type: 'tool_status', sequence, toolCallId: TOOL_CALL_ID, status });
}

function threadEvent(sequence: number) {
  return event({
    type: 'thread',
    sequence,
    thread: threadSummary({
      revision: 2,
      messageCount: 2,
    }),
  });
}

function messageEnd(sequence: number) {
  return event({ type: 'message_end', sequence, messageId: MESSAGE_ID, finishReason: 'complete' });
}

function event(extra: Record<string, unknown>) {
  return { protocolVersion: 4, runId: RUN_ID, ...extra };
}

function boundEvent(runId: string, extra: Record<string, unknown>) {
  return { protocolVersion: 4, runId, ...extra };
}

function ndjsonResponse(events: unknown[]): Response {
  const contents = events.map((item) => JSON.stringify(item)).join('\n').concat('\n');
  return rawNdjsonResponse(contents);
}

function rawNdjsonResponse(contents: string): Response {
  return {
    ok: true,
    status: 200,
    headers: new Headers({ 'Content-Type': 'application/x-ndjson; charset=utf-8' }),
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(contents));
        controller.close();
      },
    }),
  } as Response;
}

function openNdjsonResponse(initialEvents: unknown[]) {
  let streamController!: ReadableStreamDefaultController<Uint8Array>;
  let isCancelled = false;
  const encode = (events: unknown[]) => new TextEncoder().encode(
    events.map((item) => JSON.stringify(item)).join('\n').concat('\n'),
  );
  const response = {
    ok: true,
    status: 200,
    headers: new Headers({ 'Content-Type': 'application/x-ndjson; charset=utf-8' }),
    body: new ReadableStream<Uint8Array>({
      start(controller) {
        streamController = controller;
        if (initialEvents.length) controller.enqueue(encode(initialEvents));
      },
      cancel() {
        isCancelled = true;
      },
    }),
  } as Response;
  return {
    response,
    /** The runtime stopped reading the stream */
    getIsCancelled: () => isCancelled,
    send(events: unknown[]) {
      if (isCancelled) return;
      streamController.enqueue(encode(events));
    },
    // A stream the runtime has stopped reading takes nothing more
    finish(events: unknown[]) {
      if (isCancelled) return;
      streamController.enqueue(encode(events));
      streamController.close();
    },
  };
}

function noContentResponse(): Response {
  return { ok: true, status: 204, headers: new Headers(), json: () => Promise.reject(new SyntaxError()) } as Response;
}

function jsonResponse(value: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: new Headers({ 'Content-Type': 'application/json' }),
    json: () => Promise.resolve(value),
  } as Response;
}

function disabledHintsResponse(): Response {
  return starterHintsResponse([]);
}

function starterHintsResponse(items: unknown[]): Response {
  return jsonResponse({
    protocolVersion: 4,
    catalogVersion: 'agent-starter-hints-v1',
    items,
  });
}

function featureCapabilitiesResponse(
  walletQuery: 'available' | 'disabled',
  digest = contractManifest.walletFilterCatalogSha256,
): Response {
  return jsonResponse({
    protocolVersion: 4,
    portfolioPositions: 'disabled',
    walletQuery: walletQuery === 'available'
      ? { status: 'available', filterCatalog: { version: 1, digest, requiresClientTimeZone: true } }
      : { status: 'disabled' },
    problemReport: { status: 'available' },
  });
}

function mockRunThreadCacheTransaction<T>(
  mode: IDBTransactionMode,
  callback: (store: IDBObjectStore) => T | PromiseLike<T>,
): Promise<T> {
  const operation = mockThreadCacheTransactions.then(() => {
    const values = new Map(mockThreadCacheStore);
    const transaction: { oncomplete?: () => void } = {};
    let pendingRequestCount = 0;
    let hasCompleted = false;
    const store = {
      transaction,
      get(key: string) {
        pendingRequestCount += 1;
        const request: { result?: unknown; onsuccess?: () => void } = {};
        void Promise.resolve().then(() => {
          request.result = values.get(key);
          request.onsuccess?.();
          pendingRequestCount -= 1;
          scheduleCompletion();
        });
        return request;
      },
      put(value: unknown, key: string) {
        values.set(key, value);
      },
      delete(key: string) {
        values.delete(key);
      },
    };
    const result = callback(store as unknown as IDBObjectStore);
    scheduleCompletion();
    return result;

    function scheduleCompletion() {
      if (pendingRequestCount) return;
      void Promise.resolve().then(() => Promise.resolve()).then(() => {
        if (hasCompleted || pendingRequestCount) return;
        hasCompleted = true;
        if (mode === 'readwrite') {
          mockThreadCacheStore.clear();
          values.forEach((value, key) => mockThreadCacheStore.set(key, value));
        }
        transaction.oncomplete?.();
      });
    }
  });
  mockThreadCacheTransactions = operation.catch(() => undefined);
  return operation;
}

function threadSummary(extra: Record<string, unknown> = {}) {
  return {
    id: THREAD_ID,
    revision: 1,
    createdAt: '2026-07-16T00:00:00.000Z',
    updatedAt: '2026-07-16T00:00:00.000Z',
    lastActivityAt: '2026-07-16T00:00:00.000Z',
    messageCount: 0,
    ...extra,
  };
}

async function flushMicrotasks() {
  for (let i = 0; i < 100; i++) await Promise.resolve();
}

function replyTimeWire(isOnShift: boolean, typicalFirstReplySeconds?: number, nextShiftStartsAt?: string) {
  return {
    isOnShift,
    // eslint-disable-next-line no-null/no-null -- The wire's value for a reply time too few tickets tell
    typicalFirstReplySeconds: typicalFirstReplySeconds ?? null,
    // eslint-disable-next-line no-null/no-null -- The wire's value for no shift scheduled
    nextShiftStartsAt: nextShiftStartsAt ?? null,
  };
}

function createMemoryStorage(): Storage {
  const values = new Map<string, unknown>();
  return {
    getItem: (name) => Promise.resolve(values.get(name)),
    setItem(name, value) {
      values.set(name, value);
      return Promise.resolve();
    },
    removeItem(name) {
      values.delete(name);
      return Promise.resolve();
    },
    clear() {
      values.clear();
      return Promise.resolve();
    },
  };
}

function createConsentRuntime(storage: Storage) {
  return new AgentV2Runtime({
    storage,
    baseUrl: 'https://agent.test/api/v2',
    fetch: jest.fn() as unknown as typeof fetch,
    onUpdate: jest.fn(),
    now: () => Date.parse('2026-08-10T10:00:00.000Z'),
  });
}

async function storeIdentity(storage: Storage) {
  await storage.setItem('agentV2DeviceIdentity', JSON.stringify({
    version: 1,
    deviceId: DEVICE_ID,
    deviceToken: `adt_v2.${'a'.repeat(43)}`,
    expiresAt: DEVICE_TOKEN_EXPIRES_AT,
  }));
}

function getRequestUrl(input: string | URL | Request) {
  return typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
}

/** A server that never answers: each request ends only when its signal aborts */
function unansweredFetch() {
  return jest.fn((_input: string | URL | Request, init?: RequestInit) => new Promise<Response>(
    (_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal!.reason)),
  ));
}

function receiveHost(activeNetwork: 'ton' | 'tron', isViewOnly = true) {
  return {
    platform: 'classic' as const, uiCapabilities: hostUiCapabilities('classic'),
    client: 'web' as const,
    lang: 'en',
    baseCurrency: 'USD',
    activeAccountId: 'view-account',
    activeNetwork,
    accounts: [{
      accountId: 'view-account',
      state: 'active' as const,
      accountType: isViewOnly ? 'viewOnly' as const : 'regular' as const,
      isViewOnly,
      chains: ['ton', 'tron'],
      addresses: { ton: 'EQ-view', tron: 'T-view' },
      holdings: [],
    }],
    savedAddresses: [],
  };
}

function stakeHost() {
  return {
    ...receiveHost('ton', false),
    isTestnet: false,
    assetCatalog: [{
      tokenId: 'ton:native', chain: 'ton' as const, symbol: 'TON', decimals: 9,
    }],
  };
}

function liveSwapAction() {
  return {
    id: '69696969-6969-4969-8969-696969696968',
    schemaVersion: 2 as const,
    kind: 'swap' as const,
    labelCode: 'open_swap' as const,
    title: 'Review prepared action',
    effect: 'open_swap' as const,
    url: `https://my.tt/swap?in=ton%3Anative&out=${TON_USDT_PARAM}&amount=10`,
    contextBinding: {
      sessionId: WALLET_SESSION_ID,
      revision: 4,
      activeAccountRef: 'account_current',
    },
    sourceAsset: { tokenId: 'ton:native', chain: 'ton' as const, symbol: 'TON', decimals: 9 },
    destinationAsset: { tokenId: TON_USDT_TOKEN_ID, chain: 'ton' as const, symbol: 'USDT', decimals: 6 },
    amount: { value: '10', valueType: 'decimal' as const, side: 'source' as const },
    localDraftRequired: false as const,
    requiresConfirmation: false as const,
  };
}

function persistedSwapAction() {
  return {
    id: '69696969-6969-4969-8969-696969696967',
    schemaVersion: 2 as const,
    kind: 'swap' as const,
    labelCode: 'open_swap' as const,
    title: 'Review prepared action',
    effect: 'open_swap' as const,
    url: `https://my.tt/swap?in=${TON_USDT_PARAM}&out=ton%3Anative&amountOut=10`,
    sourceAsset: { tokenId: TON_USDT_TOKEN_ID, chain: 'ton' as const, symbol: 'USDT', decimals: 6 },
    destinationAsset: { tokenId: 'ton:native', chain: 'ton' as const, symbol: 'TON', decimals: 9 },
    amount: { value: '10', valueType: 'decimal' as const, side: 'destination' as const },
    localDraftRequired: false as const,
    requiresConfirmation: false as const,
  };
}

function persistedSendAction() {
  return {
    id: '69696969-6969-4969-8969-696969696966', kind: 'send' as const,
    labelCode: 'open_send' as const, title: 'Open transfer', effect: 'live_only' as const,
    localDraftRequired: false as const, requiresConfirmation: false as const,
  };
}

function assertFixtureEvent(value: never): never {
  throw new Error(`Unexpected terminal fixture event: ${JSON.stringify(value)}`);
}
