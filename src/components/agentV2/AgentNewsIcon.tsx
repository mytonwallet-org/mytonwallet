import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';
import buildStyle from '../../util/buildStyle';
import { getAvatarGradientColors } from '../ui/helpers/getAvatarGradientColor';

import styles from './AgentNews.module.scss';
import streamStyles from './AgentNewsStream.module.scss';

interface OwnProps {
  /** A digest's mark, with the target of the digests' switch in place of the pulse line */
  isDigest?: boolean;
  className?: string;
}

// A news item the backend names no emoji for shows this one on its colors, as the other news show theirs
export const DEFAULT_NEWS_EMOJI = '📰';

/** The News mark: a white pulse line on the Agent gradient, as on mobile */
function AgentNewsIcon({ isDigest, className }: OwnProps) {
  return (
    <span className={buildClassName(styles.icon, className)} aria-hidden>
      {isDigest ? (
        <svg className={styles.iconTarget} viewBox="-12 -12 48 48">
          <circle cx="12" cy="12" r="7.125" />
          <path d="M12 2v2.5M12 19.5v2.5M2 12h2.5M19.5 12h2.5" />
        </svg>
      ) : (
        <svg className={styles.iconPulse} viewBox="0 0 32 32">
          <path d="M6 17h4l2.5-7L17 23l3.5-9.5L22.5 17H26" />
        </svg>
      )}
    </span>
  );
}

export default memo(AgentNewsIcon);

export function AgentNewsAvatar({ seed, emoji }: { seed?: string; emoji?: string }) {
  if (seed === undefined) return <AgentNewsIcon isDigest className={streamStyles.avatar} />;

  const [startColor, endColor] = getAvatarGradientColors(seed);
  return (
    <span
      className={buildClassName(streamStyles.avatar, streamStyles.avatarEmoji)}
      style={buildStyle(`--start-color: ${startColor}; --end-color: ${endColor}`)}
      aria-hidden
    >
      {emoji || DEFAULT_NEWS_EMOJI}
    </span>
  );
}
