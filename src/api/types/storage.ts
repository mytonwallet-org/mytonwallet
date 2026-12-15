import type { ApiTonWalletVersion } from '../chains/ton/types';
import type { ApiChain, ApiDerivation, ApiLedgerDriver } from './misc';

type ApiBaseWallet = {
  address: string;
  /** Misses in view wallets. Though, it is presented in TON view wallets that are initialized wallet contracts. */
  publicKey?: string;
  index: number;
  // Omitted in TON-only seed with no derivation logic and in View-accounts
  derivation?: ApiDerivation;
};

export type ApiMfaUser = {
  id: string;
  name: string;
  username?: string;
  avatarUrl?: string;
};

export type ApiMfa = {
  address: string;
  user?: ApiMfaUser;
};

export type ApiMfaRecoveryPhase = 'idle' | 'cooldown' | 'inProgress' | 'readyToFinish' | 'removed' | 'unknown';

export type ApiMfaRecoveryState = {
  phase: ApiMfaRecoveryPhase;
  extensionAddress?: string;
  blockedUntil: number;
  isGasSufficient: boolean;
  isStartedHere?: boolean;
};

export type ApiTonWallet = ApiBaseWallet & {
  /** Missing when the address holds a contract this app cannot name, which is possible for a view wallet */
  version?: ApiTonWalletVersion;
  /** True once the chain reported the account active, and it stays true even if the account stops being active */
  isInitialized?: boolean;
  authToken?: string;
  mfa?: ApiMfa;
  /** Deadline of the recovery started on this installation; identifies that process across restarts */
  mfaRecoveryStartedHereUntil?: number;
};

export type ApiTronWallet = ApiBaseWallet;

export type ApiSolanaWallet = ApiBaseWallet & {
  /**
   * Monotonic schema version for the stored derivation. When the target version
   * in CHAIN_CONFIG.solana.derivation.version is bumped, the chain-upgrade subsystem
   * will re-derive this wallet and write the new version here.
   */
  derivationVersion?: number;
};

export type ApiEVMWallet = ApiBaseWallet;

export type ApiUTXOWallet = ApiBaseWallet;

/** A helper type that converts the chain names to the corresponding wallet types */
export type ApiWalletByChain = {
  ton: ApiTonWallet;
  tron: ApiTronWallet;
  solana: ApiSolanaWallet;
  ethereum: ApiEVMWallet;
  base: ApiEVMWallet;
  bnb: ApiEVMWallet;
  polygon: ApiEVMWallet;
  arbitrum: ApiEVMWallet;
  optimism: ApiEVMWallet;
  monad: ApiEVMWallet;
  avalanche: ApiEVMWallet;
  hyperliquid: ApiEVMWallet;
  robinhood: ApiEVMWallet;
  arc: ApiEVMWallet;
  bitcoin: ApiUTXOWallet;
  litecoin: ApiUTXOWallet;
  bitcoincash: ApiUTXOWallet;
  dogecoin: ApiUTXOWallet;
  zcash: ApiUTXOWallet;
};

type ApiBaseAccount = {
  byChain: {
    [K in ApiChain]?: ApiWalletByChain[K];
  };
};

/** Also accounts based on a private key */
export type ApiBip39Account = ApiBaseAccount & {
  type: 'bip39';
  /** Set once a read of the secret finds a private key, as one imported before migration 21 carries a derivation */
  isPrivateKeyBased?: true;
};

export type ApiTonAccount = ApiBaseAccount & {
  type: 'ton';
};

export type ApiLedgerAccount = ApiBaseAccount & {
  type: 'ledger';
  driver: ApiLedgerDriver;
  deviceId?: string;
  deviceName?: string;
};

export type ApiViewAccount = ApiBaseAccount & {
  type: 'view';
};

export type ApiAccountAny = ApiBip39Account | ApiTonAccount | ApiLedgerAccount | ApiViewAccount;
export type ApiAccountWithMnemonic = ApiBip39Account | ApiTonAccount;
export type ApiAccountWithChain<T extends ApiChain> = ApiAccountAny & { byChain: Record<T, ApiWalletByChain[T]> };

export interface ApiSseOptions {
  clientId: string;
  appClientId: string;
  secretKey: string;
  lastOutputId: number;
}

/** Where the TON Connect SSE stream resumes, and which bridge events past that point the wallet already settled */
export interface ApiSseDeliveryState {
  cursor?: string;
  /** The last event received; `sseLastEventId` past it means an older build received events after this was written */
  lastReceivedId?: string;
  /** Pairs of bridge event id and the time it was settled */
  settled: [string, number][];
}
