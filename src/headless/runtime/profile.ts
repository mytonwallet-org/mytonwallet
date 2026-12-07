import type { ApiNetwork } from '../../api/types';
import type { SecretBackendKind } from '../secrets';
import type { ProfilePaths } from './paths';

import { createLockedJsonFileStore } from '../../util/lockedJsonFile';

export interface ProfileManifest {
  schemaVersion?: 1;
  network?: ApiNetwork;
  accountId?: string;
  secretBackend?: SecretBackendKind;
  /** Names the wallet secret's keychain item */
  secretRef?: string;
  createdAt?: number;
  backedUpAt?: number;
}

export type ProfileStore = ReturnType<typeof createProfileStore>;

/**
 * The runtime's own record of a profile. Its lock also serializes wallet creation between the processes that share
 * the profile.
 */
export function createProfileStore(paths: ProfilePaths) {
  return createLockedJsonFileStore<ProfileManifest>({ filePath: paths.profileFile });
}

export function hasWallet(profile: ProfileManifest): profile is ProfileManifest & Required<Pick<
  ProfileManifest, 'network' | 'accountId' | 'secretBackend'
>> {
  return Boolean(profile.accountId && profile.network && profile.secretBackend);
}
