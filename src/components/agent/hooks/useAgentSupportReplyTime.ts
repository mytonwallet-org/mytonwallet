import { useEffect, useState } from '../../../lib/teact/teact';

import type { AgentV2SupportReplyTime } from '../../../api/agentV2/types';

import { callApi } from '../../../api';

/**
 * When support replies, as the support team's shifts tell, read again each time `isActive` turns on and forgotten
 * when it turns off
 */
export default function useAgentSupportReplyTime(isActive: boolean) {
  const [replyTime, setReplyTime] = useState<AgentV2SupportReplyTime>();

  useEffect(() => {
    if (!isActive) {
      setReplyTime(undefined);
      return undefined;
    }
    let isCurrent = true;
    void callApi('getAgentV2SupportReplyTime').then((result) => {
      if (isCurrent) setReplyTime(result ?? undefined);
    });
    return () => {
      isCurrent = false;
    };
  }, [isActive]);

  return replyTime;
}
