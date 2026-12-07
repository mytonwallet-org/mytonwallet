import type { ApiMfaRecoveryPhase, ApiMfaRecoveryState } from '../api/types';
import type { LangCode } from '../global/types';
import type { LangFn } from './langProvider';

import { MFA_RECOVERY_FINISH_MARGIN_SEC } from '../config';
import { toRecoveryPhase } from '../api/chains/ton/mfaRecoveryPhase';
import { formatRelativeHumanDateTime } from './dateFormat';

const CLOCK_DEPENDENT = new Set<ApiMfaRecoveryPhase>(['idle', 'cooldown', 'inProgress', 'readyToFinish']);

export function getLiveRecoveryPhase(state?: ApiMfaRecoveryState): ApiMfaRecoveryPhase | undefined {
  if (!state) return undefined;
  if (!CLOCK_DEPENDENT.has(state.phase)) return state.phase;

  const isRecoveryStarted = state.phase === 'inProgress' || state.phase === 'readyToFinish';
  return toRecoveryPhase(isRecoveryStarted, state.blockedUntil, Math.floor(Date.now() / 1000));
}

export function getRecoveryTimeLeft(lang: LangFn, langCode: LangCode, blockedUntil: number, maxUnits: number) {
  const finishAt = (blockedUntil + MFA_RECOVERY_FINISH_MARGIN_SEC) * 1000;

  return formatRelativeHumanDateTime(langCode, finishAt, maxUnits) || lang('Less than a minute');
}
