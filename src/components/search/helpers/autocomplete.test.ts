import type { ApiPerpsMarketAsset } from '../../../api/types';
import type { UserSwapToken } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';
import type { SearchResult } from '../types';

import { buildSearchAutocomplete } from './autocomplete';

const lang = ((key: string) => key) as unknown as LangFn;

const TONCOIN: UserSwapToken = {
  tokenId: 'ton:native',
  name: 'Toncoin',
  symbol: 'TON',
  chain: 'ton',
  amount: 0n,
  price: 0,
  priceUsd: 0,
  decimals: 9,
  totalValue: '0',
  isPopular: false,
};

describe('buildSearchAutocomplete', () => {
  it('completes the start of the title with its rest and the label of the result kind', () => {
    expect(buildSearchAutocomplete(lang, { kind: 'token', token: TONCOIN }, 'ton')).toEqual({
      query: 'ton', rest: 'coin', label: 'Open Token', isAgent: false,
    });
    expect(buildSearchAutocomplete(lang, makeApp('My Wallet Cards'), 'my w')).toMatchObject({
      rest: 'allet Cards', label: 'Open App',
    });
  });

  it('ignores case and diacritics, and keeps the case of the title', () => {
    expect(buildSearchAutocomplete(lang, makeApp('Café Société'), 'CAFE SO')?.rest).toBe('ciété');
    // A decomposed accent goes with its letter rather than starting the rest
    expect(buildSearchAutocomplete(lang, makeApp('Café Bar'), 'café')?.rest).toBe(' Bar');
  });

  it('cuts the title where its normalized start matches the query, as a ligature changes the length', () => {
    expect(buildSearchAutocomplete(lang, makeApp('ﬁnance'), 'fin')?.rest).toBe('ance');
    expect(buildSearchAutocomplete(lang, makeApp('Finance'), 'ﬁn')?.rest).toBe('ance');
    // The query ends in the middle of the ligature, which cannot be split
    expect(buildSearchAutocomplete(lang, makeApp('ﬁnance'), 'f')).toBeUndefined();
  });

  it('completes nothing when the title does not start with the query', () => {
    expect(buildSearchAutocomplete(lang, { kind: 'token', token: TONCOIN }, 'coin')).toBeUndefined();
    expect(buildSearchAutocomplete(lang, { kind: 'token', token: TONCOIN }, 'toncoins')).toBeUndefined();
  });

  it('follows the query itself with the label of the Agent and of a typed link', () => {
    expect(buildSearchAutocomplete(lang, { kind: 'askAgent', query: 'send 10 usdt' }, 'send 10 usdt ')).toEqual({
      query: 'send 10 usdt ', rest: '', label: 'Ask Agent', isAgent: true,
    });
    expect(buildSearchAutocomplete(
      lang, { kind: 'openWebsite', url: 'https://ton.org/', title: 'ton.org' }, 'ton.org',
    )).toMatchObject({ rest: '', label: 'Open Website' });
  });

  it('completes a site to its host, labeled with its title', () => {
    expect(buildSearchAutocomplete(lang, makeSite('TON: The Open Network'), 'wallet.ton.o')).toMatchObject({
      rest: 'rg', label: 'TON: The Open Network',
    });
    expect(buildSearchAutocomplete(lang, makeSite('wallet.ton.org'), 'wallet')?.label).toBe('Open Website');
  });

  it('completes a wallet of someone else to the title of its row, labeled Open Wallet', () => {
    expect(buildSearchAutocomplete(lang, {
      kind: 'externalWallet',
      chain: 'ton',
      address: 'UQ-korenskoy',
      addressName: 'korenskoy.ton',
      domain: 'korenskoy.ton',
    }, 'korenskoy.t')).toMatchObject({ rest: 'on', label: 'Open Wallet' });

    // The row is titled by the name of the owner, which the typed domain does not start
    expect(buildSearchAutocomplete(lang, {
      kind: 'externalWallet', chain: 'ton', address: 'UQ-durov', addressName: 'Pavel Durov', domain: 'wolf.t.me',
    }, 'wolf.t.m')).toBeUndefined();
  });

  it('labels the action for a complete address of an unnamed wallet', () => {
    const address = `UQ${'A'.repeat(46)}`;
    expect(buildSearchAutocomplete(lang, { kind: 'externalWallet', chain: 'ton', address }, address))
      .toMatchObject({ rest: '', label: 'Open Wallet' });
  });

  it('completes a Futures market to its name, and to its ticker without a name, labeled with Open', () => {
    const market = { id: 'hyperliquid:hl:BTC', symbol: 'BTC' } as ApiPerpsMarketAsset;

    const namedMarket = { ...market, displayName: 'Bitcoin' };

    expect(buildSearchAutocomplete(lang, { kind: 'futuresMarket', asset: namedMarket }, 'bit'))
      .toMatchObject({ rest: 'coin', label: 'Open' });
    expect(buildSearchAutocomplete(lang, { kind: 'futuresMarket', asset: market }, 'b')).toMatchObject({ rest: 'TC' });
  });

  it('completes nothing for the web search', () => {
    expect(buildSearchAutocomplete(lang, { kind: 'searchWeb', query: 'ton' }, 'ton')).toBeUndefined();
  });
});

function makeApp(name: string): SearchResult {
  return { kind: 'app', url: 'https://app.example', name };
}

function makeSite(title: string): SearchResult {
  return { kind: 'site', url: 'https://wallet.ton.org/', title };
}
