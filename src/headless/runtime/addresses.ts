import type { ApiChain, ApiNetwork } from '../../api/types';
import type { Sdk } from './sdk';

export type AddressNormalizer = (chain: ApiChain, address: string) => Promise<string>;

/**
 * Canonical addresses for comparing: one account can be written several ways, such as the bounceable and
 * non-bounceable forms on TON or checksum casing on EVM chains. Results are remembered for the normalizer's lifetime.
 */
export function createAddressNormalizer(sdk: Sdk, network: ApiNetwork): AddressNormalizer {
  const normalized = new Map<string, Promise<string>>();

  return (chain, address) => {
    const key = `${chain}:${address}`;
    let result = normalized.get(key);

    if (!result) {
      result = sdk.call('normalizeAddress', chain, network, address).catch(() => address);
      normalized.set(key, result);
    }

    return result;
  };
}
