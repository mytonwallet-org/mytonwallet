import type { AgentMessage } from '../../../global/types';

import { getDayStartAt } from '../../../util/dateFormat';
import { getIsDateLineDue, getIsMarkerItemId } from './buildMessageIds';

interface MessageRunJoins {
  /** Messages the next message of their run follows: they have no tail and stand close to it */
  continuedIds: Set<number>;
  /** Messages that follow one of their run */
  continuingIds: Set<number>;
}

/**
 * Joins the messages in a row of one author, the user's or one operator's, each within ten minutes of the one before
 * and on its day, into runs, as Telegram merges them. Only messages next to each other in the list join: a date line,
 * the "New" line or a line about support between them ends a run.
 */
export default function buildMessageRunJoins(
  ids: string[],
  messagesById: Record<number, AgentMessage>,
): MessageRunJoins {
  const continuedIds = new Set<number>();
  const continuingIds = new Set<number>();
  let previous: AgentMessage | undefined;

  ids.forEach((id) => {
    const message = getIsMarkerItemId(id) ? undefined : messagesById[Number(id)];
    if (message && previous && getIsRunContinued(previous, message)) {
      continuedIds.add(previous.id);
      continuingIds.add(message.id);
    }
    previous = message;
  });

  return { continuedIds, continuingIds };
}

// A run ends after a pause or at midnight
function getIsRunContinued(previous: AgentMessage, next: AgentMessage) {
  const author = getMessageAuthor(previous);

  return author !== undefined && author !== 'agent' && author === getMessageAuthor(next)
    && next.timestamp >= previous.timestamp
    && !getIsDateLineDue(previous.timestamp, next.timestamp)
    && getDayStartAt(previous.timestamp) === getDayStartAt(next.timestamp);
}

export function getMessageAuthor({ isOutgoing, operator, supportEvent }: AgentMessage) {
  if (supportEvent) return undefined;
  if (isOutgoing) return 'user';

  return operator ? `operator:${operator.operatorId}` : 'agent';
}
