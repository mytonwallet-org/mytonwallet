import { secp256k1 } from '@noble/curves/secp256k1';
import { Transaction } from '@scure/btc-signer';

import type { UTXOChain } from '../../types';
import type { UtxoAddressType } from './constants';
import type { UtxoListItem } from './types';
import { ApiTransactionDraftError, ApiTransactionError } from '../../types';

import { fetchJson } from '../../../util/fetch';
import { fetchStoredChainAccount, fetchStoredWallet } from '../../common/accounts';
import { hexToBytes } from '../../common/utils';
import { fetchPrivateKeyString } from './auth';
import { createUtxoPayment } from './payment';
import { checkTransactionDraft, submitGasfullTransfer } from './transfer';

jest.mock('../../../util/fetch', () => ({ fetchJson: jest.fn() }));
jest.mock('../../common/accounts', () => ({ fetchStoredChainAccount: jest.fn(), fetchStoredWallet: jest.fn() }));
jest.mock('./auth', () => ({
  fetchPrivateKeyString: jest.fn(),
  getSignerFromPrivateKey: (_network: string, privateKeyHex: string) => Uint8Array.from(
    Buffer.from(privateKeyHex, 'hex'),
  ),
}));
jest.mock('../../../util/logs', () => ({ logDebugError: jest.fn(), logDebug: jest.fn() }));

const ACCOUNT_ID = '0-mainnet';
const OWNER_PRIVATE_KEY_HEX = '0000000000000000000000000000000000000000000000000000000000000001';
const RECIPIENT_PRIVATE_KEY = hexToBytes('0000000000000000000000000000000000000000000000000000000000000002');
// The mocked node quotes 0.0001 coins per kB
const FEE_RATE_PER_VBYTE = 10n;

function buildTxid(seed: number) {
  return Array.from({ length: 32 }, (_, i) => ((seed + i * 7) % 256).toString(16).padStart(2, '0')).join('');
}

const OWN_UTXO = { txid: buildTxid(1), vout: 1, value: '1000000', confirmations: 6 };
// At 10 sat/vB a P2WPKH input costs 680 sat to spend, more than each of these outputs holds
const DUST_UTXOS = [2, 3, 4, 5, 6].map((seed) => ({ txid: buildTxid(seed), vout: 0, value: '600', confirmations: 6 }));
const BALANCE = 1_003_000n;

function mockWalletAndRpc(
  utxos: UtxoListItem[],
  chain: UTXOChain = 'bitcoin',
  addressType: UtxoAddressType = 'segwit',
  coinsPerKb = '0.0001',
) {
  const ownerPrivateKey = hexToBytes(OWNER_PRIVATE_KEY_HEX);
  const owner = createUtxoPayment(
    chain, 'mainnet', secp256k1.getPublicKey(ownerPrivateKey, true), ownerPrivateKey, addressType,
  );
  const recipient = createUtxoPayment(
    chain, 'mainnet', secp256k1.getPublicKey(RECIPIENT_PRIVATE_KEY, true), RECIPIENT_PRIVATE_KEY, addressType,
  );
  const wallet = {
    address: owner.address,
    publicKey: owner.publicKey,
    index: 0,
    derivation: { path: 'unused', index: 0, label: addressType },
  };
  jest.mocked(fetchStoredWallet).mockResolvedValue(wallet as never);
  jest.mocked(fetchStoredChainAccount).mockResolvedValue({ type: 'bip39', byChain: { [chain]: wallet } } as never);
  jest.mocked(fetchPrivateKeyString).mockResolvedValue(OWNER_PRIVATE_KEY_HEX);

  const broadcasts: string[] = [];
  jest.mocked(fetchJson).mockImplementation((url, _data, init) => {
    const path = String(url);
    if (path.includes('/api/v2/utxo/')) return Promise.resolve(utxos as never);
    if (path.includes('/api/v2/estimatefee/')) return Promise.resolve({ result: coinsPerKb });
    if (path.includes('/api/v2/status')) {
      return Promise.resolve({
        blockbook: { bestHeight: 3_000_000 },
        backend: { consensus: { chaintip: 'c8e71055' } },
      });
    }
    if (path.includes('/api/v2/sendtx/')) {
      broadcasts.push(init?.body as string);
      return Promise.resolve({ result: 'broadcast-txid' });
    }
    return Promise.reject(new Error(`Unexpected RPC call: ${path}`));
  });

  return { recipient, broadcasts };
}

async function draftFee(toAddress: string, amount: bigint, chain: UTXOChain = 'bitcoin') {
  const draft = await checkTransactionDraft(chain, { accountId: ACCOUNT_ID, toAddress, amount });

  return { error: draft.error, fee: draft.explainedFee?.fullFee?.nativeSum };
}

function send(toAddress: string, amount: bigint, fee: bigint | undefined, chain: UTXOChain = 'bitcoin') {
  return submitGasfullTransfer(chain, {
    accountId: ACCOUNT_ID,
    enclaveToken: 'token',
    toAddress,
    amount,
    fee,
    noFeeCheck: true,
  });
}

function readZcashTransparentBundle(rawHex: string) {
  const bytes = hexToBytes(rawHex);
  // Header, version group, branch id, lock time and expiry height take five 32-bit words
  let offset = 20;

  function readCount() {
    return bytes[offset++];
  }

  const inputCount = readCount();

  for (let i = 0; i < inputCount; i++) {
    offset += 36;
    const scriptLength = readCount();
    offset += scriptLength + 4;
  }

  const outputs: bigint[] = [];
  const outputCount = readCount();

  for (let i = 0; i < outputCount; i++) {
    outputs.push(Buffer.from(bytes.slice(offset, offset + 8)).readBigUInt64LE());
    offset += 8;
    const scriptLength = readCount();
    offset += scriptLength;
  }

  return { inputCount, outputs };
}

describe('UTXO full balance transfer', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('spends every input, dust included, and charges for all of them in the shown fee', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);

    // The Max button of the native apps puts the whole balance into the amount field
    const { error, fee } = await draftFee(recipient.address, BALANCE);
    const result = await send(recipient.address, BALANCE, fee);

    expect(error).toBeUndefined();
    expect(result).toEqual({ txId: 'broadcast-txid' });

    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));

    expect(tx.inputsLength).toBe(1 + DUST_UTXOS.length);
    expect(tx.outputsLength).toBe(1);
    expect(tx.getOutputAddress(0)).toBe(recipient.address);
    expect(tx.getOutput(0).amount).toBe(BALANCE - fee!);
    expect(fee).toBeGreaterThanOrEqual(FEE_RATE_PER_VBYTE * BigInt(tx.vsize));
  });

  it('sends exactly the amount the form derives as the balance minus the shown fee', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);

    const { fee: maxFee } = await draftFee(recipient.address, BALANCE);
    const maxAmount = BALANCE - maxFee!;
    const { error, fee } = await draftFee(recipient.address, maxAmount);
    const result = await send(recipient.address, maxAmount, fee);

    expect(error).toBeUndefined();
    expect(fee).toBe(maxFee);
    expect(result).toEqual({ txId: 'broadcast-txid' });

    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));

    expect(tx.inputsLength).toBe(1 + DUST_UTXOS.length);
    expect(tx.getOutput(0).amount).toBe(maxAmount);
  });

  it('sends the confirmed maximum and fee when the rate rises before the send', async () => {
    const { recipient } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);

    const { fee: maxFee } = await draftFee(recipient.address, BALANCE);
    const maxAmount = BALANCE - maxFee!;
    const { fee } = await draftFee(recipient.address, maxAmount);
    const { broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS], 'bitcoin', 'segwit', '0.00011');
    const result = await send(recipient.address, maxAmount, fee);

    expect(result).toEqual({ txId: 'broadcast-txid' });

    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));

    expect(tx.inputsLength).toBe(1 + DUST_UTXOS.length);
    expect(tx.outputsLength).toBe(1);
    expect(tx.getOutput(0).amount).toBe(maxAmount);
  });

  it('sends exactly an amount above the sweep maximum that one input can pay', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);

    const { fee: maxFee } = await draftFee(recipient.address, BALANCE);
    const amount = BALANCE - maxFee! + 200n;
    const { error, fee } = await draftFee(recipient.address, amount);
    const result = await send(recipient.address, amount, fee);

    expect(error).toBeUndefined();
    expect(fee).toBeLessThan(maxFee!);
    expect(result).toEqual({ txId: 'broadcast-txid' });

    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));

    expect(tx.inputsLength).toBe(1);
    expect(tx.getOutput(0).amount).toBe(amount);
  });

  it('refuses an amount the inputs cannot pay even with the fee the draft returns', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);

    const { error, fee } = await draftFee(recipient.address, 999_500n);
    const result = await send(recipient.address, 999_500n, fee);

    expect(error).toBe(ApiTransactionDraftError.InsufficientBalance);
    expect(result).toEqual({ error: ApiTransactionError.InsufficientBalance });
    expect(broadcasts).toHaveLength(0);
  });

  it('pays a fixed amount equal to the maximum with one input when its fee does not cover the balance', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);

    const { fee: maxFee } = await draftFee(recipient.address, BALANCE);
    const amount = BALANCE - maxFee!;
    const result = await send(recipient.address, amount, 1_500n);

    expect(result).toEqual({ txId: 'broadcast-txid' });

    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));

    expect(tx.inputsLength).toBe(1);
    expect(tx.getOutput(0).amount).toBe(amount);
  });

  it('sends the whole of a balance too small to make change of', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([{ ...OWN_UTXO, value: '540' }], 'bitcoin', 'segwit', '0.00001');

    const { error, fee } = await draftFee(recipient.address, 540n);
    const result = await send(recipient.address, 540n, fee);

    expect(error).toBeUndefined();
    expect(result).toEqual({ txId: 'broadcast-txid' });
    expect(Transaction.fromRaw(hexToBytes(broadcasts[0])).getOutput(0).amount).toBe(540n - fee!);
  });

  it('leaves dust untouched in a transfer of less than the balance', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);

    const { error, fee } = await draftFee(recipient.address, 500_000n);
    const result = await send(recipient.address, 500_000n, fee);

    expect(error).toBeUndefined();
    expect(result).toEqual({ txId: 'broadcast-txid' });

    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));
    const outputAmounts = Array.from({ length: tx.outputsLength }, (_, i) => tx.getOutput(i).amount);

    expect(tx.inputsLength).toBe(1);
    expect(outputAmounts).toEqual(expect.arrayContaining([500_000n, 1_000_000n - 500_000n - fee!]));
  });

  it('refuses before signing a transfer whose fee at the current rate is above maxFee', async () => {
    const { recipient } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);
    const { fee } = await draftFee(recipient.address, 500_000n);
    const maxFee = fee! * 125n / 100n;
    const { broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS], 'bitcoin', 'segwit', '0.00013');

    const result = await submitGasfullTransfer('bitcoin', {
      accountId: ACCOUNT_ID, enclaveToken: 'token', toAddress: recipient.address, amount: 500_000n, fee, maxFee,
    });

    expect(result).toEqual({ error: ApiTransactionError.FeeTooHigh });
    expect(broadcasts).toHaveLength(0);
  });

  it('sends a transfer whose fee at the current rate stays within maxFee', async () => {
    const { recipient } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS]);
    const { fee } = await draftFee(recipient.address, 500_000n);
    const maxFee = fee! * 125n / 100n;
    const { broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS], 'bitcoin', 'segwit', '0.00012');

    const result = await submitGasfullTransfer('bitcoin', {
      accountId: ACCOUNT_ID, enclaveToken: 'token', toAddress: recipient.address, amount: 500_000n, fee, maxFee,
    });

    expect(result).toEqual({ txId: 'broadcast-txid' });
    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));
    const outputs = Array.from({ length: tx.outputsLength }, (_, i) => tx.getOutput(i).amount!);
    expect(1_000_000n - outputs.reduce((sum, amount) => sum + amount, 0n)).toBeLessThanOrEqual(maxFee);
  });

  it('reports insufficient balance when spending every input costs more than the balance', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc(DUST_UTXOS);

    const { error, fee } = await draftFee(recipient.address, 3_000n);
    const result = await send(recipient.address, 3_000n, fee);

    expect(error).toBe(ApiTransactionDraftError.InsufficientBalance);
    expect(result).toEqual({ error: ApiTransactionError.InsufficientBalance });
    expect(broadcasts).toHaveLength(0);
  });

  it('sends the maximum when the wallet holds no dust', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO]);

    const { error, fee } = await draftFee(recipient.address, 1_000_000n);
    const result = await send(recipient.address, 1_000_000n, fee);

    expect(error).toBeUndefined();
    expect(result).toEqual({ txId: 'broadcast-txid' });

    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));

    expect(tx.inputsLength).toBe(1);
    expect(tx.getOutput(0).amount).toBe(1_000_000n - fee!);
  });

  it('charges the fee the draft shows for a Zcash transfer that one input pays', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS], 'zcash', 'legacy');

    const { error, fee } = await draftFee(recipient.address, 980_000n, 'zcash');
    const result = await send(recipient.address, 980_000n, fee, 'zcash');
    const { inputCount, outputs } = readZcashTransparentBundle(broadcasts[0]);

    expect(error).toBeUndefined();
    expect(result).toEqual({ txId: 'broadcast-txid' });
    expect(inputCount).toBe(1);
    expect(outputs).toContain(980_000n);
    expect(1_000_000n - outputs.reduce((total, output) => total + output, 0n)).toBe(fee);
  });

  it('refuses in the draft a Zcash amount that the ZIP-317 fee leaves unpayable', async () => {
    const { recipient } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS], 'zcash', 'legacy');

    const { error } = await draftFee(recipient.address, 993_000n, 'zcash');

    expect(error).toBe(ApiTransactionDraftError.InsufficientBalance);
  });

  it('sends exactly a Zcash amount whose quoted fee cannot pay the ZIP-317 fee of every input', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS], 'zcash', 'legacy');

    const result = await send(recipient.address, BALANCE - 20_000n, 20_000n, 'zcash');
    const { inputCount, outputs } = readZcashTransparentBundle(broadcasts[0]);

    expect(result).toEqual({ txId: 'broadcast-txid' });
    expect(inputCount).toBe(1);
    expect(outputs).toContain(BALANCE - 20_000n);
  });

  it('shows the fee a transfer pays when it leaves dust change to the network', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO]);

    const { error, fee } = await draftFee(recipient.address, 998_500n);
    const result = await send(recipient.address, 998_500n, fee);

    expect(error).toBeUndefined();
    expect(result).toEqual({ txId: 'broadcast-txid' });

    const tx = Transaction.fromRaw(hexToBytes(broadcasts[0]));

    expect(tx.outputsLength).toBe(1);
    expect(tx.getOutput(0).amount).toBe(998_500n);
    expect(fee).toBe(1_000_000n - 998_500n);
  });

  it('refuses a Zcash transfer whose last selection still pays less than the ZIP-317 fee', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, DUST_UTXOS[0]], 'zcash', 'legacy');

    const result = await send(recipient.address, 990_001n, undefined, 'zcash');

    expect(result).toEqual({ error: ApiTransactionError.InsufficientBalance });
    expect(broadcasts).toHaveLength(0);
  });

  it('sends a Zcash amount whose transaction leaves no change', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO], 'zcash', 'legacy');

    const result = await send(recipient.address, 990_000n, undefined, 'zcash');

    expect(result).toEqual({ txId: 'broadcast-txid' });
    expect(readZcashTransparentBundle(broadcasts[0])).toEqual({ inputCount: 1, outputs: [990_000n] });
  });

  it('charges at least the ZIP-317 fee for a Zcash maximum transfer', async () => {
    const { recipient, broadcasts } = mockWalletAndRpc([OWN_UTXO, ...DUST_UTXOS], 'zcash', 'legacy');

    const { error, fee } = await draftFee(recipient.address, BALANCE, 'zcash');
    const result = await send(recipient.address, BALANCE, fee, 'zcash');

    // ZIP-317 charges 5000 zatoshi for each of the six transparent inputs
    expect(error).toBeUndefined();
    expect(fee).toBe(30_000n);
    expect(result).toEqual({ txId: 'broadcast-txid' });
    expect(readZcashTransparentBundle(broadcasts[0])).toEqual({
      inputCount: 1 + DUST_UTXOS.length,
      outputs: [BALANCE - 30_000n],
    });
  });
});
