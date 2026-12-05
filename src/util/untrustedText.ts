import { shortenAddress } from './shortenAddress';

/**
 * Display helpers for text that comes from outside the wallet, such as token, NFT and account names: anyone can
 * mint a token with a misleading name. The results are safe to show a person or hand to a language model.
 */

/** Normalizes the text, drops control and invisible formatting characters (bidi overrides included), and caps it */
export function sanitizeText(value: string, maxLength: number) {
  return value.normalize('NFC').replace(/[\p{Cc}\p{Cf}]/gu, '').replace(/\s+/gu, ' ')
    .trim().slice(0, maxLength) || 'Unknown';
}

/** Shortens an address or hash to its ends, which is enough to tell identifiers apart */
export function maskIdentifier(value: string) {
  const sanitized = sanitizeText(value, 256);
  const masked = shortenAddress(sanitized, 8, 8);
  if (masked && masked !== sanitized) return masked.slice(0, 80);
  if (sanitized.length > 8) return `${sanitized.slice(0, 4)}…${sanitized.slice(-4)}`.slice(0, 80);
  return `${sanitized.slice(0, 2)}…${sanitized.slice(-2)}`.padEnd(5, '•').slice(0, 80);
}

/**
 * Sanitizes a display name, falling back when the name contains one of the given identifiers or anything that
 * looks like an address, hash or key: such a name can pass itself off as the identifier it hides.
 */
export function safeHumanDisplay(
  value: string | undefined,
  fallback: string,
  maxLength: number,
  sensitiveIdentifiers: string[] = [],
) {
  const display = sanitizeText(value || fallback, maxLength);
  if (
    sensitiveIdentifiers.some((identifier) => (
      normalizeIdentifierDisplay(display).includes(normalizeIdentifierDisplay(identifier))
    ))
    || containsSensitiveIdentifier(display)
  ) return sanitizeText(fallback, maxLength);
  return display;
}

function containsSensitiveIdentifier(value: string) {
  return /(?:0[xX][A-Fa-f0-9]{40}|[A-Fa-f0-9]{64}|[A-Za-z0-9+/_-]{43,126}={0,2}|[1-9A-HJ-NP-Za-km-z]{32,44})/u
    .test(value);
}

function normalizeIdentifierDisplay(value: string) {
  return value.normalize('NFKC').toLocaleLowerCase('en-US');
}
