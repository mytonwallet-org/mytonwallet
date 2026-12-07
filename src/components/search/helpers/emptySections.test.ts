import type { AgentThreadListItemV2 } from '../../../api/agentV2/protocol/types';
import type { StoredDappConnection } from '../../../api/dappProtocols/storage';
import type { ApiSite } from '../../../api/types';
import type { Account, UserSwapToken } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { AgentV2StarterHintsView } from '../../agentV2/useAgentSuggestions';
import type { SearchResult, SearchSection } from '../types';
import type { SearchEmptyData } from './emptySections';

import {
  MYCOIN_MAINNET, SOLANA, TON_USDT_MAINNET, TONCOIN, TRC20_USDT_MAINNET, TRX,
} from '../../../config';
import { buildSearchEmptySections } from './emptySections';
import { buildAppDocuments, buildTokenDocuments } from './sources';

const lang = ((key: string) => key) as unknown as LangFn;

const TON_ACCOUNT_CHAINS: Account['byChain'] = { ton: { address: 'UQ-ton' } };
const TON_TRON_ACCOUNT_CHAINS: Account['byChain'] = { ton: { address: 'UQ-ton' }, tron: { address: 'T-tron' } };

const CATALOG_TOKENS = [
  makeToken(TONCOIN.tokenId, 'ton'),
  makeToken(TRX.tokenId, 'tron'),
  makeToken(SOLANA.tokenId, 'solana'),
  makeToken(TON_USDT_MAINNET.tokenId, 'ton'),
  makeToken(TRC20_USDT_MAINNET.tokenId, 'tron'),
  makeToken(MYCOIN_MAINNET.tokenId, 'ton'),
  makeToken('ton-walmart', 'ton'),
];

const MAP_SITE = makeSite('https://tonmap.app', 'TON Map', true);
const CARDS_SITE = makeSite('https://cards.mywallet.io', 'My Wallet Cards NFT', true);
const POKER_SITE = makeSite('https://poker.app', 'Poker');

const SUGGESTIONS: AgentV2StarterHintsView = {
  starterHints: { catalogVersion: 'agent-starter-hints-v2', items: [{ id: 'wallet.total', group: 'wallet' }] },
  hints: [{ id: 'wallet.total', langCode: 'en', title: 'My total', subtitle: '', prompt: 'My total' }],
};
const NO_SUGGESTIONS: AgentV2StarterHintsView = {
  starterHints: { catalogVersion: 'agent-starter-hints-v2', items: [] },
  hints: [],
};

describe('buildSearchEmptySections', () => {
  describe('Tokens and Stocks', () => {
    it('lists MY, then the native coins and the stablecoins of the networks the account has', () => {
      expect(getTokenIds(build({ tokenDocuments: buildTokens(TON_ACCOUNT_CHAINS) }), 'tokens'))
        .toEqual([MYCOIN_MAINNET.tokenId, TONCOIN.tokenId, TON_USDT_MAINNET.tokenId]);

      expect(getTokenIds(build({ tokenDocuments: buildTokens(TON_TRON_ACCOUNT_CHAINS) }), 'tokens')).toEqual([
        MYCOIN_MAINNET.tokenId, TONCOIN.tokenId, TRX.tokenId, TON_USDT_MAINNET.tokenId, TRC20_USDT_MAINNET.tokenId,
      ]);
    });

    it('leaves MY and the mainnet stablecoins out on the testnet, as on Android', () => {
      const sections = build({ tokenDocuments: buildTokens(TON_ACCOUNT_CHAINS), network: 'testnet' });

      expect(getTokenIds(sections, 'tokens')).toEqual([TONCOIN.tokenId]);
    });

    it('shows Recent by default when it has tokens, and the chosen mode while it has them', () => {
      const tokenDocuments = buildTokens(TON_ACCOUNT_CHAINS);
      const recentTokenIds = ['ton-walmart', 'ton-unknown', TONCOIN.tokenId];

      const byDefault = getSection(build({ tokenDocuments, recentTokenIds }), 'tokens');
      expect(byDefault.emptyMode).toEqual({ section: 'tokens', mode: 'recent', modes: ['recent', 'suggested'] });
      expect(getResultTokenIds(byDefault)).toEqual(['ton-walmart', TONCOIN.tokenId]);

      const trending = getSection(
        build({ tokenDocuments, recentTokenIds, chosenModes: { tokens: 'suggested' } }),
        'tokens',
      );
      expect(trending.emptyMode?.mode).toBe('suggested');
      expect(getResultTokenIds(trending)[0]).toBe(MYCOIN_MAINNET.tokenId);
    });

    it('falls back to Trending without recent tokens and names it instead of offering a switch', () => {
      const section = getSection(build({
        tokenDocuments: buildTokens(TON_ACCOUNT_CHAINS),
        chosenModes: { tokens: 'recent' },
      }), 'tokens');

      expect(section.emptyMode).toEqual({ section: 'tokens', mode: 'suggested', modes: ['suggested'] });
    });

    it('leaves the section out when neither mode has tokens', () => {
      expect(getKeys(build({ tokenDocuments: [] }))).toEqual(['chats']);
    });
  });

  describe('Apps', () => {
    it('lists each visited app once by its host, newest first, connected ones included', () => {
      const appDocuments = buildAppDocuments(
        [MAP_SITE, CARDS_SITE, POKER_SITE],
        [{ url: 'https://dex.example', name: 'Dex' } as StoredDappConnection],
      );
      const section = getSection(build({
        appDocuments,
        browserHistory: [
          'https://cards.mywallet.io/collection/1',
          'https://unknown.site/',
          'https://dex.example/swap',
          'https://cards.mywallet.io/',
          'https://poker.app/table',
        ],
      }), 'apps');

      expect(section.emptyMode?.mode).toBe('recent');
      expect(getAppNames(section)).toEqual(['My Wallet Cards NFT', 'Dex', 'Poker']);
    });

    it('tells Telegram mini apps apart by their bot and ignores `www.`', () => {
      const appDocuments = buildAppDocuments([
        makeSite('https://t.me/wallet', 'Wallet'),
        makeSite('https://t.me/notcoin_bot', 'Notcoin'),
        makeSite('https://getgems.io', 'Getgems'),
      ]);
      const section = getSection(build({
        appDocuments,
        browserHistory: ['https://t.me/notcoin_bot/app', 'https://www.getgems.io/collection/1'],
      }), 'apps');

      expect(getAppNames(section)).toEqual(['Notcoin', 'Getgems']);
    });

    it('offers the featured catalog sites as Trending', () => {
      const section = getSection(build({
        appDocuments: buildAppDocuments([MAP_SITE, CARDS_SITE, POKER_SITE]),
        catalogSites: [MAP_SITE, CARDS_SITE, POKER_SITE],
      }), 'apps');

      expect(section.emptyMode).toEqual({ section: 'apps', mode: 'suggested', modes: ['suggested'] });
      expect(getAppNames(section)).toEqual(['TON Map', 'My Wallet Cards NFT']);
    });
  });

  describe('Chats', () => {
    it('shows up to 9 recent chats or up to 6 suggestions, with a slot for support when configured', () => {
      const chats = Array.from({ length: 12 }, (_, index) => makeChat(`chat-${index}`));
      const suggestions: AgentV2StarterHintsView = {
        ...SUGGESTIONS,
        hints: Array.from({ length: 8 }, (_, index) => ({
          ...SUGGESTIONS.hints[0],
          id: `hint-${index}`,
        })),
      };

      const recent = getSection(build({ chats, suggestions }), 'chats');
      expect(recent.emptyMode).toEqual({ section: 'chats', mode: 'recent', modes: ['recent', 'suggested'] });
      expect(recent.results).toEqual(chats.slice(0, 9));
      expect(recent.suggestions).toBeUndefined();

      const suggested = getSection(
        build({ chats, suggestions, chosenModes: { chats: 'suggested' } }), 'chats',
      );
      expect(suggested.results).toEqual([]);
      expect(suggested.suggestions?.hints.map(({ id }) => id)).toEqual([
        'hint-0', 'hint-1', 'hint-2', 'hint-3', 'hint-4', 'hint-5',
      ]);
      expect(suggested.suggestions?.hasSupport).toBeFalsy();

      const withSupport = getSection(build({
        chats, suggestions, hasSupport: true, chosenModes: { chats: 'suggested' },
      }), 'chats');
      expect(withSupport.suggestions?.hasSupport).toBe(true);
      expect(withSupport.suggestions?.hints.map(({ id }) => id)).toEqual([
        'hint-0', 'hint-1', 'hint-2', 'hint-3', 'hint-4',
      ]);
    });

    it('opens on the suggestions without chats, while Recent keeps the row that starts a chat', () => {
      expect(getSection(build({ hasSupport: true }), 'chats').results).toEqual([{ kind: 'askAgent' }]);
      expect(getSection(build({ hasSupport: true, suggestions: { hints: [] } }), 'chats').suggestions)
        .toMatchObject({ hints: [], hasSupport: true });
      expect(getSection(build({ suggestions: SUGGESTIONS }), 'chats')).toMatchObject({
        results: [],
        suggestions: SUGGESTIONS,
        emptyMode: { mode: 'suggested', modes: ['recent', 'suggested'] },
      });

      expect(getSection(build({ suggestions: SUGGESTIONS, chosenModes: { chats: 'recent' } }), 'chats').results)
        .toEqual([{ kind: 'askAgent' }]);
    });

    it('names Recent without suggestions, and shows no mode with neither chats nor suggestions', () => {
      expect(getSection(build({ chats: [makeChat('chat')] }), 'chats').emptyMode?.modes).toEqual(['recent']);
      expect(getSection(build({ chats: [makeChat('chat')], suggestions: NO_SUGGESTIONS }), 'chats').emptyMode?.modes)
        .toEqual(['recent']);

      const empty = getSection(build({}), 'chats');
      expect(empty.results).toEqual([{ kind: 'askAgent' }]);
      expect(empty.emptyMode?.modes).toEqual([]);
    });
  });
});

function build(data: Partial<SearchEmptyData>) {
  return buildSearchEmptySections({
    tokenDocuments: [],
    appDocuments: [],
    network: 'mainnet',
    chats: [],
    ...data,
  });
}

function buildTokens(accountChains: Account['byChain']) {
  return buildTokenDocuments(lang, accountChains, undefined, CATALOG_TOKENS);
}

function getKeys(sections: SearchSection[]) {
  return sections.map(({ key }) => key);
}

function getSection(sections: SearchSection[], key: SearchSection['key']) {
  return sections.find((section) => section.key === key)!;
}

function getTokenIds(sections: SearchSection[], key: SearchSection['key']) {
  return getResultTokenIds(getSection(sections, key));
}

function getResultTokenIds({ results }: SearchSection) {
  return results.map((result) => (result.kind === 'token' ? result.token.tokenId : undefined));
}

function getAppNames({ results }: SearchSection) {
  return results.map((result) => (result.kind === 'app' ? result.name : undefined));
}

function makeToken(tokenId: string, chain: UserSwapToken['chain']): UserSwapToken {
  return {
    tokenId,
    name: tokenId,
    symbol: tokenId.toUpperCase(),
    chain,
    amount: 0n,
    price: 0,
    priceUsd: 0,
    decimals: 9,
    totalValue: '0',
    isPopular: false,
  };
}

function makeSite(url: string, name: string, isFeatured?: boolean) {
  return { url, name, description: '', icon: '', isExternal: false, isFeatured } as ApiSite;
}

function makeChat(id: string): SearchResult {
  return { kind: 'chat', item: { thread: { id } } as AgentThreadListItemV2 };
}
