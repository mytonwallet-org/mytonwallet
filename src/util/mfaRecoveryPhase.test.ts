import { MFA_RECOVERY_FINISH_MARGIN_SEC } from '../config';
import { toRecoveryPhase } from '../api/chains/ton/mfaRecoveryPhase';
import { getRecoveryTimeLeft } from './mfaRecoveryPhase';

const DEADLINE = 1_800_000_000;

describe('toRecoveryPhase', () => {
  it('counts down while the contract holds the recovery', () => {
    expect(toRecoveryPhase(true, DEADLINE, DEADLINE - 1)).toBe('inProgress');
  });

  // The deadline is compared against the device clock, and a finish sent a moment early is rejected silently. The
  // margin is what stops a slightly fast clock from offering a button that cannot work.
  it('keeps counting down through the finish margin', () => {
    expect(toRecoveryPhase(true, DEADLINE, DEADLINE)).toBe('inProgress');
    expect(toRecoveryPhase(true, DEADLINE, DEADLINE + MFA_RECOVERY_FINISH_MARGIN_SEC - 1)).toBe('inProgress');
  });

  it('offers the finish once the margin is cleared', () => {
    expect(toRecoveryPhase(true, DEADLINE, DEADLINE + MFA_RECOVERY_FINISH_MARGIN_SEC)).toBe('readyToFinish');
  });

  // Same field, opposite meaning: with no recovery running the deadline is the cancellation cooldown.
  it('reads the deadline as a cooldown when no recovery is running', () => {
    expect(toRecoveryPhase(false, DEADLINE, DEADLINE - 1)).toBe('cooldown');
    expect(toRecoveryPhase(false, DEADLINE, DEADLINE)).toBe('cooldown');
    expect(toRecoveryPhase(false, DEADLINE, DEADLINE + 1)).toBe('idle');
    expect(toRecoveryPhase(false, 0, DEADLINE)).toBe('idle');
  });
});

describe('getRecoveryTimeLeft', () => {
  const lang = ((key: string) => key) as unknown as Parameters<typeof getRecoveryTimeLeft>[0];
  const at = (seconds: number) => jest.spyOn(Date, 'now').mockReturnValue(seconds * 1000);

  afterEach(() => {
    jest.restoreAllMocks();
  });

  // The countdown and the finish button have to reach zero together, and they are a margin apart: the button waits
  // for the deadline plus the margin, so a countdown measured to the deadline alone would sit at zero while it stays
  // disabled.
  it('counts to the moment a finish is accepted, not to the deadline', () => {
    at(DEADLINE);
    expect(getRecoveryTimeLeft(lang, 'en', DEADLINE, 2)).not.toBe('Less than a minute');
  });

  // An empty string from the relative formatter renders as a value and reads as a screen that has lost the answer.
  it('says something in the last minute, where the formatter says nothing', () => {
    at(DEADLINE + MFA_RECOVERY_FINISH_MARGIN_SEC - 1);
    expect(getRecoveryTimeLeft(lang, 'en', DEADLINE, 2)).toBe('Less than a minute');
  });
});
