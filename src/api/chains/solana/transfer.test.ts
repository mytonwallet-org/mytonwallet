import type { Blockhash } from '@solana/kit';
import {
  getAddressDecoder,
  getBase58Encoder,
  getCompiledTransactionMessageDecoder,
  getTransactionDecoder,
} from '@solana/kit';
import nacl from 'tweetnacl';

import { getSolanaClient } from './util/client';
import { fetchStoredChainAccount } from '../../common/accounts';
import { fetchPrivateKeyString } from './auth';
import { ATA_RENT_LAMPORTS, SOLANA_PROGRAM_IDS } from './constants';
import { submitGasfullTransfer } from './transfer';
import { getWalletBalance } from './wallet';

jest.mock('./util/client', () => ({ getSolanaClient: jest.fn() }));
jest.mock('../../common/accounts', () => ({ fetchStoredChainAccount: jest.fn(), fetchStoredWallet: jest.fn() }));
jest.mock('./auth', () => ({ ...jest.requireActual('./auth'), fetchPrivateKeyString: jest.fn() }));
jest.mock('./wallet', () => ({ getWalletBalance: jest.fn(), getTokenBalance: jest.fn() }));
jest.mock('../../../util/logs', () => ({ logDebugError: jest.fn() }));

const ACCOUNT_ID = '0-mainnet';
const SEED = new Uint8Array(32).fill(7);
const PRIVATE_KEY = Buffer.from(SEED).toString('hex');
const WALLET = getAddressDecoder().decode(nacl.sign.keyPair.fromSeed(SEED).publicKey);
const RECIPIENT = getAddressDecoder().decode(new Uint8Array(32).fill(2));
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const SIGNATURE_FEE = 5_000n;
const ATA_PROGRAM = SOLANA_PROGRAM_IDS.ata[0];
const TOKEN_PROGRAM = SOLANA_PROGRAM_IDS.token[0];

const sendTransaction = jest.fn((_transaction: string) => ({ send: () => Promise.resolve('signature') }));

// Solana derives token account addresses with Web Crypto, which it allows only in a secure context
Object.defineProperty(window, 'isSecureContext', { value: true });

beforeEach(() => {
  jest.clearAllMocks();
  (getSolanaClient as jest.Mock).mockReturnValue({
    getLatestBlockhash: () => ({
      send: () => Promise.resolve({
        value: { blockhash: RECIPIENT as string as Blockhash, lastValidBlockHeight: 1n },
      }),
    }),
    sendTransaction,
  });
  (fetchStoredChainAccount as jest.Mock).mockResolvedValue({
    type: 'mnemonic',
    byChain: { solana: { address: WALLET } },
  });
  (fetchPrivateKeyString as jest.Mock).mockResolvedValue(PRIVATE_KEY);
  (getWalletBalance as jest.Mock).mockResolvedValue(1_000_000_000n);
});

describe('submitGasfullTransfer', () => {
  it('should leave out creating the recipient\'s token account when `maxFee` does not cover its rent', async () => {
    await sendUsdc(SIGNATURE_FEE * 125n / 100n);

    expect(getSentPrograms()).toEqual([TOKEN_PROGRAM]);
  });

  it.each([
    ['covers its rent', (SIGNATURE_FEE + ATA_RENT_LAMPORTS) * 125n / 100n],
    ['is not given', undefined],
  ])('should create the recipient\'s missing token account when `maxFee` %s', async (_case, maxFee) => {
    await sendUsdc(maxFee);

    expect(getSentPrograms()).toEqual([ATA_PROGRAM, TOKEN_PROGRAM]);
  });
});

async function sendUsdc(maxFee: bigint | undefined) {
  const result = await submitGasfullTransfer({
    accountId: ACCOUNT_ID,
    enclaveToken: 'token',
    toAddress: RECIPIENT,
    amount: 1_000_000n,
    tokenAddress: USDC,
    fee: maxFee,
    maxFee,
  });

  expect(result).toEqual({ txId: 'signature', msgHashForCexSwap: 'signature' });
}

function getSentPrograms() {
  const { messageBytes } = getTransactionDecoder().decode(getBase58Encoder().encode(sendTransaction.mock.calls[0][0]));
  const { instructions, staticAccounts } = getCompiledTransactionMessageDecoder().decode(messageBytes);

  return instructions.map(({ programAddressIndex }) => staticAccounts[programAddressIndex]);
}
