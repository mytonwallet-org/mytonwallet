import type { Account } from '../../../global/types';
import type { TokenType } from '../../../util/tokenSearch';

import { getSupportedChains } from '../../../util/chain';
import { isValidAddressOrDomain } from '../../../util/isValidAddress';
import { getHasSecretPart } from '../../../util/secretPhrase';

/** The networks that accept the text as an address or a domain, in the order that decides the network of an address */
export function getAddressChains(addressOrDomain: string) {
  return getSupportedChains().filter((chain) => isValidAddressOrDomain(addressOrDomain, chain));
}

/**
 * The query to look up as a wallet and as a token contract, or an empty string when the search already knows what the
 * query names: an address or a domain of the user's wallets, or the address of a token in the catalog on a network of
 * the current wallet. The search leaves out tokens of other networks, so their addresses are looked up.
 * The comparison ignores case, as the search itself does.
 *
 * A domain made of a part of a secret phrase, with its words joined by hyphens or dots, is never looked up, so the
 * words never leave the device.
 */
export function getLookupAddress(
  query: string,
  accounts: Array<[string, Account]>,
  currentAccount?: Account,
  catalogTokens?: TokenType[],
) {
  const address = query.trim();
  const normalizedAddress = address.toLowerCase();
  if (!getAddressChains(address).length || getHasSecretPart(address)) return '';

  const isKnown = (currentAccount && getHasIdentifier(currentAccount, normalizedAddress))
    || accounts.some(([, account]) => getHasIdentifier(account, normalizedAddress))
    || catalogTokens?.some(({ chain, tokenAddress }) => (
      Boolean(currentAccount && chain in currentAccount.byChain) && tokenAddress?.toLowerCase() === normalizedAddress
    ));

  return isKnown ? '' : address;
}

function getHasIdentifier(account: Account, normalizedValue: string) {
  return Object.values(account.byChain).some(({ address, domain }) => (
    address.toLowerCase() === normalizedValue || domain?.toLowerCase() === normalizedValue
  ));
}
