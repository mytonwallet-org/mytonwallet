import type { Cell } from '@ton/core';
import { Address, beginCell } from '@ton/core';

import type { ApiNetwork } from '../../types';

import { NETWORK_CONFIG } from './constants';

export const RESERVE_KEY_OPCODE = 0x5253564b; // RSVK

export function buildReserveKeyBinding(network: ApiNetwork, address: string, hashes: { ml: Buffer; slh: Buffer }) {
  return beginCell()
    .storeUint(RESERVE_KEY_OPCODE, 32).storeUint(2, 8)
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
  if (version === 2 && slice.remainingBits === 512 && slice.remainingRefs === 1) {
    const slh = slice.loadRef();
    if (!slh.isExotic && slh.bits.length === 520 && !slh.refs.length && slh.beginParse().loadUint(8) === 2) return 2;
  }
  return undefined;
}
