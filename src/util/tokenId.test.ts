import { Address } from '@ton/core';
import { getAddress } from 'ethers';

import { base58FromUint8Array } from './casting';
import { getTokenInfo } from './chain';
import { buildTokenId, parseTokenId } from './tokenId';

describe('canonical token identifiers', () => {
  it('gives every configured asset the same canonical identity as discovery', () => {
    for (const token of Object.values(getTokenInfo())) {
      const address = token.tokenAddress ?? ('minterAddress' in token ? String(token.minterAddress) : undefined);
      expect(token.tokenId).toBe(buildTokenId(token.chain, address));
      expect(parseTokenId(token.tokenId)?.chain).toBe(token.chain);
    }
  });

  it('keeps the chain and complete EVM address, independent of discovery order', () => {
    const first = '0x00000000efe302beaa2b3e6e1b18d08d69a9012a';
    const second = '0x00000000f9fd50c832d79facfe6f4e8ce90a5efb';
    expect(buildTokenId('ethereum', first)).toBe(`ethereum:${getAddress(first)}`);
    expect(buildTokenId('ethereum', second)).not.toBe(buildTokenId('ethereum', first));
    expect(buildTokenId('base', first)).not.toBe(buildTokenId('ethereum', first));
    expect(buildTokenId('ethereum')).toBe('ethereum:native');
    expect(parseTokenId(`ethereum:${first}`)).toBeUndefined();
  });

  it('normalizes TON flags without truncating a jetton master', () => {
    const raw = `0:${'ab'.repeat(32)}`;
    const address = Address.parse(raw);
    const canonical = `ton:${address.toString({ bounceable: true, testOnly: false, urlSafe: true })}`;
    expect(buildTokenId('ton', raw)).toBe(canonical);
    expect(buildTokenId('ton', address.toString({ bounceable: false, testOnly: true }))).toBe(canonical);
  });

  it('preserves case-sensitive mint addresses and validates lengths and Base58Check', () => {
    const first = base58FromUint8Array(new Uint8Array(32).fill(10));
    const second = base58FromUint8Array(new Uint8Array(32).fill(11));
    expect(buildTokenId('solana', first)).toBe(`solana:${first}`);
    expect(buildTokenId('solana', first)).not.toBe(buildTokenId('solana', second));
    expect(() => buildTokenId('solana', 'abc')).toThrow();
    expect(buildTokenId('tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t')).toBe('tron:TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t');
    expect(() => buildTokenId('tron', 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6a')).toThrow();
  });

  it('does not accept ambiguous separators or invalid addresses', () => {
    expect(parseTokenId('base:native:extra')).toBeUndefined();
    expect(parseTokenId('ethereum:0x1234')).toBeUndefined();
    expect(parseTokenId('toncoin')).toBeUndefined();
    expect(parseTokenId('bitcoin:native')).toEqual({ chain: 'bitcoin', address: undefined });
  });
});
