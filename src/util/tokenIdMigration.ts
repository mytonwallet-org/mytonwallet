import { TOKEN_ADDRESS_FORMAT_BY_CHAIN } from '../api/types/misc';

import legacyTokenIds from './legacyTokenIds.json';
import { buildTokenId, parseTokenId } from './tokenId';

type TokenMetadata = {
  tokenId?: string;
  slug?: string;
  chain?: string;
  blockchain?: string;
  tokenAddress?: string;
  minterAddress?: string;
  contract?: string;
};

export type DeferredTokenReference = {
  path: string[];
  value: unknown;
  isMapEntry?: boolean;
  isRecord?: boolean;
  attempts?: number;
};
type TokenIdMigration = {
  value: unknown;
  aliases: Record<string, string>;
  deferred: DeferredTokenReference[];
};

const ITEM_PREFIX = 'staking-';
// Perps price history shares the token price history map under market keys that are not token identities
const PERPS_KEY_PREFIX = 'perps:';
// A reference restored from no later metadata within these launches is dropped from the journal
const MAX_DEFERRED_ATTEMPTS = 3;
// Path parts that would reach a prototype instead of the state
const UNSAFE_PATH_PARTS = new Set(['__proto__', 'constructor', 'prototype']);
const LIST_INDEX_REGEX = /^(0|[1-9]\d*)$/;
// The token fields of a restored record, as a token or an activity, or a swap's pair; the app journals no other record
const RECORD_IDENTITY_FIELDS = ['tokenId', 'from', 'to'];
const EXTERNAL_ASSET_ID = /^[a-z0-9][a-z0-9._-]*$/;
// The backend's legacy slug keeps this many alphanumerics of the address
const LEGACY_SLUG_ADDRESS_LENGTH = 10;
const UNCHANGED_FIELDS = new Set(['cmcSlug', 'cmcSlugs']);
const TOKEN_MAP_FIELDS = /(?:BySlug|bySlug|ByTokenId|byTokenId)$/;
const TOKEN_LIST_FIELDS = /(?:Slugs|slugs|TokenIds|tokenIds|ItemIds|itemIds)$/;
const TOKEN_FIELD = /(?:Slug|slug|TokenId|tokenId)$/;
// A field name, as opposed to a map key such as an address, hash or URL that happens to contain "slug"
const LEGACY_TOKEN_FIELD = /^(?:slugs?|[a-z][A-Za-z]*(?:Slug|TokenId)s?(?:[A-Z][A-Za-z]*)?)$/;

/** Full cached metadata owns its old key; conflicting owners remain unresolved */
export function buildLegacyTokenAliases(metadata: unknown[], knownAliases: Record<string, string> = {}) {
  const aliases: Record<string, string> = { ...legacyTokenIds, ...knownAliases };
  for (const [identifier, tokenId] of Object.entries(aliases)) {
    if (identifier === tokenId && parseTokenId(identifier)) delete aliases[identifier];
  }
  const owners = new Set(Object.keys(aliases));
  const ambiguous = new Set<string>();
  const candidates = new Map<string, Set<string>>();
  const records: TokenMetadata[] = [];
  metadata.forEach((entry) => collectMetadata(entry, records));
  for (const token of records) {
    const chain = token.chain ?? token.blockchain;
    const address = token.tokenAddress ?? token.minterAddress ?? token.contract;
    const oldId = token.slug ?? token.tokenId;
    const tokenId = getRecordTokenId(token);
    if (!chain || !tokenId) continue;
    try {
      if (oldId && oldId !== tokenId && !ambiguous.has(oldId)) {
        if (aliases[oldId] && aliases[oldId] !== tokenId) {
          delete aliases[oldId];
          ambiguous.add(oldId);
        } else {
          aliases[oldId] = tokenId;
          owners.add(oldId);
        }
      }
      if (!address) continue;
      for (const sourceAddress of [address, tokenId.slice(tokenId.indexOf(':') + 1)]) {
        const key = sourceAddress.replace(/[^a-z\d]/gi, '').toLowerCase();
        // The backend's own slug, `<chain>-<first 10 alphanumerics>` (`buildTokenSlug`), owned only when unambiguous
        for (const alias of [`${chain}-${key}`, `${chain}-${key.slice(0, LEGACY_SLUG_ADDRESS_LENGTH)}`]) {
          const values = candidates.get(alias) ?? new Set<string>();
          values.add(tokenId);
          candidates.set(alias, values);
        }
      }
    } catch {
      // An invalid cached address cannot identify an asset
    }
  }
  for (const [alias, values] of candidates) {
    if (!owners.has(alias) && !ambiguous.has(alias) && values.size === 1) aliases[alias] = [...values][0];
  }
  return aliases;
}

/** Unknown references stay in a deferred journal, never in the active asset model and never guessed from a prefix. */
export function migrateTokenIdentifiers(
  value: unknown,
  metadata: unknown[] = [],
  knownAliases: Record<string, string> = {},
): TokenIdMigration {
  return migrateWithAliases(value, buildLegacyTokenAliases([value, ...metadata], knownAliases));
}

function migrateWithAliases(value: unknown, aliases: Record<string, string>): TokenIdMigration {
  const deferred: DeferredTokenReference[] = [];
  return { value: walk(value, []), aliases, deferred };

  function resolve(identifier: string): string | undefined {
    if (parseTokenId(identifier) || identifier.startsWith(PERPS_KEY_PREFIX)) return identifier;
    if (identifier.startsWith(ITEM_PREFIX)) {
      const underlying = resolve(identifier.slice(ITEM_PREFIX.length));
      return underlying ? `${ITEM_PREFIX}${underlying}` : undefined;
    }
    return aliases[identifier];
  }

  function walk(input: unknown, path: string[], isTokenMap = false, isTokenListMap = false): unknown {
    if (Array.isArray(input)) {
      if (!isTokenListMap) {
        return input.flatMap((item, index) => {
          const migrated = walk(item, [...path, String(index)]);
          return migrated === undefined ? [] : [migrated];
        });
      }
      return input.flatMap((item, index) => {
        const id = typeof item === 'string' ? resolve(item) : undefined;
        if (!id) deferred.push({ path: [...path, String(index)], value: item });
        return id ? [id] : [];
      });
    }
    if (!input || typeof input !== 'object') return input;
    if (path[path.length - 2] === 'entriesByLanguage' || (path.includes('balances') && Object.keys(input).length
      && Object.values(input).every((amount) => ['string', 'number', 'bigint'].includes(typeof amount)))) {
      isTokenMap = true;
    }
    const result: Record<string, unknown> = {};
    const ownTokenId = getMetadataTokenId(input);
    const isSwap = ('kind' in input && input.kind === 'swap')
      || ('cex' in input && 'fromAmount' in input) || ('traceId' in input && 'swapIds' in input);
    const record = input as Record<string, unknown>;
    const identityFields = isSwap ? ['from', 'to'] : ['slug', 'tokenId'];
    if (!ownTokenId && identityFields.some((key) => typeof record[key] === 'string' && !resolve(record[key]))) {
      deferred.push({ path, value: input, isRecord: true });
      return undefined;
    }
    for (const [key, entry] of Object.entries(input)) {
      const nextKey = isTokenMap ? getMetadataTokenId(entry) ?? resolve(key) : renameLegacyTokenField(key);
      if (nextKey === undefined) {
        deferred.push({ path: [...path, key], value: entry, isMapEntry: true });
        continue;
      }
      const nextPath = [...path, nextKey];
      if (!UNCHANGED_FIELDS.has(key) && TOKEN_LIST_FIELDS.test(key) && Array.isArray(entry)) {
        result[nextKey] = entry.flatMap((identifier, index) => {
          const tokenId = typeof identifier === 'string' ? resolve(identifier) : undefined;
          if (!tokenId) deferred.push({ path: [...nextPath, String(index)], value: identifier });
          return tokenId ? [tokenId] : [];
        });
      } else if (!UNCHANGED_FIELDS.has(key) && TOKEN_LIST_FIELDS.test(key)
        && entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const values: Record<string, string> = {};
        for (const [side, identifier] of Object.entries(entry)) {
          const id = typeof identifier === 'string' ? resolve(identifier) : undefined;
          if (id) values[side] = id;
          else deferred.push({ path: [...nextPath, side], value: identifier });
        }
        result[nextKey] = values;
      } else if (!UNCHANGED_FIELDS.has(key) && (TOKEN_FIELD.test(key) || (isSwap && (key === 'from' || key === 'to')))
        && typeof entry === 'string') {
        const tokenId = (key === 'slug' || key === 'tokenId') ? ownTokenId ?? resolve(entry) : resolve(entry);
        if (tokenId) result[nextKey] = tokenId;
        else deferred.push({ path: nextPath, value: entry });
      } else {
        const isMetadataMap = Boolean(entry && typeof entry === 'object' && !Array.isArray(entry)
          && Object.values(entry).some((row) => getMetadataTokenId(row) !== undefined));
        const migrated = walk(entry, nextPath, TOKEN_MAP_FIELDS.test(key) || isMetadataMap || (nextKey === 'balances'
          && Boolean(
            entry && typeof entry === 'object'
            && Object.values(entry).every((amount) => typeof amount === 'string' || typeof amount === 'number'),
          )), isTokenListMap || /TokenIdsBy/.test(nextKey));
        if (migrated !== undefined) result[nextKey] = migrated;
      }
    }
    return result;
  }
}

/** Restores only absent values when full metadata becomes available, without overwriting later user edits */
export function restoreDeferredTokenReferences<T>(
  value: T, deferred: DeferredTokenReference[], aliases: Record<string, string>,
): { value: T; deferred: DeferredTokenReference[] } {
  const remaining: DeferredTokenReference[] = [];
  // Only metadata with a chain adds aliases, so other entries share one table instead of rebuilding it each time
  const sharedAliases = buildLegacyTokenAliases([], aliases);
  for (const reference of deferred) {
    if (!getIsRestorableReference(reference)) continue;
    const { path, isMapEntry, isRecord } = reference;
    const key = path[path.length - 1];
    const source = isRecord ? reference.value : isMapEntry ? { byTokenId: { [key]: reference.value } }
      : { tokenId: reference.value };
    const records: TokenMetadata[] = [];
    collectMetadata(source, records);
    const migrated = records.some((record) => record.chain ?? record.blockchain)
      ? migrateTokenIdentifiers(source, [], aliases)
      : migrateWithAliases(source, sharedAliases);
    if (migrated.deferred.length) {
      const attempts = (reference.attempts ?? 0) + 1;
      if (attempts < MAX_DEFERRED_ATTEMPTS) remaining.push({ ...reference, attempts });
      continue;
    }
    let target: any = value;
    for (const part of path.slice(0, -1)) target = target?.[part];
    if (!target || typeof target !== 'object') continue;
    if (Array.isArray(target) && !LIST_INDEX_REGEX.test(key)) continue;
    if (isRecord) {
      const record = migrated.value as Record<string, unknown>;
      if (!RECORD_IDENTITY_FIELDS.some((field) => typeof record[field] === 'string')) continue;
      if (Array.isArray(target)) {
        const identity = record.id ?? record.tokenId;
        if (!target.some((entry) => (entry?.id ?? entry?.tokenId) === identity)) {
          target.splice(Math.min(Number(key), target.length), 0, record);
        }
      } else if (!(key in target)) target[key] = migrated.value;
    } else if (isMapEntry) {
      for (const [id, entry] of Object.entries((migrated.value as any).byTokenId)) {
        if (!(id in target)) target[id] = entry;
      }
    } else {
      const id = (migrated.value as any).tokenId;
      if (typeof id !== 'string') continue;
      if (Array.isArray(target)) {
        if (!target.includes(id)) target.splice(Math.min(Number(key), target.length), 0, id);
      } else if (!(key in target)) target[key] = id;
    }
  }
  return { value, deferred: remaining };
}

/** The app writes no reference that fails this, but a damaged or edited storage can */
function getIsRestorableReference(reference: unknown): reference is DeferredTokenReference {
  if (!reference || typeof reference !== 'object') return false;

  const { path, value, isRecord, attempts } = reference as Partial<DeferredTokenReference>;
  if (!Array.isArray(path) || !path.length) return false;
  if (!path.every((part) => typeof part === 'string' && !UNSAFE_PATH_PARTS.has(part))) return false;
  if (attempts !== undefined && !(Number.isInteger(attempts) && attempts >= 0)) return false;

  return isRecord ? Boolean(value) && typeof value === 'object' && !Array.isArray(value) : value !== undefined;
}

function collectMetadata(value: unknown, records: TokenMetadata[]) {
  if (!value || typeof value !== 'object') return;
  if (!Array.isArray(value) && ('slug' in value || 'tokenId' in value)) records.push(value as TokenMetadata);
  Object.values(value).forEach((child) => collectMetadata(child, records));
}

function renameLegacyTokenField(field: string) {
  if (UNCHANGED_FIELDS.has(field) || !LEGACY_TOKEN_FIELD.test(field)) return field;
  const itemFields: Record<string, string> = {
    pinnedSlugs: 'pinnedItemIds', pinnedTokenIds: 'pinnedItemIds',
    alwaysHiddenSlugs: 'alwaysHiddenItemIds', alwaysHiddenTokenIds: 'alwaysHiddenItemIds',
    alwaysShownSlugs: 'alwaysShownItemIds', alwaysShownTokenIds: 'alwaysShownItemIds',
  };
  if (itemFields[field]) return itemFields[field];
  return field
    .replace(/token(In|Out)Slug/g, 'token$1Id')
    .replace(/TokenSlugs/g, 'TokenIds').replace(/TokenSlug/g, 'TokenId')
    .replace(/tokenSlugs/g, 'tokenIds').replace(/tokenSlug/g, 'tokenId')
    .replace(/Slugs/g, 'TokenIds').replace(/Slug/g, 'TokenId')
    .replace(/slugs/g, 'tokenIds').replace(/slug/g, 'tokenId');
}

export function resolveLegacyTokenIdentifier(
  identifier: string, metadata: unknown[] = [], aliases: Record<string, string> = {},
) {
  if (parseTokenId(identifier)) return identifier;
  return canonicalizeTokenId(identifier) ?? buildLegacyTokenAliases(metadata, aliases)[identifier] ?? identifier;
}

/** A token ID that spells its address another way: a lower-case EVM address, or a non-bounceable or raw TON one */
function canonicalizeTokenId(identifier: string) {
  const separator = identifier.indexOf(':');
  const chain = identifier.slice(0, separator);
  if (separator < 1 || !(chain in TOKEN_ADDRESS_FORMAT_BY_CHAIN)) return undefined;
  try {
    return buildTokenId(chain, identifier.slice(separator + 1));
  } catch {
    return undefined;
  }
}

function getMetadataTokenId(input: unknown) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return undefined;
  const metadata = input as TokenMetadata;
  if (!metadata.slug && !metadata.tokenId) return undefined;
  return getRecordTokenId(metadata);
}

/**
 * Mirrors the backend ID: an address chain takes the canonical address, and a non-native asset on a chain without
 * an address standard takes its legacy asset ID as the suffix. Native coins come from the legacy map
 */
function getRecordTokenId(metadata: TokenMetadata) {
  const chain = metadata.chain ?? metadata.blockchain;
  const address = metadata.tokenAddress ?? metadata.minterAddress ?? metadata.contract;
  const oldId = metadata.slug ?? metadata.tokenId;
  if (!chain) return undefined;
  try {
    if (address) return buildTokenId(chain, address);
    if (oldId && oldId !== 'native' && !(oldId in legacyTokenIds) && EXTERNAL_ASSET_ID.test(oldId)
      && !(chain in TOKEN_ADDRESS_FORMAT_BY_CHAIN)) {
      return buildTokenId(chain, oldId);
    }
  } catch {
    // An invalid cached address cannot identify an asset
  }
  return undefined;
}
