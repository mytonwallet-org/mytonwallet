import type { AgentSupportReplyTimeV1 } from './protocol/types';
import type { AgentV2SupportReplyTime } from './types';

// Replies are promised in whole steps of this many minutes, and never sooner than one step
const REPLY_MINUTES_STEP = 5;

/**
 * When support replies, as the apps tell the user: within whole five minutes while someone is on shift, or the time
 * the next shift starts. Nothing for a reply time too few tickets tell, no shift scheduled, or a shift already begun.
 */
export function describeAgentV2SupportReplyTime(
  replyTime: AgentSupportReplyTimeV1 | undefined, now: number,
): AgentV2SupportReplyTime | undefined {
  if (!replyTime) return undefined;
  if (replyTime.isOnShift) {
    const seconds = replyTime.typicalFirstReplySeconds;
    if (typeof seconds !== 'number') return undefined;
    const steps = Math.max(1, Math.ceil(seconds / 60 / REPLY_MINUTES_STEP));
    return { isOnShift: true, replyMinutes: steps * REPLY_MINUTES_STEP };
  }
  const backAt = replyTime.nextShiftStartsAt ? Date.parse(replyTime.nextShiftStartsAt) : NaN;
  return Number.isFinite(backAt) && backAt > now ? { isOnShift: false, backAt } : undefined;
}
