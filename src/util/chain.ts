import type { ApiChain, ApiDerivationSpec, ApiNetwork, ApiToken, ApiTokenWithPrice, UTXOChain } from '../api/types';

import {
  ARBITRUM,
  ARBITRUM_USDC_MAINNET,
  ARC,
  AVALANCHE,
  AVALANCHE_USDT_MAINNET,
  BASE,
  BASE_USDC_MAINNET,
  BASE_USDT_MAINNET,
  BITCOIN,
  BITCOINCASH,
  BNB,
  BSC_USDT_MAINNET,
  DEBUG,
  DOGECOIN,
  ETH,
  ETH_USDC_MAINNET,
  ETH_USDT_MAINNET,
  HYPERLIQUID,
  HYPERLIQUID_USDC_MAINNET,
  IS_GRAM_WALLET,
  LITECOIN,
  MONAD,
  MYCOIN_MAINNET,
  MYCOIN_TESTNET,
  OPTIMISM,
  POLYGON,
  ROBINHOOD,
  SOLANA,
  SOLANA_USDC_MAINNET,
  SOLANA_USDT_MAINNET,
  TON_TSUSDE,
  TON_USDE,
  TON_USDT_MAINNET,
  TON_USDT_TESTNET,
  TONCOIN,
  TONSTAKERS_JETTON,
  TRC20_USDT_MAINNET,
  TRC20_USDT_TESTNET,
  TRX,
  ZCASH,
} from '../config';
import { EVM_DERIVATION_PATHS, EVM_FEE_CHECK_ADDRESS } from '../api/chains/evm/constants';
import { SOLANA_DERIVATION_PATHS } from '../api/chains/solana/constants';
import { SOLANA_DERIVATION_SPEC, SOLANA_DERIVATION_VERSION } from '../api/chains/solana/derivationConstants';
import { TON_BIP39_PATH } from '../api/chains/ton/derivationConstants';
import { TRON_BIP39_PATH } from '../api/chains/tron/constants';
import { getDefaultUtxoDerivationPath, UTXO_COIN_TYPES } from '../api/chains/utxo/constants';
import formatTonTransferUrl from './ton/formatTransferUrl';
import { buildCollectionByKey, compact } from './iteratees';
import withCache from './withCache';

export type ExplorerLink = {
  url: string;
  param: string;
} | string;

export interface BaseExplorerConfig {
  id: string;
  name: string;
  baseUrl: Record<ApiNetwork, ExplorerLink>;
}
export interface ExplorerConfig extends BaseExplorerConfig {
  /** Use `{base}` as the base URL placeholder and `{address}` as the wallet address placeholder */
  address: string;
  /** Use `{base}` as the base URL placeholder and `{address}` as the token address placeholder */
  token: string;
  /** Use `{base}` as the base URL placeholder and `{hash}` as the transaction hash placeholder */
  transaction: string;
  /** Use `{base}` as the base URL placeholder and `{address}` as the NFT address placeholder */
  nft?: string;
  /** Use `{base}` as the base URL placeholder and `{address}` as the NFT collection address placeholder */
  nftCollection?: string;
  doConvertHashFromBase64: boolean;
  /** Whether the transaction page also finds a TON trace by the hash of its external message */
  isMessageHashSupported?: boolean;
}

export interface MarketplaceConfig extends BaseExplorerConfig {
  nft: string;
  /** Use `{base}` as the base URL placeholder and `{address}` as the NFT collection address placeholder */
  nftCollection?: string;
}

/**
 * Describes the chain features that distinguish it from other chains in the multichain-polymorphic parts of the code.
 */
export interface ChainConfig {
  /** The blockchain title to show in the UI */
  title: string;
  /** The standard of the chain, e.g. `ethereum` for EVM chains */
  chainStandard?: ApiChain;
  /** External Zerion fallback identifier, independent of the wallet token identity */
  zerionNativeAssetId?: string;
  /** Whether the chain supports domain names that resolve to regular addresses */
  isDnsSupported: boolean;
  /** Whether My Wallet supports purchasing crypto in that blockchain with a bank card in Russia */
  canBuyWithCardInRussia: boolean;
  /** Whether the chain is supported by the on-ramp widget (Moonpay outside RU, Avanchange in RU) */
  isOnRampSupported: boolean;
  /** Whether the chain is supported by the off-ramp widget (Moonpay) */
  isOffRampSupported: boolean;
  /** Whether the chain supports onchain swaps (DEX) */
  isOnchainSwapSupported: boolean;
  /** Whether onchain swaps can be estimated from the buy amount */
  canSwapByBuyAmount?: boolean;
  /** Whether a wallet can publish reserve keys in this chain; exactly one chain sets it */
  isReserveKeySupported?: boolean;
  /** Whether the chain supports sending asset transfers with a comment */
  isTransferPayloadSupported: boolean;
  /** Whether the chain supports comment encrypting */
  isEncryptedCommentSupported: boolean;
  /** Whether the chain supports sending the full balance of the native token (the fee is taken from the sent amount) */
  canTransferFullNativeBalance: boolean;
  /** Whether SDK balances include pending local transfer debits until the observed value changes */
  shouldUsePendingBalances?: boolean;
  /** Whether Ledger support is implemented for this chain */
  isLedgerSupported: boolean;
  /** Whether the chain supports multiWallet (e.g. Solana derivations or TON versions) */
  isSubwalletsSupported: boolean;
  /** The default derivation path for the chain */
  defaultDerivationPath?: string;
  /**
   * Funded derivation path variants at the same index become separate accounts on seed import.
   * Extra format accounts keep that chain's wallet and derive other chains at a reserved index offset.
   */
  doesImportAddressFormatsSeparately?: boolean;
  /** Regular expression for wallet and contract addresses in the chain */
  addressRegex: RegExp;
  /** The same regular expression but matching any prefix of a valid address */
  addressPrefixRegex: RegExp;
  /**
   * Chains with the same address format accept the same addresses. When a pasted address fits several of them,
   * the selected chain stays. For example, an `0x…` address keeps Base selected and does not switch to Ethereum.
   *
   * By default, the format is `chainStandard` or the chain itself. Set this field only for a chain that has
   * its own wallet but accepts another chain's addresses, such as `'bitcoin'` for Bitcoin Cash.
   */
  addressFormat?: ApiChain;
  /** The native token of the chain, i.e. the token that pays the fees */
  nativeToken: ApiToken;
  /** Token addresses whose balances represent foreign staking positions */
  foreignStakingTokenAddresses?: string[];
  /** Whether our own backend socket (src/api/common/backendSocket.ts) supports this chain */
  doesBackendSocketSupport: boolean;
  /**
   * Whether the backend transport serves this EVM chain (`isTransportServingChain`). An EVM chain the app adds before
   * the backend serves it leaves this unset, and the SDK reads the chain itself, as it does without the transport.
   */
  doesBackendTransportSupport?: boolean;
  /** Whether the SDK allows to import tokens by address */
  canImportTokens: boolean;
  /** If `true`, the Send form UI will show a scam warning if the wallet has tokens but not enough gas to sent them */
  shouldShowScamWarningIfNotEnoughGas: boolean;
  /** Whether our own backend supports push notifications for addresses in this chain */
  doesSupportPushNotifications: boolean;
  /** A random but valid address for checking transfer fees */
  feeCheckAddress: string;
  /** Whether a token deposit to an exchange can go through the gasless relayer, its fee taken in the token on top */
  isCexDepositGaslessSupported?: boolean;
  /**
   * Whether a transfer can cost dollars in fees, as a TRC-20 transfer that burns TRX for energy does. Paying defaults to
   * a token in another chain when one can.
   */
  hasHighTransferFees?: boolean;
  /** The tokenId of the USDT token in this chain, if it has USDT */
  usdtTokenId: Record<ApiNetwork, string | undefined>;
  usdcTokenId?: Record<ApiNetwork, string | undefined>;
  /** Additional official stablecoins eligible for dollar pricing during Buy/Sell amount entry */
  additionalTradeStablecoinIds?: string[];
  /** The token tokenIds of this chain added to new accounts by default. */
  defaultEnabledTokenIds: Record<ApiNetwork, string[]>;
  /** The token tokenIds of this chain supported by the crosschain (CEX) swap mechanism. */
  crosschainSwapTokenIds: string[];
  /**
   * The tokens to fill the token cache until it's loaded from the backend.
   * Should include the tokens from the above lists, and the staking tokens.
   */
  tokenInfo: (ApiToken & Partial<ApiTokenWithPrice>)[];
  /**
   * Configuration of available explorers for the chain.
   * The configuration does not contain data for NFT addresses, they must be configured separately.
   */
  explorers: ExplorerConfig[];
  /**
   * The explorer of perpetual futures trades on mainnet, the only network of Perps.
   * `explorers` leave it out, since it shows no regular wallet data.
   */
  perpsExplorer?: Pick<ExplorerConfig, 'transaction'> & { baseUrl: string };

  /**
   * Configuration of available NFT marketplaces on chain.
   * Implements structure of config for explorers, but NFT-related fields only.
   * Empty, if NFTs are not supported
   */
  marketplaces: MarketplaceConfig[];
  /** Whether the chain supports NFTs */
  isNftSupported: boolean;
  /** The SDK splits one NFT submission into wallet-sized transactions using one authorization */
  canSubmitMultipleNftTransactions?: boolean;
  /** Max number of NFTs to request per pagination batch (for NFT-supporting chains) */
  nftBatchLimit?: number;
  /** Pause in ms between NFT pagination batches (for NFT-supporting chains) */
  nftBatchPauseMs?: number;
  /** Whether the chain supports net worth details */
  isNetWorthSupported: boolean;
  /** Brand color used to represent the chain in charts and other multichain visualizations */
  displayColor: string;
  /** Builds a link to transfer assets in this chain. If not set, the chain won't have the Deposit Link modal. */
  formatTransferUrl?(address: string, amount?: bigint, text?: string, jettonAddress?: string): string;

  /**
   * Declarative derivation spec used by the Enclave to derive a public wallet for this chain
   * from a stored BIP39 secret. Bumping `version` marks all stored wallets as in need of
   * re-derivation and triggers the chain-upgrade executor on next authorized entry.
   * Only chains that use the shared chain-upgrade pipeline set this field.
   */
  derivation?: {
    spec: ApiDerivationSpec;
    version: number;
  };
}

// The order in which a pasted address is matched against chains. This is not the display order,
// see `CHAIN_DISPLAY_ORDER` below.
//
// The address goes to the first chain that accepts it. If the selected chain has the same `addressFormat`,
// the selected chain stays instead. A chain with a stricter address regex must come first. For example,
// a Bitcoin address can also match the Solana regex, so `bitcoin` comes before `solana`. All EVM chains share
// one regex, so `ethereum`, the first of them, is the default match.
export const CHAIN_ORDER: ApiChain[] = [
  'ton',
  'tron',
  'zcash',
  'bitcoin',
  'litecoin',
  'dogecoin',
  'bitcoincash',
  'solana',
  'ethereum',
  'base',
  'bnb',
  'polygon',
  'arbitrum',
  'optimism',
  'monad',
  'avalanche',
  'hyperliquid',
  'arc',
  'robinhood',
];

// Display order for chains everywhere in the UI. Independent of `CHAIN_ORDER`,
// which is constrained by address-matching correctness.
// Must contain the same chains as `CHAIN_ORDER`.
export const CHAIN_DISPLAY_ORDER: ApiChain[] = [
  'bitcoin',
  'ethereum',
  'solana',
  'hyperliquid',
  'ton',
  'tron',
  'bnb',
  'base',
  'arc',
  'robinhood',
  'monad',
  'arbitrum',
  'polygon',
  'avalanche',
  'optimism',
  'zcash',
  'dogecoin',
  'litecoin',
  'bitcoincash',
];

const CHAIN_CONFIG: Record<ApiChain, ChainConfig> = {
  ton: {
    title: 'TON',
    isDnsSupported: true,
    canBuyWithCardInRussia: true,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: true,
    isReserveKeySupported: true,
    isTransferPayloadSupported: true,
    isEncryptedCommentSupported: true,
    canTransferFullNativeBalance: true,
    isLedgerSupported: true,
    isSubwalletsSupported: true,
    defaultDerivationPath: TON_BIP39_PATH,
    isNftSupported: true,
    canSubmitMultipleNftTransactions: true,
    addressRegex: /^([-\w_]{48}|0:[\da-h]{64})$/i,
    addressPrefixRegex: /^([-\w_]{1,48}|0:[\da-h]{0,64})$/i,
    nativeToken: TONCOIN,
    foreignStakingTokenAddresses: [TONSTAKERS_JETTON],
    displayColor: '#2C92F0',
    doesBackendSocketSupport: true,
    canImportTokens: true,
    shouldShowScamWarningIfNotEnoughGas: false,
    doesSupportPushNotifications: true,
    feeCheckAddress: 'UQBE5NzPPnfb6KAy7Rba2yQiuUnihrfcFw96T-p5JtZjAl_c',
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: TON_USDT_MAINNET.tokenId,
      testnet: TON_USDT_TESTNET.tokenId,
    },
    defaultEnabledTokenIds: {
      mainnet: [TONCOIN.tokenId],
      testnet: [TONCOIN.tokenId],
    },
    crosschainSwapTokenIds: [TONCOIN.tokenId, TON_USDT_MAINNET.tokenId],
    tokenInfo: [
      TONCOIN,
      TON_USDT_MAINNET,
      TON_USDT_TESTNET,
      MYCOIN_MAINNET,
      MYCOIN_TESTNET,
      TON_USDE,
      TON_TSUSDE,
    ],
    explorers: [
      {
        id: 'tonscan',
        name: 'Tonscan',
        baseUrl: {
          mainnet: 'https://tonscan.org/',
          testnet: 'https://testnet.tonscan.org/',
        },
        address: '{base}address/{address}',
        token: '{base}jetton/{address}',
        transaction: '{base}tx/{hash}',
        nft: '{base}nft/{address}',
        nftCollection: '{base}collection/{address}',
        doConvertHashFromBase64: true,
        isMessageHashSupported: true,
      },
      {
        id: 'tonviewer',
        name: 'Tonviewer',
        baseUrl: {
          mainnet: 'https://tonviewer.com/',
          testnet: 'https://testnet.tonviewer.com/',
        },
        address: '{base}{address}?address',
        token: '{base}{address}?jetton',
        transaction: '{base}transaction/{hash}',
        nft: '{base}{address}?nft',
        nftCollection: '{base}{address}?collection',
        doConvertHashFromBase64: true,
        isMessageHashSupported: true,
      },
      {
        id: 'actonscan',
        name: 'Actonscan',
        // Without `network`, the site opens the network the user viewed there last
        baseUrl: {
          mainnet: {
            url: 'https://actonscan.com/',
            param: '?network=mainnet',
          },
          testnet: {
            url: 'https://actonscan.com/',
            param: '?network=testnet',
          },
        },
        address: '{base}address/{address}',
        token: '{base}address/{address}',
        transaction: '{base}tx/{hash}',
        nft: '{base}address/{address}',
        nftCollection: '{base}address/{address}',
        doConvertHashFromBase64: true,
      },
    ],
    marketplaces: [{
      id: 'getgems',
      name: 'Getgems',
      baseUrl: {
        mainnet: 'https://getgems.io/',
        testnet: 'https://testnet.getgems.io/',
      },
      nft: '{base}nft/{address}',
      nftCollection: '{base}collection/{address}',
    }],
    nftBatchLimit: 500,
    nftBatchPauseMs: 1000,
    isNetWorthSupported: true,
    formatTransferUrl: formatTonTransferUrl,
  },
  tron: {
    title: 'TRON',
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: TRON_BIP39_PATH,
    isNftSupported: false,
    addressRegex: /^T[1-9A-HJ-NP-Za-km-z]{33}$/,
    addressPrefixRegex: /^T[1-9A-HJ-NP-Za-km-z]{0,33}$/,
    nativeToken: TRX,
    displayColor: '#E65850',
    doesBackendSocketSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: true,
    doesSupportPushNotifications: false,
    feeCheckAddress: 'TW2LXSebZ7Br1zHaiA2W1zRojDkDwjGmpw',
    hasHighTransferFees: true,
    usdtTokenId: {
      mainnet: TRC20_USDT_MAINNET.tokenId,
      testnet: TRC20_USDT_TESTNET.tokenId,
    },
    defaultEnabledTokenIds: {
      mainnet: [TRX.tokenId],
      testnet: [TRX.tokenId],
    },
    crosschainSwapTokenIds: [TRX.tokenId, TRC20_USDT_MAINNET.tokenId],
    tokenInfo: [
      TRX,
      TRC20_USDT_MAINNET,
      TRC20_USDT_TESTNET,
    ],
    explorers: [
      {
        id: 'tronscan',
        name: 'Tronscan',
        baseUrl: {
          mainnet: 'https://tronscan.org/#/',
          testnet: 'https://shasta.tronscan.org/#/',
        },
        address: '{base}address/{address}',
        token: '{base}token20/{address}',
        transaction: '{base}transaction/{hash}',
        doConvertHashFromBase64: false,
      },
    ],
    marketplaces: [],
    isNetWorthSupported: false,
  },
  solana: {
    title: 'Solana',
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: false,
    isTransferPayloadSupported: true,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: SOLANA_DERIVATION_PATHS.phantom,
    isNftSupported: true,
    // A 32-byte Base58 address shorter than 43 characters starts with `1`
    addressRegex: /^(?:[1-9A-HJ-NP-Za-km-z]{43,44}|1[1-9A-HJ-NP-Za-km-z]{31,41})$/,
    addressPrefixRegex: /^[1-9A-HJ-NP-Za-km-z]{0,44}$/,
    nativeToken: SOLANA,
    displayColor: '#864BFF',
    doesBackendSocketSupport: false,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: '35YT7tt9edJbroEKaC3T3XY4cLNWKtVzmyTEfW8LHPEA',
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: SOLANA_USDT_MAINNET.tokenId,
      testnet: undefined,
    },
    usdcTokenId: {
      mainnet: SOLANA_USDC_MAINNET.tokenId,
      testnet: undefined,
    },
    additionalTradeStablecoinIds: [
      'solana:USDSwr9ApdHk5bvJKMjzff41FfuX8bSxdKcR81vTwcA', // USDS
    ],
    defaultEnabledTokenIds: {
      mainnet: [SOLANA.tokenId],
      testnet: [SOLANA.tokenId],
    },
    crosschainSwapTokenIds: [SOLANA.tokenId, SOLANA_USDT_MAINNET.tokenId],
    tokenInfo: [
      SOLANA,
      SOLANA_USDT_MAINNET,
      SOLANA_USDC_MAINNET,
    ],
    explorers: [{
      id: 'solscan',
      name: 'Solscan',
      baseUrl: {
        mainnet: 'https://solscan.io/',
        testnet: {
          url: 'https://solscan.io/',
          param: '?cluster=devnet',
        },
      },
      address: '{base}account/{address}',
      token: '{base}token/{address}',
      transaction: '{base}tx/{hash}',
      nft: '{base}token/{address}',
      // Сollections on solana are grouping by master token address
      nftCollection: '{base}token/{address}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'magicEden',
      name: 'Magic Eden',
      baseUrl: {
        mainnet: 'https://magiceden.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item-details/{address}',
    }],
    nftBatchLimit: 500,
    nftBatchPauseMs: 1000,
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    derivation: {
      spec: SOLANA_DERIVATION_SPEC,
      version: SOLANA_DERIVATION_VERSION,
    },
  },
  ethereum: {
    zerionNativeAssetId: 'eth',
    title: 'Ethereum',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: true,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: ETH,
    displayColor: '#627EEA',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: ETH_USDT_MAINNET.tokenId,
      testnet: ETH_USDT_MAINNET.tokenId,
    },
    usdcTokenId: {
      mainnet: ETH_USDC_MAINNET.tokenId,
      testnet: undefined,
    },
    additionalTradeStablecoinIds: [
      'ethereum:0xdC035D45d973E3EC169d2276DDab16f1e407384F', // USDS
    ],
    defaultEnabledTokenIds: {
      mainnet: [ETH.tokenId],
      testnet: [ETH.tokenId],
    },
    crosschainSwapTokenIds: [ETH.tokenId, ETH_USDT_MAINNET.tokenId],
    tokenInfo: [
      ETH,
      ETH_USDT_MAINNET,
      ETH_USDC_MAINNET,
    ],
    explorers: [{
      id: 'etherscan',
      name: 'Etherscan',
      baseUrl: {
        mainnet: 'https://etherscan.io/',
        testnet: 'https://sepolia.etherscan.io/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: true,
  },
  base: {
    zerionNativeAssetId: 'base',
    title: 'Base',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: true,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: BASE,
    displayColor: '#0052FF',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: BASE_USDT_MAINNET.tokenId,
      testnet: BASE_USDT_MAINNET.tokenId,
    },
    usdcTokenId: {
      mainnet: BASE_USDC_MAINNET.tokenId,
      testnet: undefined,
    },
    additionalTradeStablecoinIds: [
      'base:0x820C137fa70C8691f0e44Dc420a5e53c168921Dc', // USDS
    ],
    defaultEnabledTokenIds: {
      mainnet: [BASE.tokenId],
      testnet: [BASE.tokenId],
    },
    crosschainSwapTokenIds: [BASE.tokenId],
    tokenInfo: [BASE, BASE_USDT_MAINNET, BASE_USDC_MAINNET],
    explorers: [{
      id: 'basescan',
      name: 'BaseScan',
      baseUrl: {
        mainnet: 'https://basescan.org/',
        testnet: 'https://sepolia.basescan.org/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: true,
  },
  bnb: {
    zerionNativeAssetId: 'bnb',
    title: 'BNB',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: true,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: BNB,
    displayColor: '#F39D08',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: BSC_USDT_MAINNET.tokenId,
      testnet: BSC_USDT_MAINNET.tokenId,
    },
    defaultEnabledTokenIds: {
      mainnet: [BNB.tokenId],
      testnet: [BNB.tokenId],
    },
    crosschainSwapTokenIds: [BNB.tokenId],
    tokenInfo: [BNB, BSC_USDT_MAINNET],
    explorers: [{
      id: 'bsctrace',
      name: 'BSCTrace',
      baseUrl: {
        mainnet: 'https://bscscan.com/',
        testnet: 'https://testnet.bscscan.com/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: true,
  },
  polygon: {
    zerionNativeAssetId: 'pol',
    title: 'Polygon',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: false,
    canSwapByBuyAmount: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: POLYGON,
    displayColor: '#8247E5',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: '',
      testnet: '',
    },
    additionalTradeStablecoinIds: [
      'polygon:0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359', // USDC
    ],
    defaultEnabledTokenIds: {
      mainnet: [POLYGON.tokenId],
      testnet: [POLYGON.tokenId],
    },
    crosschainSwapTokenIds: [POLYGON.tokenId],
    tokenInfo: [POLYGON],
    explorers: [{
      id: 'polygonscan',
      name: 'Polygonscan',
      baseUrl: {
        mainnet: 'https://polygonscan.com/',
        testnet: 'https://testnet.polygonscan.com/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: true,
  },
  arbitrum: {
    zerionNativeAssetId: 'arb',
    title: 'Arbitrum',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: true,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: ARBITRUM,
    displayColor: '#28A0F0',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: '',
      testnet: '',
    },
    usdcTokenId: {
      mainnet: ARBITRUM_USDC_MAINNET.tokenId,
      testnet: undefined,
    },
    additionalTradeStablecoinIds: [
      'arbitrum:0x6491c05A82219b8D1479057361ff1654749b876b', // USDS
    ],
    defaultEnabledTokenIds: {
      mainnet: [ARBITRUM.tokenId],
      testnet: [ARBITRUM.tokenId],
    },
    crosschainSwapTokenIds: [ARBITRUM.tokenId],
    tokenInfo: [ARBITRUM, ARBITRUM_USDC_MAINNET],
    explorers: [{
      id: 'arbiscan',
      name: 'Arbiscan',
      baseUrl: {
        mainnet: 'https://arbiscan.io/',
        testnet: 'https://sepolia.arbiscan.io/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: true,
  },
  optimism: {
    zerionNativeAssetId: 'op',
    title: 'Optimism',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: false,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: true,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: OPTIMISM,
    displayColor: '#FF4F4F',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: '',
      testnet: '',
    },
    additionalTradeStablecoinIds: [
      'optimism:0x4F13a96EC5C4Cf34e442b46Bbd98a0791F20edC3', // USDS
      'optimism:0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85', // USDC
    ],
    defaultEnabledTokenIds: {
      mainnet: [OPTIMISM.tokenId],
      testnet: [OPTIMISM.tokenId],
    },
    crosschainSwapTokenIds: [OPTIMISM.tokenId],
    tokenInfo: [OPTIMISM],
    explorers: [{
      id: 'optimismscan',
      name: 'Optimism Etherscan',
      baseUrl: {
        mainnet: 'https://optimistic.etherscan.io/',
        testnet: 'https://sepolia-optimism.etherscan.io/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '',
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: true,
  },
  monad: {
    zerionNativeAssetId: 'mon',
    title: 'Monad',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: false,
    isOffRampSupported: false,
    isOnchainSwapSupported: false,
    canSwapByBuyAmount: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: MONAD,
    displayColor: '#5F51AA',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: '',
      testnet: '',
    },
    additionalTradeStablecoinIds: [
      'monad:0x754704Bc059F8C67012fEd69BC8A327a5aafb603', // USDC
    ],
    defaultEnabledTokenIds: {
      mainnet: [MONAD.tokenId],
      testnet: [MONAD.tokenId],
    },
    crosschainSwapTokenIds: [MONAD.tokenId],
    tokenInfo: [MONAD],
    explorers: [{
      id: 'monadscan',
      name: 'Monadscan',
      baseUrl: {
        mainnet: 'https://monadscan.com/',
        testnet: 'https://testnet.monadscan.com/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: false,
  },
  avalanche: {
    zerionNativeAssetId: 'ava',
    title: 'Avalanche',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: false,
    canSwapByBuyAmount: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: AVALANCHE,
    displayColor: '#A32F22',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: AVALANCHE_USDT_MAINNET.tokenId,
      testnet: AVALANCHE_USDT_MAINNET.tokenId,
    },
    additionalTradeStablecoinIds: [
      'avalanche:0x86Ff09db814ac346a7C6FE2Cd648F27706D1D470', // USDS
      'avalanche:0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E', // USDC
    ],
    defaultEnabledTokenIds: {
      testnet: [AVALANCHE.tokenId],
      mainnet: [AVALANCHE.tokenId],
    },
    crosschainSwapTokenIds: [AVALANCHE.tokenId],
    tokenInfo: [AVALANCHE, AVALANCHE_USDT_MAINNET],
    explorers: [{
      id: 'snowtrace',
      name: 'Snowtrace',
      baseUrl: {
        mainnet: 'https://snowtrace.io/',
        testnet: 'https://testnet.snowtrace.io/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: false,
  },
  hyperliquid: {
    zerionNativeAssetId: 'hyperliquid',
    title: 'Hyperliquid',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: false,
    isOnchainSwapSupported: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: HYPERLIQUID,
    displayColor: '#00AF98',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: undefined,
      testnet: undefined,
    },
    usdcTokenId: {
      mainnet: HYPERLIQUID_USDC_MAINNET.tokenId,
      testnet: undefined,
    },
    defaultEnabledTokenIds: {
      mainnet: [HYPERLIQUID.tokenId],
      testnet: [HYPERLIQUID.tokenId],
    },
    crosschainSwapTokenIds: [HYPERLIQUID.tokenId, HYPERLIQUID_USDC_MAINNET.tokenId],
    tokenInfo: [HYPERLIQUID, HYPERLIQUID_USDC_MAINNET],
    explorers: [{
      id: 'hyperevmscan',
      name: 'Hyperevmscan',
      baseUrl: {
        mainnet: 'https://hyperevmscan.io/',
        testnet: 'https://hyperevmscan.io/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    perpsExplorer: {
      baseUrl: 'https://app.hyperliquid.xyz/explorer/',
      transaction: '{base}tx/{hash}',
    },
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: false,
  },
  robinhood: {
    zerionNativeAssetId: 'robinhood',
    title: 'Robinhood',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: false,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: true,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: ROBINHOOD,
    displayColor: '#CCFF00',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: undefined,
      testnet: undefined,
    },
    defaultEnabledTokenIds: {
      mainnet: [ROBINHOOD.tokenId],
      testnet: [ROBINHOOD.tokenId],
    },
    crosschainSwapTokenIds: [ROBINHOOD.tokenId],
    tokenInfo: [ROBINHOOD],
    explorers: [{
      id: 'blockscout',
      name: 'Blockscout',
      baseUrl: {
        mainnet: 'https://robinhoodchain.blockscout.com/',
        testnet: 'https://robinhoodchain.blockscout.com/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      nft: '{base}nft/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: false,
  },
  arc: {
    zerionNativeAssetId: 'arc',
    title: 'Arc',
    chainStandard: 'ethereum',
    shouldUsePendingBalances: true,
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: false,
    isOnchainSwapSupported: true,
    canSwapByBuyAmount: true,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: false,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: EVM_DERIVATION_PATHS.default,
    addressRegex: /^0x[a-fA-F0-9]{40}$/,
    addressPrefixRegex: /^0x[a-fA-F0-9]{0,40}$/,
    nativeToken: ARC,
    displayColor: '#708BB8',
    doesBackendSocketSupport: false,
    doesBackendTransportSupport: true,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: EVM_FEE_CHECK_ADDRESS,
    isCexDepositGaslessSupported: true,
    usdtTokenId: {
      mainnet: undefined,
      testnet: undefined,
    },
    additionalTradeStablecoinIds: [
      ARC.tokenId,
      'arc:0x3600000000000000000000000000000000000000', // USDC
    ],
    defaultEnabledTokenIds: {
      mainnet: [ARC.tokenId],
      testnet: [ARC.tokenId],
    },
    crosschainSwapTokenIds: [ARC.tokenId],
    tokenInfo: [ARC],
    explorers: [{
      id: 'arcscan',
      name: 'Arcscan',
      baseUrl: {
        mainnet: 'https://arc-scan.org/',
        testnet: 'https://testnet.arc-scan.org/',
      },
      address: '{base}address/{address}',
      token: '{base}token/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [{
      id: 'openSea',
      name: 'OpenSea',
      baseUrl: {
        mainnet: 'https://opensea.io/',
        testnet: '', // No testnet support
      },
      nft: '{base}item/{chain}/{address}',
    }],
    isNetWorthSupported: false,
    doesSupportPushNotifications: false,
    isNftSupported: false,
  },
  bitcoin: {
    title: 'Bitcoin',
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: true,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: getDefaultUtxoDerivationPath('bitcoin'),
    doesImportAddressFormatsSeparately: true,
    isNftSupported: false,
    addressRegex: /^(?:bc1|tb1)[a-z0-9]{25,62}$|^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/,
    addressPrefixRegex: /^(?:bc1|tb1)[a-z0-9]{0,62}$|^[13][a-km-zA-HJ-NP-Z1-9]{0,34}$/,
    nativeToken: BITCOIN,
    displayColor: '#F7931A',
    doesBackendSocketSupport: false,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq',
    usdtTokenId: {
      mainnet: undefined,
      testnet: undefined,
    },
    doesSupportPushNotifications: false,
    defaultEnabledTokenIds: {
      mainnet: [BITCOIN.tokenId],
      testnet: [BITCOIN.tokenId],
    },
    crosschainSwapTokenIds: [BITCOIN.tokenId],
    tokenInfo: [BITCOIN],
    explorers: [{
      id: 'mempool',
      name: 'Mempool',
      baseUrl: {
        mainnet: 'https://mempool.space/',
        testnet: 'https://mempool.space/testnet/',
      },
      address: '{base}address/{address}',
      token: '{base}address/{address}',
      transaction: '{base}tx/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [],
    isNetWorthSupported: false,
  },
  litecoin: {
    title: 'Litecoin',
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: true,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: getDefaultUtxoDerivationPath('litecoin'),
    doesImportAddressFormatsSeparately: true,
    isNftSupported: false,
    addressRegex: /^(?:ltc1|tltc1)[a-z0-9]{25,62}$|^[LM2lm][a-km-zA-HJ-NP-Z1-9]{26,33}$/,
    addressPrefixRegex: /^(?:ltc1|tltc1)[a-z0-9]{0,62}$|^[LM2lm][a-km-zA-HJ-NP-Z1-9]{0,33}$/,
    nativeToken: LITECOIN,
    displayColor: '#345D9D',
    doesBackendSocketSupport: false,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: 'ltc1qw508d6qejxtdg4y5r3zarvary0c5xw7kgmn4n9',
    usdtTokenId: {
      mainnet: undefined,
      testnet: undefined,
    },
    doesSupportPushNotifications: false,
    defaultEnabledTokenIds: {
      mainnet: [LITECOIN.tokenId],
      testnet: [LITECOIN.tokenId],
    },
    crosschainSwapTokenIds: [LITECOIN.tokenId],
    tokenInfo: [LITECOIN],
    explorers: [{
      id: 'blockchair',
      name: 'Blockchair',
      baseUrl: {
        mainnet: 'https://blockchair.com/litecoin/',
        testnet: 'https://blockchair.com/litecoin/testnet/',
      },
      address: '{base}address/{address}',
      token: '{base}address/{address}',
      transaction: '{base}transaction/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [],
    isNetWorthSupported: false,
  },
  bitcoincash: {
    title: 'Bitcoin Cash',
    addressFormat: 'bitcoin',
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: true,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: getDefaultUtxoDerivationPath('bitcoincash'),
    doesImportAddressFormatsSeparately: true,
    isNftSupported: false,
    addressRegex: /^(?:bitcoincash:|bchtest:)?[qp][a-z0-9]{41}$|^[13][a-km-zA-HJ-NP-Z1-9]{25,34}$/i,
    addressPrefixRegex: /^(?:bitcoincash:|bchtest:)?[qp][a-z0-9]{0,41}$|^[13][a-km-zA-HJ-NP-Z1-9]{0,34}$/i,
    nativeToken: BITCOINCASH,
    displayColor: '#0AC18E',
    doesBackendSocketSupport: false,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: 'qrny4xkwvwvsxertkd2nue70wmc5s98kru7m2q7vk6',
    usdtTokenId: {
      mainnet: undefined,
      testnet: undefined,
    },
    doesSupportPushNotifications: false,
    defaultEnabledTokenIds: {
      mainnet: [BITCOINCASH.tokenId],
      testnet: [BITCOINCASH.tokenId],
    },
    crosschainSwapTokenIds: [BITCOINCASH.tokenId],
    tokenInfo: [BITCOINCASH],
    explorers: [{
      id: 'blockchair',
      name: 'Blockchair',
      baseUrl: {
        mainnet: 'https://blockchair.com/bitcoin-cash/',
        testnet: 'https://blockchair.com/bitcoin-cash/testnet/',
      },
      address: '{base}address/{address}',
      token: '{base}address/{address}',
      transaction: '{base}transaction/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [],
    isNetWorthSupported: false,
  },
  dogecoin: {
    title: 'Dogecoin',
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: true,
    isOffRampSupported: true,
    isOnchainSwapSupported: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: true,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: getDefaultUtxoDerivationPath('dogecoin'),
    doesImportAddressFormatsSeparately: true,
    isNftSupported: false,
    addressRegex: /^D[5-9A-HJ-NP-U][1-9A-HJ-NP-Za-km-z]{32}$/,
    addressPrefixRegex: /^D[5-9A-HJ-NP-U][1-9A-HJ-NP-Za-km-z]{0,32}$/,
    nativeToken: DOGECOIN,
    displayColor: '#C2A633',
    doesBackendSocketSupport: false,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: 'D596YFweJQuHY1BbjazZYmAbt8jJPbKehC',
    usdtTokenId: {
      mainnet: undefined,
      testnet: undefined,
    },
    doesSupportPushNotifications: false,
    defaultEnabledTokenIds: {
      mainnet: [DOGECOIN.tokenId],
      testnet: [DOGECOIN.tokenId],
    },
    crosschainSwapTokenIds: [DOGECOIN.tokenId],
    tokenInfo: [DOGECOIN],
    explorers: [{
      id: 'blockchair',
      name: 'Blockchair',
      baseUrl: {
        mainnet: 'https://blockchair.com/dogecoin/',
        testnet: 'https://blockchair.com/dogecoin/testnet/',
      },
      address: '{base}address/{address}',
      token: '{base}address/{address}',
      transaction: '{base}transaction/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [],
    isNetWorthSupported: false,
  },
  zcash: {
    title: 'Zcash',
    isDnsSupported: false,
    canBuyWithCardInRussia: false,
    isOnRampSupported: false,
    isOffRampSupported: false,
    isOnchainSwapSupported: false,
    isTransferPayloadSupported: false,
    isEncryptedCommentSupported: false,
    canTransferFullNativeBalance: true,
    isLedgerSupported: false,
    isSubwalletsSupported: true,
    defaultDerivationPath: getDefaultUtxoDerivationPath('zcash'),
    doesImportAddressFormatsSeparately: true,
    isNftSupported: false,
    addressRegex: /^t[13][a-km-zA-HJ-NP-Z1-9]{33}$|^tm[a-km-zA-HJ-NP-Z1-9]{33}$|^t2[a-km-zA-HJ-NP-Z1-9]{33}$/,
    addressPrefixRegex: /^t[123m][a-km-zA-HJ-NP-Z1-9]{0,33}$/,
    nativeToken: ZCASH,
    displayColor: '#D89E0D',
    doesBackendSocketSupport: false,
    canImportTokens: false,
    shouldShowScamWarningIfNotEnoughGas: false,
    feeCheckAddress: 't1HxutHFt2Sejz7fs92wFVAbsFM7NDjsBG6',
    usdtTokenId: {
      mainnet: undefined,
      testnet: undefined,
    },
    doesSupportPushNotifications: false,
    defaultEnabledTokenIds: {
      mainnet: [ZCASH.tokenId],
      testnet: [ZCASH.tokenId],
    },
    crosschainSwapTokenIds: [ZCASH.tokenId],
    tokenInfo: [ZCASH],
    explorers: [{
      id: 'blockchair',
      name: 'Blockchair',
      baseUrl: {
        mainnet: 'https://blockchair.com/zcash/',
        testnet: 'https://blockchair.com/zcash/testnet/',
      },
      address: '{base}address/{address}',
      token: '{base}address/{address}',
      transaction: '{base}transaction/{hash}',
      doConvertHashFromBase64: false,
    }],
    marketplaces: [],
    isNetWorthSupported: false,
  },
};

export const VIEW_ACCOUNT_EVM_PARAM = 'evm';

if (DEBUG) {
  const configKeys = new Set(Object.keys(CHAIN_CONFIG));
  const supportedSet = new Set(CHAIN_ORDER);
  const missing = [...configKeys].filter((k) => !supportedSet.has(k as ApiChain));
  if (missing.length) {
    throw new Error(`SUPPORTED_CHAINS is missing chains from CHAIN_CONFIG: ${missing.join(', ')}`);
  }

  const displaySet = new Set(CHAIN_DISPLAY_ORDER);
  const displayMissing = [...supportedSet].filter((k) => !displaySet.has(k));
  if (displayMissing.length || displaySet.size !== supportedSet.size) {
    throw new Error(`CHAIN_DISPLAY_ORDER must contain the same chains as CHAIN_ORDER: ${displayMissing.join(', ')}`);
  }
}

export function getChainConfig(chain: ApiChain): ChainConfig {
  // The `ApiChain` parameter type is statically narrow, but persisted storage can hold chain
  // keys from older schemas, so guard here so callers see the chain name instead of an opaque
  // `undefined.<prop>` further down the stack
  const config = CHAIN_CONFIG[chain];
  if (!config) {
    throw new Error(`Unsupported chain "${chain}" — not present in CHAIN_CONFIG`);
  }
  return config;
}

export function findChainConfig(chain: string | undefined): ChainConfig | undefined {
  return chain ? CHAIN_CONFIG[chain as ApiChain] : undefined;
}

export function getAvailableExplorers(chain: ApiChain): ExplorerConfig[] {
  return getChainConfig(chain).explorers;
}

export function getAvailableMarketplaces(chain: ApiChain): MarketplaceConfig[] {
  return getChainConfig(chain).marketplaces;
}

export function getExplorer(chain: ApiChain, explorerId?: string): ExplorerConfig {
  const explorers = getAvailableExplorers(chain);

  if (explorerId) {
    const explorer = explorers.find((e) => e.id === explorerId);
    if (explorer) return explorer;
  }

  return explorers[0];
}

export function getMarketplace(chain: ApiChain, id?: string): MarketplaceConfig {
  const marketplaces = getAvailableMarketplaces(chain);

  if (id) {
    const marketplace = marketplaces.find((e) => e.id === id);
    if (marketplace) return marketplace;
  }

  return marketplaces[0];
}

export function getChainTitle(chain: ApiChain) {
  return getChainConfig(chain).title;
}

export function getIsSupportedChain(chain?: string): chain is ApiChain {
  return chain !== undefined && Object.prototype.hasOwnProperty.call(CHAIN_CONFIG, chain);
}

export function getSupportedChains() {
  return CHAIN_ORDER;
}

/** All supported chains in the UI display order (see `CHAIN_DISPLAY_ORDER`) */
export function getDisplayOrderedChains() {
  return CHAIN_DISPLAY_ORDER;
}

export function getChainsByStandard(chainStandard: ApiChain) {
  return getSupportedChains().filter((chain) => getChainConfig(chain).chainStandard === chainStandard);
}

export function getEvmChains() {
  return getChainsByStandard('ethereum');
}

export function isUtxoChain(chain: ApiChain): chain is UTXOChain {
  return chain in UTXO_COIN_TYPES;
}

/** Returns the chains supported by the given account in the proper order for showing in the UI */
export function getOrderedAccountChains(byChain: Partial<Record<ApiChain, unknown>>) {
  return getDisplayOrderedChains().filter((chain) => chain in byChain);
}

export function getChainsSupportingLedger(): ApiChain[] {
  return getSupportedChains()
    .filter((chain) => CHAIN_CONFIG[chain].isLedgerSupported);
}

export const getReserveKeyChain = /* #__PURE__ */ withCache((): ApiChain => {
  return getSupportedChains().find((chain) => CHAIN_CONFIG[chain].isReserveKeySupported)!;
});

export const getChainsSupportingNft = /* #__PURE__ */ withCache((): ReadonlySet<ApiChain> => {
  return new Set(
    getSupportedChains()
      .filter((chain) => CHAIN_CONFIG[chain].isNftSupported),
  );
});

export const getTrustedUsdtTokenIds = /* #__PURE__ */ withCache((): ReadonlySet<string> => {
  return new Set(
    Object.values(CHAIN_CONFIG).flatMap(({ usdtTokenId }) => {
      return compact([
        usdtTokenId.mainnet,
        usdtTokenId.testnet,
      ]);
    }),
  );
});

/** The USDT and USDC variants of every chain, which the Buy / Sell asset picker groups as stablecoins */
export const getStablecoinTokenIds = /* #__PURE__ */ withCache((): ReadonlySet<string> => {
  return new Set(
    Object.values(CHAIN_CONFIG).flatMap(({ usdtTokenId, usdcTokenId }) => {
      return compact([
        usdtTokenId.mainnet,
        usdtTokenId.testnet,
        usdcTokenId?.mainnet,
        usdcTokenId?.testnet,
      ]);
    }),
  );
});

export const getTradeStablecoinTokenIds = /* #__PURE__ */ withCache((): ReadonlySet<string> => {
  return new Set([
    ...getStablecoinTokenIds(),
    ...Object.values(CHAIN_CONFIG).flatMap(({ additionalTradeStablecoinIds }) => additionalTradeStablecoinIds ?? []),
  ]);
});

export const getDefaultEnabledTokenIds = /* #__PURE__ */ withCache((network: ApiNetwork): ReadonlySet<string> => {
  // The TON-forward Gram brand defaults to TON tokens even though it supports every chain, matching Air
  // (`ApiToken.defaultTokenIds`). It also spares the legacy wallet.ton.org accounts, whose TON-native mnemonic cannot
  // derive foreign addresses, zero-balance rows they can never use: `updateBalances` (`global/reducers/misc.ts`)
  // seeds every default tokenId and empty wallets render them all.
  const chainConfigs = IS_GRAM_WALLET ? [CHAIN_CONFIG.ton] : Object.values(CHAIN_CONFIG);

  return new Set(
    chainConfigs.flatMap((chainConfig) => chainConfig.defaultEnabledTokenIds[network]),
  );
});

/**
 * The chains a wallet that holds nothing shows: there are no balances to sort or filter by, so it offers everything
 * it supports to receive the first funds in. Keyed on the build like `getDefaultEnabledTokenIds` - the Gram brand is
 * TON-forward, so its empty wallets list TON alone.
 */
export const getAllSupportedVisibleChains = /* #__PURE__ */ withCache((): ReadonlySet<ApiChain> => {
  return new Set(IS_GRAM_WALLET ? [TONCOIN.chain] : getSupportedChains());
});

export const getTokenIdsSupportingCexSwap = /* #__PURE__ */ withCache((): ReadonlySet<string> => {
  return new Set(
    Object.values(CHAIN_CONFIG)
      .flatMap((chainConfig) => chainConfig.crosschainSwapTokenIds),
  );
});

/** Returns the tokens from all the chains to fill the token cache until it's loaded from the backend */
export const getTokenInfo = /* #__PURE__ */ withCache((): Readonly<Record<string, ApiTokenWithPrice>> => {
  const commonToken = {
    isFromBackend: true,
    priceUsd: 0,
    percentChange24h: 0,
  };

  const allTokens = Object.values(CHAIN_CONFIG).flatMap((chainConfig) => {
    return chainConfig.tokenInfo.map((token) => ({ ...commonToken, ...token }));
  });

  return buildCollectionByKey(allTokens, 'tokenId');
});
