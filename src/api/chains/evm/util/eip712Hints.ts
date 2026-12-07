import type { EvmEip712SignDataPayload } from '../../../dappProtocols/adapters/walletConnect/types';
import type { ApiChain, ApiToken, EVMChain } from '../../../types';

import {
  EVM_CHAIN_IDS,
  LIFI_CONTRACTS,
  UNISWAP_PERMIT2_ADDRESS,
  UNISWAP_UNIVERSAL_ROUTER_ADDRESSES,
} from '../constants';

export type Eip712TypedData = Pick<EvmEip712SignDataPayload, 'domain' | 'types' | 'primaryType'>;

type Eip712Field = Eip712TypedData['types'][string][number];

// Built from the wallet's own data alone (token list, its names for addresses, contracts listed in the code),
// never from the request or the contract it names: a contract that calls itself USDC gets no hint.
export type Eip712Hint =
  | { kind: 'network'; chain: EVMChain; isTestnet: boolean }
  | { kind: 'token'; symbol: string }
  | { kind: 'amount'; amount: string; symbol: string }
  | { kind: 'unlimited' }
  | { kind: 'time'; timestamp: number }
  | { kind: 'noExpiry' }
  | { kind: 'ownAddress' }
  | { kind: 'name'; name: string };

export interface Eip712HintSources {
  tokensByTokenId: Record<string, ApiToken>;
  /** The chain the request was accepted for; stands in for the domain's chain when the domain names none */
  operationChain?: ApiChain;
  /** The hints the wallet itself holds for the addresses of a chain, by lowercase address */
  getLocalAddressHints?: (chain: ApiChain) => Map<string, Eip712Hint>;
}

export interface Eip712HintResolver {
  getDomainHint: (key: string) => Eip712Hint | undefined;
  getFieldHint: (
    typeName: string, field: Eip712Field, value: unknown, struct: Record<string, unknown>,
  ) => Eip712Hint | undefined;
}

type DomainChain = { chain: EVMChain; isTestnet: boolean };

const ADDRESS_REGEX = /^0x[0-9a-f]{40}$/i;
const DECIMAL_REGEX = /^\d{1,78}$/;
const HEX_REGEX = /^0x[0-9a-f]{1,64}$/i;
const UINT_TYPE_REGEX = /^uint(\d{0,3})$/;

const PERMIT2_ADDRESS = UNISWAP_PERMIT2_ADDRESS.toLowerCase();

const ERC2612_PERMIT_SIGNATURE = 'address owner,address spender,uint256 value,uint256 nonce,uint256 deadline';
const PERMIT2_AMOUNT_STRUCT_SIGNATURES: Record<string, string> = {
  TokenPermissions: 'address token,uint256 amount',
  PermitDetails: 'address token,uint160 amount,uint48 expiration,uint48 nonce',
};

const EXPIRY_FIELD_NAMES = new Set([
  'deadline', 'sigdeadline', 'expiration', 'expirationtime', 'expiry', 'expires', 'expiresat',
  'validuntil', 'validto', 'validbefore', 'endtime',
]);
const START_FIELD_NAMES = new Set(['validafter', 'validfrom', 'starttime']);

// The launch of Ethereum and the last second a 32-bit counter holds. Block numbers of the supported chains stay
// far below this range and millisecond timestamps far above it, so neither is shown as a date.
const MIN_UNIX_TIME = 1438214400n;
const MAX_UNIX_TIME = 2n ** 32n;
const MIN_TIME_FIELD_BITS = 32;

const MAX_TOKEN_DECIMALS = 36;

const tokenIndexCache = new WeakMap<object, Map<string, ApiToken | undefined>>();

export function createEip712HintResolver(
  { domain, types, primaryType }: Eip712TypedData,
  sources: Eip712HintSources,
): Eip712HintResolver {
  const domainChain = getDomainChain(domain.chainId);
  const mainnetChain = domainChain && !domainChain.isTestnet ? domainChain.chain : undefined;
  const verifyingContract = normalizeAddress(domain.verifyingContract);
  const isPermit2 = verifyingContract === PERMIT2_ADDRESS;
  const signatureByTypeName = new Map<string, string | undefined>();
  let localHintByAddress: Map<string, Eip712Hint> | undefined;

  function getStructSignature(typeName: string, fieldCount: number) {
    if (!signatureByTypeName.has(typeName)) {
      const fields = Object.prototype.hasOwnProperty.call(types, typeName) ? types[typeName] : undefined;
      signatureByTypeName.set(
        typeName,
        fields?.length === fieldCount ? fields.map(({ type, name }) => `${type} ${name}`).join(',') : undefined,
      );
    }

    return signatureByTypeName.get(typeName);
  }

  function findToken(address: string | undefined) {
    if (!mainnetChain || !address) return undefined;

    return getTokenIndex(sources.tokensByTokenId).get(`${mainnetChain}:${address}`);
  }

  /** The token whose units the field counts, for the fields whose meaning a known contract interface fixes */
  function getAmountTokenAddress(typeName: string, fieldName: string, struct: Record<string, unknown>) {
    if (fieldName === 'value') {
      const isErc2612Permit = typeName === 'Permit' && typeName === primaryType
        && getStructSignature(typeName, 5) === ERC2612_PERMIT_SIGNATURE;

      return isErc2612Permit ? { address: verifyingContract } : undefined;
    }

    if (fieldName !== 'amount' || !isPermit2) return undefined;

    const signature = Object.prototype.hasOwnProperty.call(PERMIT2_AMOUNT_STRUCT_SIGNATURES, typeName)
      ? PERMIT2_AMOUNT_STRUCT_SIGNATURES[typeName]
      : undefined;
    if (!signature || getStructSignature(typeName, signature.split(',').length) !== signature) return undefined;

    return { address: normalizeAddress(struct.token) };
  }

  // Only the maximum of the declared type reads as unlimited: any smaller value is an amount the signer can be held to
  function getAmountHint(amount: bigint, max: bigint, tokenAddress: string | undefined): Eip712Hint | undefined {
    if (amount === max) return { kind: 'unlimited' };

    const token = findToken(tokenAddress);

    return token && { kind: 'amount', amount: formatUnits(amount, token.decimals), symbol: token.symbol };
  }

  function getAddressHint(value: unknown): Eip712Hint | undefined {
    const address = normalizeAddress(value);
    if (!address) return undefined;

    const localChain = domainChain?.chain ?? sources.operationChain;
    localHintByAddress ??= (localChain && sources.getLocalAddressHints?.(localChain)) || new Map();
    const localHint = localHintByAddress.get(address);
    if (localHint) return localHint;

    const token = findToken(address);
    if (token) return { kind: 'token', symbol: token.symbol };

    const contractName = mainnetChain && getKnownContractName(address, mainnetChain);

    return contractName ? { kind: 'name', name: contractName } : undefined;
  }

  return {
    getDomainHint(key) {
      if (key === 'chainId') {
        return domainChain && { kind: 'network', ...domainChain };
      }

      return key === 'verifyingContract' ? getAddressHint(domain.verifyingContract) : undefined;
    },

    getFieldHint(typeName, field, value, struct) {
      if (field.type === 'address') return getAddressHint(value);

      const bits = getUintBits(field.type);
      if (!bits) return undefined;

      const number = parseUint(value);
      const max = 2n ** BigInt(bits) - 1n;
      if (number === undefined || number > max) return undefined;

      const amountToken = getAmountTokenAddress(typeName, field.name, struct);
      if (amountToken) return getAmountHint(number, max, amountToken.address);

      return bits >= MIN_TIME_FIELD_BITS ? getTimeHint(field.name.toLowerCase(), number, max) : undefined;
    },
  };
}

function getTimeHint(fieldName: string, value: bigint, max: bigint): Eip712Hint | undefined {
  const isExpiry = EXPIRY_FIELD_NAMES.has(fieldName);
  if (!isExpiry && !START_FIELD_NAMES.has(fieldName)) return undefined;

  if (value >= MIN_UNIX_TIME && value < MAX_UNIX_TIME) {
    return { kind: 'time', timestamp: Number(value) * 1000 };
  }

  return isExpiry && value === max ? { kind: 'noExpiry' } : undefined;
}

function getKnownContractName(address: string, chain: EVMChain) {
  if (address === PERMIT2_ADDRESS) return 'Uniswap Permit2';
  if (UNISWAP_UNIVERSAL_ROUTER_ADDRESSES[chain]?.includes(address)) return 'Uniswap Universal Router';

  const lifi = LIFI_CONTRACTS[chain];
  if (lifi?.permit2Proxy.toLowerCase() === address) return 'LI.FI Permit2 Proxy';
  if (lifi?.diamond.toLowerCase() === address) return 'LI.FI Diamond';

  return undefined;
}

// Catalog tokens only: a token the wallet met on a chain carries the name its own contract reports.
// Two entries at one address that disagree cannot both be right, so neither is kept.
function getTokenIndex(tokensByTokenId: Record<string, ApiToken>) {
  let index = tokenIndexCache.get(tokensByTokenId);
  if (index) return index;

  index = new Map();
  for (const tokenId in tokensByTokenId) {
    const token = tokensByTokenId[tokenId];
    const address = token.isFromBackend ? normalizeAddress(token.tokenAddress) : undefined;
    const { decimals } = token;
    if (!address || !token.symbol || !Number.isInteger(decimals) || decimals < 0 || decimals > MAX_TOKEN_DECIMALS) {
      continue;
    }

    const key = `${token.chain}:${address}`;
    const twin = index.get(key);
    const isConflict = index.has(key) && (!twin || twin.symbol !== token.symbol || twin.decimals !== decimals);
    index.set(key, isConflict ? undefined : token);
  }
  tokenIndexCache.set(tokensByTokenId, index);

  return index;
}

/** Exact at any number of decimals, unlike a division that is cut at a fixed precision */
function formatUnits(amount: bigint, decimals: number) {
  if (!decimals) return amount.toString();

  const digits = amount.toString().padStart(decimals + 1, '0');
  const fraction = digits.slice(-decimals).replace(/0+$/, '');

  return fraction ? `${digits.slice(0, -decimals)}.${fraction}` : digits.slice(0, -decimals);
}

function getDomainChain(chainId: unknown): DomainChain | undefined {
  const id = parseUint(chainId);
  const caipId = id === undefined ? undefined : `eip155:${id}`;
  if (!caipId || !Object.prototype.hasOwnProperty.call(EVM_CHAIN_IDS, caipId)) return undefined;

  const { chain, network } = EVM_CHAIN_IDS[caipId];

  return { chain: chain as EVMChain, isTestnet: network !== 'mainnet' };
}

function normalizeAddress(value: unknown) {
  return typeof value === 'string' && ADDRESS_REGEX.test(value) ? value.toLowerCase() : undefined;
}

function getUintBits(type: string) {
  const match = UINT_TYPE_REGEX.exec(type);
  if (!match) return undefined;

  const bits = match[1] ? Number(match[1]) : 256;

  return bits >= 8 && bits <= 256 ? bits : undefined;
}

function parseUint(value: unknown): bigint | undefined {
  if (typeof value === 'bigint') {
    return value >= 0n && value < 2n ** 256n ? value : undefined;
  }

  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? BigInt(value) : undefined;
  }

  return typeof value === 'string' && (DECIMAL_REGEX.test(value) || HEX_REGEX.test(value)) ? BigInt(value) : undefined;
}
