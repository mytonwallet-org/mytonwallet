import type {
  ApiActivity, ApiHistoryList, ApiSwapActivity, ApiTransactionActivity,
} from '../../../api/types';
import type { UserToken } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import { SECOND } from '../../../util/dateFormat';
import { buildActivityMarkerRows, buildActivityMarkers } from './activityMarkers';

const TOKEN_ID = 'ton';
const OTHER_TOKEN_ID = 'ton-usdt';
const DAY = 86400;
const START = 1704067200;
const HISTORY: ApiHistoryList = [[START, 2], [START + DAY, 4], [START + 2 * DAY, 3]];
const USER_TOKEN = { tokenId: TOKEN_ID, symbol: 'TON', decimals: 9, priceUsd: 3 } as UserToken;
const translate = ((key: string) => key) as LangFn;

function buildTransfer(id: string, time: number, fields: Partial<ApiTransactionActivity> = {}): ApiTransactionActivity {
  return {
    kind: 'transaction',
    id,
    timestamp: time * SECOND,
    tokenId: TOKEN_ID,
    amount: 5_000_000_000n,
    isIncoming: true,
    fromAddress: 'EQsender',
    toAddress: 'EQwallet',
    normalizedAddress: 'EQsender',
    fee: 0n,
    status: 'completed',
    ...fields,
  };
}

function buildSwap(id: string, time: number, fields: Partial<ApiSwapActivity> = {}): ApiSwapActivity {
  return {
    kind: 'swap',
    id,
    timestamp: time * SECOND,
    from: OTHER_TOKEN_ID,
    fromAmount: '10',
    fromAddress: 'EQwallet',
    to: TOKEN_ID,
    toAmount: '3',
    networkFee: '0',
    swapFee: '0',
    status: 'completed',
    hashes: [],
    transactionIds: {},
    ...fields,
  } as ApiSwapActivity;
}

function build(activities: ApiActivity[]) {
  const byId = Object.fromEntries(activities.map((activity) => [activity.id, activity]));

  return buildActivityMarkers(HISTORY, activities.map(({ id }) => id), byId, TOKEN_ID)
    .map(({ key, time, price, icon, tone }) => ({ key, time, price, icon, tone }));
}

describe('buildActivityMarkers', () => {
  it('marks a bought token up and a sold one down, on the line at the time of the swap', () => {
    expect(build([
      buildSwap('buy', START + DAY / 2),
      buildSwap('sell', START + DAY, { from: TOKEN_ID, to: OTHER_TOKEN_ID }),
    ])).toEqual([
      { key: 'buy', time: START + DAY / 2, price: 3, icon: 'icon-trend-up', tone: 'positive' },
      { key: 'sell', time: START + DAY, price: 4, icon: 'icon-trend-down', tone: 'negative' },
    ]);
  });

  it('marks received and sent transfers and staking by the direction of the coins', () => {
    expect(build([
      buildTransfer('received', START + DAY),
      buildTransfer('sent', START + DAY, { isIncoming: false, amount: -5_000_000_000n }),
      buildTransfer('staked', START + DAY, { type: 'stake', isIncoming: false }),
      buildTransfer('unstaked', START + DAY, { type: 'unstake' }),
    ]).map(({ key, icon, tone }) => ({ key, icon, tone }))).toEqual([
      { key: 'received', icon: 'icon-receive-alt', tone: 'positive' },
      { key: 'sent', icon: 'icon-send-alt', tone: 'negative' },
      { key: 'staked', icon: 'icon-earn', tone: 'negative' },
      { key: 'unstaked', icon: 'icon-earn', tone: 'positive' },
    ]);
  });

  it('leaves out failed, NFT and contract activities', () => {
    expect(build([
      buildTransfer('failed', START + DAY, { status: 'failed' }),
      buildTransfer('nft', START + DAY, { nft: { address: 'EQnft' } as ApiTransactionActivity['nft'] }),
      buildTransfer('contract', START + DAY, { type: 'callContract' }),
      buildTransfer('unstake-request', START + DAY, { type: 'unstakeRequest', amount: 0n }),
      buildSwap('expired', START + DAY, { status: 'expired' }),
      buildSwap('canceled', START + DAY, { isCanceled: true }),
      buildSwap('refunded', START + DAY, { status: 'pending', cex: { status: 'refunded' } as ApiSwapActivity['cex'] }),
    ])).toEqual([]);
  });

  it('leaves out activities before the first point and puts newer ones on the last point', () => {
    expect(build([
      buildTransfer('old', START - 1),
      buildTransfer('new', START + 3 * DAY),
    ])).toEqual([
      { key: 'new', time: START + 3 * DAY, price: 3, icon: 'icon-receive-alt', tone: 'positive' },
    ]);
  });
});

describe('buildActivityMarkerRows', () => {
  it('names a pending transfer as the activity list does and signs the amount by its direction', () => {
    expect(buildActivityMarkerRows(translate, [
      buildTransfer('pending', START, { status: 'pending' }),
      buildTransfer('sent', START, { isIncoming: false, amount: -2_000_000_000n }),
      buildTransfer('staked', START, { type: 'stake', isIncoming: false, amount: -1_000_000_000n }),
      buildSwap('sold', START, { from: TOKEN_ID, to: OTHER_TOKEN_ID, fromAmount: '4' }),
    ], USER_TOKEN, undefined, {}).map(({ key, title, amount, amountTone }) => ({ key, title, amount, amountTone })))
      .toEqual([
        { key: 'pending', title: 'Received', amount: '+\u202F5 TON', amountTone: 'positive' },
        { key: 'sent', title: 'Sent', amount: '\u2212\u202F2 TON', amountTone: undefined },
        { key: 'staked', title: 'Staked', amount: '1 TON', amountTone: undefined },
        { key: 'sold', title: 'Swapped', amount: '\u2212\u202F4 TON', amountTone: undefined },
      ]);
  });
});
