import { Address } from '@ton/core';

import type { fetchStoredChainAccount } from '../common/accounts';

import { callToncenterV3 } from '../chains/ton/toncenter/other';
import * as accounts from '../common/accounts';
import { getMnemonic } from '../common/mnemonic';
import { findReserveKeyPublication, prepareReserveKeyRegistration } from './reserveKeys';

jest.mock('../common/accounts', () => ({ fetchStoredChainAccount: jest.fn() }));
jest.mock('../common/mnemonic', () => ({ getMnemonic: jest.fn() }));
jest.mock('../chains/ton/toncenter/other', () => ({ callToncenterV3: jest.fn() }));

const WALLET = `0:${'ab'.repeat(32)}`;
const BODY_HASH = Buffer.alloc(32, 42).toString('base64');
const ACCOUNT_ID = '0-testnet';
const MESSAGE = {
  source: WALLET,
  destination: WALLET,
  out_msg_tx_hash: 'tx-hash',
  message_content: { hash: BODY_HASH },
};

function mockAccount(type = 'bip39', version = 'W5') {
  jest.mocked(accounts.fetchStoredChainAccount).mockResolvedValue({
    type, byChain: { ton: { version, index: 0, address: Address.parse(WALLET).toString() } },
  } as Awaited<ReturnType<typeof fetchStoredChainAccount>>);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAccount();
});

test.each([['bip39', 'telegram'], ['ledger', 'W5'], ['view', 'v4R2']])(
  'rejects %s/%s before reading any secret', async (type, version) => {
    mockAccount(type, version);
    await expect(prepareReserveKeyRegistration(ACCOUNT_ID, 'token')).rejects.toThrow();
    expect(getMnemonic).not.toHaveBeenCalled();
  },
);

test('rejects a raw private key imported as a bip39 account', async () => {
  jest.mocked(getMnemonic).mockResolvedValue(['11'.repeat(32)]);
  await expect(prepareReserveKeyRegistration(ACCOUNT_ID, 'token')).rejects.toThrow();
});

test('only a matching outbound self-message proves publication', async () => {
  for (const different of [
    { out_msg_tx_hash: undefined }, { source: undefined }, { destination: `0:${'cd'.repeat(32)}` },
    { bounced: true }, { message_content: { hash: 'other' } },
  ]) {
    jest.mocked(callToncenterV3).mockResolvedValue({ messages: [{ ...MESSAGE, ...different }] });
    expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH)).toBeUndefined();
  }
  jest.mocked(callToncenterV3).mockResolvedValue({ messages: [MESSAGE] });
  expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH)).toBe(MESSAGE.out_msg_tx_hash);
  expect(callToncenterV3).toHaveBeenCalledWith('testnet', '/messages', expect.objectContaining({
    direction: 'out', source: WALLET, destination: WALLET, body_hash: BODY_HASH,
  }));
});
