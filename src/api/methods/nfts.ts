import type {
  ApiChain,
  ApiNetwork,
  ApiNft,
  ApiNftCollection,
  ApiReportNftOptions,
  OnApiUpdate,
} from '../types';
import { ApiTransactionError } from '../types';

import { bigintDivideToNumber } from '../../util/bigint';
import { getChainConfig } from '../../util/chain';
import { extractKey } from '../../util/iteratees';
import { logDebug, logDebugError } from '../../util/logs';
import chains from '../chains';
import { fetchStoredWallet } from '../common/accounts';
import { callBackendPost } from '../common/backend';
import { getCollectionNftsViaDataSource } from '../transport';
import { requireMfaMethods } from './optional';
import { createLocalTransactions } from './transfer';

let onUpdate: OnApiUpdate;

export function initNfts(_onUpdate: OnApiUpdate) {
  onUpdate = _onUpdate;
}

export async function fetchNftsFromCollection(accountId: string, collection: ApiNftCollection) {
  const nfts = await getCollectionNftsViaDataSource(
    accountId,
    collection,
    () => chains[collection.chain].getAccountNfts(accountId, { collectionAddress: collection.address }),
  );

  onUpdate({
    type: 'updateNfts',
    accountId,
    nfts,
    collectionAddress: collection.address,
    chain: collection.chain,
  });
}

export function checkNftTransferDraft(chain: ApiChain, options: {
  accountId: string;
  nfts: ApiNft[];
  toAddress: string;
  comment?: string;
  isNftBurn?: boolean;
}) {
  return chains[chain].checkNftTransferDraft(options);
}

export async function submitNftTransfers(
  chain: ApiChain,
  accountId: string,
  enclaveToken: string | undefined,
  nfts: ApiNft[],
  toAddress: string,
  comment?: string,
  totalRealFee = 0n,
  isNftBurn?: boolean,
): Promise<{ activityIds: string[]; error?: string } | { mfaRequestHash: string } | { error: string }> {
  const { address: fromAddress } = await fetchStoredWallet(accountId, chain);

  logDebug('submitNftTransfers', 'Request', {
    chain,
    accountId,
    fromAddress,
    toAddress,
    nftsCount: nfts.length,
    hasComment: Boolean(comment),
    isNftBurn: Boolean(isNftBurn),
  });

  const result = await chains[chain].submitNftTransfers({
    accountId, enclaveToken, nfts, toAddress, comment, isNftBurn,
  });

  if ('error' in result && !('transfers' in result)) {
    logDebugError('submitNftTransfers:result', result);
    return result;
  }

  if ('mfaRequest' in result) {
    const { publishSignedMfaRequest, registerMfaConfirmationHandler } = requireMfaMethods();
    const { mfaRequestHash } = await publishSignedMfaRequest(accountId, chain, result.mfaRequest);
    const realFeePerNft = bigintDivideToNumber(totalRealFee, nfts.length);

    registerMfaConfirmationHandler(mfaRequestHash, (txHash) => {
      createLocalTransactions(accountId, chain, nfts.map((nft) => ({
        id: txHash,
        amount: 0n,
        fromAddress,
        toAddress,
        comment,
        fee: realFeePerNft,
        normalizedAddress: nft.address,
        tokenId: getChainConfig(chain).nativeToken.tokenId,
        externalMsgHashNorm: txHash,
        nft,
      })));
    });

    logDebug('submitNftTransfers', 'Returning MFA request hash', {
      chain,
      accountId,
      fromAddress,
      nftsCount: nfts.length,
      reqId: mfaRequestHash,
    });

    return {
      mfaRequestHash,
    };
  }

  const realFeePerNft = nfts.length ? bigintDivideToNumber(totalRealFee, nfts.length) : 0n;

  const localActivities = createLocalTransactions(accountId, chain, result.transfers.map((transfer, index) => ({
    id: transfer.msgHashNormalized,
    amount: 0n, // Regular NFT transfers should have no amount in the activity list
    fromAddress,
    toAddress,
    comment,
    fee: realFeePerNft,
    normalizedAddress: transfer.toAddress,
    tokenId: getChainConfig(chain).nativeToken.tokenId,
    externalMsgHashNorm: transfer.msgHashNormalized,
    nft: nfts?.[index],
  })));

  const activityIds = extractKey(localActivities, 'id');
  if (result.error) {
    logDebugError('submitNftTransfers:result', result);
    return {
      activityIds,
      error: result.transfers.length ? ApiTransactionError.PartialTransactionFailure : result.error,
    };
  }

  if (process.env.NO_EXTRA_FEATURES !== '1' && chain === 'ton') {
    void requireMfaMethods().refreshMfaState(accountId, enclaveToken)
      .then((mfaUpdate) => {
        if (mfaUpdate?.changed) {
          onUpdate({
            type: 'updateAccount',
            accountId,
            chain: 'ton',
            mfa: mfaUpdate.mfa ?? false,
          });
        }
      })
      .catch((err) => {
        logDebugError('submitNftTransfers:refreshMfaState', err);
      });
  }

  return {
    activityIds,
  };
}

export function fetchNftByAddress(
  chain: ApiChain, network: ApiNetwork, nftAddress: string,
): Promise<ApiNft | undefined> | undefined {
  return chains[chain]?.fetchNftByAddress?.(network, nftAddress);
}

export async function checkNftOwnership(chain: ApiChain, accountId: string, nftAddress: string) {
  return chains[chain].checkNftOwnership(accountId, nftAddress);
}

/**
 * Reports an NFT to the My Wallet backend. The app client ID header supplied by `callBackendPost`
 * lets the backend deduplicate abuse without exposing a wallet address.
 */
export async function reportNft(options: ApiReportNftOptions): Promise<void> {
  await callBackendPost<{ ok: true }>('/nfts/report', options);
}
