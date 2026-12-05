/**
 * JSON for command results. Big integers become decimal strings: they are raw base units that must not lose
 * precision, and the SDK's global `BigInt.prototype.toJSON` would tag them with a prefix meant for its own storage.
 */
export function serializeResult(value: unknown, space?: number) {
  return JSON.stringify(value, replaceBigInt, space);
}

export function toIsoTime(timestamp: number | undefined) {
  return timestamp === undefined ? undefined : new Date(timestamp).toISOString();
}

function replaceBigInt(this: Record<string, unknown>, key: string, value: unknown) {
  // `JSON.stringify` calls `toJSON` before the replacer, so the original value is read from the holder
  const original = key ? this[key] : value;

  return typeof original === 'bigint' ? original.toString() : value;
}
