import type { Cell } from '@ton/core';
import { Address, beginCell } from '@ton/core';

import type { ApiNetwork } from '../../types';

import { NETWORK_CONFIG } from './constants';

export const RESERVE_KEY_OPCODE = 0x5253564b; // RSVK

export function buildReserveKeyBinding(network: ApiNetwork, address: string, hashes: { ml: Buffer; slh: Buffer }) {
  return beginCell()
    .storeUint(RESERVE_KEY_OPCODE, 32).storeUint(1, 8)
    .storeInt(NETWORK_CONFIG[network].chainId, 32).storeAddress(Address.parse(address))
    .storeUint(1, 8).storeBuffer(hashes.ml, 32)
    .storeUint(2, 8).storeBuffer(hashes.slh, 32)
    .endCell();
}

export function isReserveKeyBinding(body: Cell, network: ApiNetwork, address: Address) {
  if (body.isExotic || body.bits.length !== 867 || body.refs.length) return false;
  const slice = body.beginParse();
  return slice.loadUint(32) === RESERVE_KEY_OPCODE && slice.loadUint(8) === 1
    && slice.loadInt(32) === NETWORK_CONFIG[network].chainId && slice.loadAddress().equals(address)
    && slice.loadUint(8) === 1 && slice.skip(256).loadUint(8) === 2 && slice.remainingBits === 256;
}
