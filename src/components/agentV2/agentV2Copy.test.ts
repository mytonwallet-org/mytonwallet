import type { AgentSemanticContentV1 } from '../../api/agentV2/protocol/types';
import type { LangFn } from '../../util/langProvider';

import { formatAgentTime } from '../agent/helpers/agentDateFormat';
import {
  getAgentV2ErrorText,
  getAgentV2HintCopy,
  getAgentV2NoticeTexts,
} from './agentV2Copy';

const lang = ((key: string, value?: unknown) => {
  const values = Array.isArray(value) ? value.join('|') : typeof value === 'string' ? value : '';
  return values ? `${key}:${values}` : key;
}) as LangFn;
lang.code = 'en';

describe('Agent V2 error copy', () => {
  it('has fallback text when the existing support chat cannot be opened', () => {
    expect(getAgentV2ErrorText('support_ticket_open_elsewhere', lang)).toBe('$agent_error_generic');
  });

  it('distinguishes a transport interruption from provider availability failures', () => {
    expect(getAgentV2ErrorText('network_error', lang)).toBe('$agent_connection_lost');
    expect(getAgentV2ErrorText('provider_timeout', lang)).toBe('$agent_capacity_limit_unknown');
    expect(getAgentV2ErrorText('provider_unavailable', lang)).toBe('$agent_capacity_limit_unknown');
  });

  it('includes a known future daily reset and keeps missing or expired resets untimed', () => {
    const resetAt = Date.now() + 3_600_000;
    expect(getAgentV2ErrorText('user_quota_exhausted', lang, new Date(resetAt).toISOString()))
      .toBe(`$agent_daily_limit_resets_at:${formatAgentTime('en', resetAt)}`);
    expect(getAgentV2ErrorText('user_quota_exhausted', lang)).toBe('$agent_daily_limit_reached');
    expect(getAgentV2ErrorText('user_quota_exhausted', lang, Date.now()))
      .toBe('$agent_daily_limit_reached');
  });
});

describe('Agent V2 starter hint copy', () => {
  const HINT_STRINGS: Record<string, string> = {
    $agent_hint_tips_title: 'Wallet tips',
    $agent_hint_tips_prompt: 'Give me a few tips for using the wallet',
    $agent_hint_fun_fact_title: 'Fun fact',
    $agent_hint_fun_fact_prompt: 'Tell me a fun fact about crypto',
  };
  const translate = ((key: string) => HINT_STRINGS[key] ?? key) as LangFn;

  it.each([
    ['learn.tips', 'Wallet tips', 'Give me a few tips for using the wallet'],
    ['learn.fun_fact', 'Fun fact', 'Tell me a fun fact about crypto'],
  ] as const)('shows the %s title on the chip and sends its prompt', (id, title, prompt) => {
    expect(getAgentV2HintCopy(id, translate)).toEqual({ title, subtitle: '', prompt });
  });
});

describe('Agent V2 operational notices', () => {
  it.each([
    ['agent_unavailable', '$agent_error_generic'],
    ['content_over_budget', '$agent_notice_content_over_budget'],
    ['web_search_no_results', '$agent_notice_web_search_no_results'],
  ] as const)('renders %s without invoking a writer', (code, key) => {
    const content: AgentSemanticContentV1 = { kind: 'notice', schemaVersion: 1, code };
    expect(getAgentV2NoticeTexts(content, lang)).toEqual([key]);
  });
});
