import type { ApiChain, ApiNetwork } from '../types';

import { BRILLIANT_API_BASE_URL } from '../../config';
import { getChainConfig } from '../../util/chain';
import { addBackendHeadersToSocketUrl } from '../common/backend';

/**
 * The version of the wire contract this build speaks: the RPC params and results, the snapshot of a subscription and
 * the push events (`./types`). The backend learns it from the handshake of each connection and answers in it until
 * the socket closes, so no request carries it again; it refuses a connection that names none or one it does not know.
 *
 * Until the transport is first released, the contract changes in place under version 1. From then on, a change a
 * released build cannot read takes the next number here, and the backend keeps answering the old one
 * (`TRANSPORT_VERSIONS` in its `src/transport/version.ts`).
 */
export const TRANSPORT_VERSION = 1;

// Off until the app turns it on (`setIsTransportEnabled` of the methods), so a runtime that never does reads the chains
let isEnabled = false;

export function isBackendTransportEnabled() {
  return isEnabled;
}

/**
 * Whether the transport serves the data of the chain on the network. The backend serves EVM on the mainnet only, and
 * only the EVM chains it knows (`doesBackendTransportSupport`), so the app reads the other EVM chains itself, as it
 * does without the transport.
 */
export function isTransportServingChain(chain: ApiChain, network: ApiNetwork) {
  const { chainStandard, doesBackendTransportSupport } = getChainConfig(chain);

  return isEnabled && (chainStandard !== 'ethereum' || (network === 'mainnet' && Boolean(doesBackendTransportSupport)));
}

/** Changes what the next request reads. The account polling is restarted by `setIsTransportEnabled` of the methods. */
export function setIsBackendTransportEnabled(value: boolean) {
  isEnabled = value;
}

export function getBackendTransportUrl(network: ApiNetwork) {
  const url = new URL(BRILLIANT_API_BASE_URL);

  url.pathname += `${network === 'testnet' ? 'testnet/' : ''}transport`;

  addBackendHeadersToSocketUrl(url);

  return url;
}
