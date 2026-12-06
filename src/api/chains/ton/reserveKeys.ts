import { Address, beginCell } from '@ton/core';
import { mnemonicToMlDsa44Seed, mnemonicToSlhDsaSha2_192sSeed, pbkdf2_sha512, sha256_sync } from '@ton/crypto';
import { mnemonicToSeed, validateMnemonic } from 'bip39';

import type { ApiAccountWithMnemonic, ApiNetwork } from '../../types';

import { NETWORK_CONFIG } from './constants';

const REGISTRATION_OPCODE = 0x5253564b; // RSVK

export async function deriveReserveKeyHashes(type: ApiAccountWithMnemonic['type'], words: string[]) {
  let seeds: Buffer[];
  if (type === 'bip39') {
    const phrase = words.join(' ');
    if (!validateMnemonic(phrase)) throw new Error('Invalid BIP-39 mnemonic');
    const root = await mnemonicToSeed(phrase);
    try {
      seeds = await Promise.all([
        pbkdf2_sha512(root, 'TON ML-DSA-44 seed', 100000, 32),
        pbkdf2_sha512(root, 'TON SLH-DSA-SHA2-192s seed', 100000, 72),
      ]);
    } finally {
      root.fill(0);
    }
  } else {
    if (words.length !== 24 || words.some((word) => !/^[a-z]+$/.test(word))) {
      throw new Error('Expected a native TON mnemonic');
    }
    seeds = await Promise.all([mnemonicToMlDsa44Seed(words), mnemonicToSlhDsaSha2_192sSeed(words)]);
  }

  try {
    const [{ ml_dsa44 }, { slh_dsa_sha2_192s }] = await Promise.all([
      import('@noble/post-quantum/ml-dsa.js'), import('@noble/post-quantum/slh-dsa.js'),
    ]);
    const hashes = [ml_dsa44, slh_dsa_sha2_192s].map((scheme, i) => {
      const { publicKey, secretKey } = scheme.keygen(seeds[i]);
      secretKey.fill(0);
      return sha256_sync(Buffer.from(publicKey));
    });
    return { ml: hashes[0], slh: hashes[1] };
  } finally {
    seeds.forEach((seed) => seed.fill(0));
  }
}

export function buildReserveKeyBinding(network: ApiNetwork, address: string, hashes: { ml: Buffer; slh: Buffer }) {
  return beginCell()
    .storeUint(REGISTRATION_OPCODE, 32).storeUint(1, 8)
    .storeInt(NETWORK_CONFIG[network].chainId, 32).storeAddress(Address.parse(address))
    .storeUint(1, 8).storeBuffer(hashes.ml, 32)
    .storeUint(2, 8).storeBuffer(hashes.slh, 32)
    .endCell();
}
