import type { Cell } from '@ton/core';
import { Address, beginCell } from '@ton/core';

import type { fetchStoredChainAccount } from '../common/accounts';

import { buildReserveKeyBinding, RESERVE_KEY_OPCODE } from '../chains/ton/reserveKeyBinding';
import { callToncenterV3 } from '../chains/ton/toncenter/other';
import * as accounts from '../common/accounts';
import { getMnemonic } from '../common/mnemonic';
import { findReserveKeyPublication, prepareReserveKeyRegistration } from './reserveKeys';

jest.mock('../common/accounts', () => ({ fetchStoredChainAccount: jest.fn() }));
jest.mock('../common/mnemonic', () => ({ getMnemonic: jest.fn() }));
jest.mock('../chains/ton/toncenter/other', () => ({ callToncenterV3: jest.fn() }));

const WALLET = `0:${'ab'.repeat(32)}`;
const OTHER_WALLET = `0:${'cd'.repeat(32)}`;
const HASHES = { ml: Buffer.alloc(64, 42), slh: Buffer.alloc(64, 43) };
const BODY = buildReserveKeyBinding('testnet', WALLET, HASHES);
const BODY_HASH = BODY.hash().toString('base64');
const LEGACY_BODY = beginCell().storeUint(RESERVE_KEY_OPCODE, 32).storeUint(1, 8)
  .storeInt(-3, 32).storeAddress(Address.parse(WALLET))
  .storeUint(1, 8).storeBuffer(Buffer.alloc(32, 5)).storeUint(2, 8).storeBuffer(Buffer.alloc(32, 6)).endCell();
const ACCOUNT_ID = '0-testnet';

function messageContent(cell: Cell) {
  return { hash: cell.hash().toString('base64'), body: cell.toBoc().toString('base64') };
}

const MESSAGE = {
  source: WALLET,
  destination: WALLET,
  out_msg_tx_hash: 'tx-hash',
  message_content: messageContent(BODY),
};
const LEGACY_MESSAGE = { ...MESSAGE, out_msg_tx_hash: 'legacy-tx', message_content: messageContent(LEGACY_BODY) };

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

test('discovers published commitments without deriving or knowing their keys', async () => {
  jest.mocked(callToncenterV3).mockResolvedValue({ messages: [MESSAGE] });
  expect(await findReserveKeyPublication(ACCOUNT_ID)).toEqual({
    address: Address.parse(WALLET).toString(), bodyHash: BODY_HASH, txHash: MESSAGE.out_msg_tx_hash, version: 2,
  });
  expect(callToncenterV3).toHaveBeenCalledWith('testnet', '/messages', {
    direction: 'out', source: WALLET, destination: WALLET, opcode: RESERVE_KEY_OPCODE,
    offset: 0, limit: 32, sort: 'desc',
  });
  expect(getMnemonic).not.toHaveBeenCalled();
});

test('distinguishes a v1-only publication from v2 without reading the recovery phrase', async () => {
  jest.mocked(callToncenterV3).mockResolvedValue({ messages: [LEGACY_MESSAGE] });
  expect(await findReserveKeyPublication(ACCOUNT_ID)).toEqual({
    address: Address.parse(WALLET).toString(), bodyHash: LEGACY_MESSAGE.message_content.hash,
    txHash: LEGACY_MESSAGE.out_msg_tx_hash, version: 1,
  });
  expect(getMnemonic).not.toHaveBeenCalled();
});

test('requires a canonical binding in an outgoing self-message for this wallet and network', async () => {
  const malformed = beginCell().storeUint(RESERVE_KEY_OPCODE, 32).endCell();
  const wrongMlTag = beginCell().storeBits(BODY.beginParse().loadBits(339))
    .storeUint(2, 8).storeBuffer(HASHES.ml).storeRef(BODY.refs[0]).endCell();
  const unknownVersion = beginCell().storeUint(RESERVE_KEY_OPCODE, 32).storeUint(3, 8)
    .storeSlice(BODY.beginParse().skip(40)).endCell();
  const legacyTaggedV2 = beginCell().storeUint(RESERVE_KEY_OPCODE, 32).storeUint(2, 8)
    .storeSlice(LEGACY_BODY.beginParse().skip(40)).endCell();
  const wrongLeaves = [
    beginCell().storeUint(1, 8).storeBuffer(HASHES.slh),
    beginCell().storeUint(2, 8).storeBuffer(Buffer.alloc(32)),
    beginCell().storeSlice(BODY.refs[0].beginParse()).storeBit(1),
    beginCell().storeSlice(BODY.refs[0].beginParse()).storeRef(malformed),
  ].map((leaf) => beginCell().storeBits(BODY.bits).storeRef(leaf).endCell());
  for (const override of [
    { out_msg_tx_hash: undefined }, { source: undefined }, { source: OTHER_WALLET }, { destination: OTHER_WALLET },
    { bounced: true }, { message_content: { ...MESSAGE.message_content, hash: 'other' } },
    { message_content: { hash: BODY_HASH, body: 'invalid' } },
    ...[malformed, wrongMlTag, unknownVersion, legacyTaggedV2, ...wrongLeaves,
      beginCell().storeBits(BODY.bits).endCell(),
      beginCell().storeSlice(BODY.beginParse()).storeBit(0).endCell(),
      beginCell().storeSlice(BODY.beginParse()).storeRef(malformed).endCell(),
      beginCell().storeSlice(LEGACY_BODY.beginParse()).storeRef(malformed).endCell(),
      buildReserveKeyBinding('mainnet', WALLET, HASHES), buildReserveKeyBinding('testnet', OTHER_WALLET, HASHES),
    ].map((cell) => ({ message_content: messageContent(cell) })),
  ]) {
    jest.mocked(callToncenterV3).mockResolvedValue({ messages: [{ ...MESSAGE, ...override }] });
    expect(await findReserveKeyPublication(ACCOUNT_ID)).toBe(false);
  }
});

test('a page of invalid or v1 messages cannot hide an older v2 publication', async () => {
  jest.mocked(callToncenterV3)
    .mockResolvedValueOnce({ messages: [LEGACY_MESSAGE, ...Array(31).fill({ ...MESSAGE, bounced: true })] })
    .mockResolvedValueOnce({ messages: [MESSAGE] });
  expect(await findReserveKeyPublication(ACCOUNT_ID)).toMatchObject({ txHash: MESSAGE.out_msg_tx_hash, version: 2 });
  expect(callToncenterV3).toHaveBeenLastCalledWith('testnet', '/messages', expect.objectContaining({
    offset: 32,
  }));
});
