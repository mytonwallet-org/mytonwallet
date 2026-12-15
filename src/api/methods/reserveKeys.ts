import { Address, Cell } from '@ton/core';

import type { TransactionMessage } from '../chains/ton/toncenter/types';
import type { ApiAccountAny, ApiAccountWithMnemonic, ApiBip39Account, ApiNetwork } from '../types';
import { ApiTransactionDraftError } from '../types';

import { mergeAbortSignalsWithTimeout, raceWithAbortSignal } from '../../util/abortSignal';
import { parseAccountId } from '../../util/account';
import { MINUTE, SECOND } from '../../util/dateFormat';
import { createUrgentFetchDemand } from '../../util/fetchDemand';
import isMnemonicPrivateKey from '../../util/isMnemonicPrivateKey';
import { pause } from '../../util/schedulers';
import chains from '../chains';
import { RESERVE_KEY_SELF_TRANSFER_AMOUNT, RESERVE_KEY_UNSUPPORTED_VERSIONS } from '../chains/ton/constants';
import {
  buildReserveKeyBinding,
  isReserveKeyBinding,
  rememberPreparedReserveKeyBinding,
  RESERVE_KEY_OPCODE,
} from '../chains/ton/reserveKeyBinding';
import { decodeReserveKeyBinding } from '../chains/ton/reserveKeyPreview';
import { deriveReserveKeyHashes } from '../chains/ton/reserveKeys';
import { callToncenterV3 } from '../chains/ton/toncenter/other';
import { fetchStoredAccount, fetchStoredChainAccount, updateStoredAccount } from '../common/accounts';
import { getMnemonic } from '../common/mnemonic';

const PUBLICATION_PAGE_SIZE = 32;
const HASH_BYTES = 64;
// The user waits on the lookup, and each attempt also waits for its turn in the queue of the provider, behind the
// polling of every wallet of the profile
const LOOKUP_RETRY_POLICY = { retries: 2, timeouts: [4 * SECOND, 5 * SECOND] };
const LOOKUP_DEADLINE = 10 * SECOND;
// A background lookup only has to end, so that its caller asks again
const BACKGROUND_LOOKUP_DEADLINE = MINUTE;
// The screen asks for the next estimate only once this one ends, and a body that stalls after the headers never ends
const ESTIMATE_DEADLINE = 20 * SECOND;
const ZERO_FEE_ATTEMPTS = 2;
const ZERO_FEE_PAUSE = SECOND;
type IndexedMessage = TransactionMessage & { out_msg_tx_hash?: string };

export function previewReserveKeyRegistration(network: ApiNetwork, wallet: string, boc: string) {
  return decodeReserveKeyBinding(network, wallet, boc);
}

export async function prepareReserveKeyRegistration(accountId: string, enclaveToken: string) {
  const account = await fetchStoredChainAccount(accountId, 'ton');
  const wallet = account.byChain.ton;
  if (!getCanPublishReserveKeys(account)) throw new Error('This account does not support reserve keys');
  const words = await getMnemonic(accountId, enclaveToken);
  if (!words) throw new Error('A recovery phrase is required');
  if (isMnemonicPrivateKey(words)) {
    if (account.type === 'bip39') await updateStoredAccount<ApiBip39Account>(accountId, { isPrivateKeyBased: true });
    throw new Error('A recovery phrase is required');
  }
  const { network } = parseAccountId(accountId);
  const hashes = await deriveReserveKeyHashes(account.type, words);
  const binding = buildReserveKeyBinding(network, wallet.address, hashes);
  rememberPreparedReserveKeyBinding(network, wallet.address, binding);
  // Only public material leaves the API worker. The wallet signs the self-transfer, not this cell.
  return {
    address: wallet.address,
    boc: binding.toBoc().toString('base64'),
    bodyHash: binding.hash().toString('base64'),
    mlHash: hashes.ml.toString('hex'),
    slhHash: hashes.slh.toString('hex'),
  };
}

/** Tells, without reading a secret, whether the account has a recovery phrase to derive the record from */
export async function checkReserveKeySupport(accountId: string) {
  return getCanPublishReserveKeys(await fetchStoredAccount(accountId));
}

/**
 * Estimates the self-transfer that publishes the record, before any secret is read.
 * The record has a fixed size, so one with empty hashes costs what the real one will.
 */
export async function checkReserveKeyRegistrationDraft(accountId: string) {
  const { network } = parseAccountId(accountId);
  const { byChain: { ton } } = await fetchStoredChainAccount(accountId, 'ton');
  const empty = Buffer.alloc(HASH_BYTES);
  const placeholder = buildReserveKeyBinding(network, ton.address, { ml: empty, slh: empty });

  const deadline = mergeAbortSignalsWithTimeout(ESTIMATE_DEADLINE);
  try {
    for (let attempt = 1; ; attempt++) {
      const draft = await raceWithAbortSignal(chains.ton.checkTransactionDraft({
        accountId,
        toAddress: ton.address,
        amount: RESERVE_KEY_SELF_TRANSFER_AMOUNT,
        payload: { type: 'base64', data: placeholder.toBoc().toString('base64') },
      }), deadline.signal);
      // A transfer always costs a fee, so a zero one comes from an emulation that did not run the wallet
      if (draft.error || draft.explainedFee?.realFee?.nativeSum !== 0n) return draft;
      // The node takes a message the wallet cannot pay for without an error, so such a record would never land
      if (attempt === ZERO_FEE_ATTEMPTS) {
        return { ...draft, explainedFee: undefined, error: ApiTransactionDraftError.InsufficientBalance };
      }

      await raceWithAbortSignal(pause(ZERO_FEE_PAUSE), deadline.signal);
    }
  } finally {
    deadline.cleanup();
  }
}

/**
 * Tells whether the wallet has published any record, without reading a secret.
 * The keys of such a record are not checked against the phrase, so it is no ground to call the wallet prepared.
 */
export async function hasReserveKeyRecord(accountId: string) {
  const { network, address, messages } = await fetchPublications(accountId);

  return messages.some((msg) => {
    try {
      const { hash } = msg.message_content;
      return !!msg.out_msg_tx_hash && !msg.bounced && getIsOwnPublication(msg, network, address, hash);
    } catch {
      return false;
    }
  });
}

/**
 * Finds the publication of the record this wallet derived itself, by `bodyHash` from `prepareReserveKeyRegistration`.
 * Only a lookup the user waits on before sending passes `isAwaitedByUser`, as it may probe an open circuit breaker.
 */
export async function findReserveKeyPublication(accountId: string, bodyHash: string, isAwaitedByUser = false) {
  const { network, address, friendlyAddress, messages } = await fetchPublications(accountId, bodyHash, isAwaitedByUser);

  // The indexer filter narrows the answer; the record is identified by its own body, whatever hash the indexer gives
  const candidates = messages.filter((msg) => msg.out_msg_tx_hash && !msg.bounced);
  const publication = candidates.find((msg) => getIsOwnPublication(msg, network, address, bodyHash));
  // A record the indexer names by this hash but whose body does not match it is an unreadable answer, not an absence
  if (!publication && candidates.some((msg) => (
    msg.message_content.hash === bodyHash && !getHasBodyOfHash(msg, bodyHash)
  ))) {
    throw new Error('The indexer returned a record that cannot be read');
  }

  return publication
    ? { address: friendlyAddress, bodyHash, txHash: publication.out_msg_tx_hash! }
    : false as const;
}

async function fetchPublications(accountId: string, bodyHash?: string, isAwaitedByUser = false) {
  const { network } = parseAccountId(accountId);
  const { byChain: { ton } } = await fetchStoredChainAccount(accountId, 'ton');
  const address = Address.parse(ton.address);
  const raw = address.toRawString();

  const demand = isAwaitedByUser ? createUrgentFetchDemand() : undefined;
  const retryPolicy = isAwaitedByUser ? LOOKUP_RETRY_POLICY : undefined;
  // The deadline ends a long `Retry-After` wait, and the race a body that stalls after the headers, which the
  // transport no longer ties to the signal
  const deadline = mergeAbortSignalsWithTimeout(isAwaitedByUser ? LOOKUP_DEADLINE : BACKGROUND_LOOKUP_DEADLINE);
  try {
    const request = callToncenterV3<{ messages: IndexedMessage[] }>(network, '/messages', {
      source: raw,
      destination: raw,
      direction: 'out',
      opcode: `0x${RESERVE_KEY_OPCODE.toString(16)}`,
      ...(bodyHash && { body_hash: bodyHash }),
      limit: PUBLICATION_PAGE_SIZE,
      sort: 'desc',
    }, deadline.signal, demand, retryPolicy);
    const { messages } = await raceWithAbortSignal(request, deadline.signal);

    return { network, address, friendlyAddress: ton.address, messages };
  } finally {
    deadline.cleanup();
  }
}

function getHasBodyOfHash(msg: IndexedMessage, bodyHash: string) {
  try {
    return Cell.fromBase64(msg.message_content.body).hash().toString('base64') === bodyHash;
  } catch {
    return false;
  }
}

function getCanPublishReserveKeys(account: ApiAccountAny): account is ApiAccountWithMnemonic {
  if (account.type !== 'ton' && account.type !== 'bip39') return false;
  const wallet = account.byChain.ton;
  if (!wallet || (wallet.version && RESERVE_KEY_UNSUPPORTED_VERSIONS.includes(wallet.version))) return false;
  if (account.type === 'ton') return true;
  // A wallet imported from a private key has no derivation, unless migration 21 gave it one before a read marked it
  return Boolean(wallet.derivation) && !account.isPrivateKeyBased;
}

function getIsOwnPublication(msg: IndexedMessage, network: ApiNetwork, address: Address, bodyHash: string) {
  try {
    if (!msg.source || !msg.destination) return false;
    if (!Address.parse(msg.source).equals(address) || !Address.parse(msg.destination).equals(address)) return false;

    const body = Cell.fromBase64(msg.message_content.body);

    return body.hash().toString('base64') === bodyHash && isReserveKeyBinding(body, network, address);
  } catch {
    return false;
  }
}
