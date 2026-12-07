import type { AgentThreadSummaryV2 } from '../../api/agentV2/protocol/types';
import type { AgentV2HostUiCapabilities } from '../../api/agentV2/types';
import type { LangFn } from '../../util/langProvider';

import { getIsAgentV2SupportActive } from '../../api/agentV2/supportActive';
import { selectIsAgentSupportEnabled } from '../selectors';
import { getGlobal } from '..';

export const AGENT_V2_CLASSIC_UI_CAPABILITIES: AgentV2HostUiCapabilities = {
  supportedActions: ['send', 'receive', 'stake', 'swap', 'openDapp'],
  supportsFollowups: true,
  supportsRunActivity: true,
  supportsWalletDirectory: true,
  supportsMessageEdit: true,
  supportsRegenerate: true,
  supportsSendRecipientWithoutAsset: true,
  supportsSupportHandoff: true,
  supportsSupportTicketOpenElsewhere: true,
  supportsSupportAttachments: true,
};

export function getIsAgentV2SupportEntryVisible(thread?: AgentThreadSummaryV2) {
  return selectIsAgentSupportEnabled(getGlobal())
    && Boolean(AGENT_V2_CLASSIC_UI_CAPABILITIES.supportsSupportHandoff)
    && !getIsAgentV2SupportActive(thread);
}

export function getAgentV2SupportChatTitle(
  lang: LangFn, support?: AgentThreadSummaryV2['support'], hasCustomTitle = false,
) {
  return support && !hasCustomTitle ? lang('$agent_support_chat_title') : undefined;
}
