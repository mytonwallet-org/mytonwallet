import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';
import buildStyle from '../../util/buildStyle';
import { getAvatarGradientColors } from '../ui/helpers/getAvatarGradientColor';

import useLang from '../../hooks/useLang';

import styles from './AgentNews.module.scss';
import streamStyles from './AgentNewsStream.module.scss';

interface OwnProps {
  className?: string;
}

// A news item the backend names no emoji for shows this one on its colors, as the other news show theirs
export const DEFAULT_NEWS_EMOJI = '📰';

/** The News mark: a white pulse line on the Agent gradient, as on mobile */
function AgentNewsIcon({ className }: OwnProps) {
  return (
    <span className={buildClassName(styles.icon, className)} aria-hidden>
      <svg className={styles.iconPulse} viewBox="0 0 32 32">
        <path d="M6 17h4l2.5-7L17 23l3.5-9.5L22.5 17H26" />
      </svg>
    </span>
  );
}

export default memo(AgentNewsIcon);

export function AgentNewsAvatar({ seed, emoji, className }: { seed: string; emoji?: string; className?: string }) {
  const [startColor, endColor] = getAvatarGradientColors(seed);
  return (
    <span
      className={buildClassName(streamStyles.avatar, streamStyles.avatarEmoji, className)}
      style={buildStyle(`--start-color: ${startColor}; --end-color: ${endColor}`)}
      aria-hidden
    >
      {emoji || DEFAULT_NEWS_EMOJI}
    </span>
  );
}

/** The dot of a post that came since the user last read the feed, at the trailing edge of the `unreadLine` holding it */
export function AgentNewsUnreadDot() {
  const lang = useLang();
  return <span className={streamStyles.unreadDot} aria-label={lang('Unread')} />;
}
