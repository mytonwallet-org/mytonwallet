import type { ApiChain } from '../../api/types';
import type { ProfilePaths } from '../runtime/paths';
import type { OwnerProof } from '../stores/ownerProof';

import { getIsSupportedChain } from '../../util/chain';
import { createLockedJsonFileStore } from '../../util/lockedJsonFile';
import { HeadlessError } from '../runtime/errors';
import { appendAudit } from '../stores/audit';

export type TrustMode = 'review' | 'policy' | 'autonomous';
export type DestinationRule = 'contacts' | 'known' | 'any';
export type LimitScope = 'hard' | 'agentConfirm' | 'policy' | 'autonomous';

export const TRUST_MODES: TrustMode[] = ['review', 'policy', 'autonomous'];
export const DESTINATION_RULES: DestinationRule[] = ['contacts', 'known', 'any'];
export const LIMIT_SCOPES: LimitScope[] = ['hard', 'agentConfirm', 'policy', 'autonomous'];

export interface SpendLimits {
  perTxUsd: number;
  dailyUsd: number;
  /** Operations per rolling 24 hours */
  dailyCount: number;
}

export interface TimeWindow {
  /** IANA time zone, such as `Europe/Berlin` */
  timeZone: string;
  /** ISO weekdays, 1 (Monday) to 7 (Sunday) */
  days: number[];
  /** `HH:MM`, inclusive */
  from: string;
  /** `HH:MM`, exclusive */
  to: string;
}

/**
 * What an agent may do with the wallet without asking. Only the owner can loosen it; anyone, an agent included, can
 * tighten it by freezing the wallet.
 */
export interface TrustConfig {
  /** Grows with every change, so a decision can tell whether the rules it was made under still hold */
  revision: number;
  /**
   * `review`: every operation needs an approval. `policy`: operations inside the policy rules run without one.
   * `autonomous`: operations inside the autonomous limits run without one.
   */
  mode: TrustMode;
  /** Nothing is sent while frozen */
  isFrozen: boolean;
  /** Ceilings for everything approved without a person: automatic and agent-confirmed operations, in every mode */
  hardCaps: SpendLimits;
  /** Where the host cannot show an approval dialog, the agent may confirm an operation the user agreed to in chat */
  agentConfirm: SpendLimits & { isEnabled: boolean };
  policy: SpendLimits & {
    destinations: DestinationRule;
    /** All when absent */
    chains?: ApiChain[];
    /** Token IDs; all listed assets when absent */
    assets?: string[];
    window?: TimeWindow;
  };
  autonomous: SpendLimits & {
    chains?: ApiChain[];
    assets?: string[];
  };
}

export const DEFAULT_TRUST: TrustConfig = {
  revision: 0,
  mode: 'review',
  isFrozen: false,
  hardCaps: { perTxUsd: 100, dailyUsd: 100, dailyCount: 20 },
  agentConfirm: { isEnabled: true, perTxUsd: 20, dailyUsd: 50, dailyCount: 10 },
  policy: { destinations: 'contacts', perTxUsd: 10, dailyUsd: 50, dailyCount: 20 },
  // Nothing runs on its own until the owner sets these
  autonomous: { perTxUsd: 0, dailyUsd: 0, dailyCount: 0 },
};

const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;
const MAX_USD_LIMIT = 1_000_000;
const MAX_COUNT_LIMIT = 1_000;

/**
 * The trust settings as stored, with each missing setting at its default. Settings that do not pass the owner's own
 * checks, from a damaged or hand-edited file, read as frozen: nothing runs until the owner changes them again.
 */
export async function readTrust(paths: ProfilePaths): Promise<TrustConfig> {
  const trust = withDefaults(await createTrustStore(paths).read());

  try {
    validateTrust(trust);
  } catch {
    return { ...trust, isFrozen: true };
  }

  return trust;
}

/** A missing scope or limit takes its default rather than switching off; the result is a deep copy */
function withDefaults(stored: Partial<TrustConfig>): TrustConfig {
  // Plain JSON, so a JSON copy is a deep copy
  return JSON.parse(JSON.stringify({
    ...DEFAULT_TRUST,
    ...stored,
    hardCaps: { ...DEFAULT_TRUST.hardCaps, ...stored.hardCaps },
    agentConfirm: { ...DEFAULT_TRUST.agentConfirm, ...stored.agentConfirm },
    policy: { ...DEFAULT_TRUST.policy, ...stored.policy },
    autonomous: { ...DEFAULT_TRUST.autonomous, ...stored.autonomous },
  }));
}

/**
 * Applies a change the owner confirmed. Whether it loosens or tightens anything, it needs owner proof; the one change
 * an agent may make on its own is `freeze`.
 */
export async function updateTrust(
  paths: ProfilePaths,
  update: (trust: TrustConfig) => void,
  proof: OwnerProof,
  description: string,
) {
  const trust = await createTrustStore(paths).mutate((stored) => {
    const next = withDefaults(stored);
    update(next);
    validateTrust(next);
    next.revision += 1;
    Object.assign(stored, next);

    return next;
  });

  await appendAudit(paths, { event: 'trustChanged', change: description, revision: trust.revision, via: proof.via });

  return trust;
}

/** Stops every operation. Anyone may do it; only the owner can undo it. */
export async function freezeTrust(paths: ProfilePaths, reason: string) {
  const trust = await createTrustStore(paths).mutate((stored) => {
    const next: TrustConfig = { ...withDefaults(stored), isFrozen: true };
    next.revision += 1;
    Object.assign(stored, next);

    return next;
  });

  await appendAudit(paths, { event: 'frozen', reason, revision: trust.revision });

  return trust;
}

export function getScopeLimits(trust: TrustConfig, scope: LimitScope): SpendLimits {
  return scope === 'hard' ? trust.hardCaps : trust[scope];
}

function createTrustStore(paths: ProfilePaths) {
  return createLockedJsonFileStore<Partial<TrustConfig>>({ filePath: paths.trustFile });
}

function validateTrust(trust: TrustConfig) {
  const lists = [trust.policy.chains, trust.policy.assets, trust.autonomous.chains, trust.autonomous.assets];
  const isWellFormed = Number.isInteger(trust.revision)
    && typeof trust.isFrozen === 'boolean'
    && typeof trust.agentConfirm.isEnabled === 'boolean'
    && lists.every((list) => list === undefined || Array.isArray(list))
    && (trust.policy.window === undefined || Array.isArray(trust.policy.window.days));
  if (!isWellFormed) {
    throw new HeadlessError('invalid_input', 'The stored trust settings are damaged');
  }

  if (!TRUST_MODES.includes(trust.mode)) {
    throw new HeadlessError('invalid_input', `The mode must be one of ${TRUST_MODES.join(', ')}`);
  }

  for (const scope of LIMIT_SCOPES) {
    validateLimits(scope, getScopeLimits(trust, scope));
  }

  if (!DESTINATION_RULES.includes(trust.policy.destinations)) {
    throw new HeadlessError('invalid_input', `Destinations must be one of ${DESTINATION_RULES.join(', ')}`);
  }

  for (const chains of [trust.policy.chains, trust.autonomous.chains]) {
    if (chains?.some((chain) => !getIsSupportedChain(chain))) {
      throw new HeadlessError('invalid_input', 'Unknown chain in the allowed chains');
    }
  }

  if (trust.policy.window) {
    validateWindow(trust.policy.window);
  }

  if (trust.mode === 'autonomous' && !trust.autonomous.dailyUsd) {
    throw new HeadlessError('refused', 'Set the autonomous limits before switching to autonomous mode');
  }
}

function validateLimits(scope: LimitScope, limits: SpendLimits) {
  const isValid = [limits.perTxUsd, limits.dailyUsd].every((value) => (
    Number.isFinite(value) && value >= 0 && value <= MAX_USD_LIMIT
  )) && Number.isInteger(limits.dailyCount) && limits.dailyCount >= 0 && limits.dailyCount <= MAX_COUNT_LIMIT;

  if (!isValid) {
    throw new HeadlessError('invalid_input', `The ${scope} limits are out of range`);
  }
}

function validateWindow({ timeZone, days, from, to }: TimeWindow) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
  } catch {
    throw new HeadlessError('invalid_input', `Unknown time zone "${timeZone}"`);
  }

  if (!days.length || days.some((day) => !Number.isInteger(day) || day < 1 || day > 7)) {
    throw new HeadlessError('invalid_input', 'Window days must be numbers from 1 (Monday) to 7 (Sunday)');
  }

  if (!TIME_REGEX.test(from) || !TIME_REGEX.test(to) || from >= to) {
    throw new HeadlessError('invalid_input', 'The window times must be HH:MM, with "from" before "to"');
  }
}
