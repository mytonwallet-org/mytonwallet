import type { ApiBaseCurrency } from '../../api/types';
import type { ProfilePaths } from '../runtime/paths';
import type { OwnerProof } from './ownerProof';

import { createLockedJsonFileStore } from '../../util/lockedJsonFile';
import { HeadlessError } from '../runtime/errors';
import { appendAudit } from './audit';

export interface Settings {
  baseCurrency: ApiBaseCurrency;
  /** Whether activity lists include transactions flagged as scam */
  shouldShowScamActivities: boolean;
}

export const BASE_CURRENCIES: ApiBaseCurrency[] = ['USD', 'EUR', 'RUB', 'CNY', 'BTC', 'TON'];

const DEFAULT_SETTINGS: Settings = {
  baseCurrency: 'USD',
  shouldShowScamActivities: false,
};

/** Unknown keys and invalid values in the file fall back to the defaults */
export async function readSettings(paths: ProfilePaths): Promise<Settings> {
  const stored = await createSettingsStore(paths).read();

  return normalizeSettings(stored);
}

export async function updateSettings(paths: ProfilePaths, patch: Partial<Settings>, proof: OwnerProof) {
  validateSettingsPatch(patch);

  const settings = await createSettingsStore(paths).mutate((stored) => {
    const next = { ...normalizeSettings(stored), ...patch };
    Object.assign(stored, next);

    return next;
  });

  await appendAudit(paths, { event: 'settingsChanged', keys: Object.keys(patch).join(','), via: proof.via });

  return settings;
}

function createSettingsStore(paths: ProfilePaths) {
  return createLockedJsonFileStore<Partial<Settings>>({ filePath: paths.settingsFile });
}

function normalizeSettings(stored: Partial<Settings>): Settings {
  return {
    baseCurrency: BASE_CURRENCIES.includes(stored.baseCurrency!)
      ? stored.baseCurrency!
      : DEFAULT_SETTINGS.baseCurrency,
    shouldShowScamActivities: typeof stored.shouldShowScamActivities === 'boolean'
      ? stored.shouldShowScamActivities
      : DEFAULT_SETTINGS.shouldShowScamActivities,
  };
}

function validateSettingsPatch(patch: Partial<Settings>) {
  if (patch.baseCurrency !== undefined && !BASE_CURRENCIES.includes(patch.baseCurrency)) {
    throw new HeadlessError('invalid_input', `The base currency must be one of ${BASE_CURRENCIES.join(', ')}`);
  }
}
