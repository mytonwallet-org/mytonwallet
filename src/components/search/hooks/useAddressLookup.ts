import { useEffect, useMemo, useState } from '../../../lib/teact/teact';
import { getPromiseActions } from '../../../global';

import type { ApiChain, ApiNetwork } from '../../../api/types';
import type { Account } from '../../../global/types';
import type { SearchResult } from '../types';

import { getImportChainByAddress, isValidAddress } from '../../../util/isValidAddress';
import { callApi } from '../../../api';
import { getAddressChains } from '../helpers/addressLookup';

type ExternalWallet = Extract<SearchResult, { kind: 'externalWallet' }>;

const LOOKUP_DELAY_MS = 200;
// A lookup that answers sooner shows its result at once, without a skeleton before it
const SLOW_LOOKUP_DELAY_MS = 400;

/**
 * Looks the typed address or domain up 200 ms after it stops changing, in two ways at once: as a wallet to view, in
 * every network that accepts it, and as a token contract, whose token loads into the token catalog where the search
 * finds it. An empty `address` skips the lookup.
 *
 * `isLoading` lasts until both answers come, and `isSlow` joins it once the lookup has lasted 400 ms. A change of the
 * address cancels the lookup, and its answers are dropped.
 * A token load that has already started still completes, as the catalog keeps every loaded token.
 */
export default function useAddressLookup(network: ApiNetwork, address: string, accountChains?: Account['byChain']) {
  const walletChains = useMemo(() => (address ? getAddressChains(address) : []), [address]);
  const tokenChain = address && accountChains ? getImportChainByAddress(address, accountChains) : undefined;
  const request = useMemo(() => ({
    network, address, walletChains, tokenChain,
  }), [network, address, walletChains, tokenChain]);
  const [lookup, setLookup] = useState<{
    request: typeof request;
    isLoading: boolean;
    externalWallet?: ExternalWallet;
  }>();
  const hasLookup = walletChains.length > 0 || tokenChain !== undefined;

  useEffect(() => {
    if (!hasLookup) return undefined;

    let isCancelled = false;
    const slowTimeout = window.setTimeout(() => setLookup({ request, isLoading: true }), SLOW_LOOKUP_DELAY_MS);
    const timeout = window.setTimeout(async () => {
      const [externalWallet] = await Promise.all([
        resolveExternalWallet(request.network, request.address, request.walletChains),
        request.tokenChain && getPromiseActions().loadTokenByAddress({
          chain: request.tokenChain, address: request.address,
        }),
      ]);

      if (isCancelled) return;

      window.clearTimeout(slowTimeout);
      setLookup({ request, externalWallet, isLoading: false });
    }, LOOKUP_DELAY_MS);

    return () => {
      isCancelled = true;
      window.clearTimeout(timeout);
      window.clearTimeout(slowTimeout);
    };
  }, [hasLookup, request]);

  const currentLookup = lookup?.request === request ? lookup : undefined;

  return {
    externalWallet: currentLookup?.externalWallet,
    isLoading: hasLookup && (currentLookup?.isLoading ?? true),
    isSlow: currentLookup?.isLoading ?? false,
  };
}

/**
 * The first network in the address matching order that resolves the input wins, as some addresses are valid in
 * several networks. A failed request or an error answer counts as not resolved.
 */
async function resolveExternalWallet(
  network: ApiNetwork,
  addressOrDomain: string,
  chains: ApiChain[],
): Promise<ExternalWallet | undefined> {
  const infos = await Promise.all(chains.map((chain) => callApi('getAddressInfo', chain, network, addressOrDomain)));

  for (let i = 0; i < chains.length; i++) {
    const info = infos[i];
    if (!info || 'error' in info || !info.resolvedAddress) continue;

    const chain = chains[i];

    return {
      kind: 'externalWallet',
      chain,
      address: info.resolvedAddress,
      addressName: info.addressName || undefined,
      domain: isValidAddress(addressOrDomain, chain) ? undefined : addressOrDomain,
    };
  }

  return undefined;
}
