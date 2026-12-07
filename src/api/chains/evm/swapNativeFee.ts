import { Interface } from 'ethers';

import type { ApiNetwork, EVMChain } from '../../types';
import type { ApiSwapNativeFeeOptions } from '../../types/swap';
import type { EvmMetaTransaction } from './smartAccount/types';

import { parseAccountId } from '../../../util/account';
import { bigintMax, bigintMultiplyToNumber } from '../../../util/bigint';
import { SECOND } from '../../../util/dateFormat';
import { logDebugError } from '../../../util/logs';
import { withTimeout } from '../../../util/schedulers';
import { fetchEvmWallet } from './util/account';
import { getEvmProvider } from './util/client';
import { quoteBatchUserOpMaxCost } from './smartAccount/batch';
import { EVM_MAX_TRANSFER_FEE_MULTIPLIER, UNISWAP_PERMIT2_ADDRESS } from './constants';

type SendPathQuote = {
  /** What a batch costs besides the swap call: the user operation, the token calls and a first delegation */
  batchCost?: bigint;
  feeCap?: { cap: bigint; price: bigint };
};

type CachedQuote = {
  parts: SendPathQuote;
  quote: Promise<unknown>;
  expiresAt: number;
  isDone?: boolean;
  isSlow?: boolean;
};

// A swap form asks for an estimate every second, and the answer barely moves between two of them
const SEND_PATH_QUOTE_TTL = 30 * SECOND;
// A quote with a part missing is asked again sooner, yet not on every estimate of the form
const INCOMPLETE_QUOTE_TTL = 5 * SECOND;
// An estimate goes on without a quote that takes longer, and the build still makes the exact check
const SEND_PATH_QUOTE_WAIT = 3 * SECOND;
const MAX_SEND_PATH_QUOTES = 100;
const FALLBACK_FEE_CAP_MULTIPLIER = 2n;
const MAX_UINT256 = (1n << 256n) - 1n;
const NO_OP_TARGET = '0x000000000000000000000000000000000000dEaD';

const erc20Interface = new Interface(['function approve(address spender, uint256 amount) returns (bool)']);
const permit2Interface = new Interface([
  'function approve(address token, address spender, uint160 amount, uint48 expiration)',
]);

const sendPathQuotes = new Map<string, CachedQuote>();

/** The native balance a wallet must hold to send a Uniswap swap. It signs for a gas ceiling, and a batch adds the
 * approval, the permit, the user operation and a first delegation to the swap call the backend quoted. */
export async function estimateEvmSwapNativeFee(
  chain: EVMChain,
  accountId: string,
  { quotedFee, tokenAddress, needsApprove, needsBatch }: ApiSwapNativeFeeOptions,
): Promise<bigint> {
  const { network } = parseAccountId(accountId);
  const { address } = await fetchEvmWallet(accountId, chain);
  // A token sale signs a Permit2 permit, which goes out as a batch even from a delegated wallet
  const isBatch = !!needsBatch || !!tokenAddress;
  const cacheKey = [network, chain, address, tokenAddress, !!needsApprove, isBatch].join(':');

  const { batchCost = 0n, feeCap } = await readSendPathQuote(getSendPathQuote(cacheKey, (parts) => Promise.all([
    fetchFeeCap(network, chain).then((value) => { parts.feeCap = value; }),
    isBatch
      ? quoteBatchCost(chain, network, address, buildBatchProbe(tokenAddress, needsApprove))
        .then((value) => { parts.batchCost = value; })
      : (parts.batchCost = 0n),
  ])));

  const gasCeiling = bigintMultiplyToNumber(quotedFee, EVM_MAX_TRANSFER_FEE_MULTIPLIER);
  const signedFee = feeCap ? gasCeiling * feeCap.cap / feeCap.price : gasCeiling * FALLBACK_FEE_CAP_MULTIPLIER;

  return batchCost + signedFee;
}

function getSendPathQuote(cacheKey: string, quote: (parts: SendPathQuote) => Promise<unknown>) {
  const cached = sendPathQuotes.get(cacheKey);

  if (cached && cached.expiresAt > Date.now()) {
    return cached;
  }

  const parts: SendPathQuote = {};
  const entry: CachedQuote = { parts, quote: quote(parts), expiresAt: Date.now() + SEND_PATH_QUOTE_TTL };
  sendPathQuotes.delete(cacheKey);
  sendPathQuotes.set(cacheKey, entry);

  if (sendPathQuotes.size > MAX_SEND_PATH_QUOTES) {
    sendPathQuotes.delete(sendPathQuotes.keys().next().value!);
  }

  void entry.quote.catch(() => undefined).then(() => {
    entry.isDone = true;

    if (parts.batchCost === undefined || !parts.feeCap) {
      entry.expiresAt = Math.min(entry.expiresAt, Date.now() + INCOMPLETE_QUOTE_TTL);
    }
  });

  return entry;
}

// Only the first estimate waits for a slow quote, the next ones take whichever part has answered
async function readSendPathQuote(entry: CachedQuote): Promise<SendPathQuote> {
  if (!entry.isDone && !entry.isSlow) {
    await withTimeout(entry.quote.catch(() => undefined), SEND_PATH_QUOTE_WAIT, undefined, () => {
      entry.isSlow = true;
    });
  }

  return { ...entry.parts };
}

/** The fee per gas a transaction is signed for against the price the backend quote assumes */
async function fetchFeeCap(network: ApiNetwork, chain: EVMChain): Promise<SendPathQuote['feeCap']> {
  try {
    const { gasPrice, maxFeePerGas } = await getEvmProvider(network, chain).getFeeData();

    return gasPrice ? { cap: bigintMax(maxFeePerGas ?? gasPrice, gasPrice), price: gasPrice } : undefined;
  } catch (err) {
    logDebugError(`evm:${chain}:fetchFeeCap`, err);

    return undefined;
  }
}

// The estimate has no swap calldata yet, so the calls around it stand for the batch. A failed quote leaves the
// gas ceiling alone, and the exact check at the build still refuses a swap the wallet cannot pay.
async function quoteBatchCost(chain: EVMChain, network: ApiNetwork, address: string, calls: EvmMetaTransaction[]) {
  try {
    const result = await quoteBatchUserOpMaxCost(chain, network, address, calls);

    return 'error' in result ? undefined : result.maxCost;
  } catch (err) {
    logDebugError(`evm:${chain}:quoteBatchCost`, err);

    return undefined;
  }
}

function buildBatchProbe(tokenAddress?: string, needsApprove?: boolean): EvmMetaTransaction[] {
  if (!tokenAddress) {
    return [{ to: NO_OP_TARGET, value: 0n, data: '0x' }];
  }

  const calls: EvmMetaTransaction[] = [];

  if (needsApprove) {
    calls.push({
      to: tokenAddress,
      value: 0n,
      data: erc20Interface.encodeFunctionData('approve', [UNISWAP_PERMIT2_ADDRESS, MAX_UINT256]),
    });
  }

  calls.push({
    to: UNISWAP_PERMIT2_ADDRESS,
    value: 0n,
    data: permit2Interface.encodeFunctionData('approve', [tokenAddress, UNISWAP_PERMIT2_ADDRESS, 1n, 1n]),
  });

  return calls;
}
