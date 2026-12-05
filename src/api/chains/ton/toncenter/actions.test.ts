import type { AnyAction } from './types';

import {
  activitiesFromSocketMessage,
  fixtures,
  socketMessage,
} from '../../../../../tests/helpers/swapReconcilerFixtures';
import { parseActionsToActivities } from './actions';

describe('parseActionsToActivities', () => {
  it('marks the jetton fee transfer of a swap as our swap fee by the content of its forward payload', () => {
    const activities = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'finalized'));
    const feeTransfer = activities.find((activity) => activity.kind === 'transaction' && !activity.isIncoming)!;

    expect(feeTransfer.extra?.isOurSwapFee).toBe(true);
    expect(feeTransfer.shouldHide).toBe(true);
  });

  it('names every activity of a trace by the trace id', () => {
    const message = socketMessage(fixtures.case2WsActions, 'finalized');
    const activities = activitiesFromSocketMessage(message);

    expect(activities.map((activity) => activity.kind).sort()).toEqual(['swap', 'transaction']);
    for (const activity of activities) {
      expect(activity.traceId).toBe(message.actions[0].trace_id);
    }
  });

  it('leaves the trace id unknown while the pending trace has none', () => {
    const activities = activitiesFromSocketMessage(socketMessage(fixtures.case2WsActions, 'pending'));

    expect(activities.length).toBeGreaterThan(0);
    for (const activity of activities) {
      expect(activity.traceId).toBeUndefined();
    }
  });

  it('skips a contract deploy that has no destination', () => {
    // Telegram Wallet sends such a deploy (opcode 0xeba19948) along with a wallet key change
    const rawWalletAddress = `0:${'11'.repeat(32)}`;
    const walletAddress = 'UQAREREREREREREREREREREREREREREREREREREREREREbvW';
    const deployAction = {
      trace_id: 'trace',
      action_id: 'action',
      start_lt: '1',
      end_lt: '1',
      start_utime: 1796252643,
      end_utime: 1796252643,
      trace_end_lt: '1',
      trace_end_utime: 1796252643,
      trace_mc_seqno_end: 1,
      transactions: ['trace'],
      success: true,
      type: 'contract_deploy',
      details: { opcode: '0xeba19948', source: rawWalletAddress },
      trace_external_hash: 'hash',
      trace_external_hash_norm: 'hash',
    } as unknown as AnyAction;

    const activities = parseActionsToActivities([deployAction], {
      network: 'mainnet',
      walletAddress,
      // eslint-disable-next-line no-null/no-null
      addressBook: { [rawWalletAddress]: { user_friendly: walletAddress, domain: null } },
      metadata: {},
      nftSuperCollectionsByCollectionAddress: {},
    });

    expect(activities).toEqual([]);
  });
});
