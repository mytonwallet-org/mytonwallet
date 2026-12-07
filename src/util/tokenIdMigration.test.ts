import type { DeferredTokenReference } from './tokenIdMigration';

import { buildTokenId } from './tokenId';
import {
  buildLegacyTokenAliases,
  migrateTokenIdentifiers,
  resolveLegacyTokenIdentifier,
  restoreDeferredTokenReferences,
} from './tokenIdMigration';

const ADDRESS = '0x00000000efe302beaa2b3e6e1b18d08d69a9012a';
const OTHER_ADDRESS = '0x00000000f9fd50c832d79facfe6f4e8ce90a5efb';
const ID = buildTokenId('base', ADDRESS);
const OTHER_ID = buildTokenId('base', OTHER_ADDRESS);
const LEGACY_ID = 'base-0x00000000';
const USDT_ETHEREUM = '0xdac17f958d2ee523a2206206994597c13d831ec7';
const token = { slug: LEGACY_ID, chain: 'base', tokenAddress: ADDRESS, cmcSlug: 'unchanged' };

describe('persisted token identity migration', () => {
  it('migrates maps, nested activities, settings and ordering without changing account identities', () => {
    const input = {
      tokenInfo: { bySlug: { [LEGACY_ID]: token } },
      byAccountId: { '0-mainnet': { balances: { bySlug: { [LEGACY_ID]: '123' } },
        activities: { idsBySlug: { [LEGACY_ID]: ['tx'] }, byId: { tx: { slug: LEGACY_ID } } } } },
      pinnedSlugs: ['toncoin', LEGACY_ID],
      currentTokenSlug: LEGACY_ID,
      staking: { tokenSlug: 'toncoin' },
    };
    const result = migrateTokenIdentifiers(input);
    expect(result.deferred).toEqual([]);
    expect(result.value).toEqual({
      tokenInfo: { byTokenId: { [ID]: { tokenId: ID, chain: 'base', tokenAddress: ADDRESS, cmcSlug: 'unchanged' } } },
      byAccountId: { '0-mainnet': { balances: { byTokenId: { [ID]: '123' } },
        activities: { idsByTokenId: { [ID]: ['tx'] }, byId: { tx: { tokenId: ID } } } } },
      pinnedItemIds: ['ton:native', ID], currentTokenId: ID, staking: { tokenId: 'ton:native' },
    });
    expect(migrateTokenIdentifiers(result.value).value).toEqual(result.value);
    expect(input.currentTokenSlug).toBe(LEGACY_ID);
  });

  it('keeps native legacy aliases but does not retain canonical self aliases', () => {
    const aliases = buildLegacyTokenAliases([{ tokenId: ID, chain: 'base', tokenAddress: ADDRESS }], { [ID]: ID });
    expect(aliases).not.toHaveProperty(ID);
    expect(aliases.toncoin).toBe('ton:native');
    expect(migrateTokenIdentifiers({ currentTokenSlug: 'toncoin' }, [], aliases).value)
      .toEqual({ currentTokenId: 'ton:native' });
  });

  it('uses full metadata from the database and never mixes the same address on different chains', () => {
    const result = migrateTokenIdentifiers({ importedSlugs: [LEGACY_ID, 'ethereum-0x00000000'] }, [token,
      { slug: 'ethereum-0x00000000', chain: 'ethereum', tokenAddress: ADDRESS }]);
    expect(result.value).toEqual({ importedTokenIds: [ID, buildTokenId('ethereum', ADDRESS)] });
  });

  it('keeps the cached owner of a short key and does not invent an owner for ambiguous generated aliases', () => {
    const other = { tokenId: OTHER_ID, chain: 'base', tokenAddress: OTHER_ADDRESS };
    expect(buildLegacyTokenAliases([token, other])[LEGACY_ID]).toBe(ID);
    expect(buildLegacyTokenAliases([{ ...token, slug: undefined, tokenId: ID }, other])[LEGACY_ID]).toBeUndefined();
  });

  it('journals unknown entries with their entire value, then restores them without overwriting user edits', () => {
    const result = migrateTokenIdentifiers(
      { balances: { bySlug: { [LEGACY_ID]: '123' } }, pinnedSlugs: [LEGACY_ID, 'toncoin'] },
    );
    expect(result.value).toEqual({ balances: { byTokenId: {} }, pinnedItemIds: ['ton:native'] });
    expect(result.deferred).toHaveLength(2);
    const restored = restoreDeferredTokenReferences(result.value, result.deferred, { [LEGACY_ID]: ID });
    expect(restored.deferred).toEqual([]);
    expect(restored.value).toEqual({ balances: { byTokenId: { [ID]: '123' } }, pinnedItemIds: [ID, 'ton:native'] });
    const changed = { balances: { byTokenId: { [ID]: '999' } }, pinnedItemIds: [ID] };
    const retained = restoreDeferredTokenReferences(changed, result.deferred, { [LEGACY_ID]: ID });
    expect(retained.value.balances.byTokenId[ID]).toBe('999');
  });

  it('defers a conflicting cached owner instead of selecting either asset by discovery order', () => {
    const conflicting = { ...token, tokenAddress: OTHER_ADDRESS };
    const input = { tokens: { first: token, second: conflicting }, importedSlugs: [LEGACY_ID] };
    const result = migrateTokenIdentifiers(input);
    expect(result.aliases[LEGACY_ID]).toBeUndefined();
    expect((result.value as any).tokens).toEqual({
      [ID]: expect.objectContaining({ tokenId: ID }),
      [OTHER_ID]: expect.objectContaining({ tokenId: OTHER_ID }),
    });
    expect((result.value as any).importedTokenIds).toEqual([]);
    expect(result.deferred).toEqual([{ path: ['importedTokenIds', '0'], value: LEGACY_ID }]);
  });

  it('migrates native handoff layouts, including bare balances and per-account recent selections', () => {
    const input = {
      global: {
        'settings.byAccountId': { '0-mainnet': { pinnedTokenIds: ['staking-toncoin', LEGACY_ID] } },
        byAccountId: { '0-mainnet': { balances: { toncoin: 'bigint:20', [LEGACY_ID]: 'bigint:30' } } },
      },
      database: {
        account_balances: { 1: { balances: { toncoin: '20', [LEGACY_ID]: '30' } } },
        account_activities: { 1: {
          byId: { tx: { kind: 'swap', from: LEGACY_ID, to: 'eth', fromAmount: '1' } },
          idsByTokenId: { [LEGACY_ID]: ['tx'] },
        } },
      },
      cache: {
        tokens: { [LEGACY_ID]: token },
        initialScreen: { recentTokenSlugsByAccountId: { '0-mainnet': [LEGACY_ID, 'toncoin'] } },
      },
    };
    const result = migrateTokenIdentifiers(input);
    expect(result.deferred).toEqual([]);
    expect(result.value).toMatchObject({
      global: {
        'settings.byAccountId': { '0-mainnet': { pinnedItemIds: ['staking-ton:native', ID] } },
        byAccountId: { '0-mainnet': { balances: { 'ton:native': 'bigint:20', [ID]: 'bigint:30' } } },
      },
      database: {
        account_balances: { 1: { balances: { 'ton:native': '20', [ID]: '30' } } },
        account_activities: { 1: {
          byId: { tx: { from: ID, to: 'ethereum:native' } }, idsByTokenId: { [ID]: ['tx'] },
        } },
      },
      cache: {
        tokens: { [ID]: expect.objectContaining({ tokenId: ID }) },
        initialScreen: { recentTokenIdsByAccountId: { '0-mainnet': [ID, 'ton:native'] } },
      },
    });
  });

  it('keeps orphaned activities recoverable without loading an activity with a missing asset identity', () => {
    const activity = { kind: 'transaction', slug: LEGACY_ID, amount: '123', hash: 'saved-hash' };
    const result = migrateTokenIdentifiers({ activities: { byId: { tx: activity } } });
    expect(result.value).toEqual({ activities: { byId: {} } });
    expect(result.deferred).toEqual([{ path: ['activities', 'byId', 'tx'], value: activity, isRecord: true }]);
    const restored = restoreDeferredTokenReferences(result.value, result.deferred, { [LEGACY_ID]: ID });
    expect(restored.deferred).toEqual([]);
    expect(restored.value).toEqual({ activities: { byId: { tx: {
      kind: 'transaction', tokenId: ID, amount: '123', hash: 'saved-hash',
    } } } });
  });

  it.each([
    ['no object', JSON.parse('null')],
    ['a list position that is no index', { path: ['pinnedItemIds', 'first'], value: LEGACY_ID }],
    ['a record with no token', { path: ['activities', 'byId', 'tx'], value: { id: 'tx' }, isRecord: true }],
    // A token that stays unknown, so the entry would be retried
    ['a retry count that is no number', { path: ['pinnedItemIds', '1'], value: 'base-0xffffffff', attempts: 1n }],
  ])('retires a damaged journal entry with %s and restores nothing from it', (_, reference) => {
    const state = { pinnedItemIds: ['ton:native'], activities: { byId: {} } };

    const restored = restoreDeferredTokenReferences(state, [reference as DeferredTokenReference], { [LEGACY_ID]: ID });

    expect(restored).toEqual({ value: { pinnedItemIds: ['ton:native'], activities: { byId: {} } }, deferred: [] });
  });

  it('restores a journaled record through the alias its own token metadata provides', () => {
    const activity = { kind: 'transaction', slug: LEGACY_ID, token };
    const restored = restoreDeferredTokenReferences(
      { activities: { byId: {} } },
      [{ path: ['activities', 'byId', 'tx'], value: activity, isRecord: true }],
      {},
    );
    expect(restored.deferred).toEqual([]);
    expect(restored.value.activities.byId).toEqual({ tx: {
      kind: 'transaction',
      tokenId: ID,
      token: { tokenId: ID, chain: 'base', tokenAddress: ADDRESS, cmcSlug: 'unchanged' },
    } });
  });

  it('names CEX-only coins as natives and derives other assets on chains without addresses', () => {
    const monero = { slug: 'xmr', chain: 'monero', symbol: 'XMR' };
    const polkadot = { slug: 'dot', chain: 'polkadot', symbol: 'DOT' };
    const swap = { kind: 'swap', from: 'toncoin', to: 'xmr', fromAmount: '1' };
    const otherSwap = { kind: 'swap', from: 'dot', to: 'toncoin', fromAmount: '1' };
    const result = migrateTokenIdentifiers({
      swapTokenInfo: { bySlug: { xmr: monero, dot: polkadot } },
      activities: { byId: { swap, otherSwap } },
    });
    expect(result.deferred).toEqual([]);
    expect(result.aliases.xmr).toBe('monero:native');
    expect(result.aliases.dot).toBe('polkadot:dot');
    expect(result.value).toEqual({
      swapTokenInfo: { byTokenId: {
        'monero:native': { tokenId: 'monero:native', chain: 'monero', symbol: 'XMR' },
        'polkadot:dot': { tokenId: 'polkadot:dot', chain: 'polkadot', symbol: 'DOT' },
      } },
      activities: { byId: {
        swap: { kind: 'swap', from: 'ton:native', to: 'monero:native', fromAmount: '1' },
        otherSwap: { kind: 'swap', from: 'polkadot:dot', to: 'ton:native', fromAmount: '1' },
      } },
    });
    expect(buildLegacyTokenAliases([{ slug: 'btc', chain: 'bitcoin' }]).btc).toBe('bitcoin:native');
  });

  it('keeps perps price history under its market keys without journaling them', () => {
    const input = { tokenPriceHistory: { byTokenId: { 'perps:BTC': { '1D': [[1, 2]] }, toncoin: { '1D': [] } } } };
    const result = migrateTokenIdentifiers(input);
    expect(result.deferred).toEqual([]);
    expect(result.value).toEqual({
      tokenPriceHistory: { byTokenId: { 'perps:BTC': { '1D': [[1, 2]] }, 'ton:native': { '1D': [] } } },
    });
  });

  it('drops a journaled reference that no metadata restores within the retry limit', () => {
    let { value, deferred } = migrateTokenIdentifiers({ pinnedSlugs: [LEGACY_ID] });
    expect(deferred).toHaveLength(1);
    for (const attempts of [1, 2]) {
      ({ value, deferred } = restoreDeferredTokenReferences(value, deferred, {}));
      expect(deferred).toEqual([{ path: ['pinnedItemIds', '0'], value: LEGACY_ID, attempts }]);
    }
    expect(restoreDeferredTokenReferences(value, deferred, {}).deferred).toEqual([]);
  });
  it('renames legacy field names but keeps map keys that only contain the word', () => {
    const input = { dappsByUrl: { 'https://example.com/slug': { title: 'Keep' } }, currentTokenSlug: 'toncoin' };
    expect(migrateTokenIdentifiers(input).value).toEqual({
      dappsByUrl: { 'https://example.com/slug': { title: 'Keep' } }, currentTokenId: 'ton:native',
    });
  });

  it('resolves the backend\'s short slug from token metadata that has no slug, only when unambiguous', () => {
    const notId = 'ton:EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT';
    const freshTokens = { byTokenId: { [notId]: { tokenId: notId, chain: 'ton', tokenAddress: notId.slice(4) } } };
    expect(resolveLegacyTokenIdentifier('ton-eqavlwfdxg', [freshTokens])).toBe(notId);
    expect(resolveLegacyTokenIdentifier('ethereum-0xdac17f95', [{
      tokenId: buildTokenId('ethereum', USDT_ETHEREUM), chain: 'ethereum', tokenAddress: USDT_ETHEREUM,
    }])).toBe(buildTokenId('ethereum', USDT_ETHEREUM));
    // Two tokens whose addresses share the first ten alphanumerics leave the short slug unowned
    const other = { tokenId: OTHER_ID, chain: 'base', tokenAddress: OTHER_ADDRESS };
    expect(resolveLegacyTokenIdentifier(LEGACY_ID, [{ tokenId: ID, chain: 'base', tokenAddress: ADDRESS }, other]))
      .toBe(LEGACY_ID);
  });

  it('canonicalises a token ID from a link that spells its address another way', () => {
    const notId = 'ton:EQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__NOT';
    expect(resolveLegacyTokenIdentifier(`ethereum:${USDT_ETHEREUM}`)).toBe(buildTokenId('ethereum', USDT_ETHEREUM));
    expect(resolveLegacyTokenIdentifier('ton:UQAvlWFDxGF2lXm67y4yzC17wYKD9A0guwPkMs1gOsM__I5W')).toBe(notId);
    expect(resolveLegacyTokenIdentifier('ton:0:2f956143c461769579baef2e32cc2d7bc18283f40d20bb03e432cd603ac33ffc'))
      .toBe(notId);
    expect(resolveLegacyTokenIdentifier('perps:BTC')).toBe('perps:BTC');
  });
});
