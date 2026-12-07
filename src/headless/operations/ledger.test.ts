import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ProfilePaths } from '../runtime/paths';
import type { Draft, TransferRequest } from './ledger';

import {
  computeDraftDigest,
  createLedgerStore,
  getRecentSends,
  getSpends,
  hasRecentDuplicate,
  sumUnattendedSpending,
  toReviewCode,
  transitionDraft,
} from './ledger';

const REQUEST = {
  kind: 'transfer', chain: 'ton', tokenId: 'ton:native', amountRaw: '1000', resolvedAddress: 'UQ...',
} as TransferRequest;
const META = { id: 'id-1', createdAt: 1, expiresAt: 2 };

describe('transfer ledger', () => {
  let dir: string;
  let paths: ProfilePaths;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'ledger-'));
    paths = { ledgerFile: join(dir, 'ledger.json') } as ProfilePaths;
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('should give a different digest for any change to what the transfer does', () => {
    const digest = computeDraftDigest(REQUEST, META);

    expect(computeDraftDigest({ ...REQUEST }, { ...META })).toBe(digest);
    expect(computeDraftDigest({ ...REQUEST, amountRaw: '1001' }, META)).not.toBe(digest);
    expect(computeDraftDigest({ ...REQUEST, resolvedAddress: 'UQ..,' }, META)).not.toBe(digest);
    expect(computeDraftDigest(REQUEST, { ...META, expiresAt: 3 })).not.toBe(digest);
  });

  it('should make review codes of eight unambiguous characters', () => {
    const code = toReviewCode(computeDraftDigest(REQUEST, META));

    expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/);
  });

  it('should move a draft on only from the status and version the caller saw', async () => {
    const store = createLedgerStore(paths);
    await store.mutate((ledger, now) => {
      ledger.drafts.d1 = {
        id: 'd1', version: 1, status: 'approved', createdAt: now, expiresAt: now + 60_000, request: REQUEST,
      } as Draft;
    });

    await store.mutate((ledger) => (
      transitionDraft(ledger, 'd1', { status: 'approved', version: 1 }, { status: 'executing' })
    ));

    // A second process that saw the same version must not start the transfer again
    await expect(store.mutate((ledger) => (
      transitionDraft(ledger, 'd1', { status: 'approved', version: 1 }, { status: 'executing' })
    ))).rejects.toThrow('executing');
    expect((await store.read()).drafts?.d1).toMatchObject({ status: 'executing', version: 2 });
  });

  it('should count a duplicate from when the earlier transfer was sent', () => {
    const now = 100 * 60_000;
    const sentLater = {
      id: 'd1',
      status: 'submitted',
      createdAt: now - 20 * 60_000,
      request: { ...REQUEST, canonicalAddress: 'EQ...' },
      execution: { startedAt: now - 5 * 60_000 },
    } as Draft;
    const ledger = { drafts: { d1: sentLater } };
    const request = { ...REQUEST, canonicalAddress: 'EQ...' };

    expect(hasRecentDuplicate(ledger, request, now)).toBe(true);
    expect(hasRecentDuplicate(ledger, { ...request, amountRaw: '1001' }, now)).toBe(false);
    expect(hasRecentDuplicate(ledger, request, now + 11 * 60_000)).toBe(false);
    expect(hasRecentDuplicate(ledger, request, now, { exceptDraftId: 'd1' })).toBe(false);

    // A transfer still waiting for approval is not a send
    sentLater.status = 'awaiting_approval';
    expect(hasRecentDuplicate(ledger, request, now)).toBe(true);
    expect(hasRecentDuplicate(ledger, request, now, { isSentOnly: true })).toBe(false);
  });

  it('should sum spending in whole cents', () => {
    const spends = [0.01, 0.02, 0.03].map((usdValue, i) => ({
      draftId: `d${i}`, at: 1_000, class: 'auto' as const, usdValue,
    }));

    expect(sumUnattendedSpending(spends, 2_000, ['auto'])).toEqual({ usd: 0.06, count: 3 });
  });

  it('should expire drafts that were not sent in time', async () => {
    const store = createLedgerStore(paths);
    await store.mutate((ledger, now) => {
      ledger.drafts.d1 = {
        id: 'd1', version: 1, status: 'awaiting_approval', createdAt: now - 20_000, expiresAt: now - 1,
      } as Draft;
    });

    const status = await store.mutate((ledger) => ledger.drafts.d1.status);

    expect(status).toBe('expired');
  });

  it('should list the operations each chain sent within the last minutes', () => {
    const now = 10 * 60_000;
    const draft = (id: string, status: Draft['status'], startedAt?: number, chain = 'ton') => ({
      id,
      status,
      request: { ...REQUEST, chain },
      execution: startedAt === undefined ? undefined : { startedAt },
    }) as Draft;

    expect(getRecentSends({
      drafts: {
        sent: draft('sent', 'submitted', now - 30_000),
        unknown: draft('unknown', 'indeterminate', now - 60_000),
        sending: draft('sending', 'executing', now - 1_000, 'solana'),
        older: draft('older', 'submitted', now - 3 * 60_000),
        failed: draft('failed', 'failed', now - 1_000),
        waiting: draft('waiting', 'awaiting_approval'),
      },
    }, now)).toEqual({ ton: ['sent', 'unknown'], solana: ['sending'] });
  });

  it('should count as spent what may have left the wallet, from when its send started', () => {
    const draft = (id: string, status: Draft['status'], isApproved = true): Draft => ({
      id,
      version: 1,
      status,
      createdAt: 0,
      expiresAt: 0,
      request: REQUEST,
      facts: { usdValue: 5, isDuplicate: false, warnings: [] },
      digest: '',
      reviewCode: '',
      decision: { outcome: 'auto', reasons: [], trustRevision: 0 },
      approval: isApproved ? { channel: 'policy', class: 'auto', at: 1 } : undefined,
      execution: { startedAt: 100, pid: 1, hostname: 'host', runId: 'run' },
    });

    expect(getSpends({
      drafts: {
        sending: draft('sending', 'executing'),
        sent: draft('sent', 'submitted'),
        unknown: draft('unknown', 'indeterminate'),
        failed: draft('failed', 'failed'),
        approved: draft('approved', 'approved'),
        unapproved: draft('unapproved', 'submitted', false),
      },
    })).toEqual(['sending', 'sent', 'unknown'].map((draftId) => ({ draftId, at: 100, class: 'auto', usdValue: 5 })));
  });
});
