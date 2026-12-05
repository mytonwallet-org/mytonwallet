import type { SpendEntry, TransferFacts, TransferRequest } from './ledger';
import type { TrustConfig, TrustMode } from './trust';

import { checkAgentConfirmation, evaluateOperation } from './policy';
import { getTransferPolicyTerms } from './transfer';
import { DEFAULT_TRUST } from './trust';

const NOW = Date.UTC(2026, 8, 25, 10, 0); // A Friday, 10:00 UTC

const REQUEST = {
  kind: 'transfer',
  chain: 'tron',
  tokenId: 'tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t',
  isListed: true,
  resolvedAddress: 'TQn9Y2khEsLJW1ChVWFMSMeRDow5KcbLSE',
} as TransferRequest;

const FACTS: TransferFacts = {
  usdValue: 5,
  contactName: 'Ana',
  isKnownDestination: false,
  isScam: false,
  isMemoRequired: false,
  isDuplicate: false,
  warnings: [],
};

function trustWith(overrides: Partial<TrustConfig>): TrustConfig {
  return { ...JSON.parse(JSON.stringify(DEFAULT_TRUST)), ...overrides };
}

function evaluate(options: {
  trust?: TrustConfig;
  facts?: Partial<TransferFacts>;
  request?: Partial<TransferRequest>;
  spends?: SpendEntry[];
}) {
  return evaluateOperation(withTerms({
    request: { ...REQUEST, ...options.request },
    facts: { ...FACTS, ...options.facts },
    trust: options.trust ?? trustWith({ mode: 'policy' }),
    spends: options.spends ?? [],
    now: NOW,
  }));
}

function confirm(input: { request: TransferRequest; facts: TransferFacts; trust: TrustConfig; spends: SpendEntry[] }) {
  return checkAgentConfirmation(withTerms({ ...input, now: NOW }));
}

function withTerms<T extends { request: TransferRequest; facts: TransferFacts }>(input: T) {
  return { ...input, terms: getTransferPolicyTerms(input.request, input.facts) };
}

function spend(usdValue: number, className: SpendEntry['class'] = 'auto', ageMs = 60_000): SpendEntry {
  return { draftId: `d${usdValue}${className}${ageMs}`, at: NOW - ageMs, class: className, usdValue };
}

describe('the policy for a transfer', () => {
  it('should let a small transfer to a contact through in policy mode', () => {
    expect(evaluate({})).toMatchObject({ outcome: 'auto', channel: 'policy', reasons: [] });
  });

  it('should ask for an approval of every transfer in review mode', () => {
    expect(evaluate({ trust: trustWith({ mode: 'review' }) }).outcome).toBe('approval');
  });

  it.each([
    ['a frozen wallet', { trust: trustWith({ mode: 'autonomous', isFrozen: true }) }],
    ['a scam recipient', { facts: { isScam: true } }],
    ['a look-alike recipient', { facts: { isLookalike: true } }],
  ])('should deny %s in any mode', (_, options) => {
    expect(evaluate(options).outcome).toBe('deny');
  });

  it.each([
    ['a recipient who is not a contact', { facts: { contactName: undefined } }],
    ['an amount above the per-transfer limit', { facts: { usdValue: 10.01 } }],
    ['no current price', { facts: { usdValue: undefined } }],
    ['an unlisted asset', { request: { isListed: false } }],
    ['a duplicate', { facts: { isDuplicate: true } }],
    ['a mode it does not know', { trust: trustWith({ mode: 'unknown' as TrustMode }) }],
    ['the daily sum reached', { spends: [spend(46)] }],
    ['the daily count reached', { spends: Array.from({ length: 20 }, (_, i) => spend(0, 'auto', i + 1)) }],
    ['a disallowed chain', {
      trust: trustWith({ mode: 'policy', policy: { ...DEFAULT_TRUST.policy, chains: ['ton'] } }),
    }],
  ])('should ask for an approval, not block, for %s', (_, options) => {
    const decision = evaluate(options);

    expect(decision.outcome).toBe('approval');
    expect(decision.reasons.length).toBeGreaterThan(0);
  });

  it('should not count approvals by a person, or spends older than a day, against the limits', () => {
    const decision = evaluate({ spends: [spend(1_000, 'human'), spend(1_000, 'auto', 25 * 60 * 60 * 1000)] });

    expect(decision.outcome).toBe('auto');
  });

  it('should hold autonomous transfers to the hard caps', () => {
    const trust = trustWith({
      mode: 'autonomous',
      autonomous: { perTxUsd: 1_000, dailyUsd: 10_000, dailyCount: 100 },
    });

    expect(evaluate({ trust, facts: { usdValue: 50, contactName: undefined } }).outcome).toBe('auto');
    expect(evaluate({ trust, facts: { usdValue: 150 } }).reasons).toContain('Above the hard cap of $100 per operation');
  });

  it('should respect the policy time window in its time zone', () => {
    const withWindow = (from: string, to: string) => trustWith({
      mode: 'policy',
      policy: { ...DEFAULT_TRUST.policy, window: { timeZone: 'Europe/Berlin', days: [1, 2, 3, 4, 5], from, to } },
    });

    // 10:00 UTC is 12:00 in Berlin in September
    expect(evaluate({ trust: withWindow('11:00', '13:00') }).outcome).toBe('auto');
    expect(evaluate({ trust: withWindow('09:00', '11:00') }).reasons).toContain('Outside the hours the policy allows');
  });
});

describe('agent confirmation of a transfer', () => {
  const trust = trustWith({ mode: 'review' });

  it('should allow a known recipient within the agent confirmation limits', () => {
    expect(confirm({ request: REQUEST, facts: FACTS, trust, spends: [] })).toEqual([]);
  });

  it.each([
    ['turned off', { trust: trustWith({ agentConfirm: { ...DEFAULT_TRUST.agentConfirm, isEnabled: false } }) }],
    ['a new recipient', { facts: { ...FACTS, contactName: undefined } }],
    ['above its limit', { facts: { ...FACTS, usdValue: 25 } }],
    ['no current price', { facts: { ...FACTS, usdValue: undefined } }],
    ['its daily sum used up', { spends: [spend(46, 'agentConfirm')] }],
    ['the wallet frozen', { trust: trustWith({ isFrozen: true }) }],
    ['the same transfer went out a few minutes ago', { facts: { ...FACTS, isDuplicate: true } }],
  ])('should refuse when %s', (_, overrides) => {
    const reasons = confirm({ request: REQUEST, facts: FACTS, trust, spends: [], ...overrides });

    expect(reasons.length).toBeGreaterThan(0);
  });
});
