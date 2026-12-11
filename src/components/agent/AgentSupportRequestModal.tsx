import React, { memo } from '../../lib/teact/teact';

import type { AgentV2SupportReplyTime } from '../../api/agentV2/types';
import type { LangFn } from '../../hooks/useLang';

import { APP_PRIVACY_POLICY_URL } from '../../config';
import buildClassName from '../../util/buildClassName';
import { formatAgentTime } from './helpers/agentDateFormat';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useAgentSupportReplyTime from './hooks/useAgentSupportReplyTime';

import Button from '../ui/Button';
import Modal from '../ui/Modal';

import modalStyles from '../ui/Modal.module.scss';

interface OwnProps {
  isOpen: boolean;
  /** The operator gets the wallet's addresses with the chat, which the user has allowed the Agent and has a wallet */
  hasWalletAddresses: boolean;
  /**
   * A request from outside a chat, as from the chat list. The operator answers in the support chat if the user has one,
   * or in a new chat.
   */
  isSeparateChat?: boolean;
  /** Call sends nothing while the chat cannot call support, as when that changes with the sheet open */
  canConfirm: boolean;
  onClose: NoneToVoidFunction;
  onConfirm: NoneToVoidFunction;
}

/** Asks before a chat is handed to a support operator */
function AgentSupportRequestModal({
  isOpen, hasWalletAddresses, isSeparateChat, canConfirm, onClose, onConfirm,
}: OwnProps) {
  const lang = useLang();
  const replyTime = useAgentSupportReplyTime(isOpen);

  const handleConfirm = useLastCallback(() => {
    if (!canConfirm) return;
    onConfirm();
    onClose();
  });

  return (
    <Modal isOpen={isOpen} isCompact title={lang('$agent_support_confirm_title')} onClose={onClose}>
      <p className={buildClassName(modalStyles.text, modalStyles.text_centered)}>
        {lang(getConfirmationTextKey(hasWalletAddresses, isSeparateChat))}{' '}
        <a href={APP_PRIVACY_POLICY_URL} target="_blank" rel="noopener noreferrer">
          {lang('Learn more')}
        </a>
      </p>
      {replyTime && (
        <p className={buildClassName(modalStyles.text, modalStyles.text_centered)}>
          {getReplyTimeText(lang, replyTime)}
        </p>
      )}
      <div className={buildClassName(modalStyles.buttons, modalStyles.buttonsNoExtraSpace)}>
        <Button className={modalStyles.button} onClick={onClose}>{lang('Cancel')}</Button>
        <Button isPrimary isDisabled={!canConfirm} className={modalStyles.button} onClick={handleConfirm}>
          {lang('$agent_support_confirm_action')}
        </Button>
      </div>
    </Modal>
  );
}

function getReplyTimeText(lang: LangFn, replyTime: AgentV2SupportReplyTime) {
  return replyTime.isOnShift
    ? lang('$agent_support_reply_minutes', replyTime.replyMinutes)
    : lang('$agent_support_back_at', formatAgentTime(lang.code ?? 'en', replyTime.backAt));
}

function getConfirmationTextKey(hasWalletAddresses: boolean, isSeparateChat?: boolean) {
  if (isSeparateChat) {
    return hasWalletAddresses
      ? '$agent_support_confirm_separate_chat_text'
      : '$agent_support_confirm_separate_chat_text_no_wallet';
  }

  return hasWalletAddresses ? '$agent_support_confirm_text' : '$agent_support_confirm_text_no_wallet';
}

export default memo(AgentSupportRequestModal);
