import React, { memo, useMemo, useState } from '../../lib/teact/teact';
import { getActions } from '../../global';

import type { AgentNewsDigestHeadlineV2 } from '../../api/agentV2/protocol/types';
import { MediaType } from '../../global/types';

import buildClassName from '../../util/buildClassName';
import { buildAgentNewsPictures, getAgentDigestPictureSurface, getAgentNewsPictureId } from './agentNewsPictures';

import useLastCallback from '../../hooks/useLastCallback';

import AgentNewsIcon, { AgentNewsUnreadDot } from './AgentNewsIcon';
import AgentNewsPicture from './AgentNewsPicture';

import styles from './AgentNews.module.scss';
import streamStyles from './AgentNewsStream.module.scss';

interface OwnProps {
  /** Tells the pictures of the digest apart from the same news' pictures in another digest */
  digestId: string;
  headlines: AgentNewsDigestHeadlineV2[];
  /** When the digest came, as its card or post dates it, which the media viewer tells over its pictures */
  time: string;
  /** In a discussion's post, whose pictures are its own */
  isInText?: boolean;
  /** The digest came since the user last read the feed, and no title over the headlines shows its dot */
  isUnread?: boolean;
  onOpen: (eventId: number) => void;
}

/**
 * A digest's news as its post in the feed and its post at the top of its discussion list them, laid out as the feed's
 * posts: each a row opening its news item's discussion, its news item's picture where a post has its avatar, which
 * opens the pictures of the listed news in the media viewer, or the News mark in its place, and its headline at the
 * posts' text
 */
function AgentNewsDigestHeadlines({
  digestId, headlines, time, isInText = false, isUnread = false, onOpen,
}: OwnProps) {
  const [failedImageUrls, setFailedImageUrls] = useState<Set<string>>();
  const [loadedImageUrls, setLoadedImageUrls] = useState<Set<string>>();
  // The card in the feed and the post of the same digest stay on the page together while the discussion is over the feed
  const pictureSurface = getAgentDigestPictureSurface(digestId, isInText);
  const hasPictures = headlines.some(({ imageUrl }) => imageUrl);

  // The viewer pages through the pictures of the listed news that load, each captioned with its headline alone
  const pictures = useMemo(() => (
    hasPictures
      ? buildAgentNewsPictures(headlines.map(({ eventId, headline, imageUrl }) => ({
        eventId,
        headline,
        imageUrl: imageUrl && !failedImageUrls?.has(imageUrl) ? imageUrl : undefined,
        time,
      })), pictureSurface)
      : undefined
  ), [failedImageUrls, hasPictures, headlines, pictureSurface, time]);

  const handlePictureOpen = useLastCallback((picture: HTMLImageElement) => {
    getActions().openMediaViewer({
      mediaType: MediaType.AgentNews,
      mediaId: picture.dataset.mediaViewerPictureId!,
      pictures: pictures!,
    });
  });

  const handlePictureLoad = useLastCallback((imageUrl: string) => {
    setLoadedImageUrls((urls) => (urls?.has(imageUrl) ? urls : new Set(urls).add(imageUrl)));
  });

  // A picture that fails leaves the News mark in its place
  const handlePictureError = useLastCallback((imageUrl: string) => {
    setFailedImageUrls((urls) => new Set(urls).add(imageUrl));
  });

  // A picture loads over its square, which shimmers as the feed's skeleton does until it shows, and shows the News mark
  // for a news item without one
  function renderLead(imageUrl?: string) {
    const hasPicture = Boolean(imageUrl) && !failedImageUrls?.has(imageUrl);
    const isPictureLoading = hasPicture && !loadedImageUrls?.has(imageUrl);
    return (
      <span
        className={buildClassName(styles.digestThumbnailPlace, isPictureLoading && styles.digestThumbnailPlaceLoading)}
        aria-hidden
      >
        {!hasPicture && <AgentNewsIcon className={styles.postIcon} />}
      </span>
    );
  }

  // A headline with the unread dot is a box of its own, which holds the dot level with its first line, as a post's
  // headline does
  function renderHeadlineText(headline: string, hasUnreadDot: boolean) {
    return (
      <span className={styles.digestHeadlineText}>
        {hasUnreadDot ? (
          <span className={streamStyles.unreadLine}>
            {headline}
            <AgentNewsUnreadDot />
          </span>
        ) : headline}
      </span>
    );
  }

  return (
    <div className={buildClassName(styles.digestNews, !isInText && styles.digestNewsInStream)}>
      <div className={styles.digestHeadlines} role="list">
        {headlines.map(({ eventId, headline, imageUrl }, index) => (
          <div
            key={eventId}
            className={buildClassName(styles.digestHeadlineItem, !isInText && styles.digestHeadlineItemInStream)}
            role="listitem"
          >
            <button
              type="button"
              className={styles.digestHeadline}
              data-agent-news-digest-headline={eventId}
              onClick={() => onOpen(eventId)}
            >
              {renderLead(imageUrl)}
              {renderHeadlineText(headline, isUnread && index === 0)}
            </button>
            {/* A button of its own over the row's square, named by its headline as the post's picture is */}
            {imageUrl && !failedImageUrls?.has(imageUrl) && (
              <AgentNewsPicture
                url={imageUrl}
                className={styles.digestThumbnail}
                label={headline}
                pictureId={getAgentNewsPictureId(pictureSurface, eventId)}
                isLazy
                onOpen={handlePictureOpen}
                onLoad={handlePictureLoad}
                onError={handlePictureError}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export default memo(AgentNewsDigestHeadlines);
