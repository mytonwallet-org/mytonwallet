import { buildTokenId } from '../../util/tokenId';
import { migratePersistedTokenIdentifiers } from './tokenIdentityMigration';

const ADDRESS = '0x00000000efe302beaa2b3e6e1b18d08d69a9012a';
const OLD_ID = 'base-0x00000000';
const ID = buildTokenId('base', ADDRESS);

describe('native public storage migration boundary', () => {
  it('migrates with a journal that is no list, as a damaged storage leaves it', () => {
    const migrated = JSON.parse(migratePersistedTokenIdentifiers(JSON.stringify({ pinnedSlugs: ['toncoin'] }), '{}'));

    expect(migrated).toMatchObject({ value: { pinnedItemIds: ['ton:native'] }, deferred: [] });
  });

  it('uses the preserved pre-migration metadata, keeps settings/order/details and is restart-safe', () => {
    const metadata = { tokens: { [OLD_ID]: { slug: OLD_ID, chain: 'base', tokenAddress: ADDRESS } } };
    const source = {
      cache: {
        tokens: metadata.tokens,
        tokenDetails: {
          entriesByLanguage: { en: { [OLD_ID]: { details: { description: 'Saved details' }, fetchedAt: 123 } } },
          recentTokenSlugsByAccountId: { '0-mainnet': [OLD_ID, 'toncoin'] },
        },
        'exploreHistory.0-mainnet': { recentTokenSlugs: [OLD_ID], searchHistory: [{ title: 'Keep' }] },
      },
      database: { account_activities: { '0-mainnet': { 1: { byId: { tx: { slug: OLD_ID } } } } } },
    };
    const first = JSON.parse(migratePersistedTokenIdentifiers(JSON.stringify(source)));
    expect(first.deferred).toEqual([]);
    expect(first.aliases[OLD_ID]).toBe(ID);
    expect(first.value.cache.tokenDetails).toEqual({
      entriesByLanguage: { en: { [ID]: { details: { description: 'Saved details' }, fetchedAt: 123 } } },
      recentTokenIdsByAccountId: { '0-mainnet': [ID, 'ton:native'] },
    });
    expect(first.value.cache['exploreHistory.0-mainnet']).toEqual({
      recentTokenIds: [ID], searchHistory: [{ title: 'Keep' }],
    });
    expect(first.value.database.account_activities['0-mainnet']['1'].byId.tx).toEqual({ tokenId: ID });
    const second = JSON.parse(migratePersistedTokenIdentifiers(
      JSON.stringify(first.value), JSON.stringify(first.deferred), first.aliases,
    ));
    expect(second.value).toEqual(first.value);
    expect(second.deferred).toEqual([]);
  });

  it('preserves an unresolvable preference in the journal rather than guessing a current short-prefix owner', () => {
    const source = { pinnedSlugs: [OLD_ID, 'toncoin'] };
    const result = JSON.parse(migratePersistedTokenIdentifiers(JSON.stringify(source)));
    expect(result.value).toEqual({ pinnedItemIds: ['ton:native'] });
    expect(result.deferred).toEqual([{ path: ['pinnedItemIds', '0'], value: OLD_ID }]);
    const retry = JSON.parse(migratePersistedTokenIdentifiers(
      JSON.stringify(result.value), JSON.stringify(result.deferred), result.aliases, true,
    ));
    expect(retry.value).toEqual(result.value);
    expect(retry.deferred).toEqual([{ ...result.deferred[0], attempts: 1 }]);
  });

  it('retries only the journal after the first migration and restores a reference once metadata names it', () => {
    const migrated = {
      pinnedItemIds: ['ton:native'],
      tokenPriceHistory: { byTokenId: { 'perps:ETH': { '1D': [[1, 2]] } } },
      tokens: { [ID]: { tokenId: ID, chain: 'base', tokenAddress: ADDRESS } },
    };
    const pending = [{ path: ['pinnedItemIds', '0'], value: OLD_ID }];
    const retry = JSON.parse(migratePersistedTokenIdentifiers(
      JSON.stringify(migrated), JSON.stringify(pending), { [OLD_ID]: ID }, true,
    ));
    expect(retry.deferred).toEqual([]);
    expect(retry.value).toEqual({ ...migrated, pinnedItemIds: [ID, 'ton:native'] });
  });
});

it.each(['before-write', 'after-database', 'after-tokens'])(
  'resumes after %s with the journal written before stores, without a full backup', (checkpoint) => {
    const source = {
      database: { account_balances: { account: { balances: { [OLD_ID]: '123' } } } },
      cache: {
        tokens: { bySlug: { [OLD_ID]: { slug: OLD_ID, chain: 'base', tokenAddress: ADDRESS } } },
        tokenDetails: { entriesByLanguage: { en: { [OLD_ID]: { details: { description: 'Saved' } } } } },
      },
      widgets: { 7: { token: { slug: 'toncoin', chain: 'ton' }, period: '1D' } },
    };
    const first = JSON.parse(migratePersistedTokenIdentifiers(JSON.stringify(source)));
    const interrupted = JSON.parse(JSON.stringify(source));
    if (checkpoint !== 'before-write') interrupted.database = first.value.database;
    if (checkpoint === 'after-tokens') interrupted.cache.tokens = first.value.cache.tokens;
    const resumed = JSON.parse(migratePersistedTokenIdentifiers(
      JSON.stringify(interrupted), JSON.stringify(first.deferred), first.aliases,
    ));
    expect(resumed.value.database.account_balances.account.balances).toEqual({ [ID]: '123' });
    expect(resumed.value.cache.tokenDetails.entriesByLanguage.en).toEqual({
      [ID]: { details: { description: 'Saved' } },
    });
    expect(resumed.value.widgets['7']).toEqual({ token: { tokenId: 'ton:native', chain: 'ton' }, period: '1D' });
    expect(resumed.aliases.toncoin).toBe('ton:native');
    expect(resumed.deferred).toEqual([]);
  },
);
