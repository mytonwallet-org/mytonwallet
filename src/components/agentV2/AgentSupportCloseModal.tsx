import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../ui/Button';
import Modal from '../ui/Modal';

import modalStyles from '../ui/Modal.module.scss';

interface OwnProps {
  isOpen: boolean;
  onClose: NoneToVoidFunction;
  onConfirm: NoneToVoidFunction;
}

/** Asks before the user closes the chat's request to support */
function AgentSupportCloseModal({ isOpen, onClose, onConfirm }: OwnProps) {
  const lang = useLang();

  const handleConfirm = useLastCallback(() => {
    onConfirm();
    onClose();
  });

  return (
    <Modal isOpen={isOpen} isCompact title={lang('$agent_support_close_confirm_title')} onClose={onClose}>
      <p className={buildClassName(modalStyles.text, modalStyles.text_centered)}>
        {lang('$agent_support_close_confirm_text')}
      </p>
      <div className={buildClassName(modalStyles.buttons, modalStyles.buttonsNoExtraSpace)}>
        <Button className={modalStyles.button} onClick={onClose}>{lang('Cancel')}</Button>
        <Button isPrimary isDestructive className={modalStyles.button} onClick={handleConfirm}>
          {lang('Close')}
        </Button>
      </div>
    </Modal>
  );
}

export default memo(AgentSupportCloseModal);
