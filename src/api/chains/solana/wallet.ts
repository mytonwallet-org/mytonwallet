import type { Address } from '@solana/kit';

import type { ApiAddressInfo, ApiBalanceByTokenId, ApiNetwork, ApiTokenWithMaybePrice } from '../../types';
import type { SolanaSPLToken, SolanaSplTokenAccountsByAddressRaw, SolanaSPLTokensByAddressRaw } from './types';
import { ApiCommonError } from '../../types';

import { SOLANA } from '../../../config';
import { throwIfAborted } from '../../../util/abortSignal';
import { fetchJson } from '../../../util/fetch';
import { buildTokenId } from '../../../util/tokenId';
import withCacheAsync from '../../../util/withCacheAsync';
import { getSolanaClient } from './util/client';
import { getKnownAddressInfo } from '../../common/addresses';
import { callBackendGet } from '../../common/backend';
import { updateFetchedTokens } from '../../common/tokens';
import { isValidAddress } from './address';
import { NETWORK_CONFIG, SOLANA_DERIVATION_PATHS, SOLANA_PROGRAM_IDS } from './constants';

export async function getWalletBalance(network: ApiNetwork, address: string, signal?: AbortSignal) {
  const client = getSolanaClient(network);

  const { value } = await client.getBalance(address as Address).send({ abortSignal: signal });

  return BigInt(value);
}
export async function getTokenBalance(
  network: ApiNetwork,
  address: string,
  tokenAddress: string,
  signal?: AbortSignal,
) {
  const request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: '1',
      method: 'getTokenAccounts',
      params: {
        owner: address,
        mint: tokenAddress,
      },
    }),
  };

  const res = await fetchJson<SolanaSplTokenAccountsByAddressRaw>(
    NETWORK_CONFIG[network].rpcUrl,
    undefined,
    { ...request, signal },
  );

  return BigInt(res.result.token_accounts[0]?.amount ?? 0);
}

export async function getHasTokenAccounts(network: ApiNetwork, address: string) {
  const request = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: '1',
      method: 'getTokenAccounts',
      params: {
        owner: address,
        limit: 1,
        options: { showZeroBalance: true },
      },
    }),
  };

  const { rpcUrl } = NETWORK_CONFIG[network];
  const { result } = await fetchJson<SolanaSplTokenAccountsByAddressRaw>(rpcUrl, undefined, request);

  return result.token_accounts.length > 0;
}

export async function getWalletLastTransaction(network: ApiNetwork, address: string) {
  const client = getSolanaClient(network);

  const lastWalletTransactions = await client.getSignaturesForAddress(address as Address).send();

  return lastWalletTransactions?.[0] || undefined;
}

export async function fetchAccountAssets(
  network: ApiNetwork,
  address: string,
  sendUpdateTokens: NoneToVoidFunction,
  requestOptions?: { signal?: AbortSignal },
): Promise<ApiBalanceByTokenId> {
  const { signal } = requestOptions ?? {};
  const options = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: '1',
      method: 'searchAssets',
      params: {
        ownerAddress: address,
        tokenType: 'fungible',
        page: 1,
        options: {
          showUnverifiedCollections: false,
          showCollectionMetadata: false,
          showGrandTotal: false,
          showNativeBalance: true,
          showInscription: false,
          showZeroBalance: true,
        },
      },
    }),
  };
  const tokenEntities: Omit<ApiTokenWithMaybePrice, 'tokenId'>[] = [];
  const tokenIdPairs: Record<string, bigint> = {};

  const response = await fetchJson<SolanaSPLTokensByAddressRaw>(
    NETWORK_CONFIG[network].rpcUrl,
    undefined,
    { ...options, signal },
  );
  throwIfAborted(signal);

  const items = response.result.items.filter((e) => e.content.metadata.symbol && e.content.metadata.name);

  items.forEach((e) => {
    tokenEntities.push({
      priceUsd: e.token_info.price_info?.price_per_token,
      percentChange24h: undefined,
      type: e.token_info.token_program === SOLANA_PROGRAM_IDS.token[1] ? 'token_2022' : 'legacy_token',
      name: e.content.metadata.name,
      symbol: e.content.metadata.symbol,
      decimals: e.token_info.decimals,
      chain: 'solana',
      image: e.content.files?.[0]?.uri || e.content.files?.[0]?.cdn_uri || e.content?.links?.image,
      tokenAddress: e.id,
      tokenWalletAddress: e.token_info.associated_token_address,
    });
  });

  tokenEntities.push({
    priceUsd: response.result?.nativeBalance?.price_per_sol,
    percentChange24h: undefined,
    ...SOLANA,
  });

  const tokens = await updateFetchedTokens(tokenEntities, {
    signal,
    sendUpdate: sendUpdateTokens,
    shouldSendUpdate: true,
  });
  items.forEach((e, i) => {
    tokenIdPairs[tokens[i].tokenId] = BigInt(e.token_info.balance ?? 0);
  });
  tokenIdPairs[SOLANA.tokenId] = BigInt(response.result.nativeBalance?.lamports ?? 0);

  return tokenIdPairs;
}

export async function fetchAssetsByAddresses(
  network: ApiNetwork,
  addreses: string[],
  signal?: AbortSignal,
): Promise<ApiTokenWithMaybePrice[]> {
  const options = {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: '1',
      method: 'getAssetBatch',
      params: {
        ids: addreses,
        options: {
          showUnverifiedCollections: true,
          showCollectionMetadata: true,
          showInscription: false,
          showFungible: true,
        },
      },
    }),
  };
  const tokenEntities: ApiTokenWithMaybePrice[] = [];

  const { result: assets } = await fetchJson<{ result: SolanaSPLToken[] }>(
    NETWORK_CONFIG[network].rpcUrl,
    undefined,
    { ...options, signal },
  );

  assets
    .filter((e) => e.content.metadata.symbol && e.content.metadata.name)
    .forEach((e) => {
      const tokenId = buildTokenId('solana', e.id);

      tokenEntities.push({
        priceUsd: e.token_info.price_info?.price_per_token,
        type: e.token_info.token_program === SOLANA_PROGRAM_IDS.token[1] ? 'token_2022' : 'legacy_token',
        percentChange24h: undefined,
        name: e.content.metadata.name,
        symbol: e.content.metadata.symbol,
        tokenId,
        decimals: e.token_info.decimals,
        chain: 'solana',
        image: e.content.files?.[0]?.uri || e.content.files?.[0]?.cdn_uri,
        tokenAddress: e.id,
      });
    });

  return tokenEntities;
}

export function getAddressInfo(
  network: ApiNetwork,
  addressOrDomain: string,
): ApiAddressInfo | { error: ApiCommonError } {
  if (!isValidAddress(addressOrDomain)) {
    return { error: ApiCommonError.InvalidAddress };
  }

  return {
    resolvedAddress: addressOrDomain,
    addressName: getKnownAddressInfo(addressOrDomain)?.name,
  };
}

export const getIsWalletActive = withCacheAsync(
  async (network: ApiNetwork, address: string) => {
    const isWalletActive = await callBackendGet<{ result: boolean }>(
      `/utils/checkIsInitWallet?address=${address}&chain=solana`,
    );

    return isWalletActive.result;
  },
  'truthy',
);

export function extractIndexFromPath(path: string) {
  for (const template of Object.values(SOLANA_DERIVATION_PATHS)) {
    if (!template.includes('{index}')) {
      if (path === template) {
        return 0;
      }

      continue;
    }

    const escaped = template.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const pattern = `^${escaped.replace('\\{index\\}', '(\\d+)')}$`;
    const match = path.match(new RegExp(pattern));

    if (match) {
      const index = Number(match[1]);
      if (!Number.isNaN(index)) {
        return index;
      }
    }
  }

  return 0;
}
