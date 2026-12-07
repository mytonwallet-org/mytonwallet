import { getHasSecretPart, getHasSecretPhrase, getHasSentSecret } from './secretPhrase';

const SECRET_WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');

it.each([
  ['commas', '%2C'],
  ['line breaks', '%0A'],
  ['spaces', '%20'],
  ['plus signs', '+'],
  ['twice encoded commas', '%252C'],
  ['lowercase escapes', '%2c'],
])('finds a phrase in a link that joins its words with %s', (_, separator) => {
  expect(getHasSecretPhrase(`https://example.com/?q=${SECRET_WORDS.join(separator)}`)).toBe(true);
});

it('finds a phrase next to a malformed escape and does not throw on one', () => {
  const words = SECRET_WORDS.join('%2C');

  expect(getHasSecretPhrase(`https://example.com/100%/${words}`)).toBe(true);
  expect(getHasSecretPhrase(`https://example.com/%E0%A4%A/${words}`)).toBe(true);
  expect(getHasSecretPhrase(SECRET_WORDS.join('%FF'))).toBe(true);
  expect(getHasSecretPhrase('https://example.com/%zz%E0%A4%A')).toBe(false);
});

it('finds no phrase in a link of fewer words', () => {
  expect(getHasSecretPhrase(`https://example.com/?q=${SECRET_WORDS.slice(0, 11).join('%2C')}`)).toBe(false);
});

it('finds a part of a phrase in 6 wordlist words in a row, as typed or in a link', () => {
  expect(getHasSecretPart(SECRET_WORDS.slice(0, 6).join(' '))).toBe(true);
  expect(getHasSecretPart(`https://example.com/?q=${SECRET_WORDS.slice(0, 6).join('%2C')}`)).toBe(true);
  expect(getHasSecretPart(SECRET_WORDS.slice(0, 5).join(' '))).toBe(false);
  expect(getHasSecretPart(`${SECRET_WORDS.slice(0, 5).join(' ')} usdt ${SECRET_WORDS[5]}`)).toBe(false);
  // Queries of a few wordlist words, as people type them
  // The shortest text with a secret, whose length the iOS and Android apps know
  expect(getHasSecretPart('act add age aim air all')).toBe(true);
  expect(getHasSecretPart('usual gas fee price')).toBe(false);
  expect(getHasSecretPart('open trade market order')).toBe(false);
});

it('stops a link with a scheme only by a whole phrase, and any other text by a part of a secret too', () => {
  const key = 'a1'.repeat(32);

  expect(getHasSentSecret(`https://etherscan.io/tx/0x${key}`)).toBe(false);
  expect(getHasSentSecret(`https://example.com/${SECRET_WORDS.slice(0, 6).join('-')}`)).toBe(false);
  expect(getHasSentSecret(`https://example.com/?q=${SECRET_WORDS.join('%2C')}`)).toBe(true);
  expect(getHasSentSecret(`etherscan.io/tx/0x${key}`)).toBe(true);
  expect(getHasSentSecret(SECRET_WORDS.slice(0, 6).join(' '))).toBe(true);
});

it('finds a private key, its part or a longer run, also glued to a label, but not an EVM or a raw TON address', () => {
  const key = 'a1'.repeat(32);

  expect(getHasSecretPart(key)).toBe(true);
  expect(getHasSecretPart(`0x${key.toUpperCase()}`)).toBe(true);
  expect(getHasSecretPart(`my key ${key}`)).toBe(true);
  expect(getHasSecretPart(key.slice(0, 63))).toBe(true);
  expect(getHasSecretPart(key.slice(0, 41))).toBe(true);
  // As long as a TON address, which the key part is not
  expect(getHasSecretPart(key.slice(0, 48))).toBe(true);
  expect(getHasSecretPart(`0x${key.slice(0, 40)}`)).toBe(false);
  expect(getHasSecretPart(`0:${key}`)).toBe(false);
  expect(getHasSecretPart(`https://tonviewer.com/0:${key}`)).toBe(false);
  expect(getHasSecretPart(`key:${key}`)).toBe(true);
  expect(getHasSecretPart(`privatekey${key}`)).toBe(true);
  expect(getHasSecretPart(`PrivateKey0x${key}g`)).toBe(true);
  expect(getHasSecretPart(`0:${key}f`)).toBe(true);
  expect(getHasSecretPart(`${key}f`)).toBe(true);
  expect(getHasSecretPart(key.repeat(2))).toBe(true);
});
