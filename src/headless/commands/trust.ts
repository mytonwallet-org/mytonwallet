import type { LimitScope, TrustConfig, TrustMode } from '../operations/trust';
import type { CommandContext } from './types';
import { defineCommand } from './types';

import { createLedgerStore, getSpends, sumUnattendedSpending } from '../operations/ledger';
import {
  DESTINATION_RULES,
  freezeTrust,
  getScopeLimits,
  LIMIT_SCOPES,
  readTrust,
  TRUST_MODES,
  updateTrust,
} from '../operations/trust';
import { HeadlessError } from '../runtime/errors';
import { createOwnerProof } from '../stores/ownerProof';

const USD_PARAM = { type: 'number', minimum: 0, maximum: 1_000_000 } as const;
const COUNT_PARAM = { type: 'integer', minimum: 0, maximum: 1_000 } as const;

const LIMIT_PARAMS = {
  scope: {
    type: 'string',
    isRequired: true,
    enum: LIMIT_SCOPES,
    maxLength: 16,
    description: '"hard" caps everything approved without a person; "agentConfirm", "policy" and "autonomous" '
      + 'apply to those approvals',
  },
  per_tx_usd: { ...USD_PARAM, description: 'The most one transfer may be worth, in US dollars' },
  daily_usd: {
    ...USD_PARAM,
    description: 'The most all transfers may be worth per rolling 24 hours, in US dollars',
  },
  daily_count: { ...COUNT_PARAM, description: 'The most transfers per rolling 24 hours' },
} as const;

export const getLimitsCommand = defineCommand({
  name: 'get_limits',
  cliPath: ['limits'],
  title: 'Limits and mode',
  description: 'Shows what the agent may do without asking: the mode, the limits, the policy rules and how much of '
    + 'each daily limit is used. Only the owner can loosen them.',
  access: 'agent',
  surfaces: ['cli', 'mcp'],
  params: {},
  annotations: { readOnlyHint: true, openWorldHint: false },
  async run({ runtime }) {
    const [trust, ledger] = await Promise.all([
      readTrust(runtime.paths),
      createLedgerStore(runtime.paths).read(),
    ]);
    const spends = getSpends(ledger);
    const now = Date.now();

    return {
      ...trust,
      usedLast24Hours: {
        withoutPerson: sumUnattendedSpending(spends, now, ['auto', 'agentConfirm']),
        automatic: sumUnattendedSpending(spends, now, ['auto']),
        confirmedByAgent: sumUnattendedSpending(spends, now, ['agentConfirm']),
      },
    };
  },
});

export const freezeCommand = defineCommand({
  name: 'freeze_wallet',
  cliPath: ['freeze'],
  title: 'Freeze the wallet',
  description: 'Stops all transfers at once, for example when something looks wrong. Anyone may freeze the wallet; '
    + 'only the owner can unfreeze it.',
  access: 'agent',
  surfaces: ['cli', 'mcp'],
  params: {
    reason: { type: 'string', maxLength: 200, description: 'Why, for the owner' },
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  async run({ runtime }, { reason }) {
    const trust = await freezeTrust(runtime.paths, reason ?? 'unspecified');

    return { isFrozen: trust.isFrozen };
  },
});

export const unfreezeCommand = defineCommand({
  name: 'unfreeze_wallet',
  cliPath: ['unfreeze'],
  title: 'Unfreeze the wallet',
  description: 'Allows transfers again. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: {},
  describeOwnerAction: () => 'Unfreeze the wallet, so transfers can run again under the current rules',
  async run({ runtime, ownerProof }) {
    const trust = await updateTrust(runtime.paths, (next) => {
      next.isFrozen = false;
    }, ownerProof, 'unfreeze');

    return { isFrozen: trust.isFrozen };
  },
});

export const setModeCommand = defineCommand({
  name: 'set_mode',
  cliPath: ['mode', 'set'],
  title: 'Change the mode',
  description: 'Switches between review, policy and autonomous mode. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: {
    mode: { type: 'string', isRequired: true, enum: TRUST_MODES, maxLength: 16, description: 'The new mode' },
  },
  describeOwnerAction: ({ mode }) => describeModeChange(mode),
  async run({ runtime, ownerProof }, { mode }) {
    return updateTrust(runtime.paths, (next) => {
      next.mode = mode;
    }, ownerProof, `mode ${mode}`);
  },
});

export const setLimitsCommand = defineCommand({
  name: 'set_limits',
  cliPath: ['limits', 'set'],
  title: 'Change limits',
  description: 'Changes the spending limits of one scope. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: LIMIT_PARAMS,
  describeOwnerAction: (input) => describeLimitsChange(input),
  async run({ runtime, ownerProof }, input) {
    return updateTrust(runtime.paths, (next) => applyLimits(next, input), ownerProof, describeLimitsChange(input));
  },
});

export const setPolicyCommand = defineCommand({
  name: 'set_policy',
  cliPath: ['policy', 'set'],
  title: 'Change the policy rules',
  description: 'Changes which transfers policy mode lets through without an approval. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: {
    destinations: {
      type: 'string',
      enum: DESTINATION_RULES,
      maxLength: 8,
      description: '"contacts": only contacts; "known": contacts and addresses sent to before; "any"',
    },
    chains: { type: 'chains', description: 'Only these chains' },
    all_chains: { type: 'boolean', description: 'Allow every chain again' },
    assets: { type: 'tokenIds', description: 'Only these assets, by their token IDs' },
    all_assets: { type: 'boolean', description: 'Allow every listed asset again' },
    window_days: {
      type: 'string',
      maxLength: 13,
      pattern: /^[1-7](,[1-7])*$/,
      description: 'Weekdays when transfers may run, 1 (Monday) to 7, comma-separated',
    },
    window_from: { type: 'string', maxLength: 5, pattern: /^\d\d:\d\d$/, description: 'From HH:MM' },
    window_to: { type: 'string', maxLength: 5, pattern: /^\d\d:\d\d$/, description: 'Until HH:MM' },
    time_zone: { type: 'string', maxLength: 64, description: 'IANA time zone of the window, such as Europe/Berlin' },
    no_window: { type: 'boolean', description: 'Remove the time window' },
  },
  describeOwnerAction: (input) => `Change the policy rules: ${JSON.stringify(input)}`,
  async run({ runtime, ownerProof }, input) {
    return updateTrust(runtime.paths, (next) => {
      const { policy } = next;
      if (input.destinations) policy.destinations = input.destinations;
      if (input.chains) policy.chains = input.chains;
      if (input.all_chains) policy.chains = undefined;
      if (input.assets) policy.assets = input.assets;
      if (input.all_assets) policy.assets = undefined;
      if (input.no_window) policy.window = undefined;

      if (input.window_days || input.window_from || input.window_to || input.time_zone) {
        const current = policy.window;
        const window = {
          timeZone: input.time_zone ?? current?.timeZone,
          days: input.window_days?.split(',').map(Number) ?? current?.days,
          from: input.window_from ?? current?.from,
          to: input.window_to ?? current?.to,
        };
        if (!window.timeZone || !window.days || !window.from || !window.to) {
          throw new HeadlessError('invalid_input', 'A new time window needs days, from, to and a time zone');
        }
        policy.window = window as NonNullable<typeof policy.window>;
      }
    }, ownerProof, `policy ${JSON.stringify(input)}`);
  },
});

export const setAgentConfirmCommand = defineCommand({
  name: 'set_agent_confirmation',
  cliPath: ['agent-confirm', 'set'],
  title: 'Allow or forbid confirmation by the agent',
  description: 'Sets whether the agent may confirm a transfer the user agreed to in chat, on apps without an approval '
    + 'dialog. For the owner only.',
  access: 'owner',
  surfaces: ['cli'],
  params: {
    enabled: { type: 'boolean', isRequired: true, description: 'Whether the agent may confirm operations' },
  },
  describeOwnerAction: ({ enabled }) => (enabled
    ? 'Let the agent confirm transfers the user agreed to in chat, within the agent confirmation limits. The agent '
    + 'reads the chat, so a manipulated agent could claim an agreement that never happened.'
    : 'Stop the agent from confirming transfers; each one then needs your approval'),
  async run({ runtime, ownerProof }, { enabled }) {
    return updateTrust(runtime.paths, (next) => {
      next.agentConfirm.isEnabled = enabled;
    }, ownerProof, `agent confirmation ${enabled ? 'on' : 'off'}`);
  },
});

export const requestTrustChangeCommand = defineCommand({
  name: 'request_limits_change',
  cliPath: ['limits', 'request'],
  title: 'Ask the owner to change limits or the mode',
  description: 'Asks the user, in a dialog of this app that only they can answer, to change the mode or one scope of '
    + 'limits. Works only in apps with approval dialogs; elsewhere, tell the user the `mywallet` terminal command.',
  access: 'agent',
  surfaces: ['mcp'],
  params: {
    mode: { type: 'string', enum: TRUST_MODES, maxLength: 16, description: 'The new mode' },
    ...LIMIT_PARAMS,
    scope: { ...LIMIT_PARAMS.scope, isRequired: false },
  },
  annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  async run(context, input) {
    if (!context.elicit) {
      throw new HeadlessError(
        'owner_only',
        'This app cannot ask the user directly. The owner can run '
        + `\`${context.runtime.formatOwnerCommand('mode set')}\` or `
        + `\`${context.runtime.formatOwnerCommand('limits set')}\` in a terminal.`,
      );
    }

    const changes = [
      input.mode && describeModeChange(input.mode),
      input.scope && describeLimitsChange({ ...input, scope: input.scope }),
    ].filter(Boolean);
    if (!changes.length) {
      throw new HeadlessError('invalid_input', 'Name a new mode or a scope with new limits');
    }

    const current = await readTrust(context.runtime.paths);
    if (!await askOwner(context, `Your agent asks to change your My Wallet agent wallet rules.\n\n${
      describeCurrent(current, input.scope)}\n\nRequested:\n${changes.join('\n')}`)) {
      return { isChanged: false };
    }

    const trust = await updateTrust(context.runtime.paths, (next) => {
      if (input.mode) next.mode = input.mode;
      if (input.scope) applyLimits(next, { ...input, scope: input.scope });
    }, createOwnerProof('elicitation'), changes.join('; '));

    return { isChanged: true, trust };
  },
});

async function askOwner(context: CommandContext, message: string) {
  try {
    const result = await context.elicit!({
      message,
      requestedSchema: {
        type: 'object',
        properties: {
          decision: {
            type: 'string',
            title: 'Your decision',
            enum: ['reject', 'approve'],
            enumNames: ['Reject', 'Approve'],
          },
        },
        required: ['decision'],
      },
    });

    return result.action === 'accept' && result.content?.decision === 'approve';
  } catch (err) {
    const reason = err instanceof HeadlessError ? err.message : 'The dialog could not be shown';
    throw new HeadlessError('owner_only', `${reason}; the owner can make the change in a terminal`);
  }
}

function applyLimits(trust: TrustConfig, input: LimitsChange) {
  const limits = getScopeLimits(trust, input.scope);
  if (input.per_tx_usd !== undefined) limits.perTxUsd = input.per_tx_usd;
  if (input.daily_usd !== undefined) limits.dailyUsd = input.daily_usd;
  if (input.daily_count !== undefined) limits.dailyCount = input.daily_count;
}

function describeModeChange(mode: TrustMode) {
  return {
    review: 'Switch to review mode: every transfer needs an approval',
    policy: 'Switch to policy mode: transfers inside the policy rules and limits run without an approval',
    autonomous: 'Switch to autonomous mode: transfers inside the autonomous limits run without an approval',
  }[mode];
}

type LimitsChange = { scope: LimitScope; per_tx_usd?: number; daily_usd?: number; daily_count?: number };

function describeLimitsChange(input: LimitsChange) {
  const parts = [
    input.per_tx_usd !== undefined && `$${input.per_tx_usd} per operation`,
    input.daily_usd !== undefined && `$${input.daily_usd} per 24 hours`,
    input.daily_count !== undefined && `${input.daily_count} operations per 24 hours`,
  ].filter(Boolean);

  return `Set the ${input.scope} limits to ${parts.join(', ') || 'unchanged values'}`;
}

function describeCurrent(trust: TrustConfig, scope?: LimitScope) {
  const lines = [`Current mode: ${trust.mode}`];
  if (scope) {
    const limits = getScopeLimits(trust, scope);
    lines.push(`Current ${scope} limits: $${limits.perTxUsd} per operation, $${limits.dailyUsd} and `
      + `${limits.dailyCount} operations per 24 hours`);
  }

  return lines.join('\n');
}
