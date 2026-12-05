import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../ui/Button';
import Modal from '../ui/Modal';

import modalStyles from '../ui/Modal.module.scss';

/**
 * What a message to support may give away: a recovery phrase or a private key in its text, or a phrase shown by its
 * pictures or videos
 */
export interface AgentSupportSendWarning {
  kind: 'secretPhrase' | 'privateKey' | 'media';
  onConfirm: NoneToVoidFunction;
}

const WARNING_TEXTS = {
  secretPhrase: {
    title: '$agent_support_secret_phrase_warning_title',
    text: '$agent_support_secret_phrase_warning',
    confirm: '$agent_support_send_anyway',
  },
  privateKey: {
    title: '$agent_support_private_key_warning_title',
    text: '$agent_support_private_key_warning',
    confirm: '$agent_support_send_anyway',
  },
  media: {
    title: '$agent_support_media_warning_title',
    text: '$agent_support_media_warning',
    confirm: 'Send',
  },
} as const;

interface OwnProps {
  warning?: AgentSupportSendWarning;
  onClose: NoneToVoidFunction;
}

/** Asks before a message goes to support with what may give the wallet away to whoever poses as support */
function AgentSupportSendWarningModal({ warning, onClose }: OwnProps) {
  const lang = useLang();
  const shownWarning = useCurrentOrPrev(warning);
  const texts = WARNING_TEXTS[shownWarning?.kind ?? 'media'];
  // Sending a secret is the dangerous choice; pictures and videos are what support usually needs
  const isDestructive = shownWarning !== undefined && shownWarning.kind !== 'media';

  const handleConfirm = useLastCallback(() => {
    onClose();
    warning?.onConfirm();
  });

  return (
    <Modal
      isOpen={Boolean(warning)}
      isCompact
      title={lang(texts.title)}
      onClose={onClose}
    >
      <p className={buildClassName(modalStyles.text, modalStyles.text_centered)}>
        {lang(texts.text)}
      </p>
      <div className={buildClassName(modalStyles.buttons, modalStyles.buttonsNoExtraSpace)}>
        <Button className={modalStyles.button} onClick={onClose}>{lang('Cancel')}</Button>
        <Button isPrimary isDestructive={isDestructive} className={modalStyles.button} onClick={handleConfirm}>
          {lang(texts.confirm)}
        </Button>
      </div>
    </Modal>
  );
}

export default memo(AgentSupportSendWarningModal);
