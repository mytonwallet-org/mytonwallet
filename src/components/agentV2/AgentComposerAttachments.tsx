import React, { memo } from '../../lib/teact/teact';

import type { AgentOutgoingAttachment } from './agentSupportAttachments';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import AgentIcon from '../agent/AgentIcon';
import Spinner from '../ui/Spinner';

import styles from './AgentComposerAttachments.module.scss';

interface OwnProps {
  attachments: AgentOutgoingAttachment[];
  /** Picked files are being prepared, which a spinner stands for after the ready ones */
  isPreparing: boolean;
  onRemove: (attachmentId: string) => void;
}

/** The files picked for the next message, over the field, each with a cross that takes it out; the row scrolls */
function AgentComposerAttachments({ attachments, isPreparing, onRemove }: OwnProps) {
  const lang = useLang();

  const handleRemove = useLastCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    onRemove(e.currentTarget.dataset.attachmentId!);
  });

  if (!attachments.length && !isPreparing) return undefined;

  return (
    <div className={styles.root}>
      {attachments.map(({ kind, display }) => (
        <div key={display.id} className={styles.thumbnail}>
          {kind === 'video' && !display.posterUrl ? (
            <span className={styles.videoPlaceholder} aria-hidden />
          ) : (
            <img src={display.posterUrl ?? display.url} alt="" className={styles.image} draggable={false} />
          )}
          {kind === 'video' && (
            <span className={styles.play} aria-hidden>
              <AgentIcon name="play" className={styles.playIcon} />
            </span>
          )}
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
