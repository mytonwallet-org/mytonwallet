import type { Account, UserToken } from '../../../global/types';

import { getLookupAddress } from './addressLookup';

const OWN_ADDRESS = `UQ${'A'.repeat(46)}`;
const CURRENT_ADDRESS = `UQ${'B'.repeat(46)}`;
const TOKEN_ADDRESS = `EQ${'C'.repeat(46)}`;
const UNKNOWN_ADDRESS = `UQ${'D'.repeat(46)}`;
const SECRET_PHRASE = 'abandon ability able about above absent absorb abstract absurd abuse access accident';

const ACCOUNTS: Array<[string, Account]> = [
  ['0-mainnet', { type: 'mnemonic', byChain: { ton: { address: OWN_ADDRESS, domain: 'mine.ton' } } }],
];
// A temporary account is not among the accounts of the network, while it is the current one
const CURRENT_ACCOUNT: Account = { type: 'view', byChain: { ton: { address: CURRENT_ADDRESS } } };
const CATALOG_TOKENS = [{ tokenId: `ton:${TOKEN_ADDRESS}`, chain: 'ton', tokenAddress: TOKEN_ADDRESS } as UserToken];

describe('getLookupAddress', () => {
  it('looks up an unknown address or domain, trimmed', () => {
    expect(getLookupAddress(` ${UNKNOWN_ADDRESS} `, ACCOUNTS, CURRENT_ACCOUNT, CATALOG_TOKENS)).toBe(UNKNOWN_ADDRESS);
    expect(getLookupAddress('wolf.t.me', ACCOUNTS, CURRENT_ACCOUNT, CATALOG_TOKENS)).toBe('wolf.t.me');
  });

  it('skips a text that is no address or domain', () => {
    expect(getLookupAddress('toncoin', ACCOUNTS, CURRENT_ACCOUNT, CATALOG_TOKENS)).toBe('');
  });

  it('skips an address or a domain of the own wallets, in any case', () => {
    expect(getLookupAddress(OWN_ADDRESS.toLowerCase(), ACCOUNTS)).toBe('');
    expect(getLookupAddress('Mine.ton', ACCOUNTS)).toBe('');
    expect(getLookupAddress(CURRENT_ADDRESS, ACCOUNTS, CURRENT_ACCOUNT)).toBe('');
  });

  it('skips the address of a token in the catalog, but not of one on a network the wallet does not have', () => {
    expect(getLookupAddress(TOKEN_ADDRESS, ACCOUNTS, CURRENT_ACCOUNT, CATALOG_TOKENS)).toBe('');

    const tronAccount: Account = { type: 'view', byChain: { tron: { address: 'TXYZ1234567890' } } };
    expect(getLookupAddress(TOKEN_ADDRESS, ACCOUNTS, tronAccount, CATALOG_TOKENS)).toBe(TOKEN_ADDRESS);
  });

  it('skips a domain made of a secret phrase or a part of one', () => {
    expect(getLookupAddress(`${SECRET_PHRASE.replaceAll(' ', '-')}.ton`, ACCOUNTS)).toBe('');
    expect(getLookupAddress(`${SECRET_PHRASE.split(' ').slice(0, 6).join('-')}.ton`, ACCOUNTS)).toBe('');
  });
});
