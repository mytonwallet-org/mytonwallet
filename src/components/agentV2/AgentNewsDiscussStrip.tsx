import React, { memo } from '../../lib/teact/teact';

import type { AgentNewsFeedItemV2 } from '../../api/agentV2/protocol/types';

import buildClassName from '../../util/buildClassName';
import buildStyle from '../../util/buildStyle';
import { getAvatarGradientColors } from '../ui/helpers/getAvatarGradientColor';

import useLastCallback from '../../hooks/useLastCallback';

import AgentMark from '../agent/AgentMark';
import AgentSearchGlyph from '../agent/AgentSearchGlyph';

import styles from './AgentNewsStream.module.scss';

interface OwnProps {
  label: string;
  ariaLabel: string;
  /** The chat the discussion goes on in, whose avatar takes the place of the Agent mark */
  discussion?: AgentNewsFeedItemV2['discussion'];
  onClick: NoneToVoidFunction;
}

/**
 * Discuss on a pill under a post of News's stream, which opens the post's discussion: with the Agent's mark, or with
 * the discussion's avatar once the user has written in it, where Continue Discussion takes the accent color
 */
function AgentNewsDiscussStrip({
  label, ariaLabel, discussion, onClick,
}: OwnProps) {
  // The pill is a button of its own: pressing it does not open the post's menu
  const handlePointer = useLastCallback((e: React.MouseEvent) => {
    e.stopPropagation();
  });

  return (
    <button
      type="button"
      className={buildClassName(styles.discuss, discussion && styles.discussContinued)}
      data-agent-news-discuss
      aria-label={ariaLabel}
      onMouseDown={handlePointer}
      onContextMenu={handlePointer}
      onClick={onClick}
    >
      {renderDiscussionIcon(discussion)}
      <span className={styles.discussLabel}>{label}</span>
    </button>
  );
}

export default memo(AgentNewsDiscussStrip);

/** The Agent mark for a new discussion, or the avatar of the chat the discussion continues in */
function renderDiscussionIcon(discussion: AgentNewsFeedItemV2['discussion']) {
  if (!discussion) return <AgentMark className={styles.discussMark} />;

  const [startColor, endColor] = getAvatarGradientColors(discussion.threadId);
  return (
    <span
      className={styles.discussAvatar}
      style={buildStyle(`--start-color: ${startColor}; --end-color: ${endColor}`)}
      aria-hidden
    >
      {discussion.icon || <AgentSearchGlyph className={styles.discussAvatarMark} />}
    </span>
  );
}
