import { Address, Cell } from '@ton/core';

import type { FetchDemand } from '../../util/fetchDemand';
import type { TransactionMessage } from '../chains/ton/toncenter/types';
import type { ApiAccountAny, ApiAccountWithMnemonic, ApiBip39Account, ApiNetwork, ApiTonWallet } from '../types';
import { ApiReserveKeyError, ApiTransactionDraftError } from '../types';

import { mergeAbortSignalsWithTimeout, raceWithAbortSignal } from '../../util/abortSignal';
import { parseAccountId } from '../../util/account';
import { MINUTE, SECOND } from '../../util/dateFormat';
import { createUrgentFetchDemand } from '../../util/fetchDemand';
import isMnemonicPrivateKey from '../../util/isMnemonicPrivateKey';
import { pause } from '../../util/schedulers';
import chains from '../chains';
import {
  ALL_WALLET_VERSIONS,
  RESERVE_KEY_MIN_BALANCE,
  RESERVE_KEY_SELF_TRANSFER_AMOUNT,
  RESERVE_KEY_UNSUPPORTED_VERSIONS,
} from '../chains/ton/constants';
import {
  buildReserveKeyBinding,
  getReserveKeyBindingVersion,
  rememberPreparedReserveKeyBinding,
  RESERVE_KEY_OPCODE,
} from '../chains/ton/reserveKeyBinding';
import { decodeReserveKeyBinding } from '../chains/ton/reserveKeyPreview';
import { deriveReserveKeyHashes } from '../chains/ton/reserveKeys';
import { callToncenterV3, getWalletInfos } from '../chains/ton/toncenter/other';
import { getWalletBalance, getWalletVersions } from '../chains/ton/wallet';
import { fetchStoredAccount, fetchStoredChainAccount, updateStoredAccount } from '../common/accounts';
import { getMnemonic } from '../common/mnemonic';
import { hexToBytes } from '../common/utils';
import { ApiServerError } from '../errors';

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
const SIBLING_VERSIONS = ALL_WALLET_VERSIONS.filter((version) => !RESERVE_KEY_UNSUPPORTED_VERSIONS.includes(version));

type IndexedMessage = TransactionMessage & { out_msg_tx_hash?: string };

type Publication = { address: string; bodyHash: string; txHash: string };

type Bip39Lookup = { address: string; bodyHashes: string[]; match?: Publication };

// Closing the screen does not cancel an SDK lookup. Overlapping attempts must share any verified match.
const bip39Lookups = new Map<string, Bip39Lookup>();

export function previewReserveKeyRegistration(network: ApiNetwork, wallet: string, boc: string) {
  return decodeReserveKeyBinding(network, wallet, boc);
}

export async function prepareReserveKeyRegistration(accountId: string, enclaveToken: string) {
  const account = await fetchStoredChainAccount(accountId, 'ton');
  const wallet = account.byChain.ton;
  if (!getCanPublishReserveKeys(account)) throw new Error('This account does not support reserve keys');
  const { network } = parseAccountId(accountId);
  const index = account.type === 'bip39' ? wallet.derivation!.index : undefined;
  const hashes = await deriveCandidates(accountId, enclaveToken, account.type, index);
  const candidates = hashes.map(({ ml, slh }) => {
    const binding = buildReserveKeyBinding(network, wallet.address, { ml, slh });
    return { binding, bodyHash: binding.hash().toString('base64'), ml, slh };
  });

  let selected = candidates[0];
  if (account.type === 'bip39') {
    const bodyHashes = candidates.map(({ bodyHash }) => bodyHash);
    const saved = bip39Lookups.get(accountId);
    const lookup: Bip39Lookup = saved?.address === wallet.address
      && bodyHashes.every((hash, i) => saved.bodyHashes[i] === hash)
      ? saved
      : { address: wallet.address, bodyHashes };
    // A background check can finish before derivation. Only trust a match derived from these words.
    if (saved?.match?.address === wallet.address && bodyHashes.includes(saved.match.bodyHash)) {
      lookup.match = saved.match;
    }
    bip39Lookups.set(accountId, lookup);
    await checkBip39Records(network, lookup);
    const { match } = lookup;
    if (match) selected = candidates.find(({ bodyHash }) => bodyHash === match.bodyHash)!;
  }

  const { binding, bodyHash, ml, slh } = selected;
  rememberPreparedReserveKeyBinding(network, wallet.address, binding);
  return {
    address: wallet.address,
    boc: binding.toBoc().toString('base64'),
    bodyHash,
    mlHash: ml.toString('hex'),
    slhHash: slh.toString('hex'),
  };
}

// Android budgets one enclave read for preparation. Consume it and finish with the phrase before waiting on the indexer.
async function deriveCandidates(
  accountId: string, enclaveToken: string, type: ApiAccountWithMnemonic['type'], index?: number,
) {
  const words = await getMnemonic(accountId, enclaveToken);
  if (!words) throw new Error('A recovery phrase is required');
  if (isMnemonicPrivateKey(words)) {
    if (type === 'bip39') await updateStoredAccount<ApiBip39Account>(accountId, { isPrivateKeyBased: true });
    throw new Error('A recovery phrase is required');
  }

  const current = await deriveReserveKeyHashes(type, words, index);
  return type === 'bip39' ? [current, await deriveReserveKeyHashes(type, words)] : [current];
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
      if (attempt === ZERO_FEE_ATTEMPTS) {
        // A failed emulation gives a zero fee too, so only a wallet that cannot pay for a record is short of funds
        const balance = await raceWithAbortSignal(
          getWalletBalance(network, ton.address, deadline.signal),
          deadline.signal,
        );
        if (balance >= RESERVE_KEY_MIN_BALANCE) throw new Error('The fee of the record could not be estimated');
        // The node takes a message the wallet cannot pay for without an error, so such a record would never land
        return { ...draft, explainedFee: undefined, error: ApiTransactionDraftError.InsufficientBalance };
      }

      await raceWithAbortSignal(pause(ZERO_FEE_PAUSE), deadline.signal);
    }
  } finally {
    deadline.cleanup();
  }
}

/**
 * Tells whether any wallet of this key has published any record, without reading a secret.
 * The keys of such a record are not checked against the phrase, so it is no ground to call the wallet prepared.
 */
export async function hasReserveKeyRecord(accountId: string) {
  const { network } = parseAccountId(accountId);
  const { type, byChain: { ton } } = await fetchStoredChainAccount(accountId, 'ton');
  const current = Address.parse(ton.address);
  const siblings = ton.publicKey
    ? getWalletVersions(network, hexToBytes(ton.publicKey), SIBLING_VERSIONS)
      .map(({ address }) => address)
      .filter((address) => !Address.parse(address).equals(current))
    : [];
  const addresses = [ton.address, ...siblings];
  const end = new AbortController();
  const deadline = mergeAbortSignalsWithTimeout(BACKGROUND_LOOKUP_DEADLINE, end.signal);
  try {
    const { signal } = deadline;
    const infos = await raceWithAbortSignal(getWalletInfos(network, addresses, signal), signal)
      .catch((err: unknown) => {
        // Only fall back when the endpoint rejects this request. A provider outage affects every version.
        if (signal.aborted || !(err instanceof ApiServerError)
          || !err.statusCode || ![400, 404, 405, 410, 422].includes(err.statusCode)) throw err;
        return undefined;
      });
    if (addresses.some((address) => infos?.[address]?.hasPublishedReserveKeys)) return true;

    // Older publications can be missing from the index even when TON Center explicitly returns false.
    const unchecked = addresses.filter((address) => {
      const info = infos?.[address];
      return !infos || address === ton.address || info?.isInitialized || info?.lastTxId;
    });
    return await findAny(unchecked.map(async (address) => {
      const wallet = Address.parse(address);
      const messages = await requestPublications(network, wallet, signal);
      return hasRecordFrom(messages, network, wallet, type === 'bip39');
    }));
  } finally {
    // An answer found on one wallet leaves the requests to the others unanswered
    end.abort();
    deadline.cleanup();
  }
}

/**
 * Before sending, either record derived from this phrase may already be on chain.
 * Background confirmation must match the submitted body exactly.
 */
export async function findReserveKeyPublication(accountId: string, bodyHash: string, isAwaitedByUser = false) {
  if (!bodyHash) throw new Error('Missing reserve key record hash');
  const { type, byChain: { ton } } = await fetchStoredChainAccount(accountId, 'ton');
  const lookup = getBip39Lookup(accountId, ton.address, bodyHash);
  if (lookup?.match?.bodyHash === bodyHash) return lookup.match;
  if (isAwaitedByUser && type === 'bip39') {
    const { network } = parseAccountId(accountId);
    const current: Bip39Lookup = lookup ?? { address: ton.address, bodyHashes: [bodyHash] };
    await checkBip39Records(network, current);
    return current.match ?? false as const;
  }
  const { network, address, friendlyAddress, messages } = await fetchPublications(accountId, {
    ton, bodyHash, isAwaitedByUser,
  });

  // The indexer filter narrows the answer; the record is identified by its own body, whatever hash the indexer gives
  const candidates = messages.filter((msg) => msg.bounced !== true);
  const publication = candidates.find((msg) => (
    isUnbouncedPublication(msg) && getIsOwnPublication(msg, network, address, bodyHash)
  ));
  // A record the indexer names by this hash but whose body does not match it is an unreadable answer, not an absence
  if (!publication && candidates.some((msg) => (
    msg.message_content.hash === bodyHash && (!isUnbouncedPublication(msg) || !getHasBodyOfHash(msg, bodyHash))
  ))) {
    throw new Error('The indexer returned a record that cannot be read');
  }

  if (!publication) return false as const;
  const found = { address: friendlyAddress, bodyHash, txHash: publication.out_msg_tx_hash! };
  if (type === 'bip39') {
    // Preparation may have started while the background request was in flight.
    const current = getBip39Lookup(accountId, friendlyAddress, bodyHash);
    if (current) {
      current.match ??= found;
    } else if (!bip39Lookups.has(accountId)) {
      bip39Lookups.set(accountId, { address: friendlyAddress, bodyHashes: [bodyHash], match: found });
    }
  }
  return found;
}

function getBip39Lookup(accountId: string, address: string, bodyHash: string) {
  const saved = bip39Lookups.get(accountId);
  return saved?.address === address && saved.bodyHashes.includes(bodyHash) ? saved : undefined;
}

async function checkBip39Records(network: ApiNetwork, lookup: Bip39Lookup) {
  if (lookup.match) return;
  const { address: wallet, bodyHashes } = lookup;
  const address = Address.parse(wallet);
  const demand = createUrgentFetchDemand();
  const deadline = mergeAbortSignalsWithTimeout(LOOKUP_DEADLINE);
  let hasUnmatchedRecord = false;
  let hasUnreadableRecord = false;
  let hasUnsupportedVersion = false;
  try {
    for (let offset = 0; ; offset += PUBLICATION_PAGE_SIZE) {
      const messages = await requestPublications(
        network, address, deadline.signal, { offset }, demand, LOOKUP_RETRY_POLICY,
      );
      if (lookup.match) return;
      for (const msg of messages) {
        if (msg.bounced === true) continue;
        const record = readPublication(msg, network, address);
        if (!record) {
          hasUnreadableRecord = true;
        } else if (record.version === 1) {
          hasUnsupportedVersion = true;
        } else if (bodyHashes.includes(record.bodyHash)) {
          lookup.match = { address: wallet, bodyHash: record.bodyHash, txHash: record.txHash };
          return;
        } else {
          hasUnmatchedRecord = true;
        }
      }
      if (messages.length < PUBLICATION_PAGE_SIZE) break;
    }
  } catch {
    if (!lookup.match) throw new Error(ApiReserveKeyError.LookupFailed);
    return;
  } finally {
    deadline.cleanup();
  }
  if (hasUnreadableRecord) throw new Error(ApiReserveKeyError.LookupFailed);
  if (hasUnsupportedVersion) throw new Error(ApiReserveKeyError.UnsupportedVersion);
  if (hasUnmatchedRecord) throw new Error(ApiReserveKeyError.Mismatch);
}

async function fetchPublications(
  accountId: string,
  lookup?: { ton: ApiTonWallet; bodyHash: string; isAwaitedByUser: boolean },
) {
  const { network } = parseAccountId(accountId);
  const { bodyHash, isAwaitedByUser } = lookup ?? {};
  const ton = lookup?.ton ?? (await fetchStoredChainAccount(accountId, 'ton')).byChain.ton;
  const address = Address.parse(ton.address);

  const demand = isAwaitedByUser ? createUrgentFetchDemand() : undefined;
  const retryPolicy = isAwaitedByUser ? LOOKUP_RETRY_POLICY : undefined;
  // The deadline ends a long `Retry-After` wait, and the race a body that stalls after the headers, which the
  // transport no longer ties to the signal
  const deadline = mergeAbortSignalsWithTimeout(isAwaitedByUser ? LOOKUP_DEADLINE : BACKGROUND_LOOKUP_DEADLINE);
  try {
    const filter = bodyHash ? { body_hash: bodyHash } : undefined;
    const messages = await requestPublications(network, address, deadline.signal, filter, demand, retryPolicy);

    return { network, address, friendlyAddress: ton.address, messages };
  } finally {
    deadline.cleanup();
  }
}

async function requestPublications(
  network: ApiNetwork,
  address: Address,
  signal: AbortSignal,
  filter?: { body_hash: string } | { offset: number },
  demand?: FetchDemand,
  retryPolicy?: typeof LOOKUP_RETRY_POLICY,
) {
  const raw = address.toRawString();
  const request = callToncenterV3<{ messages: IndexedMessage[] }>(network, '/messages', {
    source: raw,
    destination: raw,
    direction: 'out',
    opcode: `0x${RESERVE_KEY_OPCODE.toString(16)}`,
    ...filter,
    limit: PUBLICATION_PAGE_SIZE,
    sort: 'desc',
  }, signal, demand, retryPolicy);
  const { messages } = await raceWithAbortSignal(request, signal);
  if (!Array.isArray(messages)) throw new Error('Invalid messages response');

  return messages;
}

function hasRecordFrom(messages: IndexedMessage[], network: ApiNetwork, address: Address, isBip39 = false) {
  return messages.some((msg) => {
    const record = readPublication(msg, network, address);
    // A v1 blocks BIP-39 preparation, so it suppresses the invitation without confirming readiness.
    return record !== undefined && (record.version === 2 || isBip39) && record.bodyHash === msg.message_content.hash;
  });
}

/** Settles on the first answer found, and fails only when nothing was found and some lookup failed */
function findAny(lookups: Promise<boolean>[]) {
  return new Promise<boolean>((resolve, reject) => {
    let pending = lookups.length;
    let failure: { reason: unknown } | undefined;
    if (!pending) resolve(false);

    for (const lookup of lookups) {
      lookup.then((isFound) => {
        if (isFound) resolve(true);
      }, (err: unknown) => {
        failure ??= { reason: err };
      }).finally(() => {
        if (--pending) return;
        if (failure) reject(failure.reason);
        else resolve(false);
      });
    }
  });
}

function isUnbouncedPublication(msg: IndexedMessage): msg is IndexedMessage & { out_msg_tx_hash: string } {
  const hash = msg.out_msg_tx_hash;
  if (msg.bounced !== false || typeof hash !== 'string' || hash.length !== 44) return false;
  // Base64 decoders silently discard invalid characters and trailing data.
  const bytes = Buffer.from(hash, 'base64');
  return bytes.length === 32 && bytes.toString('base64') === hash;
}

function readPublication(msg: IndexedMessage, network: ApiNetwork, address: Address) {
  if (!isUnbouncedPublication(msg)) return undefined;
  const binding = readPublicationBody(msg, network, address);
  return binding && { ...binding, txHash: msg.out_msg_tx_hash };
}

function readPublicationBody(msg: IndexedMessage, network: ApiNetwork, address: Address) {
  try {
    if (!msg.source || !msg.destination) return undefined;
    if (!Address.parse(msg.source).equals(address) || !Address.parse(msg.destination).equals(address)) return undefined;

    const body = Cell.fromBase64(msg.message_content.body);

    const version = getReserveKeyBindingVersion(body, network, address);
    if (version === 1 || version === 2) {
      return { version, bodyHash: body.hash().toString('base64') } as const;
    }
    return undefined;
  } catch {
    return undefined;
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
  return typeof wallet.derivation?.index === 'number' && !account.isPrivateKeyBased;
}

function getIsOwnPublication(msg: IndexedMessage, network: ApiNetwork, address: Address, bodyHash: string) {
  const record = readPublicationBody(msg, network, address);
  return record?.version === 2 && record.bodyHash === bodyHash;
}
