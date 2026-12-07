import type { Decision, OperationFacts, OperationRequest, SpendEntry } from './ledger';
import type { SpendLimits, TimeWindow, TrustConfig } from './trust';

import { getOperationNoun, sumUnattendedSpending } from './ledger';

/**
 * What the owner's rules weigh in one kind of operation, besides its value and the limits. Every kind names a duplicate
 * (`getDuplicateReason`) and a missing price (`NO_PRICE_REASON`) among its risk and agent-confirmation reasons.
 */
export interface PolicyTerms {
  /** Why it may not run in any mode; a frozen wallet comes before these */
  denials: string[];
  /** What needs a person in every mode, ahead of the hard cap */
  riskReasons: string[];
  /** What keeps the agent from confirming it, ahead of the hard cap and the agent's own limits */
  agentConfirmationReasons: string[];
  /** What the rules of the mode do not allow, besides its limits and the policy's hours */
  getRuleReasons(trust: TrustConfig, mode: 'policy' | 'autonomous'): string[];
}

export interface PolicyInput {
  request: OperationRequest;
  facts: OperationFacts;
  terms: PolicyTerms;
  trust: TrustConfig;
  spends: SpendEntry[];
  now: number;
}

export const FROZEN_REASON = 'The owner froze the wallet';
export const NO_PRICE_REASON = 'No current price, so the value cannot be checked against limits';

/**
 * Decides whether an operation runs on its own, needs an approval, or cannot run at all. It looks only at the resolved
 * operation and the owner's rules, never at what the agent said about it. A rule that does not match asks for an
 * approval rather than blocking, so an agent is never pushed to work around a limit by splitting an operation.
 */
export function evaluateOperation(input: PolicyInput): Decision {
  const { request, terms, trust, now } = input;
  const base = { trustRevision: trust.revision };

  const denials = [...(trust.isFrozen ? [FROZEN_REASON] : []), ...terms.denials];
  if (denials.length) {
    return { ...base, outcome: 'deny', reasons: denials };
  }

  const reasons = [
    ...terms.riskReasons,
    ...checkLimits('hard cap', trust.hardCaps, input, ['auto', 'agentConfirm']),
  ];

  if (trust.mode === 'review') {
    const reviewReason = `Review mode: every ${getOperationNoun(request)} needs an approval`;

    return { ...base, outcome: 'approval', reasons: [reviewReason, ...reasons] };
  }

  if (trust.mode === 'policy' || trust.mode === 'autonomous') {
    reasons.push(...checkLimits(trust.mode, trust[trust.mode], input, ['auto']));
    reasons.push(...terms.getRuleReasons(trust, trust.mode));
    if (trust.mode === 'policy' && trust.policy.window && !isInsideWindow(trust.policy.window, now)) {
      reasons.push('Outside the hours the policy allows');
    }
  } else {
    reasons.push('The trust settings name an unknown mode');
  }

  return reasons.length
    ? { ...base, outcome: 'approval', reasons }
    : { ...base, outcome: 'auto', channel: trust.mode, reasons: [] };
}

/** Why the agent may not confirm this operation itself after the user agreed in chat */
export function checkAgentConfirmation(input: PolicyInput) {
  const { terms, trust } = input;

  return [
    ...(trust.isFrozen ? [FROZEN_REASON] : []),
    ...(!trust.agentConfirm.isEnabled ? ['The owner turned off confirmation by the agent'] : []),
    ...terms.agentConfirmationReasons,
    ...checkLimits('hard cap', trust.hardCaps, input, ['auto', 'agentConfirm']),
    ...checkLimits('agent confirmation', trust.agentConfirm, input, ['agentConfirm']),
  ];
}

export function getDuplicateReason(request: OperationRequest) {
  return `The same ${getOperationNoun(request)} was prepared or sent a few minutes ago`;
}

function checkLimits(
  name: string,
  limits: SpendLimits,
  { facts, spends, now }: Pick<PolicyInput, 'facts' | 'spends' | 'now'>,
  countedClasses: SpendEntry['class'][],
) {
  const reasons: string[] = [];
  const spent = sumUnattendedSpending(spends, now, countedClasses);
  const usdValue = facts.usdValue ?? Infinity;

  if (usdValue > limits.perTxUsd) {
    reasons.push(`Above the ${name} of $${limits.perTxUsd} per operation`);
  }
  if (spent.usd + usdValue > limits.dailyUsd) {
    reasons.push(`Above the ${name} of $${limits.dailyUsd} per 24 hours ($${round(spent.usd)} used)`);
  }
  if (spent.count + 1 > limits.dailyCount) {
    reasons.push(`Above the ${name} of ${limits.dailyCount} operations per 24 hours`);
  }

  return reasons;
}

function isInsideWindow({ timeZone, days, from, to }: TimeWindow, now: number) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now).map(({ type, value }) => [type, value]));
  const weekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(parts.weekday) + 1;
  const time = `${parts.hour}:${parts.minute}`;

  return days.includes(weekday) && time >= from && time < to;
}

function round(value: number) {
  return Math.round(value * 100) / 100;
}
