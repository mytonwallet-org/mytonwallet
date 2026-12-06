import { buildReserveKeyBinding } from './reserveKeyBinding';
import { deriveReserveKeyHashes } from './reserveKeys';

// Public fixtures only. The native vector is also shared with the OpenSSL implementation.
const NATIVE_WORDS = ('century property cereal retire proud umbrella combine pretty shop obscure tired once '
  + 'proof brave little siren ritual mass float ahead border shadow piano snap').split(' ');
const BIP39_WORDS = [...Array<string>(23).fill('abandon'), 'art'];
const WALLET = '0:007f71dc28e7578e06bd16bbe15361dddfa56a40222dc4910261e05aa6c14bce';

describe('Q-Day reserve key registration', () => {
  it('reproduces the native TON vector and unsigned registration cell', async () => {
    const hashes = await deriveReserveKeyHashes('ton', NATIVE_WORDS);
    expect(hashes.ml.toString('hex')).toBe('7d6eb0d31ed1d0f7e1e0d8f9a14393b19d8012839f853b6cca00fa216d273193');
    expect(hashes.slh.toString('hex')).toBe('0c64005c721ef45377a68c08d55ce5f9b0b02b7784685e95cab78c186faf8661');
    const cell = buildReserveKeyBinding('mainnet', WALLET, hashes);
    expect(cell.bits.length).toBe(867);
    expect(cell.refs).toHaveLength(0);
    expect(cell.hash().toString('hex')).toBe('cd1e60bfe1b737ad957a7a597af639daad5185313099c3749295b3269c20e332');
    expect(buildReserveKeyBinding('testnet', WALLET, hashes).equals(cell)).toBe(false);
  });

  it('derives both BIP-39 keys from the root before the TON account path', async () => {
    const hashes = await deriveReserveKeyHashes('bip39', BIP39_WORDS);
    expect(hashes.ml.toString('hex')).toBe('565973328f3170d3742bcdb730eadb9ca9f5aff2941aa74c91c407998d96b0df');
    expect(hashes.slh.toString('hex')).toBe('988fac03ba24919357b24ad1e1d9b2dd9e4e02de4411f62ba6d743fdc2171406');
  });
});
