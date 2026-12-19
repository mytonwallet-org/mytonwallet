import type { Cell } from '@ton/core';
import { Address, beginCell } from '@ton/core';

import type { ApiNetwork } from '../../types';
import type { PreparedTransactionToSign } from './types';

import { NETWORK_CONFIG } from './constants';

export const RESERVE_KEY_OPCODE = 0x5253564b; // RSVK
const FORMAT_TAG = 0x02;
const OPCODE_BITS = 32;

// A record binds the wallet to post-quantum keys, so the wallet signs only the record it derived from its own phrase
const preparedBindingHashes = new Map<string, string>();

export function buildReserveKeyBinding(network: ApiNetwork, address: string, hashes: { ml: Buffer; slh: Buffer }) {
  return beginCell()
    .storeUint(RESERVE_KEY_OPCODE, 32).storeUint(FORMAT_TAG, 8)
    .storeInt(NETWORK_CONFIG[network].chainId, 32).storeAddress(Address.parse(address))
    .storeUint(1, 8).storeBuffer(hashes.ml, 64)
    .storeRef(beginCell().storeUint(2, 8).storeBuffer(hashes.slh, 64))
    .endCell();
}

export function getReserveKeyBindingVersion(body: Cell, network: ApiNetwork, address: Address): 1 | 2 | undefined {
  // Both versions start with the opcode, version, network, standard address and ML-DSA tag.
  if (body.isExotic || body.bits.length < 347) return undefined;
  const slice = body.beginParse();
  if (slice.loadUint(32) !== RESERVE_KEY_OPCODE) return undefined;
  const version = slice.loadUint(8);
  if (slice.loadInt(32) !== NETWORK_CONFIG[network].chainId || slice.preloadUint(3) !== 0b100
    || !slice.loadAddress().equals(address) || slice.loadUint(8) !== 1) return undefined;

  if (version === 1 && slice.remainingBits === 520 && !slice.remainingRefs) {
    return slice.skip(256).loadUint(8) === 2 ? 1 : undefined;
  }
  if (version === FORMAT_TAG && slice.remainingBits === 512 && slice.remainingRefs === 1) {
    const slh = slice.loadRef();
    if (!slh.isExotic && slh.bits.length === 520 && !slh.refs.length && slh.beginParse().loadUint(8) === 2) return 2;
  }
  return undefined;
}

export function isReserveKeyBinding(body: Cell, network: ApiNetwork, address: Address) {
  return getReserveKeyBindingVersion(body, network, address) === FORMAT_TAG;
}

export function rememberPreparedReserveKeyBinding(network: ApiNetwork, address: string, binding: Cell) {
  preparedBindingHashes.set(getWalletKey(network, address), binding.hash().toString('hex'));
}

export function isPreparedReserveKeyBinding(network: ApiNetwork, address: string, body: Cell) {
  return preparedBindingHashes.get(getWalletKey(network, address)) === body.hash().toString('hex');
}

export function hasForeignReserveKeyBinding(
  network: ApiNetwork,
  address: string,
  transactions: PreparedTransactionToSign[],
) {
  const wallet = Address.parse(address);

  return transactions.some(({ messages }) => messages.some(({ info, body }) => {
    if (!getIsReserveKeyBody(body)) return false;

    return !Address.isAddress(info.dest) || !info.dest.equals(wallet)
      || !isPreparedReserveKeyBinding(network, address, body);
  }));
}

function getIsReserveKeyBody(body: Cell) {
  return !body.isExotic && body.bits.length >= OPCODE_BITS
    && body.beginParse().preloadUint(OPCODE_BITS) === RESERVE_KEY_OPCODE;
}

function getWalletKey(network: ApiNetwork, address: string) {
  return `${network}:${Address.parse(address).toRawString()}`;
}
