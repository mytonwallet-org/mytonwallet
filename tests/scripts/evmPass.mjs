import { getAddress, Transaction } from 'ethers';

import { readIsPassDry, readList, readUnits } from './passLimits.mjs';

const LEGACY_TYPE = 0;
const ACCESS_LIST_TYPE = 1;
const DYNAMIC_FEE_TYPE = 2;
const PASSABLE_TYPES = new Set([LEGACY_TYPE, ACCESS_LIST_TYPE, DYNAMIC_FEE_TYPE]);
const ACCESS_LIST_TYPES = new Set([ACCESS_LIST_TYPE, DYNAMIC_FEE_TYPE]);
const ERC20_TRANSFER_SELECTOR = '0xa9059cbb';
// A selector, then the recipient and the amount, each in one 32-byte word
const ERC20_TRANSFER_HEX_LENGTH = 2 + 2 * (4 + 32 + 32);
const SELECTOR_HEX_END = 10;
const WORD_HEX_LENGTH = 64;
// A recipient word holds a 20-byte address after 12 zero bytes
const ADDRESS_WORD = /^0{24}[0-9a-f]{40}$/;
const CHAIN_ID = /^[1-9]\d*$/;

/**
 * Reads the limits under which EVM broadcasts from one wallet reach mainnet, or `undefined` when nothing may pass.
 * The wallet comes from `BROADCAST_GUARD_PASS_EVM_FROM` or, with `BROADCAST_GUARD_PASS_EVM=1`, from the first
 * `POST /pass` that names the `evm` chain; until then, nothing passes. With `BROADCAST_GUARD_PASS_EVM_DRY=1` or
 * `BROADCAST_GUARD_PASS_TON_DRY=1` it decides as usual but sends nothing. `maxWei` caps the value of each broadcast,
 * `maxTokenUnits` each ERC-20 transfer in the token's own smallest units, and `maxFeeWei` the gas limit times the
 * highest gas price one broadcast offers; an unset token or fee cap allows none. Only the chains in
 * `BROADCAST_GUARD_PASS_EVM_CHAIN_IDS` pass. Token transfers pass only on the `<chain id>:<contract>` pairs in
 * `BROADCAST_GUARD_PASS_EVM_TOKENS`, and value transfers only to the wallet itself or to the `<chain id>:<address>`
 * pairs in `BROADCAST_GUARD_PASS_EVM_RECIPIENTS`, since one address may hold different code on different chains.
 */
export function getPassEvmPolicy(env) {
  if (!env.BROADCAST_GUARD_PASS_EVM_FROM && env.BROADCAST_GUARD_PASS_EVM !== '1') return undefined;

  const maxCount = Number(env.BROADCAST_GUARD_PASS_EVM_MAX_COUNT);
  if (!Number.isInteger(maxCount) || maxCount < 1) {
    throw new Error('BROADCAST_GUARD_PASS_EVM_MAX_COUNT must be a positive integer');
  }
  if (!/^\d+$/.test(env.BROADCAST_GUARD_PASS_EVM_MAX_WEI ?? '')) {
    throw new Error('BROADCAST_GUARD_PASS_EVM_MAX_WEI must be a number of wei');
  }
  const chainIds = (env.BROADCAST_GUARD_PASS_EVM_CHAIN_IDS ?? '').split(',').map((id) => id.trim());
  if (chainIds.some((id) => !CHAIN_ID.test(id))) {
    throw new Error('BROADCAST_GUARD_PASS_EVM_CHAIN_IDS must be a comma-separated list of chain ids');
  }

  return {
    from: env.BROADCAST_GUARD_PASS_EVM_FROM ? readEvmAddress(env.BROADCAST_GUARD_PASS_EVM_FROM) : undefined,
    maxWei: BigInt(env.BROADCAST_GUARD_PASS_EVM_MAX_WEI),
    maxTokenUnits: readUnits(env.BROADCAST_GUARD_PASS_EVM_MAX_TOKEN_UNITS),
    maxFeeWei: readUnits(env.BROADCAST_GUARD_PASS_EVM_MAX_FEE_WEI),
    chainIds: new Set(chainIds.map(BigInt)),
    tokens: readEvmChainEntries(env, 'BROADCAST_GUARD_PASS_EVM_TOKENS'),
    recipients: readEvmChainEntries(env, 'BROADCAST_GUARD_PASS_EVM_RECIPIENTS'),
    maxCount,
    isDry: readIsPassDry(env, 'BROADCAST_GUARD_PASS_EVM_DRY'),
  };
}

// The form in which `tokens` and `recipients` hold an address on one chain
export function buildEvmChainKey(chainId, address) {
  return `${chainId}:${readEvmAddress(address)}`;
}

/**
 * Returns the checksummed form of an EVM address in any letter case, and throws for anything else.
 */
export function readEvmAddress(value) {
  try {
    return getAddress(typeof value === 'string' ? value.toLowerCase() : value);
  } catch {
    throw new Error(`Not an EVM address: ${value}`);
  }
}

/**
 * Reads what a signed transaction spends from `from`: its chain, the address it calls, the wei it sends, whether it
 * is an ERC-20 transfer, the units that transfer moves and the most it pays for gas. Returns `undefined` when another
 * key signed it, when it carries no chain id or a non-empty access list, when it is a blob or EIP-7702 transaction, or
 * when it does anything but a plain value transfer with empty data or an ERC-20 `transfer(address,uint256)` with zero
 * value.
 * `to` is the token contract of an ERC-20 transfer, whose recipient in the calldata runs no code, and the receiver of a
 * value transfer, which runs its `receive` or fallback function with the wallet as sender when it has code, so the
 * caller checks `to` against its lists.
 */
export function readEvmSpend(rawTx, from) {
  const transaction = decodeTransaction(rawTx);
  if (!transaction?.from || transaction.from.toLowerCase() !== from.toLowerCase()) return undefined;
  if (!PASSABLE_TYPES.has(transaction.type) || !transaction.to) return undefined;
  // A chain id of zero is a pre-EIP-155 signature, which every chain accepts
  if (transaction.chainId === 0n) return undefined;
  if (ACCESS_LIST_TYPES.has(transaction.type) && transaction.accessList?.length) return undefined;

  const data = transaction.data.toLowerCase();
  const isTokenTransfer = data !== '0x';
  if (isTokenTransfer && (!isErc20Transfer(data) || transaction.value !== 0n)) return undefined;
  const tokenUnits = isTokenTransfer ? BigInt(`0x${data.slice(SELECTOR_HEX_END + WORD_HEX_LENGTH)}`) : 0n;

  const gasPrice = transaction.type === DYNAMIC_FEE_TYPE ? transaction.maxFeePerGas : transaction.gasPrice;
  return {
    chainId: transaction.chainId,
    to: transaction.to,
    wei: transaction.value,
    isTokenTransfer,
    tokenUnits,
    feeWei: transaction.gasLimit * gasPrice,
  };
}

function decodeTransaction(rawTx) {
  try {
    return Transaction.from(rawTx);
  } catch {
    return undefined;
  }
}

function isErc20Transfer(data) {
  if (data.length !== ERC20_TRANSFER_HEX_LENGTH || data.slice(0, SELECTOR_HEX_END) !== ERC20_TRANSFER_SELECTOR) {
    return false;
  }
  return ADDRESS_WORD.test(data.slice(SELECTOR_HEX_END, SELECTOR_HEX_END + WORD_HEX_LENGTH));
}

function readEvmChainEntries(env, name) {
  return new Set(readList(env[name]).map((entry) => {
    const [chainId, address, ...rest] = entry.split(':');
    if (!CHAIN_ID.test(chainId ?? '') || !address || rest.length) {
      throw new Error(`${name} entries must read <chain id>:<address>, not ${entry}`);
    }
    return buildEvmChainKey(chainId, address);
  }));
}
