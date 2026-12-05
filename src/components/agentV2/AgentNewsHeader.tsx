import React, { memo, useRef } from '../../lib/teact/teact';

import type { AgentNewsFeedEntry } from './agentNewsFeedItems';
import type { AgentNewsFeedView } from './agentNewsFeedView';

import buildClassName from '../../util/buildClassName';
import { formatFullDay } from '../../util/dateFormat';

import useLang from '../../hooks/useLang';

import AgentNewsPinnedDigest from './AgentNewsPinnedDigest';

import styles from './AgentNewsStream.module.scss';

type DigestEntry = Extract<AgentNewsFeedEntry, { kind: 'digest' }>;

interface OwnProps {
  view: AgentNewsFeedView;
  /** The digests loaded, the oldest first */
  digests: DigestEntry[];
  /** The digest the pinned bar shows, among `digests` */
  pinnedIndex: number;
  /**
   * The feed looks for its digests, as its first page loads or older pages may bring one, while the pinned bar shows
   * skeletons in place of its lines
   */
  isLoading: boolean;
  /** The feed has digests to pin, or their skeletons, or shows the digests alone: otherwise the header collapses */
  hasBar: boolean;
  onToggleDigests: NoneToVoidFunction;
  onPinnedDigestClick: NoneToVoidFunction;
}

const DIGEST_HEADLINE_SEPARATOR = ' · ';

/**
 * The header of News over its stream: the pinned digests in a glass bar with the switch to the digests at its end, once
 * the feed has digests, or their skeletons while it looks for them, the same while the stream shows all news and the
 * digests alone. Without them the header collapses, so the posts start right at the top.
 */
function AgentNewsHeader({
  view, digests, pinnedIndex, isLoading, hasBar, onToggleDigests, onPinnedDigestClick,
}: OwnProps) {
  const lang = useLang();
  const isDigestsView = view === 'digests';
  const pinnedDigest = digests[pinnedIndex];
  // The text comes in as a chat's messages come out of their skeletons, once the digests are found
  const wasLoadingRef = useRef(isLoading);
  const isRevealingContent = wasLoadingRef.current && !isLoading;
  wasLoadingRef.current = isLoading;

  if (!hasBar) return undefined;

  const isSkeleton = isLoading && !pinnedDigest;

  function renderToggle(isHidden = false) {
    return (
      <button
        type="button"
        className={buildClassName(
          styles.barToggle, isDigestsView && styles.barToggleSelected, isHidden && styles.barToggleHidden,
        )}
        aria-label={lang('$agent_news_view_digests')}
        aria-pressed={isDigestsView}
        aria-hidden={isHidden || undefined}
        disabled={isHidden}
        data-agent-news-digests-toggle
        onClick={onToggleDigests}
      >
        <svg className={styles.headerIcon} viewBox="0 0 24 24" aria-hidden>
          <circle cx="12" cy="12" r="7.125" />
          <path d="M12 2v2.5M12 19.5v2.5M2 12h2.5M19.5 12h2.5" />
        </svg>
      </button>
    );
  }

  function renderBarContent() {
    if (isSkeleton) {
      return (
        <div className={styles.barSkeleton} aria-hidden>
          <span className={styles.barSkeletonStripe} />
          <span className={styles.barSkeletonLines}>
            <span className={buildClassName(styles.skeletonShape, styles.barSkeletonTitle)} />
            <span className={buildClassName(styles.skeletonShape, styles.barSkeletonText)} />
          </span>
        </div>
      );
    }

    return (
      <AgentNewsPinnedDigest
        title={formatFullDay(lang.code!, pinnedDigest.deliveredAt)}
        text={pinnedDigest.top.map(({ headline }) => headline).join(DIGEST_HEADLINE_SEPARATOR)}
        // The stream goes newest first, so a newer digest comes in from above
        digestKey={-Date.parse(pinnedDigest.deliveredAt)}
        index={digests.length - 1 - pinnedIndex}
        count={digests.length}
        onClick={onPinnedDigestClick}
      />
    );
  }

  return (
    <div className={styles.header}>
      <div className={styles.headerRow}>
        {pinnedDigest || isSkeleton ? (
          <div className={styles.bar}>
            <div className={buildClassName(styles.barContent, isRevealingContent && styles.barContentRevealed)}>
              {renderBarContent()}
            </div>
            {/* The digests' skeletons have no digests to switch to yet */}
            {renderToggle(isSkeleton && !isDigestsView)}
          </div>
        ) : (
          // The digests view keeps the switch back to all news while it has no digests, without the bar's glass
          <div className={styles.barToggleAlone}>{renderToggle()}</div>
        )}
      </div>
    </div>
  );
}

export default memo(AgentNewsHeader);
