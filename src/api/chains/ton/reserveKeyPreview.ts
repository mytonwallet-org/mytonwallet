import { Address, Cell } from '@ton/core';
import { parseTLB } from '@ton-community/tlb-runtime';

import type { ApiNetwork, ApiReserveKeyRegistration } from '../../types';

import { isReserveKeyBinding } from './reserveKeyBinding';

// language=tlb
const schema = `
  ml_dsa_44_sha512#01 public_key_hash:bits512 = MlDsa44Commitment;
  slh_dsa_sha2_192s_sha512#02 public_key_hash:bits512 = SlhDsaSha2192sCommitment;
  reserve_keys_record#02 network_global_id:int32 wallet:MsgAddressInt
    ml_dsa:MlDsa44Commitment slh_dsa:^SlhDsaSha2192sCommitment = ReserveKeyRecord;
  reserve_keys#5253564b record:ReserveKeyRecord = ReserveKeys;
`;

interface ReserveKeys {
  kind: 'ReserveKeys';
  record: {
    network_global_id: number;
    wallet: Address;
    ml_dsa: { public_key_hash: string };
    slh_dsa: { public_key_hash: string };
  };
}

const runtime = parseTLB<ReserveKeys>(schema);

export function decodeReserveKeyBinding(
  network: ApiNetwork, wallet: string, boc: string,
): ApiReserveKeyRegistration | undefined {
  try {
    const cell = Cell.fromBase64(boc);
    // A prefix match alone cannot account for trailing bits, extra refs, or a binding for another wallet.
    if (!isReserveKeyBinding(cell, network, Address.parse(wallet))) return undefined;
    const decoded = runtime.deserialize(boc);
    if (!decoded.success || decoded.value.kind !== 'ReserveKeys') return undefined;
    const { record } = decoded.value;
    return {
      networkGlobalId: record.network_global_id,
      wallet: record.wallet.toString({ bounceable: false, testOnly: network === 'testnet' }),
      // tlb-runtime represents byte-aligned bits as a string with one code unit per byte.
      mlHash: Buffer.from(record.ml_dsa.public_key_hash, 'latin1').toString('hex'),
      slhHash: Buffer.from(record.slh_dsa.public_key_hash, 'latin1').toString('hex'),
    };
  } catch {
    return undefined;
  }
}
