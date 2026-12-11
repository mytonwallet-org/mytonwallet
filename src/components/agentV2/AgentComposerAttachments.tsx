import React, { memo } from '../../lib/teact/teact';

import type { AgentOutgoingAttachment } from './agentSupportAttachments';

import { getAgentSupportMediaPictureId } from './agentSupportAttachments';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import AgentIcon from '../agent/AgentIcon';
import Spinner from '../ui/Spinner';

import styles from './AgentComposerAttachments.module.scss';

interface OwnProps {
  attachments: AgentOutgoingAttachment[];
  /** Picked files are being prepared, which a spinner stands for after the ready ones */
  isPreparing: boolean;
  /** The user records, so a click opens no picked file, as on Android and iOS */
  isOpenDisabled?: boolean;
  /** Opens a picked picture or video in the media viewer */
  onOpen: (attachmentId: string) => void;
  onRemove: (attachmentId: string) => void;
}

/**
 * The files picked for the next message, over the field, each opening on a click and with a cross that takes it out;
 * the row scrolls
 */
function AgentComposerAttachments({
  attachments, isPreparing, isOpenDisabled, onOpen, onRemove,
}: OwnProps) {
  const lang = useLang();

  const handleOpen = useLastCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    onOpen(e.currentTarget.dataset.attachmentId!);
  });

  const handleRemove = useLastCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    onRemove(e.currentTarget.dataset.attachmentId!);
  });

  if (!attachments.length && !isPreparing) return undefined;

  return (
    <div className={styles.root}>
      {attachments.map(({ kind, display }) => (
        <div key={display.id} className={styles.thumbnail}>
          <button
            type="button"
            className={styles.open}
            aria-label={lang(kind === 'video' ? '$agent_support_video_play' : 'Picture')}
            data-attachment-id={display.id}
            disabled={isOpenDisabled}
            onClick={handleOpen}
          >
            {kind === 'video' && !display.posterUrl ? (
              <span className={styles.videoPlaceholder} aria-hidden />
            ) : (
              <img
                src={display.posterUrl ?? display.url}
                alt=""
                className={styles.image}
                draggable={false}
                data-media-viewer-picture-id={kind === 'video' ? undefined : getAgentSupportMediaPictureId(display.id)}
              />
            )}
            {kind === 'video' && (
              <span className={styles.play} aria-hidden>
                <AgentIcon name="play" className={styles.playIcon} />
              </span>
            )}
          </button>
          <button
            type="button"
            className={styles.remove}
            aria-label={lang('Remove')}
            data-attachment-id={display.id}
            onClick={handleRemove}
          >
            <AgentIcon name="cross" className={styles.removeIcon} />
          </button>
        </div>
      ))}
      {isPreparing && (
        <div className={styles.thumbnail}>
          <Spinner className={styles.spinner} />
        </div>
      )}
    </div>
  );
}

export default memo(AgentComposerAttachments);
