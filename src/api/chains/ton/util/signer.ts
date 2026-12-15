import type { MessageRelaxed, StateInit } from '@ton/core';
import { beginCell, type Cell, contractAddress, internal, SendMode, storeMessageRelaxed } from '@ton/core';
import { sign } from '@ton/crypto';
import type { SignDataPayload } from '@tonconnect/protocol';
import { WalletContractV5R1 } from '@ton/ton/dist/wallets/WalletContractV5R1';

import type { TonConnectProof } from '../../../dappProtocols/adapters';
import type {
  ApiAccountWithChain,
  ApiAnyDisplayError,
  ApiNetwork,
  ApiTonWallet,
} from '../../../types';
import type { PreparedTransactionToSign } from '../types';
import { ApiCommonError, ApiTransactionError } from '../../../types';

import { MFA_INSTALL_FEE } from '../../../../config';
import { parseAccountId } from '../../../../util/account';
import { randomBytes } from '../../../../util/random';
import {
  getBodyFromRequest, OpCode, prepareBodyWithoutSignature, prepareSeedAuthBody,
} from '../contracts/MfaExtension';
import { hexToBytes } from '../../../common/utils';
import { signDataWithPrivateKey, signTonProofWithPrivateKey } from '../../../dappProtocols/adapters/tonConnect/signing';
import { fetchPrivateKey } from '../auth';
import { hasForeignReserveKeyBinding } from '../reserveKeyBinding';
import { getIsTestnetSubwalletId, getTelegramWalletInfo, getTonWallet } from '../wallet';
import * as encryption from './encryption';

type ErrorResult = { error: ApiAnyDisplayError };

export type SignedMfaRequest = { transaction: Cell; payload: Cell; signature: Buffer; mfaRefillAmount?: bigint };
export type SignedMfaRemoveRequest = { payload: Cell; signature: Buffer };
export type MfaSeedAuthOpCode = OpCode.RECOVERY | OpCode.CANCEL_RECOVERY;

/**
 * Wallet V5R1 stores basic actions through `storeOutListExtendedV5R1`, which reverses the array before writing it to
 * `storeOutList`. Reverse once here so callers can keep the natural execution order (user action first, MFA extension
 * refill second). The refill marker validator relies on that refill action being the final executed action.
 */
export function createMfaWalletActions(messages: MessageRelaxed[], sendMode: SendMode) {
  return [...messages].reverse().map((message) => ({
    type: 'sendMsg' as const,
    outMsg: message,
    mode: sendMode,
  }));
}

/** Builds the extension's forwarded W5 request without producing an MFA signature. */
export function createMfaForwardMessage(
  transaction: PreparedTransactionToSign,
  wallet: WalletContractV5R1,
  value: bigint,
  mfaExtensionSeqno = transaction.seqno,
) {
  const message = internal({
    to: wallet.address,
    value,
    body: wallet.createRequest({
      authType: 'extension',
      seqno: transaction.seqno,
      actions: createMfaWalletActions(transaction.messages, transaction.sendMode),
    }),
  });

  return { message, payload: getBodyFromRequest(mfaExtensionSeqno, message) };
}

/**
 * Signs, encrypts and decrypts TON stuff.
 *
 * For all the methods: error is _returned_ only for expected errors, i.e. caused not by mistakes in the app code.
 */
export interface Signer {
  /** Whether the signer produces invalid signatures and encryption, for example for emulation */
  readonly isMock: boolean;
  /** The public key corresponding to the key this signer uses for signatures. */
  getSigningPublicKey(): MaybePromise<Uint8Array | ErrorResult>;
  signTonProof(proof: TonConnectProof): MaybePromise<Buffer | ErrorResult>;
  /** The output Cell order matches the input transactions order exactly. */
  signTransactions(
    transactions: PreparedTransactionToSign[],
    isTonConnect?: boolean,
  ): MaybePromise<Cell[] | ErrorResult>;
  /** Sign input transactions for MFA Extension */
  signMfaTransactions(
    transactions: PreparedTransactionToSign[],
    mfaExtensionSeqno: number,
    fees: bigint[],
  ): MaybePromise<SignedMfaRequest[] | ErrorResult>;
  signInstallMfaRequest(init: StateInit, seqno: number): MaybePromise<Cell | ErrorResult>;
  signRemoveMfaRequest(mfaExtensionSeqno: number): MaybePromise<SignedMfaRemoveRequest | ErrorResult>;
  /**
   * Signs a seed-only MFA request (recovery and its cancellation). Unlike the other MFA requests, these carry no
   * Telegram signature, which is what makes them available when the Telegram account is lost.
   */
  signMfaSeedAuthRequest(
    opCode: MfaSeedAuthOpCode,
    mfaExtensionSeqno: number,
    validUntil: number,
  ): MaybePromise<Cell | ErrorResult>;
  /**
   * See https://docs.tonconsole.com/academy/sign-data#how-the-signature-is-built for more details.
   *
   * @params timestamp The current time in Unix seconds
   */
  signData(
    timestamp: number,
    domain: string,
    payload: SignDataPayload,
  ): MaybePromise<Buffer | ErrorResult>;
  /** @ignore This is not signing, but it's a part of this interface to eliminate excess private key fetching. */
  encryptComment(comment: string, recipientPublicKey: Uint8Array): MaybePromise<Buffer | ErrorResult>;
  decryptComment(encrypted: Uint8Array, senderAddress: string): MaybePromise<string | ErrorResult>;
}

/** Building a signer performs no I/O and reads no secret; both happen on the first signature. */
export function getSigner(
  accountId: string,
  account: ApiAccountWithChain<'ton'>,
  /** Required for mnemonic accounts when the mock signing is off */
  enclaveToken?: string,
  /** Set `true` if you only need to emulate the transaction */
  isMockSigning?: boolean,
  /** Used for specific transactions on vesting.ton.org */
  ledgerSubwalletId?: number,
): Signer {
  if (isMockSigning || account.type === 'view') {
    return new MockSigner(account.byChain.ton);
  }

  if (account.type === 'ledger') {
    return new LedgerSigner(parseAccountId(accountId).network, account.byChain.ton, ledgerSubwalletId);
  }

  if (enclaveToken === undefined) throw new Error('Preauthorization ID not provided');

  return new MnemonicSigner(
    parseAccountId(accountId).network,
    account.byChain.ton,
    () => fetchPrivateKey(accountId, enclaveToken, account),
  );
}

abstract class PrivateKeySigner implements Signer {
  abstract readonly isMock: boolean;

  constructor(public network: ApiNetwork, public wallet: ApiTonWallet) {}

  abstract getPrivateKey(): MaybePromise<Uint8Array | ErrorResult>;

  async getSigningPublicKey() {
    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    return this.wallet.version === 'telegram'
      ? getPublicKeyFromPrivateKey(privateKey)
      : this.getPublicKey();
  }

  async signTonProof(proof: TonConnectProof) {
    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    const signature = await signTonProofWithPrivateKey(this.wallet.address, privateKey, proof);
    return Buffer.from(signature);
  }

  private hasForeignReserveKeys(transactions: PreparedTransactionToSign[]) {
    return !this.isMock && hasForeignReserveKeyBinding(this.network, this.wallet.address, transactions);
  }

  async signTransactions(transactions: PreparedTransactionToSign[]) {
    if (this.hasForeignReserveKeys(transactions)) return { error: ApiTransactionError.ForeignReserveKeys };

    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    if (!this.isMock) {
      const publicKey = this.wallet.version === 'telegram'
        ? getPublicKeyFromPrivateKey(privateKey)
        : this.getPublicKey();
      const telegramWalletCheck = await checkTelegramWalletSigner(
        this.network,
        this.wallet,
        publicKey,
      );
      if (telegramWalletCheck) return telegramWalletCheck;
    }

    return signTransactionsWithPrivateKey(transactions, this.wallet, privateKey);
  }

  async signMfaTransactions(
    transactions: PreparedTransactionToSign[],
    mfaExtensionSeqno: number,
    fees: bigint[],
  ): Promise<SignedMfaRequest[] | ErrorResult> {
    if (this.hasForeignReserveKeys(transactions)) return { error: ApiTransactionError.ForeignReserveKeys };

    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    return signMfaTransactionsWithPrivateKey(
      transactions,
      this.wallet,
      privateKey,
      mfaExtensionSeqno,
      fees,
    );
  }

  async signInstallMfaRequest(init: StateInit, seqno: number): Promise<Cell | ErrorResult> {
    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    return signMfaInstallRequestWithPrivateKey(init, seqno, privateKey, this.wallet);
  }

  async signRemoveMfaRequest(mfaExtensionSeqno: number): Promise<SignedMfaRemoveRequest | ErrorResult> {
    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    return signMfaRemoveRequestWithPrivateKey(mfaExtensionSeqno, privateKey);
  }

  async signMfaSeedAuthRequest(
    opCode: MfaSeedAuthOpCode,
    mfaExtensionSeqno: number,
    validUntil: number,
  ): Promise<Cell | ErrorResult> {
    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    return signMfaSeedAuthRequestWithPrivateKey(opCode, mfaExtensionSeqno, validUntil, privateKey);
  }

  async signData(timestamp: number, domain: string, payload: SignDataPayload) {
    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    const signature = await signDataWithPrivateKey(
      this.wallet.address,
      timestamp,
      domain,
      payload,
      privateKey,
    );
    return Buffer.from(signature);
  }

  async encryptComment(comment: string, recipientPublicKey: Uint8Array) {
    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    const encrypted = await requireEncryption().encryptMessageComment(
      comment,
      this.getPublicKey(),
      recipientPublicKey,
      privateKey,
      this.wallet.address,
    );
    return Buffer.from(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength);
  }

  async decryptComment(encrypted: Uint8Array, senderAddress: string) {
    const privateKey = await this.getPrivateKey();
    if ('error' in privateKey) return privateKey;

    return requireEncryption().decryptMessageComment(encrypted, this.getPublicKey(), privateKey, senderAddress);
  }

  getPublicKey() {
    const publicKeyHex = this.wallet.publicKey;
    if (!publicKeyHex) {
      // Mnemonic wallets must always have a public key. This error happens when a developer provides a wrong wallet type.
      throw new Error('Public key is missing');
    }
    return hexToBytes(publicKeyHex);
  }
}

function getPublicKeyFromPrivateKey(privateKey: Uint8Array) {
  if (privateKey.length !== 64) {
    throw new Error('Unexpected private key length');
  }

  return privateKey.subarray(32);
}

/**
 * A `NO_EXTRA_FEATURES` build leaves the module out together with its aes-js and noble-ed25519 dependencies,
 * which exist only for this feature.
 */
function requireEncryption() {
  // `process.env` is read inline, not through the `config` re-exports. In a `NO_EXTRA_FEATURES` build
  // `plugins/disabledImports.ts` replaces the module with a stub, and only an inline read makes this branch
  // statically false there.
  if (process.env.NO_EXTRA_FEATURES !== '1') {
    return encryption;
  }

  throw new Error('Encrypted comments are not supported in this build');
}

class MnemonicSigner extends PrivateKeySigner {
  public isMock = false;

  private privateKey?: Promise<Uint8Array | ErrorResult>;

  constructor(
    network: ApiNetwork,
    wallet: ApiTonWallet,
    private fetchKey: () => Promise<Uint8Array | undefined>,
  ) {
    super(network, wallet);
  }

  /**
   * The key is read on the first signature rather than when the signer is built, and the promise is
   * kept so every later signature reuses that one read. Two properties come out of this: an operation
   * spends exactly one Enclave session usage no matter how many times it signs, and the raw key is
   * absent from memory during whatever the caller does between building a signer and signing - which
   * is where the network round trips live, and where a failure would otherwise have held the key for
   * nothing. Callers that build a signer and never sign read nothing at all.
   */
  public getPrivateKey() {
    this.privateKey ??= this.fetchKey().then((key) => key ?? { error: ApiCommonError.InvalidPassword });

    return this.privateKey;
  }
}

class MockSigner extends PrivateKeySigner {
  public isMock = true;
  private readonly privateKey = randomBytes(64);

  constructor(wallet: ApiTonWallet) {
    super('mainnet', wallet);
  }

  public getPrivateKey() {
    return this.privateKey;
  }
}

export async function checkTelegramWalletSigner(
  network: ApiNetwork,
  wallet: ApiTonWallet,
  publicKey: Uint8Array,
): Promise<ErrorResult | undefined> {
  if (wallet.version !== 'telegram') {
    return undefined;
  }

  const info = await getTelegramWalletInfo(
    network,
    wallet.address,
    publicKey,
    getIsTestnetSubwalletId(network, 'telegram'),
  );

  if (!info.isTelegramWallet) {
    return { error: ApiTransactionError.TelegramWalletContractMismatch };
  }

  if (info.isPublicKeyMismatch) {
    return { error: ApiTransactionError.TelegramWalletPublicKeyMismatch };
  }

  return undefined;
}

class LedgerSigner implements Signer {
  public readonly isMock = false;

  constructor(
    public network: ApiNetwork,
    public wallet: ApiTonWallet,
    public subwalletId?: number,
  ) {}

  async signTonProof(proof: TonConnectProof) {
    if (process.env.NO_LEDGER === '1') throw new Error('Ledger is disabled');

    const { signTonProofWithLedger } = await import('../ledger');
    return signTonProofWithLedger(this.network, this.wallet, proof);
  }

  getSigningPublicKey() {
    const publicKeyHex = this.wallet.publicKey;
    if (!publicKeyHex) {
      throw new Error('Public key is missing');
    }
    return hexToBytes(publicKeyHex);
  }

  async signTransactions(transactions: PreparedTransactionToSign[], isTonConnect?: boolean) {
    if (process.env.NO_LEDGER === '1') throw new Error('Ledger is disabled');
    if (hasForeignReserveKeyBinding(this.network, this.wallet.address, transactions)) {
      return { error: ApiTransactionError.ForeignReserveKeys };
    }

    const { signTonTransactionsWithLedger } = await import('../ledger');
    return signTonTransactionsWithLedger(this.network, this.wallet, transactions, this.subwalletId, isTonConnect);
  }

  signMfaTransactions(): never {
    throw new Error('Ledger does not support signMfaTransactions');
  }

  signInstallMfaRequest(init: StateInit, seqno: number): never {
    throw new Error('Ledger does not support signInstallMfaRequest');
  }

  signMfaSeedAuthRequest(): never {
    throw new Error('Ledger does not support signMfaSeedAuthRequest');
  }

  signRemoveMfaRequest(): never {
    throw new Error('Ledger does not support signRemoveMfaRequest');
  }

  signData(): never {
    throw new Error('Ledger does not support SignData');
  }

  encryptComment(): never {
    throw new Error('Ledger does not support comment encryption');
  }

  decryptComment(): never {
    throw new Error('Ledger does not support comment decryption');
  }
}

function signMfaSeedAuthRequestWithPrivateKey(
  opCode: MfaSeedAuthOpCode,
  seqno: number,
  validUntil: number,
  privateKey: Uint8Array,
) {
  const body = prepareSeedAuthBody(opCode, { seqno, validUntil });
  // The contract hashes the body without the trailing signature, so the signature covers `body` as built here.
  const signature = sign(body.endCell().hash(), Buffer.from(privateKey));

  return body.storeBuffer(signature).endCell();
}

function signMfaRemoveRequestWithPrivateKey(seqno: number, privateKey: Uint8Array) {
  const secretKey = Buffer.from(privateKey);

  const payload = prepareBodyWithoutSignature(
    {
      opCode: OpCode.REMOVE_EXTENSION,
      payload: beginCell().endCell(),
      seqno,
    },
  );

  const signature = sign(payload.hash(), secretKey);

  return { payload, signature };
}

function signMfaInstallRequestWithPrivateKey(
  init: StateInit,
  seqno: number,
  privateKey: Uint8Array,
  storedWallet: ApiTonWallet,
) {
  const secretKey = Buffer.from(privateKey);
  const wallet = getTonWallet(storedWallet);

  if (!(wallet instanceof WalletContractV5R1)) throw new Error('Unsupported');

  const extensionAddress = contractAddress(0, init);

  return wallet.createRequest({
    authType: 'external',
    secretKey,
    seqno,
    actions: [
      {
        type: 'addExtension',
        address: extensionAddress,
      },
      {
        type: 'sendMsg',
        mode: SendMode.PAY_GAS_SEPARATELY,
        outMsg: internal({
          to: extensionAddress,
          value: MFA_INSTALL_FEE,
          body: beginCell().storeUint(OpCode.INSTALL, 32).endCell(),
          init,
        }),
      },
    ],
  });
}

function signMfaTransactionsWithPrivateKey(transactions: PreparedTransactionToSign[],
  storedWallet: ApiTonWallet,
  secretKeyUint8Array: Uint8Array,
  mfaExtensionSeqno: number,
  fees: bigint[],
) {
  const secretKey = Buffer.from(secretKeyUint8Array);
  const wallet = getTonWallet(storedWallet);

  return transactions.map((transaction, index) => {
    if (!(wallet instanceof WalletContractV5R1)) throw new Error('Unsupported');

    const { message, payload } = createMfaForwardMessage(transaction, wallet, fees[index], mfaExtensionSeqno + index);

    const signature = sign(payload.hash(), secretKey);

    return {
      payload,
      signature,
      transaction: beginCell().store(storeMessageRelaxed(message)).endCell(),
    };
  });
}

function signTransactionsWithPrivateKey(
  transactions: PreparedTransactionToSign[],
  storedWallet: ApiTonWallet,
  secretKeyUint8Array: Uint8Array,
) {
  const secretKey = Buffer.from(secretKeyUint8Array);
  const wallet = getTonWallet(storedWallet);

  return transactions.map((transaction) => {
    if (wallet instanceof WalletContractV5R1) {
      return wallet.createTransfer({
        ...transaction,
        // TODO Remove it. There is bug in @ton/ton library that causes transactions to be executed in reverse order.
        messages: [...transaction.messages].reverse(),
        secretKey,
      });
    }

    const { authType = 'external' } = transaction;
    if (authType !== 'external') {
      throw new Error(`${storedWallet.version} wallet doesn't support authType "${authType}"`);
    }

    return wallet.createTransfer({ ...transaction, secretKey });
  });
}
