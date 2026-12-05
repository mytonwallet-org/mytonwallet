import type { ApiTransferPayload } from '../../api/types';
import type { HeadlessRuntime, WalletProfile } from '../runtime/runtime';
import type { Sdk } from '../runtime/sdk';
import type { OperationKind } from './kinds';
import type { Draft, TransferFacts, TransferRequest } from './ledger';
import type { RequoteProblem, SendOutcome } from './outcome';
import type { PolicyTerms } from './policy';

import { Big } from '../../lib/big.js';
import { parseTxId } from '../../util/activities';
import { getChainConfig, getChainTitle } from '../../util/chain';
import { toBig, toDecimal } from '../../util/decimals';
import { getChainByTokenId } from '../../util/tokens';
import { safeHumanDisplay, sanitizeText } from '../../util/untrustedText';
import { withEnclaveToken } from '../enclave/enclaveHost';
import { describeToken, formatNativeAmount } from '../output/tokens';
import { createAddressNormalizer } from '../runtime/addresses';
import { HeadlessError, logDebugFailure } from '../runtime/errors';
import { isContactAddress, readContacts } from '../stores/contacts';
import { getDuplicateWarning, isTransferRequest } from './ledger';
import { NOT_SENT_ERRORS, toChangedProblem } from './outcome';
import { getDuplicateReason, NO_PRICE_REASON } from './policy';
import {
  createDraft,
  getFreshPriceUsd,
  HIDDEN_CHARACTER_REGEX,
  parseAmount,
  PRICE_WAIT_MS,
  TOKEN_LIST_WAIT_MS,
  toQuoteError,
} from './prepare';

/** How far the network fee may grow between the quote and the send before the operation needs a new approval */
const MAX_FEE_GROWTH_PERCENT = 125n;
const LOOKALIKE_AFFIX_LENGTH = 4;
// As long as for the token list, which preparation waits for at the same time
const KNOWN_ADDRESSES_WAIT_MS = TOKEN_LIST_WAIT_MS;
const MAX_ADDRESS_NAME_LENGTH = 64;

export const TRANSFER_KIND: OperationKind<TransferRequest, TransferFacts> = {
  getPolicyTerms: getTransferPolicyTerms,
  // A contact the owner removed no longer counts
  refreshFacts: (request, facts, contacts) => ({
    ...facts,
    contactName: contacts.find((contact) => isContactAddress(contact, request.canonicalAddress))?.name,
  }),
  revalue: (runtime, request, facts) => ({ ...facts, usdValue: valueInUsd(runtime, request) }),
  requote: (runtime, wallet, draft, request) => requoteTransfer(runtime, wallet, draft, request),
  submit: (runtime, wallet, request) => submitTransfer(runtime, wallet, request),
  renderSummaryLines: (request, facts) => renderTransferLines(request, facts),
  describeSubmitted: () => 'Sent to the network. Check `get_transaction` with the txHash later to see it confirmed.',
  getApproveLabel: () => 'Approve and send',
  // A look-alike address differs only in the middle, so a person types part of it for a recipient that is new to them
  getAddressToCheck: (request, facts) => (
    !facts.contactName && !facts.isKnownDestination ? request.resolvedAddress : undefined
  ),
};

export interface PrepareTransferInput {
  asset: string;
  to: string;
  amount: string;
  comment?: string;
  rationale?: string;
  idempotencyKey?: string;
}

/**
 * Turns an agent's request into a draft: resolves the recipient, quotes the fee, values the transfer and records the
 * policy decision. Nothing is signed. The draft binds every detail an approval covers, and any later change to them
 * gives a different digest.
 */
export async function prepareTransfer(runtime: HeadlessRuntime, wallet: WalletProfile, input: PrepareTransferInput) {
  const chain = getChainByTokenId(input.asset);
  const sdk = runtime.getSdk();
  const { cache } = runtime;
  const chainConfig = getChainConfig(chain);
  const nativeToken = chainConfig.nativeToken;
  const fromAddress = (await runtime.readAddresses(wallet)).find((address) => address.chain === chain)?.address;
  if (!fromAddress) {
    throw new HeadlessError('refused', `The wallet has no ${chain} address`);
  }

  await Promise.all([
    runtime.prepareWallet(wallet),
    cache.waitUntil(() => cache.hasTokenList, Date.now() + TOKEN_LIST_WAIT_MS),
    waitForRecipientData(sdk),
  ]);

  const cachedToken = cache.getToken(input.asset);
  const token = describeToken(chain, input.asset, cachedToken?.token);
  if (token.decimals === undefined) {
    throw new HeadlessError('network_error', 'The asset\'s details are not loaded yet; try again shortly', true);
  }

  const amountRaw = parseAmount(input.amount, token.decimals);
  const comment = input.comment?.trim() || undefined;
  if (comment && !chainConfig.isTransferPayloadSupported) {
    throw new HeadlessError('refused', `Transfers on ${chainConfig.title} cannot carry a comment`);
  }
  // The person approving reads the comment, so it must show exactly as it is signed
  if (comment && HIDDEN_CHARACTER_REGEX.test(comment)) {
    throw new HeadlessError(
      'invalid_input',
      'The comment must be one line of visible text with plain spaces, without invisible or control characters',
    );
  }

  const tokenAddress = input.asset === nativeToken.tokenId ? undefined : token.tokenAddress;
  const payload: ApiTransferPayload | undefined = comment ? { type: 'comment', text: comment } : undefined;
  const quote = await sdk.call('checkTransactionDraft', chain, {
    accountId: wallet.accountId,
    toAddress: input.to.trim(),
    amount: amountRaw,
    tokenAddress,
    payload,
    allowGasless: false,
  });

  if ('error' in quote && quote.error) {
    throw toQuoteError(quote.error);
  }

  throwIfRecipientFlagsUnknown(quote);

  const fee = quote.explainedFee?.fullFee?.nativeSum;
  if (!quote.resolvedAddress || fee === undefined) {
    throw new HeadlessError('network_error', 'The network fee could not be estimated; try again shortly', true);
  }

  if (quote.isMemoRequired && !comment) {
    throw new HeadlessError(
      'invalid_input',
      'This recipient needs a memo (a comment) to credit the transfer; ask the user for it',
    );
  }

  const normalize = createAddressNormalizer(sdk, wallet.network);
  const { resolvedAddress } = quote;
  const canonicalAddress = await normalize(chain, resolvedAddress);
  const contacts = await readContacts(runtime.paths, chain);
  const contactName = contacts.find((contact) => isContactAddress(contact, canonicalAddress))?.name;

  const request: TransferRequest = {
    kind: 'transfer',
    profile: runtime.paths.profile,
    network: wallet.network,
    chain,
    accountId: wallet.accountId,
    fromAddress,
    tokenId: input.asset,
    symbol: token.symbol,
    isListed: token.isListed,
    tokenAddress,
    decimals: token.decimals,
    amountRaw: amountRaw.toString(),
    toInput: input.to.trim(),
    resolvedAddress,
    canonicalAddress,
    comment,
    feeRaw: fee.toString(),
    maxFeeRaw: (fee * MAX_FEE_GROWTH_PERCENT / 100n).toString(),
    nativeSymbol: nativeToken.symbol,
    nativeDecimals: nativeToken.decimals,
  };

  const shortfall = await findBalanceShortfall(sdk, request);
  if (shortfall) {
    throw new HeadlessError('refused', shortfall);
  }

  return createDraft(runtime, TRANSFER_KIND, {
    request,
    idempotencyKey: input.idempotencyKey,
    rationale: input.rationale,
    isSameOperation: (existing): existing is Draft<TransferRequest, TransferFacts> => (
      isTransferRequest(existing.request) && isSameTransfer(existing.request, request)
    ),
    buildFacts(ledger, isDuplicate) {
      const sent = Object.values(ledger.drafts).flatMap((draft) => (
        draft.request.chain === chain && draft.status === 'submitted' && isTransferRequest(draft.request)
          ? [{ ...draft, request: draft.request }]
          : []
      ));
      // Only a person's approval vouches for a recipient; an address the agent sent to on its own stays new
      const humanApprovedAddresses = new Set(sent.filter((draft) => draft.approval?.class === 'human')
        .map((draft) => draft.request.canonicalAddress));
      const knownAddresses = [
        ...contacts.map((contact) => contact.canonicalAddress ?? contact.address),
        ...sent.map((draft) => draft.request.canonicalAddress),
      ];

      const facts: TransferFacts = {
        usdValue: valueInUsd(runtime, request),
        contactName,
        isKnownDestination: humanApprovedAddresses.has(canonicalAddress),
        addressName: quote.addressName
          ? safeHumanDisplay(quote.addressName, 'Unknown', MAX_ADDRESS_NAME_LENGTH, [resolvedAddress, canonicalAddress])
          : undefined,
        isScam: Boolean(quote.isScam),
        isMemoRequired: Boolean(quote.isMemoRequired),
        isLookalike: knownAddresses.some((address) => isLookalikeAddress(address, canonicalAddress)),
        isDuplicate,
        warnings: [],
      };

      if (!contactName && !facts.isKnownDestination) {
        facts.warnings.push('No person has approved a transfer to this address before');
      }
      if (facts.isDuplicate) facts.warnings.push(getDuplicateWarning(request));
      if (!request.isListed) {
        facts.warnings.push('The wallet backend does not list this asset; check the token contract');
      }
      if (request.toInput !== resolvedAddress && request.toInput !== canonicalAddress) {
        facts.warnings.push(`The address was resolved from "${sanitizeText(request.toInput, 64)}"`);
      }

      return facts;
    },
  });
}

/**
 * What the owner's rules weigh in a transfer: a scam or look-alike recipient never goes out, and the policy may limit
 * where transfers go
 */
export function getTransferPolicyTerms(request: TransferRequest, facts: TransferFacts): PolicyTerms {
  const unlistedReasons = request.isListed ? [] : ['The asset is not listed by the wallet backend'];
  const noPriceReasons = facts.usdValue === undefined ? [NO_PRICE_REASON] : [];
  const duplicateReasons = facts.isDuplicate ? [getDuplicateReason(request)] : [];

  return {
    denials: [
      facts.isScam && 'The recipient is flagged as a scam',
      facts.isLookalike && 'The recipient imitates an address the wallet knows (address poisoning)',
    ].filter(Boolean),
    riskReasons: [...duplicateReasons, ...unlistedReasons, ...noPriceReasons],
    agentConfirmationReasons: [
      ...unlistedReasons,
      ...noPriceReasons,
      ...(!facts.contactName && !facts.isKnownDestination ? ['The recipient is new'] : []),
      // A retry loop is what this catches, and the agent is the one confirming
      ...duplicateReasons,
    ],
    getRuleReasons(trust, mode) {
      if (mode === 'autonomous') {
        const { autonomous } = trust;

        return [
          autonomous.chains && !autonomous.chains.includes(request.chain) && 'The chain is not allowed',
          autonomous.assets && !autonomous.assets.includes(request.tokenId) && 'The asset is not allowed',
        ].filter(Boolean);
      }

      const { policy } = trust;

      return [
        policy.chains && !policy.chains.includes(request.chain) && 'The chain is not allowed by the policy',
        policy.assets && !policy.assets.includes(request.tokenId) && 'The asset is not allowed by the policy',
        policy.destinations === 'contacts' && !facts.contactName && 'The recipient is not a contact',
        policy.destinations === 'known' && !facts.contactName && !facts.isKnownDestination
        && 'The wallet has not sent to this recipient before',
      ].filter(Boolean);
    },
  };
}

/** Waits a little for the backend's known-address list, where the recipient's scam and memo flags come from */
/**
 * Until the known-address list loads, a recipient without the scam or memo flag may still be a scam or an exchange
 * address. The SDK asks for the list again every minute until it loads.
 */
function throwIfRecipientFlagsUnknown(quote: { isKnownAddressListMissing?: boolean }) {
  if (quote.isKnownAddressListMissing) {
    throw new HeadlessError(
      'network_error',
      'The recipient\'s scam and memo checks are not loaded yet; try again in a minute',
      true,
    );
  }
}

function waitForRecipientData(sdk: Sdk) {
  return Promise.race([sdk.call('waitDataPreload'), wait(KNOWN_ADDRESSES_WAIT_MS)]);
}

/**
 * Why the wallet cannot pay the amount and the largest fee the approval allows, from the native balance the chain's
 * node reports now. The chains' own checks allow for the quoted fee only; some use the fee passed at sending as the
 * balance they require, and some turn an amount at or above the balance into a transfer of everything minus the fee,
 * which is not the amount a person approved. Token amounts are checked by the chains themselves.
 */
async function findBalanceShortfall(sdk: Sdk, request: TransferRequest) {
  const nativeBalance = await sdk.call('fetchWalletNativeBalance', request.accountId, request.chain)
    .catch(() => undefined);
  if (nativeBalance === undefined) {
    throw new HeadlessError('network_error', 'The wallet balance could not be checked; try again shortly', true);
  }

  const isNative = request.tokenId === getChainConfig(request.chain).nativeToken.tokenId;
  const amount = BigInt(request.amountRaw);
  const maxFee = BigInt(request.maxFeeRaw);

  if (isNative && amount + maxFee > nativeBalance) {
    return `The wallet has ${formatNativeAmount(nativeBalance, request)}, not enough for the amount plus a network fee `
      + `of up to ${formatNativeAmount(maxFee, request)}. Sending the entire balance is not supported; leave room for `
      + 'the fee.';
  }
  if (!isNative && maxFee > nativeBalance) {
    return `The wallet has ${formatNativeAmount(nativeBalance, request)}, not enough for a network fee of up to `
      + formatNativeAmount(maxFee, request);
  }

  return undefined;
}

/**
 * The value of the amount and the largest fee the approval allows in US dollars, rounded up to cents, only from prices
 * fetched within the last minutes
 */
function valueInUsd(runtime: HeadlessRuntime, request: TransferRequest) {
  const assetPrice = request.isListed ? getFreshPriceUsd(runtime, request.tokenId) : undefined;
  const nativePrice = getFreshPriceUsd(runtime, getChainConfig(request.chain).nativeToken.tokenId);
  if (assetPrice === undefined || nativePrice === undefined) {
    return undefined;
  }

  const value = toBig(BigInt(request.amountRaw), request.decimals).times(assetPrice)
    .plus(toBig(BigInt(request.maxFeeRaw), request.nativeDecimals).times(nativePrice));

  return value.round(2, Big.roundUp).toNumber();
}

/**
 * Same first and last characters as a known address, but a different address: how poisoned addresses are made.
 * Letter case is ignored, since checksum casing differs between look-alikes, and so is a `0x` prefix, which every
 * address on the chain shares.
 */
export function isLookalikeAddress(known: string, candidate: string) {
  const a = toAffixBody(known);
  const b = toAffixBody(candidate);

  return known !== candidate
    && a.slice(0, LOOKALIKE_AFFIX_LENGTH) === b.slice(0, LOOKALIKE_AFFIX_LENGTH)
    && a.slice(-LOOKALIKE_AFFIX_LENGTH) === b.slice(-LOOKALIKE_AFFIX_LENGTH);
}

function toAffixBody(address: string) {
  return address.toLowerCase().replace(/^0x/, '');
}

function isSameTransfer(a: TransferRequest, b: TransferRequest) {
  return a.tokenId === b.tokenId
    && a.amountRaw === b.amountRaw
    && a.canonicalAddress === b.canonicalAddress
    && a.comment === b.comment
    && a.accountId === b.accountId;
}

function wait(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function requoteTransfer(
  runtime: HeadlessRuntime,
  wallet: WalletProfile,
  draft: Draft<TransferRequest, TransferFacts>,
  request: TransferRequest,
): Promise<RequoteProblem | undefined> {
  const sdk = runtime.getSdk();
  const hasPrice = () => valueInUsd(runtime, request) !== undefined;

  // In a new process the SDK starts here, and the known-address list and prices arrive shortly after
  await Promise.all([
    waitForRecipientData(sdk),
    draft.facts.usdValue !== undefined && runtime.cache.waitUntil(hasPrice, Date.now() + PRICE_WAIT_MS),
  ]);

  // A signal makes the SDK skip its short-lived quote cache
  const quote = await sdk.call('checkTransactionDraft', request.chain, {
    accountId: request.accountId,
    toAddress: request.resolvedAddress,
    amount: BigInt(request.amountRaw),
    tokenAddress: request.tokenAddress,
    payload: request.comment ? { type: 'comment', text: request.comment } : undefined,
    allowGasless: false,
  }, new AbortController().signal);

  if ('error' in quote && quote.error) {
    const error = toQuoteError(quote.error);
    if (error.isRetryable) throw error;

    return { status: 'failed', reason: error.message };
  }

  // A recipient flagged as a scam, or as needing a memo, since the approval is caught only by a loaded list
  throwIfRecipientFlagsUnknown(quote);

  const shortfall = await findBalanceShortfall(sdk, request);
  if (shortfall) {
    return { status: 'failed', reason: shortfall };
  }

  const fee = quote.explainedFee?.fullFee?.nativeSum;
  const canonicalAddress = quote.resolvedAddress
    && await createAddressNormalizer(sdk, wallet.network)(request.chain, quote.resolvedAddress);

  return toChangedProblem([
    canonicalAddress !== request.canonicalAddress && 'the recipient address',
    quote.isScam && 'the recipient is now flagged as a scam',
    // Only a new requirement matters: the draft carries a comment whenever one was required
    quote.isMemoRequired && !draft.facts.isMemoRequired && 'the recipient now requires a memo',
    (fee === undefined || fee > BigInt(request.maxFeeRaw)) && 'the network fee',
    draft.facts.usdValue !== undefined && !hasPrice() && 'the price data',
  ]);
}

async function submitTransfer(
  runtime: HeadlessRuntime,
  wallet: WalletProfile,
  request: TransferRequest,
): Promise<SendOutcome> {
  try {
    const walletSecret = await runtime.readWalletSecret(wallet);
    const result = await withEnclaveToken(walletSecret, 1, (enclaveToken) => runtime.getSdk().call(
      'submitTransfer',
      request.chain,
      {
        accountId: request.accountId,
        toAddress: request.resolvedAddress,
        amount: BigInt(request.amountRaw),
        tokenAddress: request.tokenAddress,
        payload: request.comment ? { type: 'comment', text: request.comment } : undefined,
        enclaveToken,
        // TRON caps its energy with `fee`; EVM and UTXO price the fee again and refuse to sign above `maxFee`, and
        // Solana opens the recipient's token account only when `maxFee` covers its rent
        fee: BigInt(request.maxFeeRaw),
        maxFee: BigInt(request.maxFeeRaw),
        realFee: BigInt(request.feeRaw),
        noFeeCheck: false,
      },
    ));

    if ('error' in result) {
      return {
        status: NOT_SENT_ERRORS.has(result.error) ? 'failed' : 'indeterminate',
        execution: { error: result.error },
      };
    }

    return {
      status: 'submitted',
      execution: {
        activityId: result.activityId,
        txHash: result.activityId ? parseTxId(result.activityId).hash : undefined,
      },
    };
  } catch (err) {
    if (err instanceof HeadlessError && err.code === 'secret_unavailable') {
      return { status: 'failed', execution: { error: err.message } };
    }

    logDebugFailure('The transfer failed while sending', err);
    return { status: 'indeterminate', execution: { error: 'The transfer failed while sending' } };
  }
}

/** The recipient is always shown in full: look-alike addresses differ only in the middle */
function renderTransferLines(request: TransferRequest, facts: TransferFacts) {
  const amount = toDecimal(BigInt(request.amountRaw), request.decimals, true);
  const value = facts.usdValue !== undefined
    ? `≈ $${facts.usdValue.toFixed(2)} with the largest fee`
    : 'no current USD price';

  const recipientLabels = [
    facts.contactName ? `contact ${JSON.stringify(facts.contactName)}` : undefined,
    !facts.contactName && facts.isKnownDestination ? 'a person approved sending here before' : undefined,
    !facts.contactName && !facts.isKnownDestination ? 'NEW ADDRESS' : undefined,
    facts.addressName ? `known as ${JSON.stringify(facts.addressName)}` : undefined,
  ].filter(Boolean);

  return [
    `Send ${amount} ${request.symbol} on ${getChainTitle(request.chain)} to ${request.resolvedAddress}`
    + (recipientLabels.length ? ` (${recipientLabels.join(', ')})` : ''),
    `Value: ${value}`,
    request.tokenAddress ? `Token contract: ${request.tokenAddress}` : undefined,
    // Prepare accepts only visible single-line comments, so this is the exact text that is signed
    request.comment ? `Comment sent on-chain: ${JSON.stringify(request.comment)}` : undefined,
    `Network fee: up to ${formatNativeAmount(request.maxFeeRaw, request)}`,
  ].filter((line): line is string => line !== undefined);
}
