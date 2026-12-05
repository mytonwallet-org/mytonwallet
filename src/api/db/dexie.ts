import type { Table } from 'dexie';
import Dexie from 'dexie';

import type { ApiTokenWithPrice } from '../types';
import type { ApiDbNft } from './types';

import legacyTokenIds from '../../util/legacyTokenIds.json';
import { buildLegacyTokenAliases, migrateTokenIdentifiers } from '../../util/tokenIdMigration';
import { DbRepository } from './repository';

const DB_NAME = 'tables';

export class ApiDb extends Dexie {
  nfts!: Table<ApiDbNft>;

  tokensByTokenId!: Table<ApiTokenWithPrice>;

  tokenAliases!: Table<{ legacyId: string; tokenId: string }>;

  constructor() {
    super(DB_NAME);
    this.version(1).stores({
      nfts: '[accountId+address], accountId, address, collectionAddress',
    });
    this.version(2).stores({
      sseConnections: '&clientId',
    });
    this.version(3).stores({
      tokens: 'tokenAddress, chain, &slug',
    });
    this.version(4).upgrade((tx) => {
      return tx.table('tokens').clear();
    });
    this.version(5).stores({
      // eslint-disable-next-line no-null/no-null
      nfts: null,
      // eslint-disable-next-line no-null/no-null
      sseConnections: null,
    });
    this.version(6).upgrade((tx) => {
      return tx.table<ApiTokenWithPrice & { price?: number }>('tokens').toCollection().modify((token) => {
        delete token.price;
      });
    });
    // A cached jetton image may be a direct link to the host chosen by the token issuer, which exposes the user's
    // IP address. The next token fetch replaces it with a Toncenter proxy link, or with no image at all.
    this.version(7).upgrade((tx) => {
      return tx.table<ApiTokenWithPrice>('tokens').toCollection().modify((token) => {
        if (token.chain === 'ton' && !token.isFromBackend) delete token.image;
      });
    });
    // One address may hold a token on several chains, and the cache keeps each under its own tokenId, so the rows are
    // keyed by tokenId. IndexedDB cannot change the key of a table, so they move to a new one.
    this.version(8).stores({
      // eslint-disable-next-line no-null/no-null
      tokens: null,
      tokensBySlug: 'slug, tokenAddress, chain',
    }).upgrade(async (tx) => {
      const tokens = await tx.table<ApiTokenWithPrice>('tokens').toArray();
      await tx.table<ApiTokenWithPrice>('tokensBySlug').bulkPut(tokens);
    });
    this.version(9).stores({
      // eslint-disable-next-line no-null/no-null
      tokensBySlug: null,
      tokensByTokenId: 'tokenId, tokenAddress, chain',
      tokenAliases: 'legacyId',
    }).upgrade(async (tx) => {
      const tokens = await tx.table('tokensBySlug').toArray();
      const aliases = buildLegacyTokenAliases(tokens);
      const migrated = migrateTokenIdentifiers(
        { tokens: Object.fromEntries(tokens.map((token) => [token.slug, token])) },
        tokens,
      );
      await tx.table('tokensByTokenId').bulkPut(
        Object.values((migrated.value as { tokens: Record<string, ApiTokenWithPrice> }).tokens),
      );
      await tx.table('tokenAliases').bulkPut(
        Object.entries(aliases)
          .filter(([legacyId, tokenId]) => (legacyTokenIds as Record<string, string>)[legacyId] !== tokenId)
          .map(([legacyId, tokenId]) => ({ legacyId, tokenId })),
      );
    });
  }
}

// Air never reads this cache, and its build must be able to drop this module together with the `dexie`
// package. `/* @__PURE__ */` lets the bundler delete the call below when `tokenRepository` is unused, but
// only the call itself: its arguments would still run. Written inline as
// `new DbRepository(new ApiDb().tokensByTokenId)`, the database construction would stay in the bundle, so it lives
// inside a function that takes no arguments.
export const tokenRepository = /* @__PURE__ */ createTokenRepository();

function createTokenRepository() {
  return new DbRepository(new ApiDb().tokensByTokenId);
}

export async function loadLegacyTokenAliases() {
  const db = new ApiDb();
  try {
    const aliases = await db.tokenAliases.toArray();
    return Object.fromEntries(aliases.map(({ legacyId, tokenId }) => [legacyId, tokenId]));
  } finally {
    db.close();
  }
}
