import {
  deriveMlDsa44Seed, deriveSlhDsaSha2_192sSeed, mnemonicToMlDsa44Seed, mnemonicToSlhDsaSha2_192sSeed, sha512_sync,
} from '@ton/crypto';
import type { ReserveSignatureScheme } from '@ton/crypto/post-quantum.mjs';
import { mnemonicToSeed, validateMnemonic as validateBip39Mnemonic } from 'bip39';

import type { ApiAccountWithMnemonic } from '../../types';

import { validateMnemonic } from './auth';

// The post-quantum backend uses Object.hasOwn, which is missing in Chrome 87–92 workers.
if (!Object.hasOwn) {
  Object.defineProperty(Object, 'hasOwn', {
    configurable: true,
    writable: true,
    value: (obj: object, key: PropertyKey) => Object.prototype.hasOwnProperty.call(obj, key),
  });
}

function hashPublicKey(scheme: ReserveSignatureScheme, seed: Buffer) {
  try {
    return sha512_sync(Buffer.from(scheme.publicKeyFromSeed(seed)));
  } finally {
    seed.fill(0);
  }
}

export async function deriveReserveKeyHashes(type: ApiAccountWithMnemonic['type'], words: string[]) {
  const { mlDsa44, slhDsaSha2_192s } = await import('@ton/crypto/post-quantum.mjs');
  if (type === 'bip39') {
    const phrase = words.join(' ');
    if (!validateBip39Mnemonic(phrase)) throw new Error('Invalid BIP-39 mnemonic');
    const root = await mnemonicToSeed(phrase);
    try {
      return {
        ml: hashPublicKey(mlDsa44, await deriveMlDsa44Seed(root)),
        slh: hashPublicKey(slhDsaSha2_192s, await deriveSlhDsaSha2_192sSeed(root)),
      };
    } finally {
      root.fill(0);
    }
  }

  if (!await validateMnemonic(words)) {
    throw new Error('Expected a native TON mnemonic');
  }
  return {
    ml: hashPublicKey(mlDsa44, await mnemonicToMlDsa44Seed(words)),
    slh: hashPublicKey(slhDsaSha2_192s, await mnemonicToSlhDsaSha2_192sSeed(words)),
  };
}
