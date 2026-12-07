import React, { memo } from '../../lib/teact/teact';

import type { AgentMessageAttachment } from '../../global/types';
import type { LangFn } from '../../hooks/useLang';
import type { AgentAttachmentUpload, AgentV2SupportUploads } from './agentSupportUpload';

import buildClassName from '../../util/buildClassName';
import { getAgentSupportMediaPictureId } from './agentSupportAttachments';
import { getAgentSupportUploadFailureLangKey, getCanRetryAgentSupportUpload } from './agentSupportUpload';
import useAgentSupportUpload from './useAgentSupportUpload';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import AgentIcon from '../agent/AgentIcon';

import styles from './AgentMessageAttachments.module.scss';

interface OwnProps {
  messageId: number;
  attachments: AgentMessageAttachment[];
  /** The message has text, which stands under the files as their caption */
  hasText: boolean;
  /** The files of a message on its way, whose upload they show */
  uploads?: AgentV2SupportUploads;
  /** Opens a picture or a video, or saves a log archive, of the message */
  onOpen?: (messageId: number, attachmentId: string) => void;
  /** Drops the message whose files are on their way, or failed and cannot go again */
  onCancelUpload?: (messageId: number) => void;
  /** Sends again the message whose files failed and can go again */
  onRetryUpload?: (messageId: number) => void;
}

/** An upload's control, as its ring or the cross or the arrow in its place */
type UploadMode = 'uploading' | 'retry' | 'remove';

// A single picture keeps its shape between these aspect ratios, and is 4:3 while its size is unknown
const MIN_ASPECT_RATIO = 0.8;
const MAX_ASPECT_RATIO = 2;
const DEFAULT_ASPECT_RATIO = 4 / 3;
const PERCENT = 100;
// The ring's circle in its 44 px box, with a 2 px stroke
const RING_RADIUS = 18;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const SECONDS_PER_MINUTE = 60;
const MS_PER_SECOND = 1000;
const BYTES_PER_KILOBYTE = 1024;
// A remote video shows its first frame, which the browser reads from its start
const VIDEO_FRAME_FRAGMENT = '#t=0.1';

/**
 * The pictures, videos and log archives of a message to or from support, at the top of its bubble: the pictures and
 * videos as Telegram groups an album, and the archives as rows. A file on its way shows its upload over it.
 */
function AgentMessageAttachments({
  messageId, attachments, hasText, uploads, onOpen, onCancelUpload, onRetryUpload,
}: OwnProps) {
  const lang = useLang();
  const upload = useAgentSupportUpload(uploads, messageId);
  const media = attachments.filter(({ kind }) => kind !== 'logs');
  const files = attachments.filter(({ kind }) => kind === 'logs');
  const mode = getUploadMode(upload);

  const handleUploadClick = useLastCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    if (mode === 'retry') onRetryUpload?.(messageId);
    else onCancelUpload?.(messageId);
  });

  const handleAttachmentClick = useLastCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    if (mode === 'retry') {
      onRetryUpload?.(messageId);
      return;
    }
    onOpen?.(messageId, e.currentTarget.dataset.attachmentId!);
  });

  function renderUpload(attachment: AgentMessageAttachment, isOverMedia: boolean) {
    if (!mode) return undefined;
    // A file not listed has not started
    const progress = attachment.id in upload!.progress ? upload!.progress[attachment.id] : 0;
    const label = lang(mode === 'retry' ? 'Retry' : '$agent_support_upload_cancel');

    return (
      <button
        type="button"
        className={buildClassName(styles.upload, isOverMedia && styles.uploadOverMedia)}
        aria-label={label}
        title={label}
        onClick={handleUploadClick}
      >
        {mode === 'uploading' && (
          <svg
            className={buildClassName(styles.ring, progress === undefined && styles.ringIndeterminate)}
            viewBox="0 0 44 44"
            aria-hidden
          >
            <circle
              className={styles.ringProgress}
              cx="22"
              cy="22"
              r={RING_RADIUS}
              strokeDasharray={RING_LENGTH}
              strokeDashoffset={RING_LENGTH * (1 - (progress ?? 0.25))}
            />
          </svg>
        )}
        {mode === 'retry'
          ? <i className={buildClassName('icon icon-menu-reload', styles.uploadIcon)} aria-hidden />
          : <AgentIcon name="cross" className={styles.uploadCross} />}
      </button>
    );
  }

  function renderTile(attachment: AgentMessageAttachment, index: number) {
    const {
      id, kind, url, posterUrl, durationMs, isRemoved,
    } = attachment;
    const isVideo = kind === 'video';
    const tileClassName = buildClassName(styles.tile, media.length === 3 && index === 0 && styles.tileWide);
    if (isRemoved) {
      return (
        <div key={id} className={buildClassName(tileClassName, styles.tileRemoved)}>
          {lang('$agent_support_attachment_removed')}
        </div>
      );
    }
    const pictureId = getAgentSupportMediaPictureId(id);
    const label = lang(isVideo ? '$agent_support_video_play' : 'Picture');

    return (
      <div key={id} className={tileClassName}>
        <button
          type="button"
          className={styles.tileButton}
          data-attachment-id={id}
          aria-label={label}
          disabled={mode === 'uploading' || mode === 'remove'}
          onClick={handleAttachmentClick}
        >
          {isVideo ? (
            posterUrl ? (
              <img src={posterUrl} alt="" className={styles.tileImage} draggable={false} />
            ) : !upload && (
              <video
                src={`${url}${VIDEO_FRAME_FRAGMENT}`}
                className={styles.tileImage}
                preload="metadata"
                muted
                playsInline
                disablePictureInPicture
                aria-hidden
              />
            )
          ) : (
            <img
              src={url}
              alt=""
              className={styles.tileImage}
              draggable={false}
              data-media-viewer-picture-id={pictureId}
            />
          )}
          {isVideo && !mode && (
            <span className={styles.play} aria-hidden>
              <AgentIcon name="play" className={styles.playIcon} />
            </span>
          )}
          {isVideo && durationMs !== undefined && (
            <span className={styles.duration} aria-hidden>{formatDuration(durationMs)}</span>
          )}
        </button>
        {renderUpload(attachment, true)}
      </div>
    );
  }

  function renderFile(attachment: AgentMessageAttachment) {
    const progress = mode === 'uploading' && attachment.id in upload!.progress ? upload!.progress[attachment.id] : 0;
    const sizeText = attachment.isRemoved
      ? lang('$agent_support_attachment_removed')
      : mode === 'uploading' && progress !== undefined
        ? `${Math.round(progress * PERCENT)}%`
        : formatFileSize(lang, attachment.byteSize);
    const content = (
      <>
        <span className={styles.fileIconSlot}>
          {mode ? renderUpload(attachment, false) : (
            <span className={styles.fileIcon} aria-hidden>
              <AgentIcon name="file" className={styles.fileGlyph} />
            </span>
          )}
        </span>
        <span className={styles.fileText}>
          <span className={styles.fileName} dir="auto">
            {attachment.fileName ?? lang('$agent_support_logs_file')}
          </span>
          <span className={styles.fileSize}>{sizeText}</span>
        </span>
      </>
    );

    // A file that is neither on its way nor removed opens, as a picture does
    if (!mode && !attachment.isRemoved && onOpen) {
      return (
        <button
          key={attachment.id}
          type="button"
          className={buildClassName(styles.file, styles.fileButton)}
          data-attachment-id={attachment.id}
          onClick={handleAttachmentClick}
        >
          {content}
        </button>
      );
    }

    return <div key={attachment.id} className={styles.file}>{content}</div>;
  }

  const singleMedia = media.length === 1 ? media[0] : undefined;
  const aspectRatio = singleMedia?.width && singleMedia.height
    ? Math.min(MAX_ASPECT_RATIO, Math.max(MIN_ASPECT_RATIO, singleMedia.width / singleMedia.height))
    : DEFAULT_ASPECT_RATIO;

  return (
    <div
      className={buildClassName(
        styles.root, media.length > 0 && styles.rootWithMedia, !hasText && styles.rootWithoutText,
      )}
    >
      {media.length > 0 && (
        <div
          className={buildClassName(styles.grid, styles[`grid${media.length}`])}
          style={singleMedia ? `aspect-ratio: ${aspectRatio}` : undefined}
        >
          {media.map(renderTile)}
        </div>
      )}
      {files.length > 0 && <div className={styles.files}>{files.map(renderFile)}</div>}
    </div>
  );
}

export default memo(AgentMessageAttachments);

interface AgentAttachmentUploadFailureProps {
  messageId: number;
  uploads: AgentV2SupportUploads;
  onRetry: (messageId: number) => void;
}

/** Why the files of a message did not upload, in red under its bubble, which sends it again where it can go again */
export const AgentAttachmentUploadFailure = memo(({
  messageId, uploads, onRetry,
}: AgentAttachmentUploadFailureProps) => {
  const lang = useLang();
  const failure = useAgentSupportUpload(uploads, messageId)?.failure;
  const handleClick = useLastCallback(() => onRetry(messageId));
  if (!failure) return undefined;

  return (
    <button
      type="button"
      className={styles.failure}
      disabled={!getCanRetryAgentSupportUpload(failure)}
      aria-live="polite"
      onClick={handleClick}
    >
      {lang(getAgentSupportUploadFailureLangKey(failure))}
    </button>
  );
});

function getUploadMode(upload?: AgentAttachmentUpload): UploadMode | undefined {
  if (!upload) return undefined;
  if (!upload.failure) return 'uploading';
  return getCanRetryAgentSupportUpload(upload.failure) ? 'retry' : 'remove';
}

function formatDuration(durationMs: number) {
  const totalSeconds = Math.round(durationMs / MS_PER_SECOND);
  const minutes = Math.floor(totalSeconds / SECONDS_PER_MINUTE);
  const seconds = totalSeconds % SECONDS_PER_MINUTE;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

function formatFileSize(lang: LangFn, byteSize: number) {
  const isMegabytes = byteSize >= BYTES_PER_KILOBYTE * BYTES_PER_KILOBYTE;
  return new Intl.NumberFormat(lang.code, {
    style: 'unit',
    unit: isMegabytes ? 'megabyte' : 'kilobyte',
    unitDisplay: 'short',
    maximumFractionDigits: 1,
  }).format(byteSize / (isMegabytes ? BYTES_PER_KILOBYTE * BYTES_PER_KILOBYTE : BYTES_PER_KILOBYTE));
}
