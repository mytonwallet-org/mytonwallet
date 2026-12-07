import {
  SOLANA_MAINNET_API_URL,
  SOLANA_MAINNET_RPC_URL,
  SOLANA_TESTNET_API_URL,
  SOLANA_TESTNET_RPC_URL,
} from '../../config';

const RUNTIME_ORIGIN = 'https://agents.mywallet.io';
const SOLANA_ORIGINS = new Set([
  SOLANA_MAINNET_RPC_URL,
  SOLANA_MAINNET_API_URL,
  SOLANA_TESTNET_RPC_URL,
  SOLANA_TESTNET_API_URL,
].map((url) => new URL(url).origin));

/**
 * The Solana proxy picks the quota of a request by its origin, which a browser sends and Node does not. Only this proxy
 * gets it: our backend counts a client with a web origin as the web app.
 */
export function sendOriginToSolanaProxy() {
  const originalFetch = globalThis.fetch;

  globalThis.fetch = async (input, init) => {
    const isRequest = input instanceof Request;
    if (!SOLANA_ORIGINS.has(new URL(isRequest ? input.url : input).origin)) {
      return originalFetch(input, init);
    }

    const headers = new Headers(init?.headers ?? (isRequest ? input.headers : undefined));
    headers.set('X-App-Origin', RUNTIME_ORIGIN);

    return originalFetch(input, { ...init, headers });
  };
}
