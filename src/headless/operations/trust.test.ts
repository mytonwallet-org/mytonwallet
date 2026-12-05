import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ProfilePaths } from '../runtime/paths';

import { createOwnerProof } from '../stores/ownerProof';
import { readTrust, updateTrust } from './trust';

describe('trust settings', () => {
  let dir: string;
  let paths: ProfilePaths;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'trust-'));
    paths = { trustFile: join(dir, 'trust.json'), auditFile: join(dir, 'audit.jsonl') } as ProfilePaths;
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('should fill limits missing from a trust file with their defaults instead of dropping them', async () => {
    await writeFile(paths.trustFile, JSON.stringify({ revision: 1, mode: 'policy', hardCaps: { perTxUsd: 50 } }));

    await expect(readTrust(paths)).resolves.toMatchObject({
      isFrozen: false,
      hardCaps: { perTxUsd: 50, dailyUsd: 100, dailyCount: 20 },
      policy: { destinations: 'contacts', dailyUsd: 50 },
    });
  });

  it.each([
    ['an unknown mode', { mode: 'lenient' }],
    ['a limit that is not a number', { hardCaps: { perTxUsd: 50, dailyUsd: 'many', dailyCount: 20 } }],
    ['a frozen flag that is not a boolean', { isFrozen: 'no' }],
    ['allowed chains that are not a list', { policy: { destinations: 'any', chains: 'ton' } }],
  ])('should read a trust file with %s as frozen until the owner fixes it', async (_, damage) => {
    await writeFile(paths.trustFile, JSON.stringify({ revision: 1, mode: 'policy', ...damage }));

    await expect(readTrust(paths)).resolves.toMatchObject({ isFrozen: true });
  });

  it('should unfreeze a damaged trust file only with a change that repairs it', async () => {
    await writeFile(paths.trustFile, JSON.stringify({ revision: 1, mode: 'lenient' }));

    await expect(updateTrust(paths, (next) => {
      next.isFrozen = false;
    }, createOwnerProof('tty'), 'test')).rejects.toThrow('The mode must be one of');

    await updateTrust(paths, (next) => {
      next.mode = 'review';
      next.isFrozen = false;
    }, createOwnerProof('tty'), 'test');
    await expect(readTrust(paths)).resolves.toMatchObject({ mode: 'review', isFrozen: false });
  });
});
