import type {
  ApiChain,
  ApiCheckTransactionDraftOptions,
  ApiCheckTransactionDraftResult,
  ApiLocalTransactionParams,
  ApiSentTransferOutcome,
  ApiSubmitGasfullTransferResult,
  ApiSubmitGaslessTransferResult,
  ApiSubmitTransferOptions,
  ApiTransactionActivity,
  ApiTransferPayload,
  OnApiUpdate,
} from '../types';
import { ApiTransactionError } from '../types';

import { MINT_CARD_ADDRESS, MINT_CARD_COMMENT } from '../../config';
import { parseAccountId } from '../../util/account';
import { getTokenInfo } from '../../util/chain';
import { SECOND } from '../../util/dateFormat';
import { logDebugError } from '../../util/logs';
import { buildMintCardPayment } from '../../util/mintCardPayment';
import { buildTokenId } from '../../util/tokenId';
import { getChainByTokenId, getNativeToken } from '../../util/tokens';
import chains from '../chains';
import { fetchStoredAddress } from '../common/accounts';
import { buildLocalTransaction } from '../common/helpers';
import { capturePendingTransferBalances, registerPendingTransfer } from '../common/pendingBalances';
import { bytesToBase64 } from '../common/utils';
import { requireMfaMethods } from './optional';
import { refreshMintCards } from './polling';

let onUpdate: OnApiUpdate;

const DRAFT_CACHE_TTL = 5 * SECOND;
const DRAFT_CACHE_MAX_ENTRIES = 64;
const TELEGRAM_WALLET_PUBLIC_KEY_MISMATCH_ERROR: string = ApiTransactionError.TelegramWalletPublicKeyMismatch;

type DraftCacheEntry = {
  value?: ApiCheckTransactionDraftResult;
  expiresAt: number;
  inFlight?: Promise<ApiCheckTransactionDraftResult>;
};

const draftCache = new Map<string, DraftCacheEntry>();

function buildDraftCacheKey(chain: ApiChain, options: ApiCheckTransactionDraftOptions) {
  const {
    accountId,
    toAddress,
    tokenAddress,
    amount,
    payload,
    stateInit,
    allowGasless,
  } = options;

  return JSON.stringify({
    chain,
    accountId,
    toAddress,
    tokenAddress,
    amount: amount?.toString(),
    isAmountExact: options.isAmountExact,
    payload: normalizePayloadForKey(payload),
    stateInit,
    allowGasless,
  });
}

function pruneDraftCache(now: number) {
  for (const [key, entry] of draftCache) {
    if (entry.expiresAt <= now) {
      draftCache.delete(key);
    }
  }

  while (draftCache.size > DRAFT_CACHE_MAX_ENTRIES) {
    const oldestKey = draftCache.keys().next().value;
    if (oldestKey === undefined) break;
    draftCache.delete(oldestKey);
  }
}

function normalizePayloadForKey(payload?: ApiTransferPayload) {
  if (!payload) return undefined;

  if (payload.type === 'comment') {
    return {
      type: payload.type,
      text: payload.text,
      shouldEncrypt: payload.shouldEncrypt ?? false,
    };
  }

  if (payload.type === 'base64') {
    return {
      type: payload.type,
      data: payload.data,
    };
  }

  return {
    type: payload.type,
    data: bytesToBase64(payload.data),
  };
}

export function initTransfer(_onUpdate: OnApiUpdate) {
  onUpdate = _onUpdate;
}

export async function checkTransactionDraft(
  chain: ApiChain,
  options: ApiCheckTransactionDraftOptions,
  signal?: AbortSignal,
) {
  if (signal) return chains[chain].checkTransactionDraft(options, signal);

  const cacheKey = buildDraftCacheKey(chain, options);
  const now = Date.now();
  pruneDraftCache(now);
  const cached = draftCache.get(cacheKey);

  if (cached) {
    if (cached.value && cached.expiresAt > now) {
      draftCache.delete(cacheKey);
      draftCache.set(cacheKey, cached);
      return cached.value;
    }
    if (cached.inFlight) {
      draftCache.delete(cacheKey);
      draftCache.set(cacheKey, cached);
      return cached.inFlight;
    }
    draftCache.delete(cacheKey);
  }

  const entry: DraftCacheEntry = { expiresAt: now + DRAFT_CACHE_TTL };
  const inFlight = chains[chain].checkTransactionDraft(options)
    .then((result) => {
      if (draftCache.get(cacheKey) === entry) {
        entry.inFlight = undefined;
        if (!('error' in result)) {
          entry.value = result;
          entry.expiresAt = Date.now() + DRAFT_CACHE_TTL;
        } else {
          draftCache.delete(cacheKey);
        }
      }
      return result;
    })
    .catch((err) => {
      if (draftCache.get(cacheKey) === entry) draftCache.delete(cacheKey);
      throw err;
    });

  entry.inFlight = inFlight;
  draftCache.set(cacheKey, entry);
  pruneDraftCache(now);

  return inFlight;
}

export async function submitTransfer(
  chain: ApiChain,
  options: ApiSubmitTransferOptions,
): Promise<{ activityId?: string; mfaRequestHash?: string } | { error: string }> {
  const {
    realFee,
    isGasless,
    dieselAmount = 0n,
    isGaslessWithStars,
    gaslessTransaction,
    mintCardType,
    ...commonOptions
  } = options;
  const {
    accountId,
    toAddress,
    amount,
    tokenAddress,
    payload,
    activityType,
    activityExtra,
  } = options;

  const fromAddress = await fetchStoredAddress(accountId, chain);
  if (mintCardType) {
    const cards = await refreshMintCards(accountId, isGasless);
    const card = cards?.[mintCardType];
    const payment = card && buildMintCardPayment(card, parseAccountId(accountId).network, getTokenInfo());
    if (!card || !Number.isInteger(card.notMinted) || card.notMinted <= 0
      || !Number.isInteger(card.all) || card.all < card.notMinted
      || !payment || payment.amount !== amount || payment.tokenAddress !== tokenAddress
      || chain !== getChainByTokenId(payment.tokenId) || payment.tokenId !== buildTokenId(chain, tokenAddress)
      || toAddress !== MINT_CARD_ADDRESS || options.stateInit !== undefined
      || payload?.type !== 'comment' || payload.text !== MINT_CARD_COMMENT || payload.shouldEncrypt
      || gaslessTransaction
      || (isGasless
        ? !tokenAddress || dieselAmount < 0n
        : isGaslessWithStars || dieselAmount || options.noFeeCheck || options.fee !== undefined)) {
      return { error: ApiTransactionError.MintCardQuoteExpired };
    }

    // A balance drop to exactly the price must never turn a card payment into a Max transfer.
    if (!tokenAddress) commonOptions.isAmountExact = true;
  }

  const tokenId = tokenAddress
    ? buildTokenId(chain, tokenAddress)
    : getNativeToken(chain).tokenId;
  const balancesBeforeTransfer = capturePendingTransferBalances(accountId, chain, tokenId);

  let result: ApiSubmitGasfullTransferResult | ApiSubmitGaslessTransferResult | { error: string };

  if (isGasless) {
    if (tokenAddress === undefined) {
      throw new Error('tokenAddress is required for gasless transfer');
    }

    result = await chains[chain].submitGaslessTransfer({
      ...commonOptions,
      tokenAddress,
      dieselAmount,
      isGaslessWithStars,
      gaslessTransaction,
    });
  } else {
    result = await chains[chain].submitGasfullTransfer(commonOptions);
  }

  if ('error' in result) {
    if (result.error === TELEGRAM_WALLET_PUBLIC_KEY_MISMATCH_ERROR) {
      onUpdate({
        type: 'updateAccount',
        accountId,
        accountType: 'view',
      });
    }

    return result;
  }

  const comment = payload?.type === 'comment' && !payload.shouldEncrypt ? payload.text : undefined;
  const { network } = parseAccountId(accountId);
  const isSelfTransfer = chains[chain].normalizeAddress(toAddress, network)
    === chains[chain].normalizeAddress(fromAddress, network);
  const pendingAmount = isSelfTransfer ? 0n : amount;

  if (result.mfaRequest) {
    const { publishSignedMfaRequest, registerMfaConfirmationHandler } = requireMfaMethods();
    const mfaResult = await publishSignedMfaRequest(accountId, chain, result.mfaRequest);
    registerMfaConfirmationHandler(mfaResult.mfaRequestHash, (txHash) => {
      registerPendingTransfer(
        accountId, chain, { tokenId, amount: pendingAmount, fee: realFee ?? 0n }, balancesBeforeTransfer,
        (update) => onUpdate(update),
      );
      createLocalTransactions(accountId, chain, [{
        ...result.localActivityParams,
        id: txHash,
        amount,
        fromAddress,
        toAddress,
        comment,
        fee: realFee ?? 0n,
        tokenId,
        externalMsgHashNorm: txHash,
        ...(activityType && { type: activityType }),
        ...(activityExtra && { extra: activityExtra }),
      }]);
    });
    return mfaResult;
  }

  const releasePendingTransfer = result.txId
    ? registerPendingTransfer(
      accountId, chain, { tokenId, amount: pendingAmount, fee: realFee ?? 0n }, balancesBeforeTransfer,
      (update) => onUpdate(update),
    )
    : undefined;

  const [localActivity] = createLocalTransactions(accountId, chain, [{
    ...result.localActivityParams,
    id: result.txId!,
    amount,
    fromAddress,
    toAddress,
    comment,
    fee: realFee ?? 0n,
    tokenId,
    ...(activityType && { type: activityType }),
    ...(activityExtra && { extra: { ...result.localActivityParams?.extra, ...activityExtra } }),
  }]);

  if ('paymentLink' in result && result.paymentLink) {
    onUpdate({ type: 'openUrl', url: result.paymentLink, isExternal: true });
  }

  if ('outcome' in result && result.outcome) {
    void applySentTransferOutcome(accountId, localActivity, result.outcome, releasePendingTransfer);
  }

  return {
    activityId: localActivity.id,
  };
}

/** Such a local activity has no transaction hash to pair it with the activity the chain reports, so the hash is
 * written into it once known. A transfer that did not happen is marked failed */
async function applySentTransferOutcome(
  accountId: string,
  localActivity: ApiTransactionActivity,
  pendingOutcome: Promise<ApiSentTransferOutcome | undefined>,
  releasePendingTransfer?: NoneToVoidFunction,
) {
  const outcome = await pendingOutcome.catch((err: unknown) => {
    logDebugError('applySentTransferOutcome', err);
    return undefined;
  });

  if (!outcome) return;

  // An operation that never ran moved no balance, and one that reverted paid only the gas token fee
  if (outcome.isFailed) releasePendingTransfer?.();

  onUpdate({
    type: 'newLocalActivities',
    accountId,
    activities: [{
      ...localActivity,
      ...(outcome.txHash && { externalMsgHashNorm: outcome.txHash }),
      ...(outcome.isFailed && { status: 'failed' }),
    }],
  });
}

export function createLocalTransactions(
  accountId: string,
  chain: ApiChain,
  transactions: ApiLocalTransactionParams[],
) {
  const { network } = parseAccountId(accountId);

  const localTransactions = transactions.map((transaction, index) => {
    const { toAddress, normalizedAddress } = transaction;

    return buildLocalTransaction(
      transaction,
      normalizedAddress ?? chains[chain].normalizeAddress(toAddress, network),
      index,
    );
  });

  if (localTransactions.length) {
    onUpdate({
      type: 'newLocalActivities',
      activities: localTransactions,
      accountId,
    });
  }

  return localTransactions;
}

export function fetchEstimateDiesel(accountId: string, chain: ApiChain, tokenAddress: string) {
  return chains[chain].fetchEstimateDiesel(accountId, tokenAddress);
}
