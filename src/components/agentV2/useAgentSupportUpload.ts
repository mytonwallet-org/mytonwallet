import { useEffect } from '../../lib/teact/teact';

import type { AgentV2SupportUploads } from './agentSupportUpload';

import useForceUpdate from '../../hooks/useForceUpdate';

/**
 * How the files of `messageId` upload, or why they failed, drawn again as they change; each chunk renders only the
 * components that follow its message, not the chat
 */
export default function useAgentSupportUpload(uploads: AgentV2SupportUploads | undefined, messageId: number) {
  const forceUpdate = useForceUpdate();
  useEffect(() => uploads?.subscribe(messageId, forceUpdate), [forceUpdate, messageId, uploads]);

  return uploads?.getUpload(messageId);
}
