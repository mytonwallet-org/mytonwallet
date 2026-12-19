import { Address, beginCell, Cell } from '@ton/core';

import type { fetchStoredChainAccount } from '../common/accounts';
import { ApiTransactionDraftError } from '../types';

import Deferred from '../../util/Deferred';
import { FetchDemand } from '../../util/fetchDemand';
import chains from '../chains';
import { TON_BIP39_PATH } from '../chains/ton/derivationConstants';
import { buildReserveKeyBinding, RESERVE_KEY_OPCODE } from '../chains/ton/reserveKeyBinding';
import { deriveReserveKeyHashes } from '../chains/ton/reserveKeys';
import { callToncenterV3, getWalletInfos } from '../chains/ton/toncenter/other';
import { getWalletBalance } from '../chains/ton/wallet';
import * as accounts from '../common/accounts';
import { getMnemonic } from '../common/mnemonic';
import { ApiServerError } from '../errors';
import {
  checkReserveKeyRegistrationDraft,
  checkReserveKeySupport,
  findReserveKeyPublication,
  hasReserveKeyRecord,
  prepareReserveKeyRegistration,
  previewReserveKeyRegistration,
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
const DERIVATION = { path: TON_BIP39_PATH, index: 1 };
const BIP39_WORDS = [...Array<string>(11).fill('abandon'), 'about'];

function messageContent(cell: Cell) {
  return { hash: cell.hash().toString('base64'), body: cell.toBoc().toString('base64') };
}

const MESSAGE = {
  source: WALLET,
  destination: WALLET,
  bounced: false,
  out_msg_tx_hash: Buffer.alloc(32, 7).toString('base64'),
  message_content: messageContent(BODY),
};

function buildV1Record(address: string, network = -3, scheme = 2) {
  return beginCell().storeUint(RESERVE_KEY_OPCODE, 32).storeUint(1, 8)
    .storeInt(network, 32).storeAddress(Address.parse(address))
    .storeUint(1, 8).storeBuffer(Buffer.alloc(32, 5)).storeUint(scheme, 8).storeBuffer(Buffer.alloc(32, 6)).endCell();
}

function v1Message(address = WALLET, network = -3, scheme = 2) {
  return { ...MESSAGE, message_content: messageContent(buildV1Record(address, network, scheme)) };
}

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
  jest.mocked(callToncenterV3).mockReset();
  mockAccount();
  jest.mocked(getWalletInfos).mockResolvedValue({});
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

test.each([
  ['new', '1-testnet'], ['indexed', '2-testnet'], ['unindexed', '3-testnet'],
])('prepares the matching BIP-39 record: %s', async (scenario, accountId) => {
  jest.mocked(getMnemonic).mockResolvedValue(BIP39_WORDS);
  const index = scenario === 'unindexed' ? undefined : DERIVATION.index;
  const hashes = await deriveReserveKeyHashes('bip39', BIP39_WORDS, index);
  const content = messageContent(buildReserveKeyBinding('testnet', WALLET, hashes));
  // A full page of newer records with different commitments must not hide a matching one
  if (scenario !== 'new') {
    jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages: Array(32).fill(MESSAGE) });
  }
  jest.mocked(callToncenterV3).mockResolvedValueOnce({
    messages: scenario === 'new' ? [] : [{ ...MESSAGE, message_content: content }],
  });

  const prepared = await prepareReserveKeyRegistration(accountId, 'token');
  expect(jest.mocked(callToncenterV3).mock.calls.map(([, , data]) => data?.offset))
    .toEqual(scenario === 'new' ? [0] : [0, 32]);
  expect(prepared).toMatchObject({ bodyHash: content.hash, boc: content.body });
  expect(previewReserveKeyRegistration('testnet', WALLET, prepared.boc)).toMatchObject({
    mlHash: prepared.mlHash, slhHash: prepared.slhHash,
  });
  expect(getMnemonic).toHaveBeenCalledTimes(1);
  if (scenario !== 'new') {
    jest.mocked(callToncenterV3).mockResolvedValue({ messages: [] });
    expect(await findReserveKeyPublication(accountId, prepared.bodyHash, true)).toEqual({
      address: prepared.address, bodyHash: prepared.bodyHash, txHash: MESSAGE.out_msg_tx_hash,
    });
    if (scenario === 'unindexed') {
      expect(await prepareReserveKeyRegistration(accountId, 'token')).toMatchObject({ bodyHash: prepared.bodyHash });
    }
  }
}, 15_000);

describe('BIP-39 publications across indexer responses', () => {
  const legacy = {
    ...MESSAGE,
    message_content: messageContent(buildReserveKeyBinding('testnet', WALLET, {
      ml: Buffer.from('10ca18156b16ab075748d5c04c8300adb310a5b45a0eae89e8130f9b6b0f5587'
        + 'e7f0a21b7030d1778acd9005681f33c6917ce5c900d3324a6551fd38557d92fd', 'hex'),
      slh: Buffer.from('1985754105a0edeb39db987d14555c827ba6b5d0a6fc610efb82d4791b55582a'
        + '400bdbb6291f75ac5dae155500593aad688ea7200197212a0157f733d8c8a608', 'hex'),
    })),
  };

  test('distinguishes an unsupported v1 from a transient failure without accepting it as a publication', async () => {
    const record = v1Message();
    jest.mocked(callToncenterV3).mockResolvedValue({ messages: [record] });
    const id = '19-testnet';
    await expect(prepareReserveKeyRegistration(id, 'token')).rejects.toThrow('ReserveKeyUnsupportedVersion');
    await expect(findReserveKeyPublication(id, BODY_HASH, true)).rejects.toThrow('ReserveKeyUnsupportedVersion');
    expect(await findReserveKeyPublication(id, record.message_content.hash)).toBe(false);
  }, 15_000);

  test('a matching v2 on the next page takes precedence over v1', async () => {
    jest.mocked(callToncenterV3)
      .mockResolvedValueOnce({ messages: [v1Message(), ...Array(31).fill({ ...MESSAGE, bounced: true })] })
      .mockResolvedValueOnce({ messages: [legacy] });
    const draft = await prepareReserveKeyRegistration('20-testnet', 'token');
    expect(draft.bodyHash).toBe(legacy.message_content.hash);
    expect(callToncenterV3).toHaveBeenCalledTimes(2);
  }, 15_000);

  test.each([v1Message(OTHER_WALLET), v1Message(WALLET, -239), v1Message(WALLET, -3, 3)])(
    'does not classify an invalid v1 as an unsupported publication (%#)', async (message) => {
      jest.mocked(callToncenterV3).mockResolvedValue({ messages: [message] });
      await expect(findReserveKeyPublication('21-testnet', BODY_HASH, true)).rejects.toThrow('ReserveKeyLookupFailed');
    },
  );

  const unreadable = { ...MESSAGE, message_content: { hash: BODY_HASH, body: 'invalid' } };

  beforeEach(() => {
    jest.mocked(getMnemonic).mockResolvedValue(BIP39_WORDS);
  });

  test.each([
    ['during preparation', '8-testnet'],
    ['after preparation', '9-testnet'],
    ['during the last check', '10-testnet'],
  ])('a retry keeps a legacy record found by the previous attempt %s', async (when, id) => {
    const firstCheck = new Deferred<{ messages: typeof MESSAGE[] }>();
    const retryStarted = new Deferred();
    const retryPage = new Deferred<{ messages: typeof MESSAGE[] }>();
    const finalStarted = new Deferred();
    const finalPage = new Deferred<{ messages: typeof MESSAGE[] }>();
    jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages: [] })
      .mockReturnValueOnce(firstCheck.promise)
      .mockImplementationOnce(() => {
        retryStarted.resolve();
        return retryPage.promise;
      })
      .mockImplementationOnce(() => {
        finalStarted.resolve();
        return finalPage.promise;
      })
      .mockResolvedValue({ messages: [] });

    const draft = await prepareReserveKeyRegistration(id, 'token');
    const first = findReserveKeyPublication(id, draft.bodyHash, true);
    const retry = prepareReserveKeyRegistration(id, 'token');
    await retryStarted.promise;

    async function confirmLegacy() {
      firstCheck.resolve({ messages: [legacy] });
      await expect(first).resolves.toMatchObject({
        bodyHash: legacy.message_content.hash, txHash: legacy.out_msg_tx_hash,
      });
    }

    if (when === 'during preparation') await confirmLegacy();
    retryPage.resolve({ messages: [] });
    const next = await retry;
    if (when === 'during preparation') {
      expect(next.bodyHash).toBe(legacy.message_content.hash);
      const found = await findReserveKeyPublication(id, next.bodyHash, true);
      expect(found).toMatchObject({ txHash: legacy.out_msg_tx_hash });
      return;
    }

    if (when === 'after preparation') await confirmLegacy();
    const final = findReserveKeyPublication(id, next.bodyHash, true);
    if (when === 'during the last check') {
      await finalStarted.promise;
      await confirmLegacy();
    }
    finalPage.resolve({ messages: [] });
    await expect(final).resolves.toMatchObject({
      bodyHash: legacy.message_content.hash, txHash: legacy.out_msg_tx_hash,
    });
  }, 20_000);

  test('marks a failed preparation lookup as a network error without exposing the provider text', async () => {
    jest.mocked(callToncenterV3).mockRejectedValueOnce(new Error('Provider response'));
    await expect(prepareReserveKeyRegistration('11-testnet', 'token')).rejects.toThrow('ReserveKeyLookupFailed');
  }, 15_000);

  test('stops a new transfer if the legacy record only appears at the last check', async () => {
    const id = '4-testnet';
    jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages: [] })
      .mockImplementation((_network, _path, data) => Promise.resolve({
        messages: data?.body_hash && data.body_hash !== legacy.message_content.hash ? [] : [legacy],
      }));

    const draft = await prepareReserveKeyRegistration(id, 'token');
    expect(draft.bodyHash).not.toBe(legacy.message_content.hash);
    expect(await findReserveKeyPublication(id, draft.bodyHash, true)).toEqual({
      address: draft.address, bodyHash: legacy.message_content.hash, txHash: legacy.out_msg_tx_hash,
    });
    expect(await findReserveKeyPublication(id, draft.bodyHash)).toBe(false);
    expect(getMnemonic).toHaveBeenCalledTimes(1);
  }, 15_000);

  test.each([
    ['before the match', '5-testnet', [unreadable, legacy]],
    ['after the match', '6-testnet', [legacy, unreadable]],
    ['on a later page', '7-testnet', [legacy, ...Array(31).fill(MESSAGE)]],
  ] as const)('keeps a verified publication despite an error %s', async (_, id, messages) => {
    jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages }).mockRejectedValue(new Error('Unavailable'));
    const restored = await prepareReserveKeyRegistration(id, 'token');
    expect(restored.bodyHash).toBe(legacy.message_content.hash);
    expect(await findReserveKeyPublication(id, restored.bodyHash, true)).toMatchObject({
      txHash: legacy.out_msg_tx_hash, bodyHash: restored.bodyHash,
    });
    expect(callToncenterV3).toHaveBeenCalledTimes(1);
  }, 15_000);

  test.each([
    ['12-testnet', legacy, true],
    ['13-testnet', MESSAGE, false],
  ] as const)('shares only a background confirmation derived from this phrase with the last check (%s)', async (
    id, record, matches,
  ) => {
    const started = new Deferred();
    const background = new Deferred<{ messages: typeof MESSAGE[] }>();
    const checking = new Deferred();
    const finalPage = new Deferred<{ messages: typeof MESSAGE[] }>();
    jest.mocked(callToncenterV3).mockImplementationOnce(() => {
      started.resolve();
      return background.promise;
    }).mockResolvedValueOnce({ messages: [] }).mockImplementationOnce(() => {
      checking.resolve();
      return finalPage.promise;
    });

    const exact = findReserveKeyPublication(id, record.message_content.hash);
    await started.promise;
    const draft = await prepareReserveKeyRegistration(id, 'token');
    expect(draft.bodyHash).not.toBe(record.message_content.hash);
    const final = findReserveKeyPublication(id, draft.bodyHash, true);
    await checking.promise;
    background.resolve({ messages: [record] });
    const publication = await exact;
    expect(publication).toEqual({
      address: draft.address, bodyHash: record.message_content.hash, txHash: record.out_msg_tx_hash,
    });
    finalPage.resolve({ messages: [] });

    expect(await final).toEqual(matches ? publication : false);
    expect(getMnemonic).toHaveBeenCalledTimes(1);
  }, 15_000);

  test.each([
    ['17-testnet', legacy, true],
    ['18-testnet', MESSAGE, false],
  ] as const)('checks a background confirmation during mnemonic lookup (%s)', async (id, record, matches) => {
    const reading = new Deferred();
    const words = new Deferred<string[]>();
    jest.mocked(getMnemonic).mockImplementationOnce(() => {
      reading.resolve();
      return words.promise;
    });
    jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages: [record] }).mockResolvedValue({ messages: [] });
    const pending = prepareReserveKeyRegistration(id, 'token');
    await reading.promise;
    const exact = await findReserveKeyPublication(id, record.message_content.hash);
    expect(exact).toMatchObject({ txHash: record.out_msg_tx_hash });
    words.resolve(BIP39_WORDS);

    const draft = await pending;
    expect(draft.bodyHash === record.message_content.hash).toBe(matches);
    expect(await findReserveKeyPublication(id, draft.bodyHash, true)).toEqual(matches ? exact : false);
  }, 15_000);

  test.each([
    { messages: '' },
    { messages: [{ ...MESSAGE, out_msg_tx_hash: undefined }] },
    { messages: [{ ...MESSAGE, bounced: JSON.parse('null') }] },
    { messages: [{ ...MESSAGE, bounced: undefined }] },
    { messages: [{ ...MESSAGE, bounced: 'false' }] },
    { messages: [{ ...MESSAGE, out_msg_tx_hash: 0 }] },
    { messages: [{ ...MESSAGE, out_msg_tx_hash: '' }] },
  ])('a malformed response cannot authorize a transfer or expire an outstanding one (%#)', async (response) => {
    jest.mocked(callToncenterV3).mockResolvedValue(response);
    await expect(findReserveKeyPublication('14-testnet', BODY_HASH, true)).rejects.toThrow('ReserveKeyLookupFailed');
    await expect(findReserveKeyPublication('14-testnet', BODY_HASH)).rejects.toThrow();
  });

  test.each([
    ['15-testnet', { out_msg_tx_hash: {} }],
    ['16-testnet', { out_msg_tx_hash: '   ' }],
    ['22-testnet', { out_msg_tx_hash: 'x' }],
    ['23-testnet', { out_msg_tx_hash: Buffer.alloc(31).toString('base64') }],
    ['24-testnet', { out_msg_tx_hash: Buffer.alloc(33).toString('base64') }],
    ['25-testnet', { out_msg_tx_hash: `${MESSAGE.out_msg_tx_hash}!` }],
    ['26-testnet', { bounced: JSON.parse('null') }],
    ['27-testnet', { bounced: undefined }],
  ] as const)('does not cache invalid transaction metadata across attempts (%s)', async (id, invalid) => {
    jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages: [{ ...legacy, ...invalid }] })
      .mockResolvedValueOnce({ messages: [legacy] });
    await expect(prepareReserveKeyRegistration(id, 'token')).rejects.toThrow('ReserveKeyLookupFailed');
    const restored = await prepareReserveKeyRegistration(id, 'token');
    expect(await findReserveKeyPublication(id, restored.bodyHash, true)).toMatchObject({
      bodyHash: legacy.message_content.hash, txHash: legacy.out_msg_tx_hash,
    });
  }, 15_000);

  test('only a complete empty lookup permits sending, and background confirmation stays exact', async () => {
    jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages: [] })
      .mockResolvedValueOnce({ messages: [unreadable] })
      .mockResolvedValueOnce({ messages: [legacy] });
    expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH, true)).toBe(false);
    await expect(findReserveKeyPublication(ACCOUNT_ID, BODY_HASH, true)).rejects.toThrow();
    expect(await findReserveKeyPublication(ACCOUNT_ID, BODY_HASH)).toBe(false);
    expect(jest.mocked(callToncenterV3).mock.calls.map(([, , data]) => data?.body_hash))
      .toEqual([undefined, undefined, BODY_HASH]);
  });
});

test('stops on an unreadable self-message after using the preparation grant', async () => {
  jest.mocked(callToncenterV3).mockResolvedValueOnce({
    messages: [{ ...MESSAGE, message_content: { hash: BODY_HASH, body: 'invalid' } }],
  });
  jest.mocked(getMnemonic).mockResolvedValue(BIP39_WORDS);
  await expect(prepareReserveKeyRegistration(ACCOUNT_ID, 'token')).rejects.toThrow();
  expect(getMnemonic).toHaveBeenCalledTimes(1);
});

test('rejects a BIP-39 publication that matches neither derivation', async () => {
  jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages: [MESSAGE] });
  jest.mocked(getMnemonic).mockResolvedValue(BIP39_WORDS);
  await expect(prepareReserveKeyRegistration(ACCOUNT_ID, 'token')).rejects.toThrow('ReserveKeyMismatch');
  jest.mocked(callToncenterV3).mockResolvedValueOnce({ messages: [MESSAGE] });
  await expect(findReserveKeyPublication(ACCOUNT_ID, 'other-hash', true)).rejects.toThrow('ReserveKeyMismatch');
}, 15_000);

test('bounds the BIP-39 publication lookup and consumes the preparation grant', async () => {
  jest.useFakeTimers();
  try {
    const lookup = new Deferred();
    jest.mocked(callToncenterV3).mockImplementationOnce(() => {
      lookup.resolve();
      return new Promise(() => undefined);
    });
    jest.mocked(getMnemonic).mockResolvedValue(BIP39_WORDS);
    const outcome = expect(prepareReserveKeyRegistration(ACCOUNT_ID, 'token')).rejects.toThrow();
    await lookup.promise;
    await jest.advanceTimersByTimeAsync(10_000);
    await outcome;
    expect(getMnemonic).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('finds a native TON publication by its exact hash without reading any secret', async () => {
  mockAccount('ton');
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
    { source: undefined }, { source: OTHER_WALLET }, { destination: OTHER_WALLET },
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

describe('invitations for v1 records', () => {
  test('only suppresses the invitation for BIP-39 and does not read a secret', async () => {
    const record = v1Message();
    jest.mocked(callToncenterV3).mockResolvedValue({ messages: [record] });
    expect(await findReserveKeyPublication(ACCOUNT_ID, record.message_content.hash)).toBe(false);
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
    mockAccount('ton');
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(false);
    expect(getMnemonic).not.toHaveBeenCalled();
  });

  test.each([
    { ...v1Message(), bounced: true },
    { ...v1Message(), out_msg_tx_hash: '' },
    { ...v1Message(), message_content: { ...v1Message().message_content, hash: BODY_HASH } },
    v1Message(OTHER_WALLET), v1Message(WALLET, -239), v1Message(WALLET, -3, 3),
  ])('keeps the invitation for an invalid or unconfirmed v1 (%#)', async (record) => {
    jest.mocked(callToncenterV3).mockResolvedValue({ messages: [record] });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(false);
  });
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

  function mockKeyAccount(type = 'ton') {
    const account = {
      type,
      byChain: { ton: { version: 'W5', index: 0, address: W5, publicKey: PUBLIC_KEY } },
    } as Awaited<ReturnType<typeof fetchStoredChainAccount>>;
    jest.mocked(accounts.fetchStoredChainAccount).mockResolvedValue(account);
    jest.mocked(accounts.fetchStoredAccount).mockResolvedValue(account);
  }

  function mockDeployed(
    addresses: string[], withHistoryOnly: string[] = [], flags: Record<string, boolean> = {},
  ) {
    jest.mocked(getWalletInfos).mockImplementation((_network, requested) => Promise.resolve(Object.fromEntries(
      requested.map((address) => [address, {
        address,
        balance: 0n,
        isInitialized: addresses.includes(address),
        hasPublishedReserveKeys: flags[address],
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
          bounced: false,
          out_msg_tx_hash: MESSAGE.out_msg_tx_hash,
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

  test('a v1 on a sibling wallet suppresses only the BIP-39 invitation', async () => {
    mockRecords({ [SIBLINGS.v4R2]: buildV1Record(SIBLINGS.v4R2) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(false);
    mockKeyAccount('bip39');
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
    expect(getMnemonic).not.toHaveBeenCalled();
  });

  test('tells that the account has a record published by a deployed wallet of its key', async () => {
    mockRecords({ [SIBLINGS.v4R2]: buildReserveKeyBinding('testnet', SIBLINGS.v4R2, HASHES) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
    expect(getWalletInfos).toHaveBeenCalledWith('testnet', [W5, ...Object.values(SIBLINGS)], expect.any(AbortSignal));
    expect(getQueriedSenders()).toEqual([raw(W5), raw(SIBLINGS.v4R2)]);
  });

  test.each([W5, SIBLINGS.v4R2, SIBLINGS.W5OfMainnetSubwallet])(
    'reads publication flags in one batch when the publishing address is %s', async (sender) => {
      const addresses = [W5, ...Object.values(SIBLINGS)];
      mockDeployed(addresses, [], Object.fromEntries(addresses.map((address) => [address, address === sender])));
      mockRecords({});
      expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
      expect(getWalletInfos).toHaveBeenCalledTimes(1);
      expect(getWalletInfos).toHaveBeenCalledWith('testnet', addresses, expect.any(AbortSignal));
      expect(getQueriedSenders()).toEqual([]);
      expect(getMnemonic).not.toHaveBeenCalled();
    },
  );

  test.each([W5, SIBLINGS.v4R2, SIBLINGS.v3R2])(
    'finds an earlier publication by %s even when every flag is false', async (sender) => {
      mockDeployed([W5, SIBLINGS.v4R2], [SIBLINGS.v3R2], {
        [W5]: false, [SIBLINGS.v4R2]: false, [SIBLINGS.v3R2]: false,
      });
      mockRecords({ [sender]: buildReserveKeyBinding('testnet', sender, HASHES) });
      expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
      expect(getMnemonic).not.toHaveBeenCalled();
    },
  );

  test('does not decide to show the banner if a negative flag cannot be verified', async () => {
    mockDeployed([W5], [], { [W5]: false });
    mockRecords({}, raw(W5));
    await expect(hasReserveKeyRecord(ACCOUNT_ID)).rejects.toThrow();
  });

  test('checks both negative and missing flags when no flag is true', async () => {
    mockDeployed([W5, SIBLINGS.v4R2], [], { [W5]: false });
    mockRecords({ [SIBLINGS.v4R2]: buildReserveKeyBinding('testnet', SIBLINGS.v4R2, HASHES) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
    expect(getQueriedSenders()).toEqual([raw(W5), raw(SIBLINGS.v4R2)]);
  });

  test('falls back to messages when the wallet states endpoint is missing', async () => {
    jest.mocked(getWalletInfos).mockRejectedValueOnce(new ApiServerError('Not found', 404));
    mockRecords({ [SIBLINGS.v4R2]: buildReserveKeyBinding('testnet', SIBLINGS.v4R2, HASHES) });
    expect(await hasReserveKeyRecord(ACCOUNT_ID)).toBe(true);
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
              source, destination: source, bounced: false,
              out_msg_tx_hash: MESSAGE.out_msg_tx_hash, message_content: messageContent(body),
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
