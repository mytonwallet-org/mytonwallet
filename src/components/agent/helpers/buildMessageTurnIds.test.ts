import type { AgentMessage } from '../../../global/types';

import buildMessageTurnIds from './buildMessageTurnIds';

const NO_RUNS = new Set<number>();

describe('buildMessageTurnIds', () => {
  it('starts a turn at each outgoing message and keeps a preceding date separator with it', () => {
    const messagesById = buildMessagesById([
      [1, false],
      [2, true],
      [3, false],
      [4, true],
      [5, false],
      [6, false],
    ]);
    const ids = ['date:1', '1', '2', '3', 'date:4', '4', '5', 'date:6', '6'];

    expect(buildMessageTurnIds(ids, messagesById, NO_RUNS)).toEqual({
      'date:1': '1',
      1: '1',
      2: '2',
      3: '2',
      'date:4': '4',
      4: '4',
      5: '4',
      'date:6': '4',
      6: '4',
    });
  });

  it('keeps existing turn ids when a new question is appended', () => {
    const messagesById = buildMessagesById([
      [1, true],
      [2, false],
      [3, true],
      [4, false],
      [5, true],
    ]);
    const ids = ['date:1', '1', '2', '3', '4'];

    expect(buildMessageTurnIds(ids, messagesById, NO_RUNS)).toEqual(
      expect.objectContaining({ 2: '1', 4: '3' }),
    );
    expect(buildMessageTurnIds([...ids, '5'], messagesById, NO_RUNS)).toEqual(
      expect.objectContaining({ 2: '1', 4: '3', 5: '5' }),
    );
  });

  it('keeps a turn named when older history takes the date line that opened it', () => {
    const messagesById = buildMessagesById([
      [1, true],
      [2, false],
      [3, true],
      [4, false],
    ]);

    expect(buildMessageTurnIds(['date:3', '3', '4'], messagesById, NO_RUNS)).toEqual({ 'date:3': '3', 3: '3', 4: '3' });
    expect(buildMessageTurnIds(['date:1', '1', '2', '3', '4'], messagesById, NO_RUNS)).toEqual(
      expect.objectContaining({ 3: '3', 4: '3' }),
    );
  });

  it('makes each answer that no question comes before a turn of its own, as a news item', () => {
    const messagesById = buildMessagesById([
      [1, false],
      [2, false],
      [3, false],
    ]);

    expect(buildMessageTurnIds(['date:1', '1', '2', 'date:3', 'unread:3', '3'], messagesById, NO_RUNS)).toEqual({
      'date:1': '1',
      1: '1',
      2: '2',
      'date:3': '3',
      'unread:3': '3',
      3: '3',
    });
  });

  it('keeps a run that no question comes before in one turn, from its first message on', () => {
    const messagesById = buildMessagesById([
      [1, false],
      [2, false],
      [3, false],
      [4, false],
    ]);

    // Messages 1 to 3 are an operator's run, and message 4 is another author's
    expect(buildMessageTurnIds(['date:1', '1', '2', '3', '4'], messagesById, new Set([2, 3]))).toEqual({
      'date:1': '1',
      1: '1',
      2: '1',
      3: '1',
      4: '4',
    });
  });

  it('keeps the "New" line with the message after it, inside or at the start of a turn', () => {
    const messagesById = buildMessagesById([
      [1, true],
      [2, false],
      [3, true],
      [4, false],
    ]);

    expect(buildMessageTurnIds(['date:1', '1', 'unread:2', '2', '3', '4'], messagesById, NO_RUNS)).toEqual(
      expect.objectContaining({ 'unread:2': '1', 2: '1' }),
    );
    expect(buildMessageTurnIds(['date:1', '1', '2', 'unread:3', '3', '4'], messagesById, NO_RUNS)).toEqual(
      expect.objectContaining({ 'unread:3': '3', 3: '3' }),
    );
  });
});

function buildMessagesById(entries: [number, boolean][]) {
  return Object.fromEntries(entries.map(([id, isOutgoing]): [number, AgentMessage] => [id, {
    id,
    text: `Message ${id}`,
    isOutgoing,
    timestamp: id,
  }]));
}
