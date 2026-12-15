import { Address, Cell } from '@ton/core';

import type { ApiNetwork, ApiReserveKeyRegistration } from '../../types';

import { isPreparedReserveKeyBinding, isReserveKeyBinding } from './reserveKeyBinding';

const HEADER_BITS = 40; // Opcode and format tag
const COMMITMENT_TAG_BITS = 8;
const HASH_BYTES = 64;

export function decodeReserveKeyBinding(
  network: ApiNetwork, wallet: string, boc: string,
): ApiReserveKeyRegistration | undefined {
  try {
    const cell = Cell.fromBase64(boc);
    // A prefix match alone cannot account for trailing bits, extra refs, or a binding for another wallet.
    if (!isReserveKeyBinding(cell, network, Address.parse(wallet))) return undefined;
    // The friendly view replaces the unknown-payload warning, so it is shown only for the record derived here
    if (!isPreparedReserveKeyBinding(network, wallet, cell)) return undefined;

    const record = cell.beginParse().skip(HEADER_BITS);
    const networkGlobalId = record.loadInt(32);
    const recordWallet = record.loadAddress();
    const mlHash = record.skip(COMMITMENT_TAG_BITS).loadBuffer(HASH_BYTES);
    const slhHash = cell.refs[0].beginParse().skip(COMMITMENT_TAG_BITS).loadBuffer(HASH_BYTES);

    return {
      networkGlobalId,
      wallet: recordWallet.toString({ bounceable: false, testOnly: network === 'testnet' }),
      mlHash: mlHash.toString('hex'),
      slhHash: slhHash.toString('hex'),
    };
  } catch {
    return undefined;
  }
}
