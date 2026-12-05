import type { ApiMfaRecoveryPhase } from '../../types';

import { MFA_RECOVERY_FINISH_MARGIN_SEC } from '../../../config';

export function toRecoveryPhase(isRecoveryStarted: boolean, blockedUntil: number, now: number): ApiMfaRecoveryPhase {
  if (isRecoveryStarted) {
    return now >= blockedUntil + MFA_RECOVERY_FINISH_MARGIN_SEC ? 'readyToFinish' : 'inProgress';
  }

  return blockedUntil >= now && blockedUntil !== 0 ? 'cooldown' : 'idle';
}
