import type { SearchField } from './searchEngine';

import {
  getIsLongIdentifierQuery,
  MatchKind,
  normalizeSearchText,
  RelevanceGroup,
  searchDocuments,
} from './searchEngine';

const ADDRESS = 'EQBynBO23ywHy_CgarY9NK9FTz0yDsG82PtcbSTQgGoXwiuA';

const MATCH_KIND_CASES: [string, SearchField, string, MatchKind][] = [
  ['an exact identifier', { kind: 'address', value: 'EQBynBO23ywHy' }, 'eqbynbo23ywhy', MatchKind.ExactIdentifier],
  ['an exact phrase', { kind: 'title', value: 'Toncoin Wallet' }, 'toncoin wallet', MatchKind.ExactPhrase],
  ['a phrase prefix', { kind: 'title', value: 'Toncoin Wallet' }, 'Toncoin wa', MatchKind.PhrasePrefix],
  ['an exact word', { kind: 'title', value: 'My Toncoin Wallet' }, 'toncoin', MatchKind.ExactWord],
  ['a one-character word prefix', { kind: 'title', value: 'My Toncoin Wallet' }, 'w', MatchKind.WordPrefix],
  ['a two-character substring', { kind: 'title', value: 'My Toncoin Wallet' }, 'nc', MatchKind.Substring],
  ['a four-character typo', { kind: 'title', value: 'Dogs' }, 'dofs', MatchKind.Fuzzy],
  ['diacritics, case and width', { kind: 'title', value: 'Café' }, 'ＣＡＦＥ', MatchKind.ExactPhrase],
  ['Cyrillic through transliteration', { kind: 'title', value: 'Toncoin' }, 'тон', MatchKind.PhrasePrefix],
];

function makeDocument(id: string, fields: SearchField[], typePriority = 0, balanceValue?: number) {
  return { id, typePriority, balanceValue, fields, payload: undefined };
}

function findIds(documents: ReturnType<typeof makeDocument>[], query: string) {
  return searchDocuments(documents, query).map(({ document }) => document.id);
}

it.each(MATCH_KIND_CASES)('matches %s', (_, field, query, matchKind) => {
  expect(searchDocuments([makeDocument('a', [field])], query)[0]?.matchKind).toBe(matchKind);
});

it('requires two characters for a substring and four for a typo', () => {
  const documents = [makeDocument('dog', [{ kind: 'title', value: 'Dog' }])];

  expect(findIds(documents, 'o')).toEqual([]);
  expect(findIds(documents, 'og')).toEqual(['dog']);
  expect(findIds(documents, 'dof')).toEqual([]);
});

it('puts the relevance group and the match kind above the type priority', () => {
  const documents = [
    makeDocument('word-prefix', [{ kind: 'title', value: 'My Toncoin' }], 1400),
    makeDocument('exact-word', [{ kind: 'title', value: 'My Ton' }], 200),
    makeDocument('exact-name', [{ kind: 'title', value: 'Ton' }]),
  ];

  expect(findIds(documents, 'ton')).toEqual(['exact-name', 'exact-word', 'word-prefix']);
});

it('ranks equal matches by the type priority, then by the balance value', () => {
  const documents = [
    makeDocument('setting', [{ kind: 'title', value: 'Wallet' }], 700),
    makeDocument('small-wallet', [{ kind: 'title', value: 'Wallet' }], 1000, 5),
    makeDocument('large-wallet', [{ kind: 'title', value: 'Wallet' }], 1000, 50),
  ];

  expect(findIds(documents, 'wallet')).toEqual(['large-wallet', 'small-wallet', 'setting']);
});

it('ranks a multiword query by the covered words and reports full word coverage', () => {
  const documents = [
    makeDocument('one-word', [{ kind: 'title', value: 'Main' }], 1600),
    makeDocument('both-words', [{ kind: 'title', value: 'Wallet Main' }]),
  ];

  const hits = searchDocuments(documents, 'main wallet');
  expect(hits.map(({ document }) => document.id)).toEqual(['both-words', 'one-word']);
  expect(hits.map(({ isEveryWordMatched }) => isEveryWordMatched)).toEqual([true, false]);

  expect(searchDocuments(documents, 'wal main')[0].isEveryWordMatched).toBe(true);
  expect(searchDocuments(documents, 'llet main')[0].isEveryWordMatched).toBe(false);
});

it('matches a long unbroken query only with exact identifiers and names', () => {
  const prefix = ADDRESS.slice(0, 30);
  const documents = [
    makeDocument('wallet', [{ kind: 'address', value: ADDRESS, minSubstringLength: 4 }]),
    makeDocument('note', [{ kind: 'title', value: `Note ${prefix}` }]),
    makeDocument('domain', [{ kind: 'domain', value: 'averylongwalletdomainname.ton' }]),
  ];

  expect(findIds(documents, ` ${ADDRESS} `)).toEqual(['wallet']);
  expect(findIds(documents, prefix)).toEqual([]);
  expect(findIds(documents, 'AVeryLongWalletDomainName.ton')).toEqual(['domain']);
  expect(findIds(documents, 'averylongwallet')).toEqual([]);
});

it('finds a long name typed in full', () => {
  const documents = [
    makeDocument('wallet', [{ kind: 'title', value: 'MyLongTermInvestmentWallet' }]),
    makeDocument('token', [{ kind: 'title', value: 'Coin' }, { kind: 'alias', value: 'MyLongTermInvestmentToken' }]),
    makeDocument('app', [{ kind: 'keyword', value: 'MyLongTermInvestmentWallet' }]),
  ];

  expect(searchDocuments(documents, 'MyLongTermInvestmentWallet')).toMatchObject([
    { document: { id: 'wallet' }, matchKind: MatchKind.ExactPhrase, group: RelevanceGroup.ExactName },
  ]);
  expect(findIds(documents, 'mylongterminvestmenttoken')).toEqual(['token']);
});

it('keeps a long name found while it is typed', () => {
  const name = 'MyLongTermInvestmentWallet';
  const documents = [makeDocument('wallet', [{ kind: 'title', value: name }])];

  for (let length = 24; length < name.length; length++) {
    expect(searchDocuments(documents, name.slice(0, length))).toMatchObject([
      { document: { id: 'wallet' }, matchKind: MatchKind.PhrasePrefix, group: RelevanceGroup.Phrase },
    ]);
  }
});

it('matches a long unbroken query with no name that contains it after its start', () => {
  const documents = [
    makeDocument('note', [{ kind: 'title', value: `Saved ${ADDRESS} copy` }]),
    makeDocument('alias', [{ kind: 'alias', value: `Old${ADDRESS}` }]),
  ];

  expect(findIds(documents, ADDRESS)).toEqual([]);
});

it('matches the tugrik sign of Tether tickers as a T', () => {
  const documents = [makeDocument('usdt', [{ kind: 'symbol', value: 'USD₮' }])];

  expect(normalizeSearchText('USD₮')).toBe('usdt');
  expect(searchDocuments(documents, 'usdt')[0]?.matchKind).toBe(MatchKind.ExactPhrase);
});

it('tells whether a query is a long identifier', () => {
  expect(getIsLongIdentifierQuery(` ${ADDRESS} `)).toBe(true);
  expect(getIsLongIdentifierQuery(ADDRESS.slice(0, 23))).toBe(false);
  expect(getIsLongIdentifierQuery('what is the price of toncoin today')).toBe(false);
});

it('puts keyword and description matches into the weakest group', () => {
  const documents = [
    makeDocument('description', [{ kind: 'description', value: 'Stake' }], 1600),
    makeDocument('keyword', [{ kind: 'keyword', value: 'Stake' }], 1500),
    makeDocument('substring', [{ kind: 'title', value: 'Restaked' }]),
  ];

  const hits = searchDocuments(documents, 'stake');
  expect(hits.map(({ document }) => document.id)).toEqual(['substring', 'description', 'keyword']);
  expect(hits.map(({ group }) => group)).toEqual([RelevanceGroup.Partial, RelevanceGroup.Weak, RelevanceGroup.Weak]);
});

it('matches an address fragment from four characters when the field allows it', () => {
  const documents = [
    makeDocument('wallet', [
      { kind: 'title', value: 'Main' },
      { kind: 'address', value: 'UQAbcdEF12', minSubstringLength: 4 },
    ]),
    makeDocument('token', [{ kind: 'address', value: 'EQAbcdEF34' }]),
  ];

  const [hit] = searchDocuments(documents, 'bcde');
  expect(findIds(documents, 'bcde')).toEqual(['wallet']);
  expect(hit).toMatchObject({ matchKind: MatchKind.Substring, fieldKind: 'address', isEveryWordMatched: false });
  expect(findIds(documents, 'bcd')).toEqual([]);
  expect(findIds(documents, 'eqabcdef34')).toEqual(['token']);
});

it('normalizes text for a prefix check that ignores case, diacritics and width', () => {
  expect(normalizeSearchText('Ｃafé Wallet').startsWith(normalizeSearchText('CAFE w'))).toBe(true);
  expect(normalizeSearchText('Ёлка')).toBe('елка');
});
