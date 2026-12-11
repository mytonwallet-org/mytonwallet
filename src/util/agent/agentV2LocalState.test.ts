import {
  dropAgentV2BackgroundQueue,
  getRecentAgentChat,
  keepRecentAgentChat,
  resetAgentV2LocalState,
} from './agentV2LocalState';

const TIMESTAMP = '2026-10-21T12:00:00.000Z';

describe('agentV2LocalState', () => {
  afterEach(() => {
    resetAgentV2LocalState();
  });

  it('keeps nothing of a chat that leaves after its thread is deleted', () => {
    keepRecentAgentChat(buildCachedChat('kept-thread'));
    dropAgentV2BackgroundQueue('deleted-thread');
    keepRecentAgentChat(buildCachedChat('deleted-thread'));

    expect(getRecentAgentChat('kept-thread')).toBeDefined();
    expect(getRecentAgentChat('deleted-thread')).toBeUndefined();
  });
});

function buildCachedChat(threadId: string) {
  return {
    thread: {
      id: threadId, revision: 1, messageCount: 2, createdAt: TIMESTAMP, updatedAt: TIMESTAMP, lastActivityAt: TIMESTAMP,
    },
    messages: [],
    sourceIdByMessageId: {},
    stoppedAnswers: {},
  } as unknown as Parameters<typeof keepRecentAgentChat>[0];
}
