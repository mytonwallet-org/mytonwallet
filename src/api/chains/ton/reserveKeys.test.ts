import { Address, beginCell } from '@ton/core';
import { mnemonicNew } from '@ton/crypto';

import { buildReserveKeyBinding, rememberPreparedReserveKeyBinding } from './reserveKeyBinding';
import { decodeReserveKeyBinding } from './reserveKeyPreview';
import { deriveReserveKeyHashes } from './reserveKeys';

// Public fixtures only. Expected digests are SHA-512 of the raw public keys.
const NATIVE_WORDS = ('century property cereal retire proud umbrella combine pretty shop obscure tired once '
  + 'proof brave little siren ritual mass float ahead border shadow piano snap').split(' ');
const BIP39_WORDS = [...Array<string>(23).fill('abandon'), 'art'];
const WALLET = '0:007f71dc28e7578e06bd16bbe15361dddfa56a40222dc4910261e05aa6c14bce';

describe('Q-Day reserve key registration', () => {
  it('reproduces the native TON vector and unsigned registration cell', async () => {
    const hashes = await deriveReserveKeyHashes('ton', NATIVE_WORDS);
    expect(hashes.ml.toString('hex')).toBe('00342a64d9a6ca60c905b85054d21fbb9aefc1739d5d30e30de438480b4aea91'
      + '4631789af8f8ce3406aed9b9f50a0cc13d09806e267e00517058b95a99d264bc');
    expect(hashes.slh.toString('hex')).toBe('8e060ed8829e43ff0d7c3abd893fce1c5bac36f36ea473a4ef4932955203339f'
      + '891d8d6e23791bc660cbb7b11f7cfde0f345654c451d7d6e4e1cc6063150b4f2');
    const cell = buildReserveKeyBinding('mainnet', WALLET, hashes);
    expect(cell.bits.length).toBe(859);
    expect(cell.refs).toHaveLength(1);
    expect(cell.refs[0].bits.length).toBe(520);
    expect(cell.refs[0].refs).toHaveLength(0);
    expect(cell.hash().toString('hex')).toBe('14580f60e8ac59aa781df507237f422cdef57c9c3d083eaa0b1bfa31d65fbf6e');
    expect(buildReserveKeyBinding('testnet', WALLET, hashes).equals(cell)).toBe(false);
  });

  it('accepts every native TON phrase the importer accepts', async () => {
    const hashes = await deriveReserveKeyHashes('ton', await mnemonicNew(12));
    expect(hashes.ml).toHaveLength(64);
    expect(hashes.slh).toHaveLength(64);
    await expect(deriveReserveKeyHashes('ton', BIP39_WORDS)).rejects.toThrow();
  });

  it('reproduces BIP-39 commitments without an account index', async () => {
    const hashes = await deriveReserveKeyHashes('bip39', BIP39_WORDS);
    expect(hashes.ml.toString('hex')).toBe('8652504cb26a8abbbe5ca89416bf5ef74e4d27a9545abb99788ac187ccabb76e'
      + '07107dec6a8dc148a9b16d6b9dc910d3453a37b81c459d5c7e6f349f2aa874a6');
    expect(hashes.slh.toString('hex')).toBe('632939f1841e3403426bbef12a40558c62d1faf5501cced0b6705e72d0a46e11'
      + '34a778f3a57c8b744e22cc8b121be4399cd34fa9a05f978036f1a82ca3061b7a');
  });

  it('matches the TEP-911 BIP-39 vector and separates both commitments by account', async () => {
    const words = [...Array<string>(11).fill('abandon'), 'about'];
    const wallet = '0:47caefa86550c7458435fab2a51aaa47cb9c80a9a9cf062ac440d30d3a67c72e';
    const first = await deriveReserveKeyHashes('bip39', words, 0);
    const second = await deriveReserveKeyHashes('bip39', words, 1);
    expect(buildReserveKeyBinding('mainnet', wallet, first).hash().toString('hex'))
      .toBe('2d56c46b6cb090f8521274bab64442a026749696ae40cc7088b1153f42a8c8be');
    expect(second.ml.toString('hex')).toBe('e6023396a54145a4467837df88d0b732feeb72002ad98b632518f95dcad8a650'
      + 'ea1664d73ed1ed89f212f24e003aadfdc3db4d1558d47bfeceeef0910d836d60');
    expect(second.slh.toString('hex')).toBe('cd1cde7ec5dea0f48d0dcb539111da8cd233fdcfc2b74e110c1455bf2de0cc58'
      + '9a48f03788402846149e8e20a20cb5947a90de8c110a1b948892a4cf9d9dfa8d');
  }, 15_000);

  it.each(['mainnet', 'testnet'] as const)('decodes %s commitments with leading zero bytes', (network) => {
    const hashes = { ml: Buffer.alloc(64), slh: Buffer.alloc(64, 255) };
    hashes.ml[63] = 0x9a;
    const body = buildReserveKeyBinding(network, WALLET, hashes);
    const boc = body.toBoc().toString('base64');
    expect(decodeReserveKeyBinding(network, WALLET, boc)).toBeUndefined();
    rememberPreparedReserveKeyBinding(network, WALLET, body);
    expect(decodeReserveKeyBinding(network, WALLET, boc)).toEqual({
      networkGlobalId: network === 'mainnet' ? -239 : -3,
      wallet: Address.parse(WALLET).toString({ bounceable: false, testOnly: network === 'testnet' }),
      mlHash: hashes.ml.toString('hex'),
      slhHash: hashes.slh.toString('hex'),
    });
    expect(decodeReserveKeyBinding(network, `0:${'12'.repeat(32)}`, boc)).toBeUndefined();
    expect(decodeReserveKeyBinding(network === 'mainnet' ? 'testnet' : 'mainnet', WALLET, boc)).toBeUndefined();
    const trailing = beginCell().storeSlice(body.beginParse()).storeBit(0).endCell();
    expect(decodeReserveKeyBinding(network, WALLET, trailing.toBoc().toString('base64'))).toBeUndefined();
    expect(decodeReserveKeyBinding(network, WALLET, 'invalid')).toBeUndefined();
    const foreign = buildReserveKeyBinding(network, WALLET, { ml: Buffer.alloc(64, 1), slh: Buffer.alloc(64, 2) });
    expect(decodeReserveKeyBinding(network, WALLET, foreign.toBoc().toString('base64'))).toBeUndefined();
  });
});
