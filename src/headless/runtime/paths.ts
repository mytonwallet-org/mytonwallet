import { chmod, mkdir, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';

import { getHomeOverride, getProfileOverride } from './env';
import { HeadlessError } from './errors';

const DEFAULT_PROFILE = 'default';

const HOME_DIR_NAME = '.mywallet';
/** The earlier plugin runtime (4.9.4 and older) keeps its password-protected wallets here, in another format */
const LEGACY_PROFILE = 'mywallet';
const PROFILE_NAME_REGEX = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const PRIVATE_DIR_MODE = 0o700;

export interface ProfilePaths {
  profile: string;
  dir: string;
  /** The runtime's own record of the profile: network, account and where the wallet secret is kept */
  profileFile: string;
  /** SDK storage: accounts, addresses, token and activity caches */
  storageFile: string;
  /** The last known balances, for the next process to report while the network is slow */
  snapshotFile: string;
  /** The Enclave: the master key and the wallet secrets sealed under it */
  enclaveFile: string;
  settingsFile: string;
  contactsFile: string;
  /** What agents may do without asking; owner-controlled */
  trustFile: string;
  /** Operation drafts, their approvals and outcomes, which the limits are counted against */
  ledgerFile: string;
  /** One file per transfer that reached the network step, created exclusively */
  claimsDir: string;
  auditFile: string;
  /** The wallet secret, only when the file backend is used */
  secretFile: string;
  /** In the default home, where the earlier plugin keeps its wallets; this runtime never reads them */
  legacyWalletsDir?: string;
}

export function resolveProfilePaths(profileName?: string): ProfilePaths {
  const profile = profileName ?? getProfileOverride() ?? DEFAULT_PROFILE;

  if (!PROFILE_NAME_REGEX.test(profile)) {
    throw new HeadlessError(
      'usage',
      'A profile name must be 1-32 characters: lowercase letters, digits, "-" and "_", starting with a letter or digit',
    );
  }

  const defaultHome = join(homedir(), HOME_DIR_NAME);
  const home = resolveHome(getHomeOverride()) ?? defaultHome;
  if (home === defaultHome && profile === LEGACY_PROFILE) {
    throw new HeadlessError(
      'usage',
      `The profile "${LEGACY_PROFILE}" holds the wallets of the earlier My Wallet plugin; choose another name`,
    );
  }

  const dir = join(home, profile);

  return {
    profile,
    dir,
    profileFile: join(dir, 'profile.json'),
    storageFile: join(dir, 'storage.json'),
    snapshotFile: join(dir, 'balances.json'),
    enclaveFile: join(dir, 'enclave.json'),
    settingsFile: join(dir, 'settings.json'),
    contactsFile: join(dir, 'contacts.json'),
    trustFile: join(dir, 'trust.json'),
    ledgerFile: join(dir, 'ledger.json'),
    claimsDir: join(dir, 'claims'),
    auditFile: join(dir, 'audit.jsonl'),
    secretFile: join(dir, 'secret'),
    legacyWalletsDir: home === defaultHome ? join(defaultHome, LEGACY_PROFILE) : undefined,
  };
}

/** Whether the earlier plugin left wallets in this home, which their owner may not know this version does not use */
export async function hasLegacyWallets(paths: ProfilePaths) {
  if (!paths.legacyWalletsDir) return false;

  try {
    return (await stat(paths.legacyWalletsDir)).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The home the owner set, which must be absolute: agent apps start the runtime in whatever project is open, so a
 * relative path would put wallets there. A leading `~` is expanded, since app configs pass it through as it is.
 */
function resolveHome(override: string | undefined) {
  if (!override) return undefined;

  const expanded = override === '~' || override.startsWith('~/') ? join(homedir(), override.slice(1)) : override;
  if (!isAbsolute(expanded)) {
    throw new HeadlessError('usage', 'MYWALLET_HOME must be an absolute path');
  }

  return resolve(expanded);
}

export async function ensureProfileDir(paths: ProfilePaths) {
  await mkdir(paths.dir, { recursive: true, mode: PRIVATE_DIR_MODE });

  // `mkdir` leaves an existing directory as it is, and the umask can widen a new one
  const { mode } = await stat(paths.dir);
  if ((mode & 0o077) !== 0) {
    await chmod(paths.dir, PRIVATE_DIR_MODE);
  }
}
