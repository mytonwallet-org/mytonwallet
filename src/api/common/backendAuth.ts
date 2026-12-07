import { fetchStoredWallet } from './accounts';

export async function getStoredBackendAuthToken(accountId: string) {
  const { authToken, publicKey } = await fetchStoredWallet(accountId, 'ton');
  if (!authToken) return undefined;

  if (publicKey) {
    return `${authToken}:${publicKey}`;
  }

  return authToken;
}
