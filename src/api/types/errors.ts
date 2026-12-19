export enum ApiCommonError {
  Unexpected = 'Unexpected',
  ServerError = 'ServerError',
  DebugError = 'DebugError',
  UnsupportedVersion = 'UnsupportedVersion',
  InvalidPassword = 'InvalidPassword',
  InvalidAddress = 'InvalidAddress',
  DomainNotResolved = 'DomainNotResolved',
}

export enum ApiAuthError {
  InvalidMnemonic = 'InvalidMnemonic',
}

export enum ApiReserveKeyError {
  LookupFailed = 'ReserveKeyLookupFailed',
  Mismatch = 'ReserveKeyMismatch',
  UnsupportedVersion = 'ReserveKeyUnsupportedVersion',
}

export enum ApiTransactionDraftError {
  InvalidAmount = 'InvalidAmount',
  InvalidToAddress = 'InvalidToAddress',
  InsufficientBalance = 'InsufficientBalance',
  InvalidStateInit = 'InvalidStateInit',
  WalletNotInitialized = 'WalletNotInitialized',
  InvalidAddressFormat = 'InvalidAddressFormat',
  InactiveContract = 'InactiveContract',
  MfaNftBatchLimit = 'MfaNftBatchLimit',
}

export enum ApiTransactionError {
  PartialTransactionFailure = 'PartialTransactionFailure',
  IncorrectDeviceTime = 'IncorrectDeviceTime',
  InsufficientBalance = 'InsufficientBalance',
  /** The fee the transaction would pay now is above the caller's `maxFee`; nothing was signed */
  FeeTooHigh = 'FeeTooHigh',
  MintCardQuoteExpired = 'MintCardQuoteExpired',
  UnsuccesfulTransfer = 'UnsuccesfulTransfer',
  WrongAddress = 'WrongAddress',
  WrongNetwork = 'WrongNetwork',
  ConcurrentTransaction = 'ConcurrentTransaction',
  MfaRecoveryNotConfirmed = 'MfaRecoveryNotConfirmed',
  TelegramWalletContractMismatch = 'TelegramWalletContractMismatch',
  TelegramWalletPublicKeyMismatch = 'TelegramWalletPublicKeyMismatch',
  /** The transaction carries a reserve-key record that this wallet did not derive from its own phrase */
  ForeignReserveKeys = 'ForeignReserveKeys',
}

export enum ApiHardwareError {
  /** Used when the chain's Ledger app needs to be updated to support this transaction */
  HardwareOutdated = 'HardwareOutdated',
  BlindSigningNotEnabled = 'BlindSigningNotEnabled',
  RejectedByUser = 'RejectedByUser',
  ProofTooLarge = 'ProofTooLarge',
  ConnectionBroken = 'ConnectionBroken',
  WrongDevice = 'WrongDevice',
}

export enum ApiTokenImportError {
  AddressDoesNotExist = 'AddressDoesNotExist',
  NotATokenAddress = 'NotATokenAddress',
}

export enum ApiSwapError {
  SlippageError = 'SlippageError',
}

export enum EvmSmartAccountError {
  BatchingNotSupported = 'EvmBatchingNotSupported',
  BundlerNotConfigured = 'EvmBundlerNotConfigured',
  ForeignDelegation = 'EvmForeignDelegation',
  GaslessFeeAboveLimit = 'EvmGaslessFeeAboveLimit',
  UserOperationFailed = 'EvmUserOperationFailed',
  UserOperationMismatch = 'EvmUserOperationMismatch',
  /** The operation was sent and its outcome is not known: it may still execute, so it must not be sent again */
  UserOperationPending = 'EvmUserOperationPending',
}

export type ApiAnyDisplayError =
  | ApiCommonError
  | ApiAuthError
  | ApiTransactionDraftError
  | ApiTransactionError
  | ApiHardwareError
  | ApiTokenImportError
  | ApiSwapError
  | EvmSmartAccountError;
