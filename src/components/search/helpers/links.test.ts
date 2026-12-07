import { SELF_PROTOCOL, SELF_UNIVERSAL_URLS } from '../../../util/deeplink/constants';
import { buildLinkResult, getIsOpeningLink } from './links';

const SECRET_WORDS = 'abandon ability able about above absent absorb abstract absurd abuse access accident'.split(' ');

describe('buildLinkResult', () => {
  it('takes an http(s) link or a bare host with a dot for a website', () => {
    expect(buildLinkResult('fragment.com')).toEqual({
      kind: 'openWebsite', url: 'https://fragment.com/', title: 'fragment.com',
    });
    expect(buildLinkResult('http://t.me/wallet')).toEqual({
      kind: 'openWebsite', url: 'https://t.me/wallet', title: 'http://t.me/wallet',
    });
  });

  it('takes no text with spaces, without a dot or without a top-level domain for a website', () => {
    expect(buildLinkResult('fragment .com')).toBeUndefined();
    expect(buildLinkResult('10')).toBeUndefined();
    expect(buildLinkResult('toncoin')).toBeUndefined();
    expect(buildLinkResult('ftp://fragment.com')).toBeUndefined();
  });

  it('takes a domain of a network for a wallet, not a website, but a page under it for a website', () => {
    expect(buildLinkResult('wallet.ton')).toBeUndefined();
    expect(buildLinkResult('durov.t.me')).toBeUndefined();
    expect(buildLinkResult('https://foundation.ton')).toBeUndefined();
    expect(buildLinkResult('https://durov.t.me/')).toBeUndefined();

    expect(buildLinkResult('https://durov.t.me/channel')).toEqual({
      kind: 'openWebsite', url: 'https://durov.t.me/channel', title: 'https://durov.t.me/channel',
    });
    expect(buildLinkResult('durov.t.me?start=1')?.kind).toBe('openWebsite');
  });

  it('takes a deeplink of the app, with or without a scheme', () => {
    const selfHost = SELF_UNIVERSAL_URLS[0].replace('https://', '');

    expect(buildLinkResult(`${SELF_PROTOCOL}receive`)).toEqual({ kind: 'openInApp', url: `${SELF_PROTOCOL}receive` });
    expect(buildLinkResult(`${selfHost}/receive`)).toEqual({
      kind: 'openInApp', url: `${SELF_UNIVERSAL_URLS[0]}/receive`,
    });
  });

  it('takes a host that only begins with a self host for a website', () => {
    const lookalike = `${SELF_UNIVERSAL_URLS[0]}.example.com/swap`;

    expect(buildLinkResult(lookalike)).toEqual({ kind: 'openWebsite', url: lookalike, title: lookalike });
  });

  it.each([
    ['dots', `${SECRET_WORDS.join('.')}.com`],
    ['slashes', `https://example.com/${SECRET_WORDS.join('/')}`],
    ['hyphens', `example.com/?q=${SECRET_WORDS.join('-')}`],
    ['underscores', `example.com/${SECRET_WORDS.join('_')}`],
    ['encoded spaces', `example.com/${SECRET_WORDS.join('%20')}`],
    ['encoded commas', `example.com/?q=${SECRET_WORDS.join('%2C')}`],
    ['encoded line breaks', `https://example.com/${SECRET_WORDS.join('%0A')}`],
    ['pluses in a deeplink of the app', `${SELF_PROTOCOL}transfer/UQ?text=${SECRET_WORDS.join('+')}`],
  ])('takes no text with a secret phrase joined by %s for a link', (_, query) => {
    expect(buildLinkResult(query)).toBeUndefined();
  });
});

describe('getIsOpeningLink', () => {
  const link = buildLinkResult('https://App.Ston.fi:443')!;

  it('matches an app or a site of the same page, ignoring the case of the host and a default port', () => {
    expect(getIsOpeningLink({ kind: 'app', url: 'https://app.ston.fi', name: 'STON.fi' }, link)).toBe(true);
    expect(getIsOpeningLink({ kind: 'site', url: 'https://app.ston.fi/', title: 'STON.fi' }, link)).toBe(true);
  });

  it('tells another page, scheme or result kind apart', () => {
    expect(getIsOpeningLink({ kind: 'site', url: 'https://app.ston.fi/swap', title: 'STON.fi' }, link)).toBe(false);
    expect(getIsOpeningLink({ kind: 'site', url: 'http://app.ston.fi', title: 'STON.fi' }, link)).toBe(false);
    expect(getIsOpeningLink({ kind: 'searchWeb', query: 'app.ston.fi' }, link)).toBe(false);
  });
});
