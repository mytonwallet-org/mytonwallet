import { Address, beginCell, Cell } from '@ton/core';

import type { fetchStoredChainAccount } from '../common/accounts';
import { ApiTransactionDraftError } from '../types';

import { FetchDemand } from '../../util/fetchDemand';
import chains from '../chains';
import { buildReserveKeyBinding, RESERVE_KEY_OPCODE } from '../chains/ton/reserveKeyBinding';
import { callToncenterV3, getWalletInfos } from '../chains/ton/toncenter/other';
import { getWalletBalance } from '../chains/ton/wallet';
import * as accounts from '../common/accounts';
import { getMnemonic } from '../common/mnemonic';
import {
  checkReserveKeyRegistrationDraft,
  checkReserveKeySupport,
  findReserveKeyPublication,
  hasReserveKeyRecord,
  prepareReserveKeyRegistration,
} from './reserveKeys';

jest.mock('../common/accounts', () => ({
  fetchStoredAccount: jest.fn(), fetchStoredChainAccount: jest.fn(), updateStoredAccount: jest.fn(),
}));
jest.mock('../common/mnemonic', () => ({ getMnemonic: jest.fn() }));
jest.mock('../chains/ton/toncenter/other', () => ({ callToncenterV3: jest.fn(), getWalletInfos: jest.fn() }));
jest.mock('../chains/ton/wallet', () => ({
  ...jest.requireActual<typeof import('../chains/ton/wallet')>('../chains/ton/wallet'),
  getWalletBalance: jest.fn(),
}));
jest.mock('../chains', () => ({ __esModule: true, default: { ton: { checkTransactionDraft: jest.fn() } } }));

const WALLET = `0:${'ab'.repeat(32)}`;
const OTHER_WALLET = `0:${'cd'.repeat(32)}`;
const HASHES = { ml: Buffer.alloc(64, 42), slh: Buffer.alloc(64, 43) };
const BODY = buildReserveKeyBinding('testnet', WALLET, HASHES);
const BODY_HASH = BODY.hash().toString('base64');
const ACCOUNT_ID = '0-testnet';
const DERIVATION = { path: 'm/0', index: 0 };

function messageContent(cell: Cell) {
  return { hash: cell.hash().toString('base64'), body: cell.toBoc().toString('base64') };
}

const MESSAGE = {
  source: WALLET,
  destination: WALLET,
  out_msg_tx_hash: 'tx-hash',
  message_content: messageContent(BODY),
};

function mockAccount(type = 'bip39', version = 'W5', hasDerivation = true, isPrivateKeyBased = false) {
  const derivation = hasDerivation ? DERIVATION : undefined;
  const account = {
    type,
    byChain: { ton: { version, index: 0, address: Address.parse(WALLET).toString(), derivation } },
    ...(isPrivateKeyBased && { isPrivateKeyBased }),
  } as Awaited<ReturnType<typeof fetchStoredChainAccount>>;
  jest.mocked(accounts.fetchStoredChainAccount).mockResolvedValue(account);
  jest.mocked(accounts.fetchStoredAccount).mockResolvedValue(account);
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAccount();
});

test.each([['bip39', 'telegram'], ['bip39', 'simpleR3'], ['ledger', 'W5'], ['view', 'v4R2']])(
  'rejects %s/%s before reading any secret', async (type, version) => {
    mockAccount(type, version);
    await expect(prepareReserveKeyRegistration(ACCOUNT_ID, 'token')).rejects.toThrow();
    expect(getMnemonic).not.toHaveBeenCalled();
  },
);

test.each([
  ['a phrase wallet', 'bip39', 'W5', true, true],
  ['a TON phrase wallet', 'ton', 'v4R2', false, true],
  ['a wallet imported from a private key', 'bip39', 'W5', false, false],
  ['a migrated private key wallet once its secret was read', 'bip39', 'W5', true, false, true],
  ['a Telegram Wallet', 'bip39', 'telegram', true, false],
  ['a V1 wallet', 'ton', 'simpleR3', false, false],
  ['a Ledger wallet', 'ledger', 'W5', true, false],
  ['a view wallet', 'view', 'W5', false, false],
])('tells whether %s can publish a record without reading any secret', async (
  _, type, version, hasDerivation, expected, isPrivateKeyBased = false,
) => {
  mockAccount(type, version, hasDerivation, isPrivateKeyBased);
  expect(await checkReserveKeySupport(ACCOUNT_ID)).toBe(expected);
  expect(getMnemonic).not.toHaveBeenCalled();
});

test('rejects a wallet imported from a private key before reading any secret', async () => {
  mockAccount('bip39', 'W5', false);
  await expect(prepareReserveKeyRegistration(ACCOUNT_ID, 'token')).rejects.toThrow();
  expect(getMnemonic).not.toHaveBeenCalled();
});

test('rejects a private key that migration 21 gave a derivation, and marks the account', async () => {
  jest.mocked(getMnemonic).mockResolvedValue(['11'.repeat(32)]);
  await expect(prepareReserveKeyRegistration(ACCOUNT_ID, 'token')).rejects.toThrow();
  expect(accounts.updateStoredAccount).toHaveBeenCalledWith(ACCOUNT_ID, { isPrivateKeyBased: true });
});

test('finds the publication of the prepared record without reading any secret', async () => {
  jest.mocked(callToncenterV3).mockResolvedValue({ messages: [MESSAGE] });
  expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH, true)).toEqual({
    address: Address.parse(WALLET).toString(), bodyHash: BODY_HASH, txHash: MESSAGE.out_msg_tx_hash,
  });
  expect(callToncenterV3).toHaveBeenCalledWith('testnet', '/messages', {
    direction: 'out', source: WALLET, destination: WALLET, opcode: `0x${RESERVE_KEY_OPCODE.toString(16)}`,
    body_hash: BODY_HASH, limit: 32, sort: 'desc',
  }, expect.any(AbortSignal), expect.any(FetchDemand), { retries: 2, timeouts: [4000, 5000] });
  expect(getMnemonic).not.toHaveBeenCalled();
});

test('asks for the prepared record as a request the user waits for only when the caller says so', async () => {
  jest.mocked(callToncenterV3).mockResolvedValue({ messages: [] });
  await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH, true);
  await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH);
  const [awaited, background] = jest.mocked(callToncenterV3).mock.calls;
  expect(awaited[4]?.isUrgent()).toBe(true);
  expect(background[4]).toBeUndefined();
  expect(background[5]).toBeUndefined();
});

test('requires a canonical binding in an outgoing self-message for this wallet and network', async () => {
  const malformed = beginCell().storeUint(RESERVE_KEY_OPCODE, 32).endCell();
  const wrongMlTag = beginCell().storeBits(BODY.beginParse().loadBits(339))
    .storeUint(2, 8).storeBuffer(HASHES.ml).storeRef(BODY.refs[0]).endCell();
  const unknownVersion = beginCell().storeUint(RESERVE_KEY_OPCODE, 32).storeUint(3, 8)
    .storeSlice(BODY.beginParse().skip(40)).endCell();
  const wrongLeaves = [
    beginCell().storeUint(1, 8).storeBuffer(HASHES.slh),
    beginCell().storeUint(2, 8).storeBuffer(Buffer.alloc(32)),
    beginCell().storeSlice(BODY.refs[0].beginParse()).storeBit(1),
    beginCell().storeSlice(BODY.refs[0].beginParse()).storeRef(malformed),
  ].map((leaf) => beginCell().storeBits(BODY.bits).storeRef(leaf).endCell());
  for (const override of [
    { out_msg_tx_hash: undefined }, { source: undefined }, { source: OTHER_WALLET }, { destination: OTHER_WALLET },
    { bounced: true },
    ...[malformed, wrongMlTag, unknownVersion, ...wrongLeaves,
      beginCell().storeBits(BODY.bits).endCell(),
      beginCell().storeSlice(BODY.beginParse()).storeBit(0).endCell(),
      beginCell().storeSlice(BODY.beginParse()).storeRef(malformed).endCell(),
      buildReserveKeyBinding('mainnet', WALLET, HASHES), buildReserveKeyBinding('testnet', OTHER_WALLET, HASHES),
    ].map((cell) => ({ message_content: messageContent(cell) })),
  ]) {
    jest.mocked(callToncenterV3).mockResolvedValue({ messages: [{ ...MESSAGE, ...override }] });
    expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH)).toBe(false);
  }
});

test('fails the lookup when the indexer names the record by its hash but its body does not match', async () => {
  for (const body of ['invalid', messageContent(beginCell().storeUint(1, 8).endCell()).body]) {
    jest.mocked(callToncenterV3).mockResolvedValue({
      messages: [{ ...MESSAGE, message_content: { hash: BODY_HASH, body } }],
    });
    await expect(findReserveKeyPublication(ACCOUNT_ID, BODY_HASH, true)).rejects.toThrow();
  }
});

test('finds the record by its own body when the indexer gives it another hash', async () => {
  jest.mocked(callToncenterV3).mockResolvedValue({
    messages: [{ ...MESSAGE, message_content: { ...MESSAGE.message_content, hash: 'other' } }],
  });
  expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH))
    .toEqual(expect.objectContaining({ bodyHash: BODY_HASH }));
});

test('cancels a lookup the user waits on once it takes too long, and a background one later', async () => {
  jest.useFakeTimers();
  try {
    const signals: (AbortSignal | undefined)[] = [];
    // A body that stalls after the headers no longer listens to the signal, so the request never settles
    jest.mocked(callToncenterV3).mockImplementation((_network, _path, _data, signal) => {
      signals.push(signal);
      return new Promise(() => undefined);
    });
    const awaited = findReserveKeyPublication(ACCOUNT_ID, BODY_HASH, true);
    const rejection = expect(awaited).rejects.toThrow();
    let isBackgroundSettled = false;
    const background = findReserveKeyPublication(ACCOUNT_ID, BODY_HASH).finally(() => {
      isBackgroundSettled = true;
    });
    const backgroundRejection = expect(background).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(9_000);
    expect(signals.map((signal) => signal!.aborted)).toEqual([false, false]);
    await jest.advanceTimersByTimeAsync(1_000);
    await rejection;
    expect(signals.map((signal) => signal!.aborted)).toEqual([true, false]);
    await jest.advanceTimersByTimeAsync(49_000);
    expect(isBackgroundSettled).toBe(false);
    await jest.advanceTimersByTimeAsync(1_000);
    await backgroundRejection;
    expect(signals[1]!.aborted).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

test('ends an estimate whose answer stalls, so that the screen asks again', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(chains.ton.checkTransactionDraft).mockImplementation(() => new Promise(() => undefined));
    let isSettled = false;
    const estimate = checkReserveKeyRegistrationDraft(ACCOUNT_ID).finally(() => {
      isSettled = true;
    });
    const rejection = expect(estimate).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(19_000);
    expect(isSettled).toBe(false);
    await jest.advanceTimersByTimeAsync(1_000);
    await rejection;
  } finally {
    jest.useRealTimers();
  }
});

test('ignores a valid record of this wallet that carries other keys', async () => {
  const foreign = buildReserveKeyBinding('testnet', WALLET, { ml: Buffer.alloc(64, 1), slh: Buffer.alloc(64, 2) });
  jest.mocked(callToncenterV3).mockResolvedValue({
    messages: [{ ...MESSAGE, message_content: messageContent(foreign) }],
  });
  expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH)).toBe(false);
});

test('asks the indexer once, with the body hash as a filter', async () => {
  jest.mocked(callToncenterV3).mockResolvedValue({
    messages: [...Array(31).fill({ ...MESSAGE, bounced: true }), MESSAGE],
  });
  expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH)).toMatchObject({ txHash: MESSAGE.out_msg_tx_hash });
  expect(callToncenterV3).toHaveBeenCalledTimes(1);
});

test('tells that the wallet has a record, whatever keys it carries, without reading any secret', async () => {
  const foreign = buildReserveKeyBinding('testnet', WALLET, { ml: Buffer.alloc(64, 1), slh: Buffer.alloc(64, 2) });
  jest.mocked(callToncenterV3).mockResolvedValue({
    messages: [{ ...MESSAGE, message_content: messageContent(foreign) }],
  });
  expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
  expect(callToncenterV3).toHaveBeenCalledWith('testnet', '/messages', {
    direction: 'out', source: WALLET, destination: WALLET, opcode: `0x${RESERVE_KEY_OPCODE.toString(16)}`,
    limit: 32, sort: 'desc',
  }, expect.any(AbortSignal), undefined, undefined);
  expect(getMnemonic).not.toHaveBeenCalled();
});

test('does not count a bounced, foreign-wallet or malformed message as a record', async () => {
  const malformed = beginCell().storeUint(RESERVE_KEY_OPCODE, 32).endCell();
  for (const override of [
    { bounced: true }, { out_msg_tx_hash: undefined }, { source: OTHER_WALLET },
    { message_content: messageContent(malformed) },
    { message_content: messageContent(buildReserveKeyBinding('testnet', OTHER_WALLET, HASHES)) },
    { message_content: { hash: BODY_HASH, body: 'invalid' } },
  ]) {
    jest.mocked(callToncenterV3).mockResolvedValue({ messages: [{ ...MESSAGE, ...override }] });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(false);
  }
});

test('estimates the publication with a record of the real size and no secret', async () => {
  jest.mocked(chains.ton.checkTransactionDraft).mockResolvedValue({ isBounceable: false });
  expect(await checkReserveKeyRegistrationDraft(ACCOUNT_ID)).toEqual({ isBounceable: false });

  const [options] = jest.mocked(chains.ton.checkTransactionDraft).mock.calls[0];
  const friendly = Address.parse(WALLET).toString();
  expect(options).toMatchObject({ accountId: ACCOUNT_ID, toAddress: friendly, amount: 1_000_000n });
  const payload = options.payload as { type: 'base64'; data: string };
  const placeholder = Cell.fromBase64(payload.data);
  expect(placeholder.bits.length).toBe(BODY.bits.length);
  expect(placeholder.refs[0].bits.length).toBe(BODY.refs[0].bits.length);
  expect(getMnemonic).not.toHaveBeenCalled();
});

test('asks for the estimate again when the fee comes back as zero', async () => {
  const zeroFee = { explainedFee: { realFee: { nativeSum: 0n } } };
  const realFee = { explainedFee: { realFee: { nativeSum: 890_000n } } };
  type Draft = Awaited<ReturnType<typeof chains.ton.checkTransactionDraft>>;
  jest.useFakeTimers();
  try {
    jest.mocked(chains.ton.checkTransactionDraft).mockReset()
      .mockResolvedValueOnce(zeroFee as Draft)
      .mockResolvedValueOnce(realFee as Draft);
    const estimate = checkReserveKeyRegistrationDraft(ACCOUNT_ID);
    await jest.advanceTimersByTimeAsync(1_500);

    expect(await estimate).toBe(realFee);
    expect(chains.ton.checkTransactionDraft).toHaveBeenCalledTimes(2);
  } finally {
    jest.useRealTimers();
  }
});

test('reports a shortage of funds when the fee stays zero for a wallet that cannot pay for a record', async () => {
  const zeroFee = { explainedFee: { realFee: { nativeSum: 0n } } };
  type Draft = Awaited<ReturnType<typeof chains.ton.checkTransactionDraft>>;
  jest.useFakeTimers();
  try {
    jest.mocked(chains.ton.checkTransactionDraft).mockReset().mockResolvedValue(zeroFee as Draft);
    jest.mocked(getWalletBalance).mockResolvedValue(4_000_000n);
    const estimate = checkReserveKeyRegistrationDraft(ACCOUNT_ID);
    await jest.advanceTimersByTimeAsync(3_000);

    expect(await estimate).toEqual({ explainedFee: undefined, error: ApiTransactionDraftError.InsufficientBalance });
  } finally {
    jest.useRealTimers();
  }
});

test('fails the estimate instead of reporting a shortage when the fee stays zero for a funded wallet', async () => {
  const zeroFee = { explainedFee: { realFee: { nativeSum: 0n } } };
  type Draft = Awaited<ReturnType<typeof chains.ton.checkTransactionDraft>>;
  jest.useFakeTimers();
  try {
    jest.mocked(chains.ton.checkTransactionDraft).mockReset().mockResolvedValue(zeroFee as Draft);
    jest.mocked(getWalletBalance).mockResolvedValue(2_000_000_000n);
    const estimate = checkReserveKeyRegistrationDraft(ACCOUNT_ID);
    const outcome = expect(estimate).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(3_000);

    await outcome;
  } finally {
    jest.useRealTimers();
  }
});

test('cancels the balance request of a zero fee estimate once the estimate runs out of time', async () => {
  const zeroFee = { explainedFee: { realFee: { nativeSum: 0n } } };
  type Draft = Awaited<ReturnType<typeof chains.ton.checkTransactionDraft>>;
  let balanceSignal: AbortSignal | undefined;
  jest.useFakeTimers();
  try {
    jest.mocked(chains.ton.checkTransactionDraft).mockReset().mockResolvedValue(zeroFee as Draft);
    jest.mocked(getWalletBalance).mockImplementation((network, address, signal) => {
      balanceSignal = signal;
      return new Promise(() => undefined);
    });
    const estimate = checkReserveKeyRegistrationDraft(ACCOUNT_ID);
    const outcome = expect(estimate).rejects.toThrow();
    await jest.advanceTimersByTimeAsync(30_000);

    await outcome;
    expect(balanceSignal?.aborted).toBe(true);
  } finally {
    jest.useRealTimers();
  }
});

describe('wallets of the same public key', () => {
  // The testnet wallets of the public key `07…07`, one per version
  const PUBLIC_KEY = '07'.repeat(32);
  const W5 = '0QCHQOwfQO9r-P53Omsv0u1jLHjYGV5saDWyLvpzAAa8FTGC';
  const SIBLINGS = {
    v2R1: '0QAI0T0kIPDC5gJrFvUCVhSQzuddSQj7swHF2cx74YUKY_Gb',
    v2R2: '0QCFNZKDbxi3dAJgCT1rQ_EE7NTI6HmIYOfTlo2U6QWuDMsL',
    v3R1: '0QBpg4bc3zq05qFOvydxXsFkV2zR-whgMljrc_x3IZY1QSDf',
    v3R2: '0QDSC4qjjpx3kCwTDIdgvb5AfagQAm260bD3QORwpV83X-7-',
    v4R2: '0QCQ1LbxOAZaBNioBH64kszbC41MwpjA0r_ijIiqIE9hlUQ5',
    W5OfMainnetSubwallet: '0QCeiKegzS-ppKDYP0Hap3M2SyldKFU5RBkxTfLqkf7o_npp',
  };
  const raw = (address: string) => Address.parse(address).toRawString();

  function mockKeyAccount() {
    const account = {
      type: 'ton',
      byChain: { ton: { version: 'W5', index: 0, address: W5, publicKey: PUBLIC_KEY } },
    } as Awaited<ReturnType<typeof fetchStoredChainAccount>>;
    jest.mocked(accounts.fetchStoredChainAccount).mockResolvedValue(account);
    jest.mocked(accounts.fetchStoredAccount).mockResolvedValue(account);
  }

  function mockDeployed(addresses: string[], withHistoryOnly: string[] = []) {
    jest.mocked(getWalletInfos).mockImplementation((_network, requested) => Promise.resolve(Object.fromEntries(
      requested.map((address) => [address, {
        address,
        balance: 0n,
        isInitialized: addresses.includes(address),
        seqno: 0,
        ...(withHistoryOnly.includes(address) && { lastTxId: 'last-tx' }),
      }]),
    )));
  }

  function mockRecords(bySender: Record<string, Cell>, failingSender?: string) {
    jest.mocked(callToncenterV3).mockImplementation((_network, _path, data) => {
      const { source } = data as { source: string };
      if (source === failingSender) return Promise.reject(new Error('Network error'));
      const sender = Object.keys(bySender).find((address) => raw(address) === source);
      return Promise.resolve({
        messages: sender ? [{
          source,
          destination: source,
          out_msg_tx_hash: `tx-of-${sender}`,
          message_content: messageContent(bySender[sender]),
        }] : [],
      });
    });
  }

  function getQueriedSenders() {
    return jest.mocked(callToncenterV3).mock.calls.map(([, , data]) => (data as { source: string }).source);
  }

  beforeEach(() => {
    mockKeyAccount();
    mockDeployed([SIBLINGS.v4R2]);
  });

  test('tells that the account has a record published by a deployed wallet of its key', async () => {
    mockRecords({ [SIBLINGS.v4R2]: buildReserveKeyBinding('testnet', SIBLINGS.v4R2, HASHES) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
    expect(getWalletInfos).toHaveBeenCalledWith('testnet', Object.values(SIBLINGS), expect.any(AbortSignal));
    expect(getQueriedSenders()).toEqual([raw(W5), raw(SIBLINGS.v4R2)]);
  });

  test('asks for no state and no record of another wallet once the current one has a record', async () => {
    mockRecords({ [W5]: buildReserveKeyBinding('testnet', W5, HASHES) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
    expect(getWalletInfos).not.toHaveBeenCalled();
    expect(getQueriedSenders()).toEqual([raw(W5)]);
  });

  test('does not ask for the records of a wallet of the key that was never deployed', async () => {
    mockRecords({ [SIBLINGS.v3R2]: buildReserveKeyBinding('testnet', SIBLINGS.v3R2, HASHES) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(false);
    expect(getQueriedSenders()).toEqual([raw(W5), raw(SIBLINGS.v4R2)]);
  });

  test('finds the record of a wallet of the key that is no longer active but has a history', async () => {
    mockDeployed([], [SIBLINGS.v3R2]);
    mockRecords({ [SIBLINGS.v3R2]: buildReserveKeyBinding('testnet', SIBLINGS.v3R2, HASHES) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
    expect(getQueriedSenders()).toEqual([raw(W5), raw(SIBLINGS.v3R2)]);
  });

  test('answers once one wallet of the key has the record, without waiting for another that stalls', async () => {
    jest.useFakeTimers();
    try {
      mockDeployed([SIBLINGS.v4R2, SIBLINGS.v3R2]);
      const signals: AbortSignal[] = [];
      jest.mocked(callToncenterV3).mockImplementation((_network, _path, data, signal) => {
        const { source } = data as { source: string };
        if (source !== raw(SIBLINGS.v3R2)) {
          const body = buildReserveKeyBinding('testnet', SIBLINGS.v4R2, HASHES);
          return Promise.resolve({
            messages: source === raw(SIBLINGS.v4R2) ? [{
              source, destination: source, out_msg_tx_hash: 'tx', message_content: messageContent(body),
            }] : [],
          });
        }
        signals.push(signal!);
        return new Promise(() => undefined);
      });
      const answer = hasReserveKeyRecord(ACCOUNT_ID);
      await jest.advanceTimersByTimeAsync(0);
      expect(await answer).toBe(true);
      expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    } finally {
      jest.useRealTimers();
    }
  });

  test('does not count a record that a wallet of the key sent for another address', async () => {
    mockRecords({ [SIBLINGS.v4R2]: buildReserveKeyBinding('testnet', W5, HASHES) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(false);
  });

  test('fails the lookup when a wallet of the key cannot be asked and no record was found', async () => {
    mockRecords({}, raw(SIBLINGS.v4R2));
    await expect(hasReserveKeyRecord(ACCOUNT_ID)).rejects.toThrow();
  });
});
