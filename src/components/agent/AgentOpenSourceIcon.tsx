import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import styles from './AgentMenuIcon.module.scss';

/** The outlined arrow out of a ring of "Open Source", drawn as "Report a Problem" and the wallet's outlined menu icons */
function AgentOpenSourceIcon() {
  return (
    <svg className={buildClassName(styles.icon, styles.lineIcon)} viewBox="0 0 24 24" aria-hidden>
      <circle cx="12" cy="12" r="8.625" />
      <path d="M9.25 14.75 14.75 9.25M10.3125 9.25h4.4375v4.4375" />
    </svg>
  );
}

export default memo(AgentOpenSourceIcon);
