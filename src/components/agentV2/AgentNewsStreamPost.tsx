import React, {
  memo, useEffect, useMemo, useRef, useState,
} from '../../lib/teact/teact';

import type { AgentNewsFeedLocaleV2 } from '../../api/agentV2/protocol/types';
import type { IAnchorPosition } from '../../global/types';
import type { Layout } from '../../hooks/useMenuPosition';
import type { AgentNewsMenuHandler } from '../agent/hooks/useAgentNewsMenu';
import type { AgentNewsFeedEntry } from './agentNewsFeedItems';

import buildClassName from '../../util/buildClassName';
import { toNativeDigits } from '../../util/nativeDigits';
import { IS_IOS } from '../../util/windowEnvironment';
import { formatAgentTime } from '../agent/helpers/agentDateFormat';
import { formatAgentDigestHeadlines } from './agentNewsFeedItems';
import { getAgentNewsPictureId } from './agentNewsPictures';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useAgentNewsPostMenu from '../agent/hooks/useAgentNewsPostMenu';

import { AgentNewsParagraphs } from '../agent/AgentNewsBody';
import DropdownMenu from '../ui/DropdownMenu';
import AgentNewsDigestHeadlines from './AgentNewsDigestHeadlines';
import AgentNewsDiscussStrip from './AgentNewsDiscussStrip';
import { AgentNewsAvatar, AgentNewsUnreadDot } from './AgentNewsIcon';
import AgentNewsPicture from './AgentNewsPicture';

import bubbleStyles from '../agent/MessageBubble.module.scss';
import styles from './AgentNewsStream.module.scss';

interface OwnProps {
  entry: AgentNewsFeedEntry;
  /** The feed page's language, which the post's shared link names */
  locale?: AgentNewsFeedLocaleV2;
  /**
   * The post came since the user last read the feed, and shows a dot at its trailing edge, level with its headline, or
   * a digest in the Digests view with its first headline
   */
  isUnread: boolean;
  /** The user has written in the news' discussion, which the post then offers to continue */
  isDiscussionContinued: boolean;
  /** The user expanded the post, which then shows whole */
  isExpanded: boolean;
  /** A digest takes the Digests view's look there: its post starts with its headlines, without its target and title */
  isInDigestsView: boolean;
  /** The post is its day's last, or the line under the new posts follows it, which takes the place of its hairline */
  noSeparator?: boolean;
  /** Bumped as the stream changes its width, which wraps the post's lines anew */
  layoutKey: number;
  onExpand: (key: string) => void;
  /** Gets the post, which flies into the discussion */
  onOpenDiscussion: (entry: AgentNewsFeedEntry, postElement: HTMLElement) => void;
  /** Opens the discussion of the news item a digest's headline names */
  onOpenDigestNews: (eventId: number, digestId: string) => void;
  onOpenPicture: (eventId: number) => void;
}

// A post longer than this many lines, its headline's counted, ends at the last of them with Expand, as on mobile
const COLLAPSED_LINE_COUNT = 10;
// The boxes of one line start within this many pixels of each other
const LINE_TOP_TOLERANCE = 1;
// The post's buttons and links, a digest's headlines and a picture that shows take their own clicks
const OWN_CLICK_SELECTOR = 'a, button, [role="button"]';
const SOURCES_MENU_LAYOUT: Layout = { withPortal: true, doNotCoverTrigger: true };
const SHARE_ICON_CLASS_NAME = IS_IOS ? 'icon-share-ios' : 'icon-share-android';

/**
 * A news item or a digest as a post of News's stream, without a bubble: a news item with the avatar of its discussion
 * at the inline start, the time under it, and beside it the headline, the text and the picture; a digest as its box of
 * headlines across the stream's width, under its target and title in All News; then Discuss and the post's actions.
 * A click anywhere else on it opens its discussion, and only Expand shows a collapsed post whole. Its menu, as a
 * message's, opens on a right click or a long press.
 */
function AgentNewsStreamPost({
  entry, locale, isUnread, isDiscussionContinued, isExpanded, isInDigestsView, noSeparator = false, layoutKey, onExpand,
  onOpenDiscussion, onOpenDigestNews, onOpenPicture,
}: OwnProps) {
  const lang = useLang();
  const ref = useRef<HTMLDivElement>();
  const headlineRef = useRef<HTMLHeadingElement>();
  const bodyRef = useRef<HTMLDivElement>();
  const sourcesButtonRef = useRef<HTMLButtonElement>();
  const sourcesMenuRef = useRef<HTMLDivElement>();
  const [hasPictureFailed, setHasPictureFailed] = useState(false);
  // How tall the body stands while the post ends at its tenth line, none while it shows whole
  const [collapsedBodyHeight, setCollapsedBodyHeight] = useState<number>();
  const isNews = entry.kind === 'news';
  const key = getAgentNewsStreamPostKey(entry);
  const title = isNews ? entry.headline : lang('$agent_digest_title');
  const body = isNews ? entry.body : undefined;
  const hasPicture = isNews && Boolean(entry.imageUrl) && !hasPictureFailed;
  const isCollapsed = collapsedBodyHeight !== undefined;
  const time = formatAgentTime(lang.code ?? 'en', entry.deliveredAt);
  const menuNews = useMemo(() => (entry.kind === 'news'
    ? entry
    : { headline: title, body: formatAgentDigestHeadlines(entry.top), sources: [] }
  ), [entry, title]);
  const {
    backdrop, menu, isContextMenuOpen, handleBeforeContextMenu, handleContextMenu, sourceItems, handleMenuItemSelect,
  } = useAgentNewsPostMenu(ref, Date.parse(entry.deliveredAt), menuNews, locale);
  const [sourcesMenuAnchor, setSourcesMenuAnchor] = useState<IAnchorPosition>();
  const [isSourcesMenuOpen, setIsSourcesMenuOpen] = useState(false);

  // The body ends at the post's tenth line while it is longer, the headline's lines counted first
  useEffect(() => {
    if (isExpanded || !bodyRef.current || !headlineRef.current) {
      setCollapsedBodyHeight(undefined);
      return;
    }

    const headlineLineCount = getLineBottoms(headlineRef.current).length;
    const bodyLineBottoms = getLineBottoms(bodyRef.current);
    const maxBodyLineCount = Math.max(1, COLLAPSED_LINE_COUNT - headlineLineCount);
    setCollapsedBodyHeight(bodyLineBottoms.length > maxBodyLineCount
      ? bodyLineBottoms[maxBodyLineCount - 1] - bodyRef.current.getBoundingClientRect().top
      : undefined);
  }, [body, isExpanded, isUnread, layoutKey]);

  const getRootElement = useLastCallback(() => document.body);
  const getSourcesTriggerElement = useLastCallback(() => sourcesButtonRef.current);
  const getSourcesMenuElement = useLastCallback(() => sourcesMenuRef.current);

  const handleExpandClick = useLastCallback(() => {
    onExpand(key);
  });

  const handleDiscussionClick = useLastCallback(() => {
    onOpenDiscussion(entry, ref.current!);
  });

  // A click on the post but not on its own buttons opens the discussion, unless it ends selecting the post's text
  const handleClick = useLastCallback((e: React.MouseEvent<HTMLDivElement>) => {
    const post = ref.current!;
    const target = e.target as Element;
    if (!post.contains(target) || post.contains(target.closest(OWN_CLICK_SELECTOR)) || isContextMenuOpen) return;
    if (getHasTextSelectedIn(post)) return;

    handleDiscussionClick();
  });

  const handleDigestNewsOpen = useLastCallback((eventId: number) => {
    if (entry.kind === 'digest') onOpenDigestNews(eventId, entry.id);
  });

  const handlePictureOpen = useLastCallback(() => {
    if (entry.kind === 'news') onOpenPicture(entry.eventId);
  });

  const handlePictureError = useLastCallback(() => {
    setHasPictureFailed(true);
  });

  const handleSourcesClick = useLastCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    const { left, right, bottom } = e.currentTarget.getBoundingClientRect();
    setSourcesMenuAnchor({ x: lang.isRtl ? left : right, y: bottom });
    setIsSourcesMenuOpen(true);
  });

  const handleSourcesMenuClose = useLastCallback(() => {
    setIsSourcesMenuOpen(false);
  });

  const handleSourcesMenuHide = useLastCallback(() => {
    setSourcesMenuAnchor(undefined);
  });

  const handleShareClick = useLastCallback(() => handleMenuItemSelect('share'));

  function renderHeadline() {
    return (
      <h3 ref={headlineRef} className={buildClassName(styles.headline, isUnread && styles.unreadLine)}>
        {entry.kind === 'news' ? entry.headline : (
          <span className={styles.digestHeading}>{title}</span>
        )}
        {isUnread && <AgentNewsUnreadDot />}
      </h3>
    );
  }

  function renderBody() {
    if (!body) return undefined;

    return (
      <div className={styles.bodyFrame}>
        <div
          ref={bodyRef}
          className={styles.body}
          style={isCollapsed ? `height: ${collapsedBodyHeight}px` : undefined}
        >
          <AgentNewsParagraphs body={body} className={styles.paragraph} />
        </div>
        {isCollapsed && (
          <span className={styles.expand}>
            {'… '}
            <button type="button" className={styles.expandButton} onClick={handleExpandClick}>
              {lang('Expand')}
            </button>
          </span>
        )}
      </div>
    );
  }

  function renderPicture() {
    if (!hasPicture || entry.kind !== 'news') return undefined;

    const { eventId, imageUrl, headline } = entry;
    return (
      <div className={styles.pictureFrame}>
        <AgentNewsPicture
          url={imageUrl!}
          className={styles.picture}
          label={headline}
          pictureId={getAgentNewsPictureId('feed', eventId)}
          isLazy
          onOpen={handlePictureOpen}
          onError={handlePictureError}
        />
      </div>
    );
  }

  function renderActions() {
    const discussionLabel = lang(isDiscussionContinued ? '$agent_news_continue_discussion' : '$agent_news_discuss');
    const ariaLabel = isNews && isDiscussionContinued
      ? lang('$agent_news_continue_discussion_accessibility', { headline: title }) as string
      : `${discussionLabel}, ${title}`;

    return (
      <div className={styles.actions}>
        <AgentNewsDiscussStrip
          label={discussionLabel}
          ariaLabel={ariaLabel}
          discussion={isDiscussionContinued ? entry.discussion : undefined}
          onClick={handleDiscussionClick}
        />
        <div className={styles.actionButtons}>
          {Boolean(sourceItems.length) && (
            <button
              ref={sourcesButtonRef}
              type="button"
              className={styles.actionButton}
              aria-label={lang('$agent_news_sources')}
              aria-haspopup="menu"
              onClick={handleSourcesClick}
            >
              <i className={buildClassName(styles.actionIcon, 'icon-link')} aria-hidden />
              {toNativeDigits(String(sourceItems.length))}
            </button>
          )}
          {isNews && (
            <button
              type="button"
              className={styles.actionButton}
              aria-label={lang('Share')}
              onClick={handleShareClick}
            >
              <i className={buildClassName(styles.actionIcon, SHARE_ICON_CLASS_NAME)} aria-hidden />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className={buildClassName(
        styles.post,
        entry.kind === 'digest' && styles.postDigest,
        noSeparator && styles.postNoSeparator,
        isContextMenuOpen && styles.postWithMenu,
      )}
      data-agent-news-stream-post={key}
      data-agent-news-event-id={entry.kind === 'news' ? String(entry.eventId) : undefined}
      data-agent-news-digest-id={entry.kind === 'digest' ? entry.id : undefined}
      onClick={handleClick}
      onMouseDown={handleBeforeContextMenu}
      onContextMenu={handleContextMenu}
    >
      {backdrop}
      <div className={styles.side}>
        {entry.kind === 'news' ? (
          <>
            <AgentNewsAvatar
              seed={entry.discussion?.threadId ?? `news-${entry.eventId}`}
              emoji={entry.discussion?.icon || entry.discussionNaming?.icon}
            />
            <time className={styles.time} dateTime={entry.deliveredAt}>{time}</time>
          </>
        ) : (
          !isInDigestsView && <span className={styles.digestTarget} aria-hidden />
        )}
      </div>
      <div className={styles.content}>
        {entry.kind === 'news' && renderHeadline()}
        {entry.kind === 'digest' && !isInDigestsView && <div className={styles.digestHeader}>{renderHeadline()}</div>}
        {renderBody()}
        {renderPicture()}
        {entry.kind === 'digest' && (
          <AgentNewsDigestHeadlines
            digestId={entry.id}
            headlines={entry.top}
            time={entry.deliveredAt}
            isUnread={isUnread && isInDigestsView}
            onOpen={handleDigestNewsOpen}
          />
        )}
        {renderActions()}
      </div>
      {menu}
      {sourcesMenuAnchor && (
        <DropdownMenu<AgentNewsMenuHandler>
          ref={sourcesMenuRef}
          isOpen={isSourcesMenuOpen}
          withPortal
          items={sourceItems}
          bubbleClassName={bubbleStyles.sourcesMenu}
          menuAnchor={sourcesMenuAnchor}
          getTriggerElement={getSourcesTriggerElement}
          getRootElement={getRootElement}
          getMenuElement={getSourcesMenuElement}
          getLayout={getSourcesMenuLayout}
          onSelect={handleMenuItemSelect}
          onClose={handleSourcesMenuClose}
          onCloseAnimationEnd={handleSourcesMenuHide}
        />
      )}
    </div>
  );
}

export default memo(AgentNewsStreamPost);

function getSourcesMenuLayout() {
  return SOURCES_MENU_LAYOUT;
}

/** The key of a post among News's posts, which keeps its place and its expansion as pages load */
export function getAgentNewsStreamPostKey(entry: AgentNewsFeedEntry) {
  return entry.kind === 'news' ? `news-${entry.eventId}` : `digest-${entry.id}`;
}

function getHasTextSelectedIn(element: HTMLElement) {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && element.contains(selection.anchorNode));
}

/** The bottoms of the lines of `element`'s text, top to bottom */
function getLineBottoms(element: HTMLElement) {
  const bottoms: number[] = [];
  let lastTop: number | undefined;
  const range = document.createRange();
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    range.selectNodeContents(walker.currentNode);
    Array.from(range.getClientRects()).forEach(({ top, bottom }) => {
      if (lastTop !== undefined && Math.abs(top - lastTop) <= LINE_TOP_TOLERANCE) {
        bottoms[bottoms.length - 1] = Math.max(bottoms[bottoms.length - 1], bottom);
        return;
      }
      lastTop = top;
      bottoms.push(bottom);
    });
  }

  return bottoms;
}
