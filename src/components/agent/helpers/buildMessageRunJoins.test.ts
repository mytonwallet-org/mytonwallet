import type { AgentMessage } from '../../../global/types';

import buildMessageRunJoins from './buildMessageRunJoins';

const MINUTE = 60 * 1000;
const NOON = new Date(2026, 10, 14, 12).getTime();

describe('buildMessageRunJoins', () => {
  it('joins a sender\'s messages within ten minutes of each other, as Telegram', () => {
    const messagesById = buildMessagesById([
      { id: 1, isOutgoing: true, minutes: 0 },
      { id: 2, isOutgoing: true, minutes: 9 },
      { id: 3, isOutgoing: true, minutes: 20 },
      { id: 4, operatorName: 'Anna', minutes: 21 },
      { id: 5, operatorName: 'Anna', minutes: 22 },
      { id: 6, operatorName: 'Anna', operatorId: 'another-anna', minutes: 23 },
      { id: 7, minutes: 24 },
      { id: 8, minutes: 25 },
    ]);

    const ids = ['1', '2', '3', '4', '5', '6', '7', '8'];
    const { continuedIds, continuingIds } = buildMessageRunJoins(ids, messagesById);

    expect([...continuedIds]).toEqual([1, 4]);
    expect([...continuingIds]).toEqual([2, 5]);
  });

  it('ends a run at a line between its messages', () => {
    const messagesById = buildMessagesById([
      { id: 1, isOutgoing: true, minutes: 0 },
      { id: 2, isOutgoing: true, minutes: 1 },
      { id: 3, isOutgoing: true, minutes: 2 },
      { id: 4, isSupportEvent: true, minutes: 3 },
      { id: 5, isOutgoing: true, minutes: 4 },
    ]);

    const { continuedIds } = buildMessageRunJoins(['1', 'unread:2', '2', '3', '4', '5'], messagesById);

    expect([...continuedIds]).toEqual([2]);
  });

  it.each([
    [new Date(2026, 10, 14, 12), new Date(2026, 10, 14, 12, 10), [1], [2]],
    [new Date(2026, 10, 14, 23, 55), new Date(2026, 10, 15, 0, 2), [], []],
  ])('joins at exactly ten minutes but not across midnight: %s → %s', (start, end, continued, continuing) => {
    const messagesById = buildMessagesById([
      { id: 1, isOutgoing: true, minutes: 0 },
      { id: 2, isOutgoing: true, minutes: 0 },
    ]);
    messagesById[1].timestamp = start.getTime();
    messagesById[2].timestamp = end.getTime();

    const { continuedIds, continuingIds } = buildMessageRunJoins(['1', '2'], messagesById);

    expect([...continuedIds]).toEqual(continued);
    expect([...continuingIds]).toEqual(continuing);
  });
});

function buildMessagesById(entries: {
  id: number;
  minutes: number;
  isOutgoing?: boolean;
  operatorName?: string;
  operatorId?: string;
  isSupportEvent?: boolean;
}[]) {
  return Object.fromEntries(entries.map(({
    id, minutes, isOutgoing = false, operatorName, operatorId, isSupportEvent = false,
  }): [number, AgentMessage] => [id, {
    id,
    text: `Message ${id}`,
    isOutgoing,
    timestamp: NOON + minutes * MINUTE,
    ...(operatorName && { operator: { name: operatorName, operatorId: operatorId ?? operatorName } }),
    ...(isSupportEvent && { supportEvent: { code: 'support_requested' } }),
  }]));
}
