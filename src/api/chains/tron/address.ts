import { TronWeb } from 'tronweb';

import type { ApiNetwork } from '../../types';

import { getTronClient } from './util/tronweb';

/** The hex form `41…` that nodes use, which names the same account as a base58 `T…` address */
const HEX_ADDRESS_REGEX = /^41[0-9a-fA-F]{40}$/;

/** The base58 form, which is how wallets show and compare Tron addresses */
export function normalizeAddress(address: string, network?: ApiNetwork) {
  return HEX_ADDRESS_REGEX.test(address) ? TronWeb.address.fromHex(address) : address;
}

export function isValidAddress(network: ApiNetwork, address: string): boolean {
  const tronWeb = getTronClient(network);
  return tronWeb.isAddress(address);
}
