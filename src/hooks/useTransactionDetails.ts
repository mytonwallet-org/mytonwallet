import { useMemo } from '../lib/teact/teact';

import type { ApiChain, ApiNft, ApiTokenWithPrice, ApiTransactionActivity } from '../api/types';
import type { Account, SavedAddress } from '../global/types';

import { getIsActivityWithHash, getTransactionAmountDisplayMode, parseTxId } from '../util/activities';
import { getLocalAddressName } from '../util/getLocalAddressName';
import { getChainByTokenId, getNativeToken } from '../util/tokens';
import { getExplorerTransactionUrl } from '../util/url';

interface UseTransactionDetailsOptions {
  transaction?: ApiTransactionActivity;
  tokensByTokenId?: Record<string, ApiTokenWithPrice>;
  nftsByAddress?: Record<string, ApiNft>;
  accounts?: Record<string, Account>;
  savedAddresses?: SavedAddress[];
  currentAccountId: string;
  isTestnet?: boolean;
  selectedExplorerIds?: Partial<Record<ApiChain, string>>;
}

export default function useTransactionDetails({
  transaction,
  tokensByTokenId,
  nftsByAddress,
  accounts,
  savedAddresses,
  currentAccountId,
  isTestnet,
  selectedExplorerIds,
}: UseTransactionDetailsOptions) {
  const {
    fromAddress,
    toAddress,
    amount,
    comment,
    fee,
    id,
    traceId,
    isIncoming,
    tokenId,
    nft,
    status,
  } = transaction || {};

  const token = tokenId ? tokensByTokenId?.[tokenId] : undefined;
  const chain = token?.chain ?? (tokenId ? getChainByTokenId(tokenId) : undefined);
  const nativeToken = chain ? getNativeToken(chain) : undefined;
  const address = isIncoming ? fromAddress : toAddress;
  const isActivityWithHash = Boolean(transaction && getIsActivityWithHash(transaction));
  const transactionHash = chain && id ? parseTxId(id).hash : undefined;
  const doesNftExist = Boolean(nft && nftsByAddress?.[nft.address]);
  const amountDisplayMode = transaction ? getTransactionAmountDisplayMode(transaction) : 'default';

  const localAddressName = useMemo(() => {
    if (!chain || !address) return undefined;

    return getLocalAddressName({
      address,
      chain,
      currentAccountId,
      accounts: accounts!,
      savedAddresses,
    });
  }, [accounts, address, chain, currentAccountId, savedAddresses]);

  const addressName = localAddressName || transaction?.metadata?.name;
  const transactionUrl = chain
    ? getExplorerTransactionUrl(chain, { hash: transactionHash, traceId }, isTestnet, selectedExplorerIds?.[chain])
    : undefined;

  return {
    fromAddress,
    toAddress,
    amount,
    comment,
    fee,
    id,
    isIncoming,
    tokenId,
    nft,
    status,
    token,
    chain,
    nativeToken,
    address,
    isActivityWithHash,
    transactionHash,
    doesNftExist,
    amountDisplayMode,
    localAddressName,
    addressName,
    transactionUrl,
  };
}
