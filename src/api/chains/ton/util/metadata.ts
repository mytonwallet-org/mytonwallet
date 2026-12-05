import type { NftItem } from 'tonapi-sdk-js';
import type { DictionaryValue } from '@ton/core';
import { BitReader } from '@ton/core/dist/boc/BitReader';
import { BitString } from '@ton/core/dist/boc/BitString';
import { Builder } from '@ton/core/dist/boc/Builder';
import { Cell } from '@ton/core/dist/boc/Cell';
import { Slice } from '@ton/core/dist/boc/Slice';
import { Dictionary } from '@ton/core/dist/dict/Dictionary';

import type { FetchDemand } from '../../../../util/fetchDemand';
import type { JettonMetadata } from '../types';
import {
  type ApiActivity,
  type ApiAnyDisplayError,
  type ApiMwCardBorderShineType,
  type ApiMwCardTextType,
  type ApiMwCardType,
  type ApiNetwork,
  type ApiNft,
  type ApiNftAttribute,
  type ApiNftMetadata,
  type ApiNftSuperCollection,
  type ApiParsedPayload,
  ApiTokenImportError,
  type ApiTokensTransferNonStandardPayload,
  type ApiTokensTransferPayload,
} from '../../../types';

import {
  DEBUG,
  LIQUID_JETTON,
  MW_CARDS_COLLECTION,
  NFT_FRAGMENT_COLLECTIONS,
  NFT_FRAGMENT_GIFT_IMAGE_TO_URL_REGEX,
  NOTCOIN_VOUCHERS_ADDRESS,
  STON_PTON_ADDRESS,
  TELEGRAM_GIFTS_SUPER_COLLECTION,
  TON_DNS_ZONES,
} from '../../../../config';
import { getDnsDomainZone } from '../../../../util/dns';
import { fetchJsonWithProxy, getProxiedLottieUrl } from '../../../../util/fetch';
import isEmptyObject from '../../../../util/isEmptyObject';
import { omitUndefined, pick, range } from '../../../../util/iteratees';
import { logDebugError } from '../../../../util/logs';
import { buildTokenId } from '../../../../util/tokenId';
import {
  checkHasScamLink,
  checkIsTrustedCollection,
  getHasTrustedCollections,
} from '../../../common/addresses';
import { base64ToString, sha256 } from '../../../common/utils';
import { DnsCategory, JettonStakingOpCode } from '../constants';
import {
  DedustOpCode,
  DNS_CATEGORY_HASH_MAP,
  DnsOpCode,
  JettonOpCode,
  LiquidStakingOpCode,
  NftOpCode,
  OpCode,
  OtherOpCode,
  SingleNominatorOpCode,
  TeleitemOpCode,
  VestingV1OpCode,
} from '../constants';
import { fetchNftByAddress, fetchNftsByAddresses } from '../toncenter/nfts';
import { fixAddressFormat } from '../toncenter/other';
import { parseDedustNativeSwapPayload } from './dedustSwap';
import {
  areAddressesEqual,
  getDnsItemDomain,
  getJettonMinterData,
  resolveTokenWallet,
  toBase64Address,
  toRawAddress,
} from './tonCore';

type OpCodes = OpCode | JettonOpCode | NftOpCode | LiquidStakingOpCode | VestingV1OpCode | SingleNominatorOpCode
  | DnsOpCode | OtherOpCode | JettonStakingOpCode | TeleitemOpCode | DedustOpCode;

const NFT_PAYLOAD_OP_CODES = new Set<number>([
  NftOpCode.TransferOwnership,
  NftOpCode.OwnershipAssigned,
  TeleitemOpCode.StartAuction,
  TeleitemOpCode.CancelAuction,
]);

const OFFCHAIN_CONTENT_PREFIX = 0x01;
const SNAKE_PREFIX = 0x00;

const VERIFIED_TON_COLLECTIONS = new Set<string>([
  MW_CARDS_COLLECTION,
  NOTCOIN_VOUCHERS_ADDRESS,
  ...TON_DNS_ZONES.map(({ resolver }) => resolver),
]);

export function fixBase64ImageData(data: string) {
  const decodedData = base64ToString(data);
  if (decodedData.includes('<svg')) {
    return `data:image/svg+xml;base64,${data}`;
  }
  return `data:image/png;base64,${data}`;
}

const dictSnakeBufferValue: DictionaryValue<Buffer> = {
  parse: (slice) => {
    const buffer = Buffer.from('');

    const sliceToVal = (s: Slice, v: Buffer, isFirst: boolean) => {
      if (isFirst && s.loadUint(8) !== SNAKE_PREFIX) {
        throw new Error('Only snake format is supported');
      }

      v = Buffer.concat([v, s.loadBuffer(s.remainingBits / 8)]);
      if (s.remainingRefs === 1) {
        v = sliceToVal(s.loadRef().beginParse(), v, false);
      }

      return v;
    };

    return sliceToVal(slice.loadRef().beginParse() as any, buffer, true);
  },
  serialize: () => {
    // pass
  },
};

const jettonOnChainMetadataSpec: {
  [key in keyof JettonMetadata]: 'utf8' | 'ascii' | undefined;
} = {
  uri: 'ascii',
  name: 'utf8',
  description: 'utf8',
  symbol: 'utf8',
  decimals: 'utf8',
  custom_payload_api_uri: 'ascii',
};

export async function fetchJettonMetadata(
  network: ApiNetwork,
  address: string,
  signal?: AbortSignal,
): Promise<JettonMetadata | { error: ApiAnyDisplayError }> {
  const minterData = await getJettonMinterData(network, address, signal);
  if ('error' in minterData) return minterData;

  let metadata: JettonMetadata;

  const slice = minterData.content.asSlice();
  if (slice.remainingBits < 8) {
    return { error: ApiTokenImportError.NotATokenAddress };
  }
  const prefix = slice.loadUint(8);

  if (prefix === OFFCHAIN_CONTENT_PREFIX) {
    const bytes = readSnakeBytes(slice);
    const contentUri = bytes.toString('utf-8');
    metadata = await fetchJettonOffchainMetadata(contentUri, signal);
  } else {
    // On-chain content
    metadata = await parseJettonOnchainMetadata(slice);
    if (metadata.uri) {
      // Semi-chain content
      const offchainMetadata = await fetchJettonOffchainMetadata(metadata.uri, signal);
      metadata = { ...offchainMetadata, ...metadata };
    }
  }

  return metadata;
}

export async function parseJettonOnchainMetadata(slice: Slice): Promise<JettonMetadata> {
  const dict = slice.loadDict(Dictionary.Keys.Buffer(32), dictSnakeBufferValue);

  const res: { [s in keyof JettonMetadata]?: string } = {};

  for (const [key, value] of Object.entries(jettonOnChainMetadataSpec)) {
    const sha256Key = Buffer.from(await sha256(Buffer.from(key, 'ascii')));
    const val = dict.get(sha256Key)?.toString(value);

    if (val) {
      res[key as keyof JettonMetadata] = val;
    }
  }

  return res as JettonMetadata;
}

export async function fetchJettonOffchainMetadata(uri: string, signal?: AbortSignal): Promise<JettonMetadata> {
  const metadata = await fetchJsonWithProxy(uri, undefined, { signal });
  return pick(metadata, [
    'name',
    'description',
    'symbol',
    'decimals',
    'image_data',
    'custom_payload_api_uri',
  ]);
}

export async function parsePayloadBase64(
  network: ApiNetwork,
  address: string,
  base64: string,
  options?: {
    expectedOwnerAddress?: string;
    nftsByRawAddress?: Record<string, ApiNft>;
    messageAmount?: bigint;
    stateInit?: string;
    supportsDedustSwap?: boolean;
    demand?: FetchDemand;
  },
): Promise<ApiParsedPayload> {
  const slice = dataToSlice(base64);
  const result: ApiParsedPayload = { type: 'unknown', base64 };

  if (!slice) return result;

  return await parsePayloadSlice(network, address, slice, {
    ...options,
    shouldLoadItems: true,
  }) ?? result;
}

/**
 * Loads the NFTs of the messages with NFT payloads, so that `parsePayloadBase64` doesn't load them one by one.
 * Returns `undefined` when the NFTs can't be loaded, leaving the loading to `parsePayloadBase64`.
 */
export async function preloadPayloadNfts(
  network: ApiNetwork,
  messages: { address: string; payload?: string }[],
  demand?: FetchDemand,
) {
  const nftAddresses = messages
    .filter(({ payload }) => payload && isNftPayload(payload))
    .map(({ address }) => address);

  if (!nftAddresses.length) return undefined;

  try {
    return await fetchNftsByAddresses(network, nftAddresses, demand);
  } catch (err) {
    logDebugError('preloadPayloadNfts', err);
    return undefined;
  }
}

export function parseKnownTokenTransferPayloadSlice(
  network: ApiNetwork,
  slice: Slice,
  tokenAddress: string,
): ApiTokensTransferPayload | ApiTokensTransferNonStandardPayload | undefined {
  try {
    const opCode = slice.loadUint(32) as OpCodes;
    if (opCode !== JettonOpCode.Transfer || slice.remainingBits < 64) {
      return undefined;
    }

    const queryId = slice.loadUintBig(64);
    return parseTokenTransferPayloadBody(network, slice, queryId, tokenAddress);
  } catch {
    return undefined;
  }
}

export async function parsePayloadSlice(
  network: ApiNetwork,
  address: string,
  slice: Slice,
  options?: {
    shouldLoadItems?: boolean;
    transactionDebug?: ApiActivity;
    expectedOwnerAddress?: string;
    messageAmount?: bigint;
    stateInit?: string;
    supportsDedustSwap?: boolean;
    /** NFTs loaded in advance. When set, an NFT missing from it is treated as not found */
    nftsByRawAddress?: Record<string, ApiNft>;
    demand?: FetchDemand;
  },
): Promise<ApiParsedPayload | undefined> {
  const {
    shouldLoadItems, transactionDebug, expectedOwnerAddress, nftsByRawAddress, demand,
  } = options ?? {};
  let opCode: OpCodes | undefined;
  try {
    opCode = slice.loadUint(32);

    if (opCode === OpCode.Comment) {
      const buffer = readSnakeBytes(slice);
      const comment = buffer.toString('utf-8');
      return { type: 'comment', comment };
    } else if (opCode === OpCode.Encrypted) {
      const buffer = readSnakeBytes(slice);
      const encryptedComment = buffer.toString('base64');
      return { type: 'encrypted-comment', encryptedComment };
    } else if (opCode === TeleitemOpCode.BidInfo) {
      return parseTeleitemBidInfoPayload(slice);
    } else if (opCode === TeleitemOpCode.Deploy || opCode === TeleitemOpCode.DeployV2) {
      return parseTeleitemDeployPayload(network, slice);
    } else if (slice.remainingBits < 64) {
      return undefined;
    }

    const queryId = slice.loadUintBig(64);

    switch (opCode) {
      case DedustOpCode.NativeSwap:
        return options?.supportsDedustSwap
          ? await parseDedustNativeSwapPayload(network, address, slice, queryId, options)
          : undefined;
      case JettonOpCode.Transfer: {
        const { tokenAddress, ownerAddress } = await resolveTokenWallet(network, address, demand);
        const payload = parseTokenTransferPayloadBody(network, slice, queryId, tokenAddress);

        if (
          expectedOwnerAddress
          && !areAddressesEqual(ownerAddress, expectedOwnerAddress)
          && !isProxyTonDeposit(tokenAddress, ownerAddress, payload.destination)
        ) {
          return undefined;
        }

        return payload;
      }
      case NftOpCode.TransferOwnership: {
        const newOwner = slice.loadAddress();
        const responseDestination = slice.loadAddress();
        const customPayload = slice.loadMaybeRef();
        const forwardAmount = slice.loadCoins();
        const forwardPayload = readForwardPayloadCell(slice);
        const comment = forwardPayload ? readComment(forwardPayload.asSlice()) : undefined;

        const nft = shouldLoadItems ? await loadPayloadNft(network, address, nftsByRawAddress, demand) : undefined;

        if (shouldLoadItems && (!nft || (expectedOwnerAddress
          && (!nft.ownerAddress || !areAddressesEqual(nft.ownerAddress, expectedOwnerAddress))))) {
          return undefined;
        }

        return {
          type: 'nft:transfer',
          queryId,
          newOwner: toBase64Address(newOwner, undefined, network),
          responseDestination: toBase64Address(responseDestination, undefined, network),
          customPayload: customPayload?.toBoc().toString('base64'),
          forwardAmount,
          forwardPayload: forwardPayload?.toBoc().toString('base64'),
          nftAddress: address,
          nftName: nft?.name,
          nft,
          comment,
        };
      }
      case NftOpCode.OwnershipAssigned: {
        const prevOwner = slice.loadAddress();
        const forwardPayload = readForwardPayloadCell(slice);
        const bidInfo = forwardPayload ? readTeleitemBidInfo(forwardPayload.asSlice()) : undefined;
        const comment = !bidInfo && forwardPayload ? readComment(forwardPayload.asSlice()) : undefined;

        const nft = shouldLoadItems ? await loadPayloadNft(network, address, nftsByRawAddress, demand) : undefined;

        return {
          type: 'nft:ownership-assigned',
          queryId,
          prevOwner: toBase64Address(prevOwner, undefined, network),
          comment,
          bidAmount: bidInfo?.amount,
          bidTs: bidInfo?.bidTs,
          nftAddress: address,
          nft,
        };
      }
      case JettonOpCode.Burn: {
        const { tokenAddress, ownerAddress } = await resolveTokenWallet(network, address, demand);
        if (expectedOwnerAddress && !areAddressesEqual(ownerAddress, expectedOwnerAddress)) {
          return undefined;
        }

        const tokenId = buildTokenId('ton', tokenAddress);

        const amount = slice.loadCoins();
        const addressObj = slice.loadAddress();
        const customPayload = slice.loadMaybeRef();
        const isLiquidUnstakeRequest = tokenAddress === LIQUID_JETTON;

        return {
          type: 'tokens:burn',
          queryId,
          amount,
          address: toBase64Address(addressObj, undefined, network),
          customPayload: customPayload?.toBoc().toString('base64'),
          tokenId,
          isLiquidUnstakeRequest,
        };
      }
      case LiquidStakingOpCode.DistributedAsset: {
        return {
          type: 'liquid-staking:withdrawal-nft',
          queryId,
        };
      }
      case LiquidStakingOpCode.Withdrawal: {
        return {
          type: 'liquid-staking:withdrawal',
          queryId,
        };
      }
      case LiquidStakingOpCode.Deposit: {
        let appId: bigint | undefined;
        if (slice.remainingBits > 0) {
          appId = slice.loadUintBig(64);
        }
        return {
          type: 'liquid-staking:deposit',
          queryId,
          appId,
        };
      }
      case VestingV1OpCode.AddWhitelist: {
        const toAddress = slice.loadAddress();
        const addressString = shouldLoadItems
          ? await fixAddressFormat(network, toAddress.toRawString(), demand)
          : '';

        return {
          type: 'vesting:add-whitelist',
          queryId,
          address: addressString,
        };
      }
      case SingleNominatorOpCode.Withdraw: {
        const amount = slice.loadCoins();
        return {
          type: 'single-nominator:withdraw',
          queryId,
          amount,
        };
      }
      case SingleNominatorOpCode.ChangeValidator: {
        const toAddress = slice.loadAddress();
        const addressString = shouldLoadItems
          ? await fixAddressFormat(network, toAddress.toRawString(), demand)
          : '';

        return {
          type: 'single-nominator:change-validator',
          queryId,
          address: addressString,
        };
      }
      case LiquidStakingOpCode.Vote: {
        const votingAddress = slice.loadAddress();
        const expirationDate = slice.loadUint(48);
        const vote = slice.loadBit();
        const needConfirmation = slice.loadBit();

        return {
          type: 'liquid-staking:vote',
          queryId,
          votingAddress: toBase64Address(votingAddress, true),
          expirationDate,
          vote,
          needConfirmation,
        };
      }
      case DnsOpCode.ChangeRecord: {
        const hash = slice.loadBuffer(32).toString('hex');
        const category = Object.entries(DNS_CATEGORY_HASH_MAP)
          .find(([, value]) => hash === value)?.[0] as DnsCategory ?? 'unknown';
        const toAddress = slice.loadAddress();
        const domain = (shouldLoadItems
          ? await getDnsItemDomain(network, toAddress)
          : undefined) ?? '';

        if (category === DnsCategory.Wallet) {
          if (slice.remainingRefs > 0) {
            const dataSlice = slice.loadRef().beginParse();
            slice.endParse();

            const dataAddress = dataSlice.loadAddress();
            const flags = dataSlice.loadUint(8);

            const addressString = shouldLoadItems
              ? await fixAddressFormat(network, dataAddress.toRawString(), demand)
              : '';

            return {
              type: 'dns:change-record',
              queryId,
              record: {
                type: 'wallet',
                value: addressString,
                flags,
              },
              domain,
            };
          } else {
            return {
              type: 'dns:change-record',
              queryId,
              record: {
                type: 'wallet',
                value: undefined,
              },
              domain,
            };
          }
        } else if (slice.remainingRefs > 0) {
          const value = slice.loadRef();
          return {
            type: 'dns:change-record',
            queryId,
            record: category === DnsCategory.Unknown ? {
              type: 'unknown',
              key: hash,
              value: value.toBoc().toString('base64'),
            } : {
              type: category,
              value: value.toBoc().toString('base64'),
            },
            domain,
          };
        } else {
          return {
            type: 'dns:change-record',
            queryId,
            record: category === DnsCategory.Unknown ? {
              type: 'unknown',
              key: hash,
            } : {
              type: category,
            },
            domain,
          };
        }
      }
      case OtherOpCode.TokenBridgePaySwap: {
        const swapId = slice.loadBuffer(32).toString('hex');
        return {
          type: 'token-bridge:pay-swap',
          queryId,
          swapId,
        };
      }
      case JettonStakingOpCode.UnstakeRequest: {
        const amount = slice.loadCoins();
        const isForce = slice.loadBoolean();
        return {
          type: 'jetton-staking:unstake',
          queryId,
          amount,
          isForce,
        };
      }
      case TeleitemOpCode.StartAuction: {
        const auctionConfig = parseTeleitemAuctionConfig(network, slice.loadRef().beginParse());
        const nft = shouldLoadItems ? await loadPayloadNft(network, address, nftsByRawAddress, demand) : undefined;

        if (shouldLoadItems && (!nft || (expectedOwnerAddress
          && (!nft.ownerAddress || !areAddressesEqual(nft.ownerAddress, expectedOwnerAddress))))) {
          return undefined;
        }

        return {
          type: 'teleitem:start-auction',
          queryId,
          nftAddress: address,
          nftName: nft?.name,
          nft,
          ...auctionConfig,
        };
      }
      case TeleitemOpCode.CancelAuction: {
        const nft = shouldLoadItems ? await loadPayloadNft(network, address, nftsByRawAddress, demand) : undefined;

        if (shouldLoadItems && (!nft || (expectedOwnerAddress
          && (!nft.ownerAddress || !areAddressesEqual(nft.ownerAddress, expectedOwnerAddress))))) {
          return undefined;
        }

        return {
          type: 'teleitem:cancel-auction',
          queryId,
          nftAddress: address,
          nftName: nft?.name,
          nft,
        };
      }
      case TeleitemOpCode.ReturnBid: {
        return {
          type: 'teleitem:return-bid',
          queryId,
        };
      }
    }
  } catch (err) {
    if (DEBUG) {
      const debugTxString = transactionDebug
        && `${transactionDebug.id} ${new Date(transactionDebug.timestamp).toISOString()}`;
      const opCodeHex = `0x${opCode?.toString(16).padStart(8, '0')}`;
      logDebugError('parsePayload', opCodeHex, debugTxString, '\n', err);
    }
  }

  return undefined;
}

function isNftPayload(base64: string) {
  try {
    const slice = dataToSlice(base64);
    return slice.remainingBits >= 32 && NFT_PAYLOAD_OP_CODES.has(slice.loadUint(32));
  } catch {
    return false;
  }
}

async function loadPayloadNft(
  network: ApiNetwork,
  address: string,
  nftsByRawAddress?: Record<string, ApiNft>,
  demand?: FetchDemand,
) {
  return nftsByRawAddress ? nftsByRawAddress[toRawAddress(address)] : fetchNftByAddress(network, address, demand);
}

/**
 * A STON.fi v1 proxy TON wallet accepts a jetton transfer from any sender and forwards the attached TON to its owner,
 * so such a transfer is sound when the payload sends it to that owner.
 */
function isProxyTonDeposit(tokenAddress: string, walletOwnerAddress: string, destination: string) {
  return tokenAddress === STON_PTON_ADDRESS && areAddressesEqual(destination, walletOwnerAddress);
}

function parseTokenTransferPayloadBody(
  network: ApiNetwork,
  slice: Slice,
  queryId: bigint,
  tokenAddress: string,
): ApiTokensTransferPayload | ApiTokensTransferNonStandardPayload {
  const tokenId = buildTokenId('ton', tokenAddress);
  const amount = slice.loadCoins();
  const destination = slice.loadAddress();
  const responseDestination = slice.loadMaybeAddress();

  if (!responseDestination) {
    return {
      type: 'tokens:transfer-non-standard',
      queryId,
      destination: toBase64Address(destination, undefined, network),
      amount,
      tokenId,
    };
  }

  const customPayload = slice.loadMaybeRef();
  const forwardAmount = slice.loadCoins();
  let forwardPayload = slice.loadMaybeRef();
  let forwardPayloadOpCode: number | undefined;

  if (!forwardPayload && slice.remainingBits) {
    const builder = new Builder().storeBits(slice.loadBits(slice.remainingBits));
    range(0, slice.remainingRefs).forEach(() => {
      builder.storeRef(slice.loadRef());
    });
    forwardPayload = builder.endCell();
  }

  if (forwardPayload) {
    const forwardPayloadSlice = forwardPayload.beginParse();
    if (forwardPayloadSlice.remainingBits > 32) {
      forwardPayloadOpCode = forwardPayloadSlice.loadUint(32);
    }
  }

  return {
    type: 'tokens:transfer',
    queryId,
    amount,
    destination: toBase64Address(destination, undefined, network),
    responseDestination: toBase64Address(responseDestination, undefined, network),
    customPayload: customPayload?.toBoc().toString('base64'),
    forwardAmount,
    forwardPayload: forwardPayload?.toBoc().toString('base64'),
    forwardPayloadOpCode,
    tokenId,
    tokenAddress,
  };
}

export function parseBidaskPayload(base64: string) {
  const slice = dataToSlice(base64);
  const _opCode = slice.loadUint(32);
  const queryId = slice.loadUintBig(64);
  const amount = slice.loadCoins();

  return {
    queryId,
    amount,
  };
}

function dataToSlice(data: string | Buffer | Uint8Array): Slice {
  let buffer: Buffer;
  if (typeof data === 'string') {
    buffer = Buffer.from(data, 'base64');
  } else if (data instanceof Buffer) {
    buffer = data;
  } else {
    buffer = Buffer.from(data);
  }

  try {
    return Cell.fromBoc(buffer)[0].beginParse();
  } catch (err: any) {
    if (err?.message !== 'Invalid magic') {
      throw err;
    }
  }

  return new Slice(new BitReader(new BitString(buffer, 0, buffer.length * 8)), []);
}

export function readComment(slice: Slice) {
  if (slice.remainingBits < 32) {
    return undefined;
  }

  const opCode = slice.loadUint(32) as OpCode;
  if (opCode !== OpCode.Comment || (!slice.remainingBits && !slice.remainingRefs)) {
    return undefined;
  }

  const buffer = readSnakeBytes(slice);
  return buffer.toString('utf-8');
}

function parseTeleitemBidInfoPayload(slice: Slice) {
  const amount = slice.loadCoins();
  const bidTs = slice.loadUint(32);

  return {
    type: 'teleitem:bid-info' as const,
    amount,
    bidTs,
  };
}

function readTeleitemBidInfo(slice: Slice) {
  if (slice.remainingBits < 32) {
    return undefined;
  }

  const opCode = slice.loadUint(32) as TeleitemOpCode;
  if (opCode !== TeleitemOpCode.BidInfo) {
    return undefined;
  }

  return parseTeleitemBidInfoPayload(slice);
}

function parseTeleitemDeployPayload(network: ApiNetwork, slice: Slice) {
  slice.loadBuffer(64);
  slice.loadUint(32);
  slice.loadUint(32);
  slice.loadUint(32);

  const tokenName = readTelemintText(slice);
  slice.loadRef();
  const auctionConfig = parseTeleitemAuctionConfig(network, slice.loadRef().beginParse());

  return {
    type: 'teleitem:deploy' as const,
    tokenName,
    ...auctionConfig,
  };
}

function parseTeleitemAuctionConfig(network: ApiNetwork, slice: Slice) {
  const beneficiary = slice.loadAddress();
  const initialMinBid = slice.loadCoins();
  const maxBid = slice.loadCoins();
  const minBidStep = slice.loadUint(8);
  const minExtendTime = slice.loadUint(32);
  const duration = slice.loadUint(32);

  return {
    beneficiaryAddress: toBase64Address(beneficiary, undefined, network),
    initialMinBid,
    maxBid,
    minBidStep,
    minExtendTime,
    duration,
  };
}

function readTelemintText(slice: Slice) {
  const length = slice.loadUint(8);
  return length ? slice.loadBuffer(length).toString('utf-8') : '';
}

function readForwardPayloadCell(slice: Slice) {
  let forwardPayload = slice.loadBit() && slice.remainingRefs ? slice.loadRef() : undefined;

  if (!forwardPayload && slice.remainingBits) {
    const builder = new Builder().storeBits(slice.loadBits(slice.remainingBits));
    range(0, slice.remainingRefs).forEach(() => {
      builder.storeRef(slice.loadRef());
    });
    forwardPayload = builder.endCell();
  }

  return forwardPayload ?? undefined;
}

export function readSnakeBytes(slice: Slice) {
  let buffer = Buffer.alloc(0);

  while (slice.remainingBits >= 8) {
    buffer = Buffer.concat([buffer, slice.loadBuffer(slice.remainingBits / 8)]);
    if (slice.remainingRefs) {
      slice = slice.loadRef().beginParse();
    } else {
      break;
    }
  }

  return buffer;
}

export function buildMwCardsNftMetadata(metadata: {
  image?: string;
  id?: number;
  attributes?: ApiNftAttribute[];
}): ApiNftMetadata | undefined {
  const { id, image, attributes } = metadata;

  let mtwCardType: ApiMwCardType | undefined;
  let mtwCardTextType: ApiMwCardTextType | undefined;
  let result: ApiNftMetadata = {};
  if (image) result.imageUrl = image;
  if (id !== undefined) result.mtwCardId = id;

  if (attributes && Array.isArray(attributes) && attributes.length) {
    mtwCardType = attributes
      .find((attribute) => attribute.trait_type === 'Card Type')?.value
      // Clean non-ascii characters with regex
      .replace(/[^\x20-\x7E]/g, '')
      .trim()
      .toLowerCase() as ApiMwCardType;

    if (mtwCardType) {
      mtwCardTextType = attributes
        .find((attribute) => attribute.trait_type === 'Text')?.value
        .toLowerCase() as ApiMwCardTextType;

      result.mtwCardType = mtwCardType;
      if (mtwCardType === 'standard') {
        result.mtwCardBorderShineType = attributes
          .find((attribute) => attribute.trait_type === 'Shine')?.value
          .toLowerCase() as ApiMwCardBorderShineType;
      }

      if (mtwCardTextType === 'dark' || mtwCardType === 'silver') {
        result.mtwCardTextType = 'dark';
      } else {
        result.mtwCardTextType = 'light';
      }

      result = omitUndefined(result);
    }
  }

  return !isEmptyObject(result) ? result : undefined;
}

export function parseTonapiioNft(
  network: ApiNetwork,
  rawNft: NftItem,
  nftSuperCollectionsByCollectionAddress: Record<string, ApiNftSuperCollection>,
): ApiNft | undefined {
  if (!rawNft.metadata) {
    return undefined;
  }

  try {
    const {
      address,
      index,
      collection,
      metadata: rawMetadata,
      previews,
      sale,
      trust,
      owner,
    } = rawNft;

    const {
      name, image, description, render_type: renderType, attributes, lottie,
    } = rawMetadata as {
      name?: string;
      image?: string;
      description?: string;
      render_type?: string;
      attributes?: {
        trait_type: string;
        value: any;
      }[];
      lottie?: string;
      domain?: string;
    };

    const rawCollectionAddress = collection?.address;
    const collectionAddress = rawCollectionAddress
      ? toBase64Address(rawCollectionAddress, true, network)
      : undefined;
    const isFragmentGift = getIsFragmentGift(nftSuperCollectionsByCollectionAddress, collectionAddress);
    const isOnFragment = getIsOnFragment({
      nftSuperCollectionsByCollectionAddress,
      collectionAddress,
      rawCollectionAddress,
    });
    let hasScamLink = false;

    if (!isOnFragment && (!collectionAddress || !checkIsTrustedCollection(collectionAddress))) {
      for (const text of [name, description].filter(Boolean)) {
        if (checkHasScamLink(text)) {
          hasScamLink = true;
        }
      }
    }

    // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-comparison
    const isWhitelisted = trust === 'whitelist';
    // eslint-disable-next-line @typescript-eslint/no-unsafe-enum-comparison
    const isScam = hasScamLink || description === 'SCAM' || trust === 'blacklist';
    const isHidden = renderType === 'hidden' || isScam;

    const metadata = {
      ...(Array.isArray(attributes) && {
        // `nft.metadata.attributes[number].value` is almost always `string`, but can also be an object, which breaks on Air (https://tonscan.org/nft/EQAglL_g6q2AhMK_BT9jN1F-8jBlv2pOI30vRkPluU9kcXgV)
        attributes: attributes.filter((a) => typeof a.value === 'string'),
      }),
      ...(isWhitelisted && lottie && { lottie: getProxiedLottieUrl(lottie) }),
      ...(collectionAddress === MW_CARDS_COLLECTION && buildMwCardsNftMetadata(rawMetadata)),
      ...(isFragmentGift && { fragmentUrl: image!.replace(NFT_FRAGMENT_GIFT_IMAGE_TO_URL_REGEX, 'https://$1') }),
    };

    return omitUndefined<ApiNft>({
      chain: 'ton',
      interface: 'default',
      index,
      name,
      ownerAddress: owner ? toBase64Address(owner.address, false, network) : undefined,
      address: toBase64Address(address, true, network),
      image: previews?.find((x) => x.resolution === '1500x1500')?.url,
      thumbnail: previews?.find((x) => x.resolution === '500x500')?.url,
      isOnSale: Boolean(sale),
      isHidden,
      isScam,
      isUnverified: getIsNftUnverified({ collectionAddress, isOnFragment }),
      description,
      ...(collectionAddress && {
        collectionAddress,
        collectionName: collection?.name,
        isOnFragment,
        isTelegramGift: isFragmentGift,
      }),
      metadata,
    });
  } catch (err) {
    logDebugError('buildNft', err);
    return undefined;
  }
}

export function getIsFragmentGift(
  nftSuperCollectionsByCollectionAddress: Record<string, ApiNftSuperCollection>,
  collectionAddress?: string,
) {
  return collectionAddress
    ? nftSuperCollectionsByCollectionAddress[collectionAddress]?.id === TELEGRAM_GIFTS_SUPER_COLLECTION
    : false;
}

export function getIsOnFragment(options: {
  nftSuperCollectionsByCollectionAddress?: Record<string, ApiNftSuperCollection>;
  collectionAddress?: string;
  rawCollectionAddress?: string;
}) {
  const {
    nftSuperCollectionsByCollectionAddress = {},
    collectionAddress,
    rawCollectionAddress,
  } = options;

  if (getIsFragmentGift(nftSuperCollectionsByCollectionAddress, collectionAddress)) {
    return true;
  }

  return isTelegramFragmentCollection(rawCollectionAddress)
    || isTelegramFragmentCollection(collectionAddress);
}

/** Telegram usernames (`t.me`) resolve to the Fragment collection already listed in `NFT_FRAGMENT_COLLECTIONS`. */
export function getTelemintCollectionAddress(domain?: string) {
  if (!domain) return undefined;

  const match = getDnsDomainZone(domain);
  if (!match?.zone.isTelemint) return undefined;

  return toRawAddress(match.zone.resolver);
}

function isTelegramFragmentCollection(address?: string) {
  if (!address) return false;

  try {
    const rawAddress = toRawAddress(address).toLowerCase();
    return NFT_FRAGMENT_COLLECTIONS.some((item) => item.toLowerCase() === rawAddress);
  } catch {
    return NFT_FRAGMENT_COLLECTIONS.some((item) => item.toLowerCase() === address.toLowerCase());
  }
}

/**
 * Returns `true` when the collection matched no trust signal, and `undefined` otherwise, so that `omitUndefined`
 * leaves verified NFTs unchanged. Both TON parsers must pass the same inputs here: an NFT built from an activity
 * replaces the one loaded by polling, so different answers would make it appear and disappear.
 */
export function getIsNftUnverified(options: {
  collectionAddress?: string;
  isOnFragment?: boolean;
}): true | undefined {
  const { collectionAddress, isOnFragment } = options;

  // Until the backend list arrives every collection looks unverified, so the filter stays off
  if (!getHasTrustedCollections()) return undefined;

  if (isOnFragment) return undefined;

  if (collectionAddress
    && (VERIFIED_TON_COLLECTIONS.has(collectionAddress) || checkIsTrustedCollection(collectionAddress))) {
    return undefined;
  }

  return true;
}
