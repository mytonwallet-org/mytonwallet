import type { ApiSwapActivity, ApiTransactionActivity } from '../../src/api/types';

import { MYCOIN_MAINNET, TON_USDT_MAINNET, TONCOIN, TRC20_USDT_MAINNET, TRX } from '../../src/config';
import { buildTxId } from '../../src/util/activities';
import { random, randomBase64, sample } from '../../src/util/random';

const tokenIds = [
  TONCOIN.tokenId,
  TRX.tokenId,
  MYCOIN_MAINNET.tokenId,
  TON_USDT_MAINNET.tokenId,
  TRC20_USDT_MAINNET.tokenId,
];

export function makeMockTransactionActivity(partial: Partial<ApiTransactionActivity> = {}): ApiTransactionActivity {
  const isIncoming = Math.random() < 0.5;

  return {
    kind: 'transaction',
    id: buildTxId(randomBase64(32)),
    timestamp: Date.now(),
    externalMsgHashNorm: randomBase64(32),
    fee: BigInt(random(1e3, 1e6)),
    fromAddress: randomBase64(36),
    toAddress: randomBase64(36),
    isIncoming,
    normalizedAddress: randomBase64(36),
    amount: BigInt((isIncoming ? -1 : 1) * random(1e7, 1e10)),
    tokenId: sample(tokenIds),
    status: 'completed',
    ...partial,
  };
}

export function makeMockSwapActivity(partial: Partial<ApiSwapActivity> = {}): ApiSwapActivity {
  const from = sample(tokenIds);
  let to = sample(tokenIds);
  while (to === from) to = sample(tokenIds);

  return {
    kind: 'swap',
    fromAddress: randomBase64(36),
    id: buildTxId(randomBase64(32)),
    timestamp: Date.now(),
    from,
    fromAmount: String(random(1e5, 1e8)),
    to,
    toAmount: String(random(1e5, 1e8)),
    networkFee: String(random(1e2, 1e5)),
    swapFee: String(random(1e2, 1e4)),
    status: 'completed',
    hashes: [],
    transactionIds: {},
    ...partial,
  };
}
