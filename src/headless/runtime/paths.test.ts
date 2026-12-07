import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import type { ProfilePaths } from './paths';

import { hasLegacyWallets, resolveProfilePaths } from './paths';

describe('resolveProfilePaths', () => {
  const { env } = process;

  afterEach(() => {
    process.env = env;
  });

  function withHome(home: string) {
    process.env = { ...env, MYWALLET_HOME: home, MYWALLET_PROFILE: '' };
  }

  it('should keep the earlier plugin\'s wallets out of reach in the default home, however it is named', () => {
    withHome('');
    expect(() => resolveProfilePaths('mywallet')).toThrow('earlier My Wallet plugin');
    expect(resolveProfilePaths('work').profile).toBe('work');

    withHome(join(homedir(), '.mywallet/'));
    expect(() => resolveProfilePaths('mywallet')).toThrow('earlier My Wallet plugin');

    withHome('/srv/wallets');
    expect(resolveProfilePaths('mywallet').dir).toBe('/srv/wallets/mywallet');
  });

  it('should take only an absolute home, expanding a leading ~', () => {
    withHome('~/.mywallet-work');
    expect(resolveProfilePaths('default').dir).toBe(join(homedir(), '.mywallet-work/default'));

    withHome('.mywallet-work');
    expect(() => resolveProfilePaths('default')).toThrow('MYWALLET_HOME must be an absolute path');
  });

  it('should look for the earlier plugin\'s wallets only in the default home', async () => {
    withHome('');
    expect(resolveProfilePaths('default').legacyWalletsDir).toBe(join(homedir(), '.mywallet', 'mywallet'));
    withHome('/srv/wallets');
    expect(resolveProfilePaths('default').legacyWalletsDir).toBeUndefined();

    const dir = await mkdtemp(join(tmpdir(), 'home-'));
    try {
      const legacyWalletsDir = join(dir, 'mywallet');
      await expect(hasLegacyWallets({ legacyWalletsDir } as ProfilePaths)).resolves.toBe(false);

      await mkdir(legacyWalletsDir);
      await expect(hasLegacyWallets({ legacyWalletsDir } as ProfilePaths)).resolves.toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
