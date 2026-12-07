import type { TeactNode } from '../../lib/teact/teact';
import React, { useRef, useState } from '../../lib/teact/teact';

import type { AgentNewsFeedLocaleV2, AgentThreadNewsCardV2 } from '../../api/agentV2/protocol/types';

import buildClassName from '../../util/buildClassName';

import useLastCallback from '../../hooks/useLastCallback';
import useAgentNewsPostMenu from '../agent/hooks/useAgentNewsPostMenu';

import { AgentNewsParagraphs } from '../agent/AgentNewsBody';
import { AgentNewsAvatar } from './AgentNewsIcon';
import AgentNewsPicture from './AgentNewsPicture';

import styles from './AgentNews.module.scss';
import streamStyles from './AgentNewsStream.module.scss';

interface OwnProps {
  /** A news item has its `eventId`, which its menu shares; a digest has none */
  news: Pick<AgentThreadNewsCardV2, 'headline' | 'body' | 'imageUrl' | 'sources'> & { eventId?: number };
  /** The language the news is shown in, which its shared link names */
  locale?: AgentNewsFeedLocaleV2;
  /** The time beside the avatar */
  time: string;
  timeDateTime: string;
  /** The time the context menu shows in its header */
  menuTimestamp: number;
  /** The picture's place in the media viewer; a post with a picture has it, as `onOpenPicture` */
  pictureId?: string;
  /** The discussion's avatar: its emoji on the colors of `seed`. Without one a news item shows the default emoji. */
  avatar?: { seed: string; emoji: string };
  /** In place of the headline and the body, which the menu still copies: a digest's title, count and headlines */
  content?: TeactNode;
  onOpenPicture?: NoneToVoidFunction;
}

/**
 * A news item at the start of its discussion, as the feed's post, without a bubble: the
 * avatar and the time head it, and the headline, the body and the picture run its full width under them. Its source
 * opens from its menu. A digest's discussion opens with its post too, the digest's title over its headlines.
 */
function AgentNewsPostContent({
  news, locale, time, timeDateTime, menuTimestamp, pictureId, avatar, content, onOpenPicture,
}: OwnProps) {
  const ref = useRef<HTMLDivElement>();
  const [hasImageFailed, setHasImageFailed] = useState(false);
  const { headline, body, imageUrl } = news;
  const hasPicture = Boolean(imageUrl) && !hasImageFailed;
  const { backdrop, menu, isContextMenuOpen, handleBeforeContextMenu, handleContextMenu } = useAgentNewsPostMenu(
    ref, menuTimestamp, news, locale,
  );

  const handleImageError = useLastCallback(() => {
    setHasImageFailed(true);
  });

  const handlePictureOpen = useLastCallback(() => {
    onOpenPicture?.();
  });

  return (
    <>
      {backdrop}
      <div
        ref={ref}
        className={buildClassName(styles.post, isContextMenuOpen && styles.postWithMenu)}
        data-agent-news-post-content
        onMouseDown={handleBeforeContextMenu}
        onContextMenu={handleContextMenu}
      >
        <div className={styles.postHeader}>
          <AgentNewsAvatar
            seed={news.eventId === undefined ? undefined : avatar?.seed ?? `news-${news.eventId}`}
            emoji={avatar?.emoji}
          />
          <time className={styles.postTime} dateTime={timeDateTime}>{time}</time>
        </div>
        {content ?? (
          <>
            <h3 className={streamStyles.headline}>{headline}</h3>
            {body && (
              <div className={streamStyles.bodyFrame}>
                <AgentNewsParagraphs body={body} className={streamStyles.paragraph} />
              </div>
            )}
          </>
        )}
        {hasPicture && (
          <div className={streamStyles.pictureFrame}>
            <AgentNewsPicture
              url={imageUrl}
              className={streamStyles.picture}
              label={headline}
              pictureId={pictureId}
              onOpen={handlePictureOpen}
              onError={handleImageError}
            />
          </div>
        )}
      </div>
      {menu}
    </>
  );
}

export default AgentNewsPostContent;
