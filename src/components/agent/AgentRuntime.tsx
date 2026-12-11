import type { RefObject } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';
import { loadAgentV2Chats } from './agentV2RuntimeLoader';

import useChunk from '../../hooks/useChunk';
import useFlag from '../../hooks/useFlag';

import Spinner from '../ui/Spinner';

import styles from './Agent.module.scss';

interface OwnProps {
  isActive: boolean;
  /** The News tab: the feed of posts, whose discussions open over it, in place of the chat list */
  isNewsTab?: boolean;
  reselectRef?: RefObject<NoneToVoidFunction | undefined>;
  onScroll?: (e: React.UIEvent<HTMLDivElement>) => void;
}

function AgentRuntime(props: OwnProps) {
  const AgentV2Chats = useChunk(loadAgentV2Chats, true);
  const [isReady, markReady] = useFlag();

  // The root stays the same when the chats arrive, because `Transition` plays the screen change on this element
  return (
    <div className={buildClassName(styles.root, styles.runtimeRoot, props.isNewsTab && styles.runtimeRootNews)}>
      {!isReady && (
        <div className={styles.runtimeLoading}>
          <Spinner className={styles.runtimeLoadingSpinner} />
        </div>
      )}
      {AgentV2Chats && <AgentV2Chats {...props} onReady={markReady} />}
    </div>
  );
}

export default memo(AgentRuntime);
