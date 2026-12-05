import { getAddress, getBytes, sha256 } from 'ethers';
import { Address } from '@ton/core/dist/address/Address';

import { type ApiChain, TOKEN_ADDRESS_FORMAT_BY_CHAIN } from '../api/types/misc';

import { base58FromUint8Array, uint8ArrayFromBase58 } from './casting';

const CHAIN_PATTERN = /^[a-z][a-z0-9_]*$/;
const EXTERNAL_ASSET_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;

/** A native asset has no address; contract and mint addresses keep their complete canonical spelling */
export function buildTokenId(chain: string, address?: string) {
  if (!CHAIN_PATTERN.test(chain)) throw new Error('Invalid token chain');
  if (!address || address === 'native') return `${chain}:native`;

  const format = TOKEN_ADDRESS_FORMAT_BY_CHAIN[chain as ApiChain];
  let canonicalAddress: string;
  if (format === 'evm') {
    canonicalAddress = getAddress(address);
  } else if (format === 'ton') {
    canonicalAddress = Address.parse(address).toString({ urlSafe: true, bounceable: true, testOnly: false });
  } else if (format === 'base58' || format === 'base58check') {
    const bytes = uint8ArrayFromBase58(address);
    if (base58FromUint8Array(bytes) !== address) throw new Error('Non-canonical Base58 address');
    if (format === 'base58' && bytes.length !== 32) throw new Error('Invalid mint address');
    if (format === 'base58check') {
      const checksum = getBytes(sha256(sha256(bytes.slice(0, 21)))).slice(0, 4);
      if (bytes.length !== 25 || bytes[0] !== 0x41 || !checksum.every((byte, index) => byte === bytes[index + 21])) {
        throw new Error('Invalid token address checksum');
      }
    }
    canonicalAddress = address;
  } else {
    if (!EXTERNAL_ASSET_PATTERN.test(address)) throw new Error('Invalid external asset identifier');
    canonicalAddress = address;
  }
  return `${chain}:${canonicalAddress}`;
}

export function parseTokenId(tokenId: string) {
  const separator = tokenId.indexOf(':');
  if (separator < 1 || separator !== tokenId.lastIndexOf(':')) return undefined;
  const chain = tokenId.slice(0, separator);
  const address = tokenId.slice(separator + 1);
  if (!address) return undefined;
  try {
    const canonical = buildTokenId(chain, address);
    return canonical === tokenId ? { chain, address: address === 'native' ? undefined : address } : undefined;
  } catch {
    return undefined;
  }
}
