import { MINUTE, SECOND } from '../../util/dateFormat';
import { getTranslation } from '../../util/langProvider';
import { toNativeDigits } from '../../util/nativeDigits';

/** Says how long is left until `cooldownEnd`, or invites another attempt once the wait is over */
export function formatPasscodeCooldown(cooldownEnd: number) {
  const remainingMs = cooldownEnd - Date.now();
  if (remainingMs <= 0) return getTranslation('Try Again');

  // The longest wait is an hour, which reads as 60 minutes
  const text = remainingMs < MINUTE
    ? getTranslation('$try_again_in_seconds', Math.ceil(remainingMs / SECOND))
    : getTranslation('$try_again_in_minutes', Math.ceil(remainingMs / MINUTE));

  return toNativeDigits(text);
}
