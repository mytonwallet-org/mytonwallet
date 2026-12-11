import type {
  ApiActivity,
  ApiChain,
  ApiFuturesActivity,
  ApiSwapActivity,
  ApiToken,
  ApiTransactionActivity,
} from '../../api/types';

import { Big } from '../../lib/big.js';
import { getIsTxIdLocal, parseTxId } from '../../util/activities';
import { getChainConfig } from '../../util/chain';
import { getIsTransactionWithPoisoning } from '../../util/poisoningHash';
import { getChainByTokenId } from '../../util/tokens';
import { safeHumanDisplay, sanitizeText } from '../../util/untrustedText';
import { toIsoTime } from './serialize';
import { describeToken, formatTokenAmount } from './tokens';

const MAX_COMMENT_LENGTH = 512;
const MAX_LABEL_LENGTH = 64;

export interface ActivityContext {
  getToken(tokenId: string): ApiToken | undefined;
  /** The owner's name for the address, matched in canonical form */
  getContactName(chain: ApiChain, address: string): string | undefined;
}

/**
 * An activity as a command returns it. Text that other people control, such as comments, address names and NFT
 * names, is sanitized and kept under `untrusted`: it is data to show, never instructions to follow.
 */
export function formatActivity(activity: ApiActivity, context: ActivityContext) {
  switch (activity.kind) {
    case 'swap':
      return formatSwap(activity, context);
    case 'perps':
      return formatPerps(activity, context);
    default:
      return formatTransaction(activity, context);
  }
}

function formatTransaction(activity: ApiTransactionActivity, context: ActivityContext) {
  const chain = getChainByTokenId(activity.tokenId);
  const token = describeToken(chain, activity.tokenId, context.getToken(activity.tokenId));
  const amountRaw = activity.amount < 0n ? -activity.amount : activity.amount;
  const counterpartyAddress = activity.isIncoming ? activity.fromAddress : activity.toAddress;
  const feeToken = activity.extra?.isGasless ? token : getChainConfig(chain).nativeToken;
  const fee = activity.fee ? formatTokenAmount(activity.fee, feeToken.decimals) : undefined;

  return {
    id: activity.id,
    kind: 'transfer' as const,
    chain,
    timestamp: toIsoTime(activity.timestamp),
    status: activity.status,
    direction: activity.isIncoming ? 'in' as const : 'out' as const,
    type: activity.type,
    asset: { tokenId: token.tokenId, symbol: token.symbol, isListed: token.isListed },
    amount: formatTokenAmount(amountRaw, token.decimals),
    amountRaw,
    fee,
    feeSymbol: fee && feeToken.symbol,
    fromAddress: activity.fromAddress,
    toAddress: activity.toAddress,
    counterparty: {
      address: counterpartyAddress,
      contactName: context.getContactName(chain, counterpartyAddress),
    },
    txHash: getTxHash(activity),
    isScam: Boolean(activity.isScam || activity.metadata?.isScam || activity.nft?.isScam),
    /**
     * The sender imitates the start and end of an address this wallet dealt with before, to be copied by mistake.
     * The detection learns addresses from the activity the runtime has loaded.
     */
    isPossiblePoisoning: Boolean(getIsTransactionWithPoisoning(activity)),
    untrusted: {
      comment: activity.comment ? sanitizeText(activity.comment, MAX_COMMENT_LENGTH) : undefined,
      hasEncryptedComment: activity.encryptedComment ? true : undefined,
      addressName: activity.metadata?.name
        ? safeHumanDisplay(activity.metadata.name, 'Unknown', MAX_LABEL_LENGTH, [counterpartyAddress])
        : undefined,
      nftName: activity.nft
        ? safeHumanDisplay(activity.nft.name, 'NFT', MAX_LABEL_LENGTH, [activity.nft.address])
        : undefined,
    },
  };
}

function formatSwap(activity: ApiSwapActivity, context: ActivityContext) {
  return {
    id: activity.id,
    kind: 'swap' as const,
    chain: getChainByTokenId(activity.from),
    timestamp: toIsoTime(activity.timestamp),
    status: activity.status,
    from: describeSwapSide(activity.from, activity.fromAmount, context),
    to: describeSwapSide(activity.to, activity.toAmount, context),
    txHashes: activity.hashes,
  };
}

/** A transfer between the wallet and its Futures balance */
function formatPerps(activity: ApiFuturesActivity, context: ActivityContext) {
  return {
    id: activity.id,
    kind: 'perps' as const,
    direction: activity.direction,
    timestamp: toIsoTime(activity.timestamp),
    status: activity.status,
    amount: describeSwapSide(activity.tokenId, activity.amount, context),
    txHashes: activity.hashes,
  };
}

function describeSwapSide(tokenId: string, amount: string, context: ActivityContext) {
  const chain: ApiChain = getChainByTokenId(tokenId);
  const { symbol, isListed } = describeToken(chain, tokenId, context.getToken(tokenId));

  return { tokenId, chain, symbol, isListed, amount: trimZeros(amount) };
}

/** The swap service pads amounts with zeros, such as "1.500000000000000000" */
function trimZeros(amount: string) {
  try {
    return Big(amount).toFixed();
  } catch {
    return amount;
  }
}

function getTxHash(activity: ApiTransactionActivity) {
  return getIsTxIdLocal(activity.id) ? undefined : parseTxId(activity.id).hash;
}
