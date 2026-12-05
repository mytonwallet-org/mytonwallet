import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import styles from './AgentMenuIcon.module.scss';

/** The outlined bug of "Report a Problem", drawn as the wallet's outlined menu icons are */
function AgentBugIcon() {
  return (
    <svg className={buildClassName(styles.icon, styles.lineIcon)} viewBox="0 0 24 24" aria-hidden>
      <path d="M9.5 6.5a2.5 2.5 0 0 1 5 0" />
      <path d="M10 4.5 8.5 3M14 4.5 15.5 3" />
      <path d="M7 11a5 5 0 0 1 10 0v3a5 5 0 0 1-10 0Z" />
      <path d="M12 11v8" />
      <path d="M7 12H4M20 12h-3M7.4 8.7 5.5 7.2M16.6 8.7l1.9-1.5M7.6 16.4 5.5 18.4M16.4 16.4l2.1 2" />
    </svg>
  );
}

export default memo(AgentBugIcon);
