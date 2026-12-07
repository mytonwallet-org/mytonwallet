import type { AgentThreadListItemV2 } from '../../../api/agentV2/protocol/types';
import type {
  ApiNft,
  ApiPerpsAccountPosition,
  ApiPerpsMarketAsset,
  ApiSite,
  ApiWalletWithVersionInfo,
} from '../../../api/types';
import type { Account, UserSwapToken } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { SearchResult, SearchSection } from '../types';
import type { SearchResultDocument } from './sources';
import { SettingsState } from '../../../global/types';

import { TON_USDT_MAINNET } from '../../../config';
import { SELF_UNIVERSAL_URLS } from '../../../util/deeplink/constants';
import { searchDocuments } from '../../../util/search/searchEngine';
import { buildSearchSections } from './sections';
import {
  buildActionDocuments,
  buildAppDocuments,
  buildChatDocuments,
  buildCollectibleDocuments,
  buildExternalWalletDocument,
  buildFuturesMarketDocuments,
  buildRecentSearchDocuments,
  buildSettingDocuments,
  buildSiteDocuments,
  buildTokenDocuments,
  buildWalletDocuments,
  compareResultHits,
} from './sources';

const lang = ((key: string) => key) as unknown as LangFn;

const ACCOUNT: Account = { title: 'My Wallet', type: 'mnemonic', byChain: { ton: { address: 'UQ-current' } } };
const DATE = 1_700_000_000_000;
const SECRET_PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';

const MY_WALLET_COIN = makeToken('ton-mycoin', {
  name: 'My Wallet Coin',
  symbol: 'MY',
  amount: 842_000_000_000n,
  decimals: 9,
  price: 1.39,
  totalValue: '1170.38',
});
const CARD_NFT = makeNft({
  address: 'EQ-card-999',
  name: 'My Wallet Card #999',
  collectionName: 'My Wallet Cards NFT',
  collectionAddress: 'EQ-cards',
});
const CARDS_APP = makeSite('https://cards.mywallet.io', 'My Wallet Cards NFT', 'Personalize your wallet interface');

// The data on the screen of the Figma state `Suggestions` (4019:51928), typed `wa`
const SUGGESTIONS_DOCUMENTS = [
  ...buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [
    MY_WALLET_COIN,
    makeToken('ton-walmart', { name: 'Walmart', symbol: 'WMTx', label: 'xStocks' }),
    makeToken('ton-wct', { name: 'WalletConnect Token', symbol: 'WCT' }),
  ]),
  ...buildCollectibleDocuments({ [CARD_NFT.address]: CARD_NFT }),
  ...buildAppDocuments([makeSite('https://poker.app', 'Poker', 'Play poker with your wallet'), CARDS_APP]),
  ...buildWalletDocuments([
    ['1-mainnet', { title: 'My Wallet 2', type: 'mnemonic', byChain: { ton: { address: 'UQ-2' } } }],
  ]),
  ...buildActionDocuments(lang, { isViewMode: false, isStakingDisabled: false, canBuyWithCard: true }),
  ...buildSettingDocuments(lang, {
    account: ACCOUNT,
    isViewMode: false,
    isMultichain: false,
    hasPassword: false,
    hasConnectedApps: false,
    hasHiddenNfts: false,
    walletVersions: [{ address: 'UQ-v4', balance: 0n, version: 'v4R2', lastTxId: 'tx' } as ApiWalletWithVersionInfo],
  }),
  ...buildRecentSearchDocuments([{ query: 'my wallet help center', date: DATE }]),
  ...buildSiteDocuments(['https://mywallet.io/air', 'https://help.mywallet.io/']),
];

// The data on the screen of the Figma state `Token Suggestion` (4019:52022), typed `my w`
const TOKEN_SUGGESTION_DOCUMENTS = [
  ...buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [MY_WALLET_COIN]),
  ...buildCollectibleDocuments({ [CARD_NFT.address]: CARD_NFT }),
  ...buildAppDocuments([CARDS_APP]),
];

describe('buildSearchSections', () => {
  it('lays out the Figma `wa` state after the best match, with Ask Agent next to Search in Google as on iOS', () => {
    const sections = search(SUGGESTIONS_DOCUMENTS, 'wa');

    expect(getKeys(sections)).toEqual([
      'bestMatch',
      'tokens',
      'collectibles',
      'apps',
      'wallets',
      'actions',
      'settings',
      'recentSearches',
      'sites',
      'askAgent',
      'searchWeb',
    ]);
    expect(sections[0].results[0]).toMatchObject({ kind: 'setting', entry: { state: SettingsState.WalletVersions } });
    expect(getSection(sections, 'actions').results).toEqual([
      expect.objectContaining({ kind: 'action', entry: expect.objectContaining({ id: 'swap' }) }),
    ]);
  });

  it('lays out the Figma `my w` state with the held token as the best match', () => {
    const sections = search(TOKEN_SUGGESTION_DOCUMENTS, 'my w');

    expect(getKeys(sections)).toEqual(['bestMatch', 'collectibles', 'apps', 'askAgent', 'searchWeb']);
    expect(sections[0].results).toEqual([{ kind: 'token', token: MY_WALLET_COIN }]);
    expect(getSection(sections, 'collectibles').results.map(({ kind }) => kind)).toEqual(['nft', 'collection']);
  });

  it('makes trusted USDT the best match over a held look-alike, which no other result lifts above it', () => {
    const lookalike = makeToken('ton-lookalike', { symbol: 'USDT', amount: 1_000_000n, totalValue: '1' });
    const trusted = makeToken(TON_USDT_MAINNET.tokenId, { symbol: 'USDT' });
    // The generic order puts the collectible between them: below the held token and above the token without a balance
    const nft = makeNft({ name: 'USDT' });
    const sections = search([
      ...buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [lookalike, trusted]),
      ...buildCollectibleDocuments({ [nft.address]: nft }),
    ], 'usdt');

    expect(sections[0].results).toEqual([{ kind: 'token', token: trusted }]);
    expect(getSection(sections, 'tokens').results).toEqual([{ kind: 'token', token: lookalike }]);
  });

  it('makes the trusted USD₮ the best match of `usdt` over a held look-alike', () => {
    const lookalike = makeToken('ton-lookalike', { symbol: 'USDT', amount: 1_000_000n, totalValue: '1' });
    const trusted = makeToken(TON_USDT_MAINNET.tokenId, { symbol: TON_USDT_MAINNET.symbol });
    const sections = search(buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [lookalike, trusted]), 'usdt');

    expect(sections[0].results).toEqual([{ kind: 'token', token: trusted }]);
  });

  it('leads Tokens and Stocks with a held token with a price that matches `usdt` as a word, as USDT0 does', () => {
    const tetherTokens = Array.from({ length: 10 }, (_, index) => makeToken(`ton-tether-${index}`, {
      name: 'Tether USD',
      symbol: 'USDT',
      priceUsd: 1,
    }));
    const heldUsdtZero = makeToken('ton-usdt0', {
      name: 'USDT0', symbol: 'USDT0', amount: 581_670_000n, decimals: 6, priceUsd: 1, totalValue: '581.5',
    });
    const sections = search(
      buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [...tetherTokens, heldUsdtZero]),
      'usdt',
    );

    expect(sections[0].results).toEqual([{ kind: 'token', token: tetherTokens[0] }]);
    expect(getSection(sections, 'tokens').results[0]).toEqual({ kind: 'token', token: heldUsdtZero });
  });

  it('keeps a held token without a price behind the tokens that match the query more exactly', () => {
    const tetherToken = makeToken('ton-tether', { name: 'Tether USD', symbol: 'USDT', priceUsd: 1 });
    const otherTetherToken = makeToken('ton-tether-other', { name: 'Tether USD', symbol: 'USDT', priceUsd: 1 });
    const airdrop = makeToken('ton-usdt0', { name: 'USDT0', symbol: 'USDT0', amount: 1_000_000n, decimals: 6 });
    const sections = search(
      buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [tetherToken, otherTetherToken, airdrop]),
      'usdt',
    );

    expect(getSection(sections, 'tokens').results.at(-1)).toEqual({ kind: 'token', token: airdrop });
  });

  it('keeps a held token that matches only some words of the query behind the tokens that match them all', () => {
    const heldTether = makeToken('ton-tether', {
      name: 'Tether USD', symbol: 'USDT', amount: 1_000_000n, decimals: 6, priceUsd: 1, totalValue: '1',
    });
    const usdCoins = Array.from({ length: 3 }, (_, index) => makeToken(`ton-usd-coin-${index}`, {
      name: 'USD Coin',
      symbol: 'USDC',
      priceUsd: 1,
    }));
    const sections = search(
      buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [heldTether, ...usdCoins]),
      'usd coin',
    );

    expect(sections[0].results).toEqual([{ kind: 'token', token: usdCoins[0] }]);
    expect(getSection(sections, 'tokens').results.at(-1)).toEqual({ kind: 'token', token: heldTether });
  });

  it('keeps only Ask Agent and Search in Google for the Figma `tondfjnhdjsf` state', () => {
    const sections = search(SUGGESTIONS_DOCUMENTS, 'tondfjnhdjsf');

    expect(sections).toEqual([
      { key: 'askAgent', results: [{ kind: 'askAgent', query: 'tondfjnhdjsf' }] },
      { key: 'searchWeb', results: [{ kind: 'searchWeb', query: 'tondfjnhdjsf' }] },
    ]);
  });

  it('makes Ask Agent the best match of a multiword query that no result covers', () => {
    const sections = search(SUGGESTIONS_DOCUMENTS, 'Send 10 USDT to mom');

    expect(sections[0]).toEqual({ key: 'bestMatch', results: [{ kind: 'askAgent', query: 'Send 10 USDT to mom' }] });
    expect(getKeys(sections)).not.toContain('askAgent');
    expect(getKeys(sections)).toContain('actions');
    expect(getKeys(sections).at(-1)).toBe('searchWeb');
  });

  it('makes Ask Agent the best match of a multiword query without hits', () => {
    expect(getKeys(search([], 'what is new'))).toEqual(['bestMatch', 'searchWeb']);
  });

  it.each([
    ['a secret phrase', SECRET_PHRASE],
    ['its first 6 words', SECRET_PHRASE.split(' ').slice(0, 6).join(' ')],
  ])('offers neither Ask Agent nor Search in Google for %s', (_, query) => {
    const results = search(SUGGESTIONS_DOCUMENTS, query).flatMap((section) => section.results);

    expect(results).not.toContainEqual(expect.objectContaining({ kind: 'askAgent' }));
    expect(results).not.toContainEqual(expect.objectContaining({ kind: 'searchWeb' }));
  });

  it('removes the best match from its section and limits a section to 9 results', () => {
    const urls = Array.from({ length: 12 }, (_, index) => `https://site${index}.com`);
    const sections = search(buildSiteDocuments(urls), 'site');
    const bestMatch = sections[0].results[0];
    const siteResults = getSection(sections, 'sites').results;

    expect(bestMatch).toMatchObject({ kind: 'site', url: 'https://site0.com' });
    expect(siteResults).toHaveLength(9);
    expect(siteResults).not.toContain(bestMatch);
  });

  it('hides Recent Searches when the best match is a site', () => {
    const documents = [
      ...buildSiteDocuments(['https://example.com']),
      ...buildRecentSearchDocuments([{ query: 'example query', date: DATE }, { query: 'example two', date: DATE }]),
    ];

    expect(getKeys(search(documents, 'exam'))).toEqual(['bestMatch', 'askAgent', 'searchWeb']);
    expect(getKeys(search(documents, 'example query')))
      .toEqual(['bestMatch', 'recentSearches', 'sites', 'askAgent', 'searchWeb']);
  });

  it('shows nothing for an empty query', () => {
    expect(search(SUGGESTIONS_DOCUMENTS, '  ')).toEqual([]);
  });

  it('shows the chats the Agent found first, in its order, and makes the chat named by the query a best match', () => {
    const chatDocuments = buildChatDocuments(lang, [
      makeChat('brief', 'Market Brief'),
      makeChat('review', 'Portfolio Review'),
    ]);
    const chats = chatDocuments.map(({ payload }) => payload);
    const documents = [...TOKEN_SUGGESTION_DOCUMENTS, ...chatDocuments];

    const reviewSections = search(documents, 'portfolio review', chats);
    expect(reviewSections[0]).toEqual({ key: 'bestMatch', results: [chats[1]] });
    expect(getSection(reviewSections, 'chats').results).toEqual([chats[0]]);

    const tokenSections = search(documents, 'my w', chats);
    expect(getKeys(tokenSections).slice(0, 3)).toEqual(['bestMatch', 'chats', 'collectibles']);
    expect(getSection(tokenSections, 'chats').results).toEqual(chats);
  });
});

describe('buildSearchSections with Futures markets', () => {
  const BTC_MARKET = makePerpsAsset('hyperliquid:hl:BTC', 'BTC', 'Bitcoin');
  const ETH_MARKET = makePerpsAsset('hyperliquid:hl:ETH', 'ETH', 'Ethereum');
  const WRAPPED_BTC = makeToken('ton-wbtc', { name: 'Wrapped BTC', symbol: 'WBTC' });

  it('gives the best match of `btc` to a token over the market, and lists the market after Apps', () => {
    const sections = search([
      ...buildFuturesMarketDocuments([BTC_MARKET]),
      ...buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [WRAPPED_BTC]),
      ...buildAppDocuments([makeSite('https://btc.app', 'BTC App', '')]),
      ...buildWalletDocuments([
        ['1-mainnet', { title: 'My BTC', type: 'mnemonic', byChain: { ton: { address: 'UQ' } } }],
      ]),
    ], 'btc');

    expect(getKeys(sections)).toEqual(['bestMatch', 'apps', 'futures', 'wallets', 'askAgent', 'searchWeb']);
    expect(sections[0].results).toEqual([{ kind: 'token', token: WRAPPED_BTC }]);
    expect(getSection(sections, 'futures').results).toEqual([{ kind: 'futuresMarket', asset: BTC_MARKET }]);
  });

  it('keeps the best match of a market when no token matches the query as a word', () => {
    const sections = search([
      ...buildFuturesMarketDocuments([BTC_MARKET]),
      ...buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [
        makeToken('ton-wbtc', { name: 'WBTC', symbol: 'WBTC' }),
      ]),
    ], 'btc');

    expect(sections[0].results).toEqual([{ kind: 'futuresMarket', asset: BTC_MARKET }]);
  });

  it('ranks a market with a position above an equally relevant one without', () => {
    const position = { id: 'position', assetId: ETH_MARKET.id } as ApiPerpsAccountPosition;
    const markets = [BTC_MARKET, ETH_MARKET].map((asset) => ({ ...asset, keywords: ['crypto'] }));
    const sections = search(buildFuturesMarketDocuments(markets, [position]), 'crypto');

    expect(sections[0].results).toEqual([{ kind: 'futuresMarket', asset: markets[1], position }]);
    expect(getSection(sections, 'futures').results).toEqual([{ kind: 'futuresMarket', asset: markets[0] }]);
  });
});

describe('buildSearchSections for a link or a typed wallet address', () => {
  const STON_APP = makeSite('https://app.ston.fi', 'STON.fi', 'Swap on STON.fi');
  const LINK_DOCUMENTS = [
    ...buildTokenDocuments(lang, ACCOUNT.byChain, undefined, [makeToken('ton-ston', { name: 'STON', symbol: 'STON' })]),
    ...buildAppDocuments([STON_APP]),
    ...buildSiteDocuments(['https://app.ston.fi/swap', 'https://fragment.com/numbers']),
    ...buildRecentSearchDocuments([{ query: 'app.ston.fi', date: DATE }]),
  ];
  const SELF_HOST = SELF_UNIVERSAL_URLS[0].replace('https://', '');

  it('keeps only the app that opens the typed address and makes it the best match', () => {
    const sections = search(LINK_DOCUMENTS, 'app.ston.fi');

    expect(getKeys(sections)).toEqual(['bestMatch', 'askAgent', 'searchWeb']);
    expect(sections[0].results[0]).toMatchObject({ kind: 'app', url: STON_APP.url });
  });

  it('makes Open Website the best match when no app or site opens the same page', () => {
    const query = 'https://fragment.com';

    expect(search(LINK_DOCUMENTS, query)).toEqual([
      { key: 'bestMatch', results: [{ kind: 'openWebsite', url: 'https://fragment.com/', title: query }] },
      { key: 'askAgent', results: [{ kind: 'askAgent', query }] },
      { key: 'searchWeb', results: [{ kind: 'searchWeb', query }] },
    ]);
  });

  it('offers no row that sends a link made of a part of a secret phrase', () => {
    const words = SECRET_PHRASE.split(' ').slice(0, 6);

    expect(search(LINK_DOCUMENTS, `${words.join('.')}.com`)).toEqual([]);
    expect(search(LINK_DOCUMENTS, `${SECRET_PHRASE.replaceAll(' ', '.')}.com`)).toEqual([]);
    expect(search(LINK_DOCUMENTS, `example.com/?q=${words.join('%2C')}`)).toEqual([]);
  });

  it('opens a link of an explorer to a transaction, whose hash looks like a private key', () => {
    const query = `https://etherscan.io/tx/0x${'a1'.repeat(32)}`;

    expect(search(LINK_DOCUMENTS, query)[0]).toEqual({
      key: 'bestMatch', results: [{ kind: 'openWebsite', url: query, title: query }],
    });
  });

  it('makes Open in App the best match of a deeplink of the app and drops the other results and Google', () => {
    const deeplink = `${SELF_HOST}/receive`;

    expect(search(LINK_DOCUMENTS, deeplink)).toEqual([
      { key: 'bestMatch', results: [{ kind: 'openInApp', url: `${SELF_UNIVERSAL_URLS[0]}/receive` }] },
      { key: 'askAgent', results: [{ kind: 'askAgent', query: deeplink }] },
    ]);
  });

  it('holds the place of the best match with a View Wallet skeleton while the domain is looked up', () => {
    const documents = buildSiteDocuments(['https://wolf.t.me']);
    const sections = buildSearchSections(searchDocuments(documents, 'wolf.t.me'), 'wolf.t.me', undefined, true);

    expect(getKeys(sections)).toEqual(['viewWallet', 'sites', 'askAgent', 'searchWeb']);
    expect(sections[0]).toEqual({ key: 'viewWallet', results: [], isLoading: true });
  });

  it('makes the wallet of the looked up domain the best match', () => {
    const wallet: Extract<SearchResult, { kind: 'externalWallet' }> = {
      kind: 'externalWallet', chain: 'ton', address: 'UQ-durov', addressName: 'Pavel Durov', domain: 'wolf.t.me',
    };
    const documents = [...buildSiteDocuments(['https://wolf.t.me']), buildExternalWalletDocument(wallet)];
    const sections = search(documents, 'wolf.t.me');

    expect(getKeys(sections)).toEqual(['bestMatch', 'sites', 'askAgent', 'searchWeb']);
    expect(sections[0].results).toEqual([wallet]);
  });
});

function search(documents: SearchResultDocument[], query: string, chats?: SearchResult[]) {
  return buildSearchSections(searchDocuments(documents, query, compareResultHits), query, chats);
}

function getKeys(sections: SearchSection[]) {
  return sections.map(({ key }) => key);
}

function getSection(sections: SearchSection[], key: SearchSection['key']) {
  return sections.find((section) => section.key === key)!;
}

function makeToken(tokenId: string, overrides: Partial<UserSwapToken> = {}): UserSwapToken {
  return {
    tokenId,
    name: tokenId,
    symbol: tokenId.toUpperCase(),
    chain: 'ton',
    amount: 0n,
    price: 0,
    priceUsd: 0,
    decimals: 9,
    totalValue: '0',
    isPopular: false,
    ...overrides,
  };
}

function makeNft(partial: Partial<ApiNft>): ApiNft {
  return {
    chain: 'ton',
    interface: 'default',
    index: 0,
    address: 'EQ-nft',
    isOnSale: false,
    metadata: {},
    ...partial,
  };
}

function makeSite(url: string, name: string, description: string) {
  return { url, name, description, icon: '', isExternal: false } as ApiSite;
}

function makePerpsAsset(id: string, symbol: string, displayName: string) {
  return { id, symbol, displayName, chain: 'hyperliquid', context: { markPx: '1' } } as ApiPerpsMarketAsset;
}

function makeChat(id: string, title: string) {
  return { thread: { id, title } } as AgentThreadListItemV2;
}
