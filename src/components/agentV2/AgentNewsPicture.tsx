import React, {
  memo, useLayoutEffect, useRef, useState,
} from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useButtonKeyDown from '../../hooks/useButtonKeyDown';
import useLastCallback from '../../hooks/useLastCallback';

import styles from './AgentNews.module.scss';

interface OwnProps {
  url: string;
  className: string;
  /** Names the picture's button */
  label: string;
  /** The picture's place in the media viewer */
  pictureId?: string;
  isLazy?: boolean;
  onOpen: (picture: HTMLImageElement) => void;
  /** The picture shows, once it loads or at once from the cache */
  onLoad?: (url: string) => void;
  onError?: (url: string) => void;
}

type LoadState = 'loading' | 'appearing' | 'shown';

// The pictures loaded since the app opened, which show at once wherever they come again
const loadedUrls = new Set<string>();

/**
 * A news item's picture, as a post, its discussion and a digest's headlines show it: a button opening it in the media
 * viewer, hidden while it loads, so that a click on its place goes on to what lies under it, then fading in, or shown
 * at once when the browser already has it.
 */
function AgentNewsPicture({
  url, className, label, pictureId, isLazy, onOpen, onLoad, onError,
}: OwnProps) {
  const ref = useRef<HTMLImageElement>();
  const [loadState, setLoadState] = useState<LoadState>(() => getInitialLoadState(url));
  const isShown = loadState !== 'loading';

  const notifyLoad = useLastCallback(() => {
    onLoad?.(url);
  });

  // A picture from the cache can be complete before its `load` is listened to
  useLayoutEffect(() => {
    const picture = ref.current;
    const state = picture?.complete && picture.naturalWidth ? 'shown' : getInitialLoadState(url);
    setLoadState(state);
    if (state === 'shown') notifyLoad();
  }, [notifyLoad, url]);

  const handleLoad = useLastCallback(() => {
    loadedUrls.add(url);
    setLoadState((state) => (state === 'loading' ? 'appearing' : state));
    notifyLoad();
  });

  const handleError = useLastCallback(() => {
    onError?.(url);
  });

  const handleClick = useLastCallback(() => {
    if (isShown && ref.current) onOpen(ref.current);
  });
  const handleKeyDown = useButtonKeyDown(handleClick);

  return (
    <img
      ref={ref}
      className={buildClassName(
        className,
        loadState === 'loading' && styles.pictureLoading,
        loadState === 'appearing' && styles.pictureAppearing,
      )}
      src={url}
      alt=""
      role="button"
      aria-label={label}
      tabIndex={0}
      loading={isLazy ? 'lazy' : undefined}
      decoding="async"
      draggable={false}
      data-media-viewer-picture-id={pictureId}
      onLoad={handleLoad}
      onError={handleError}
      onClick={handleClick}
      onKeyDown={isShown ? handleKeyDown : undefined}
    />
  );
}

export default memo(AgentNewsPicture);

function getInitialLoadState(url: string): LoadState {
  return loadedUrls.has(url) ? 'shown' : 'loading';
}
