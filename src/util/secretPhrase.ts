import { getSecretPhraseWordList, hasSecretPhrase } from '../api/agentV2/secretPhrase';
import { getSupportedChains } from './chain';
import { isValidAddress } from './isValidAddress';

export const WEB_SCHEME_REGEX = /^https?:\/\//i;

const PERCENT_ESCAPES_REGEX = /(?:%[\da-f]{2})+/gi;
const WORD_REGEX = /\p{L}+/gu;
// So many wordlist words in a row are rare in a query, and fewer words of a 12-word phrase leave at least 7 unknown
const MIN_PHRASE_PART_WORDS = 6;
// More hex digits than an EVM address has, which stays searchable, while the rest of a key stays unknown
const MIN_PRIVATE_KEY_PART_LENGTH = 41;
// The private key the app imports, a part of it or the key with digits added, also glued to a label
const PRIVATE_KEY_PART_REGEX = new RegExp(`[\\da-f]{${MIN_PRIVATE_KEY_PART_LENGTH},}`, 'i');
// The parts of a query or a link between spaces and URL delimiters
const TEXT_PART_REGEX = /[^\s/?#&=]+/g;
const HEX_RUN_REGEX = /^(?:0x)?[\da-f]+$/i;

/**
 * Whether the text holds a recovery phrase, as typed or with its URL escapes decoded. A link can join the words with
 * escapes such as `%2C` or `%0A`, whose letters the detector would take for words of their own. A link can also be
 * encoded more than once, so the text is decoded again until nothing changes. Each decoding makes the text shorter.
 */
export function getHasSecretPhrase(text: string) {
  const wordList = getSecretPhraseWordList();

  return getHasDecodedVariant(text, (variant) => hasSecretPhrase(variant, wordList));
}

/**
 * Whether the text may hold a secret, as typed or decoded the same way: a private key, as 41 or more hex digits in a
 * row, or a part of a recovery phrase, 6 wordlist words in a row. A secret typed bit by bit, or a pasted one with its
 * end removed or a digit added, still holds such a run.
 */
export function getHasSecretPart(text: string) {
  const wordList = getSecretPhraseWordList();

  return getHasDecodedVariant(text, (variant) => {
    if (PRIVATE_KEY_PART_REGEX.test(removeAddresses(variant))) return true;

    let wordCount = 0;
    for (const [word] of variant.matchAll(WORD_REGEX)) {
      wordCount = wordList.has(word.toLowerCase()) ? wordCount + 1 : 0;
      if (wordCount >= MIN_PHRASE_PART_WORDS) return true;
    }

    return false;
  });
}

/**
 * Whether the text that the user sends on purpose, to open a link, search the web or ask the Agent, may hold a secret.
 * A link with a scheme names a page, whose path often joins words or holds a hash, as a link of an explorer does, so
 * only a whole recovery phrase stops it. Any other text is checked as by `getHasSecretPart`.
 *
 * The iOS and Android apps don't ask about a text shorter than 23 characters, the length of 6 words of 3 letters with
 * the characters between them, as no shorter text holds a secret.
 */
export function getHasSentSecret(text: string) {
  return WEB_SCHEME_REGEX.test(text) ? getHasSecretPhrase(text) : getHasSecretPart(text);
}

function getHasDecodedVariant(text: string, check: (variant: string) => boolean) {
  let variant = text;
  let previousVariant: string | undefined;

  while (variant !== previousVariant) {
    if (check(variant)) return true;

    previousVariant = variant;
    variant = decodeEscapes(variant);
  }

  return false;
}

// An address of a network, such as a raw TON address of 64 hex digits after `0:`, is no key. A run of hex digits alone
// stays even where a network takes it for an address, as a key part of 48 digits looks like a TON address.
function removeAddresses(text: string) {
  return text.replace(TEXT_PART_REGEX, (part) => (
    !HEX_RUN_REGEX.test(part) && getSupportedChains().some((chain) => isValidAddress(part, chain)) ? ' ' : part
  ));
}

// Each run of escapes decodes on its own, so a malformed one elsewhere does not stop the rest. A run that is not
// valid UTF-8 separates the words around it, as any other character that is not a letter does.
function decodeEscapes(text: string) {
  return text.replace(PERCENT_ESCAPES_REGEX, (escapes) => {
    try {
      return decodeURIComponent(escapes);
    } catch {
      return ' ';
    }
  });
}
