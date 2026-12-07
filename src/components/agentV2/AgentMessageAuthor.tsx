import React, { memo } from '../../lib/teact/teact';

import type { AgentMessage } from '../../global/types';

import buildClassName from '../../util/buildClassName';
import buildStyle from '../../util/buildStyle';
import { AGENT_NAME_COLOR, getAgentChatPersonNameColor } from '../ui/helpers/getAvatarGradientColor';

import useLang from '../../hooks/useLang';

import styles from './AgentSupport.module.scss';

interface OwnProps {
  /** The operator who wrote the answer; without one, the answer is the agent's */
  operator?: AgentMessage['operator'];
  /** Names an answer that has no bubble, over its buttons or its failure, in line with the text of the bubbles */
  isWithoutBubble?: boolean;
}

/**
 * The head of an answer's bubble, or of an answer without one, once an operator has joined the chat, as Telegram names
 * a member at the start of their messages in a group: the operator's name in their avatar's color, or the agent's in
 * its blue, so that the user tells the two apart. The operator's avatar stands beside their messages instead, as
 * `AgentOperatorRunAvatar` places it.
 */
function AgentMessageAuthor({ operator, isWithoutBubble = false }: OwnProps) {
  const lang = useLang();
  const nameColor = operator ? getAgentChatPersonNameColor(operator.name) : AGENT_NAME_COLOR;

  return (
    <div
      className={buildClassName(styles.author, isWithoutBubble && styles.authorWithoutBubble)}
      style={buildStyle(`--author-name-color: ${nameColor}`)}
    >
      <span className={styles.authorName}>{operator ? operator.name : lang('Agent')}</span>
    </div>
  );
}

export default memo(AgentMessageAuthor);
