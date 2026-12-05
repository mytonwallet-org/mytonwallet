import React, { memo, useEffect, useRef } from '../../lib/teact/teact';

import type { AgentMessage } from '../../global/types';
import type { AgentV2SupportUploads } from './agentSupportUpload';

import buildClassName from '../../util/buildClassName';
import { getAgentSupportLogsRequestState } from './agentSupportUpload';

import useForceUpdate from '../../hooks/useForceUpdate';
import useLang from '../../hooks/useLang';

import styles from './AgentSupport.module.scss';

interface OwnProps {
  messageId: number;
  /** The chat's messages, after the request among which the logs shared stand */
  messages: AgentMessage[];
  uploads: AgentV2SupportUploads;
  /** Support has the chat and takes files */
  canShare: boolean;
  /** The card fades in as the list brings it up from under the field */
  isJustAdded?: boolean;
  onShare: NoneToVoidFunction;
}

/**
 * Support's request for the app's logs, as a card in the middle of the chat that tells what the logs hold and offers to
 * share them. The button stays once they are shared, done, so the card keeps its height as the logs land under it.
 */
function AgentSupportLogsRequest({
  messageId, messages, uploads, canShare, isJustAdded = false, onShare,
}: OwnProps) {
  const lang = useLang();
  const shouldAnimateAppearance = useRef(isJustAdded).current;
  // The card follows the logs on their way, which render it alone
  const forceUpdate = useForceUpdate();
  useEffect(() => uploads.subscribeToLogs(forceUpdate), [forceUpdate, uploads]);
  const state = getAgentSupportLogsRequestState(messages, messageId, uploads, canShare);

  return (
    <div
      className={buildClassName(styles.logsRequest, shouldAnimateAppearance && styles.appearing)}
      data-agent-v2-support-event-id={messageId}
    >
      <div className={styles.logsRequestTitle}>{lang('$agent_support_logs_requested')}</div>
      <div className={styles.logsRequestText}>{lang('$agent_support_logs_explanation')}</div>
      {state !== 'hidden' && (
        <button
          type="button"
          className={styles.logsRequestButton}
          disabled={state !== 'shareable'}
          aria-busy={state === 'sharing' || undefined}
          onClick={onShare}
        >
          {lang(state === 'shared' ? '$agent_support_logs_shared' : '$agent_support_logs_share')}
        </button>
      )}
    </div>
  );
}

export default memo(AgentSupportLogsRequest);
