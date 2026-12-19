import {
  type ApiAnyDisplayError,
  ApiAuthError,
  ApiCommonError,
  ApiHardwareError,
  ApiSwapError,
  ApiTokenImportError,
  ApiTransactionDraftError,
  ApiTransactionError,
  EvmSmartAccountError,
} from '../../api/types';

import { getDoesUsePinPad } from '../../util/biometrics';

const DISPLAY_ERRORS = new Set<string>([
  ...Object.values(ApiCommonError),
  ...Object.values(ApiAuthError),
  ...Object.values(ApiTransactionDraftError),
  ...Object.values(ApiTransactionError),
  ...Object.values(ApiHardwareError),
  ...Object.values(ApiTokenImportError),
  ...Object.values(ApiSwapError),
  ...Object.values(EvmSmartAccountError),
]);

/** The error is one of the API codes that `errorCodeToMessage` explains */
export function isApiDisplayError(error: string): error is ApiAnyDisplayError {
  return DISPLAY_ERRORS.has(error);
}

/**
 * Returns `true` if the error should be shown in the `<PasswordForm />` or `<LedgerConfirmOperation />` screen instead
 * of a dialog.
 *
 * This function implements a lazy solution for a problem — some messages returned by `errorCodeToMessage` need the
 * `%chain%` parameter. These errors relate only to Ledger, and `isInlineError` returns `true` for of them. So, the
 * parameter is provided in `<LedgerConfirmOperation />` in all cases.
 */
export function isInlineError(error: ApiAnyDisplayError | string | undefined) {
  const _error = error as ApiAnyDisplayError;
  return _error === ApiCommonError.InvalidPassword
    || _error === ApiHardwareError.HardwareOutdated
    || _error === ApiHardwareError.BlindSigningNotEnabled
    || _error === ApiHardwareError.RejectedByUser;
}

/** Returns `true` if the transfer form should show the error on its submit button and the address field */
export function isToAddressError(error: ApiAnyDisplayError | undefined) {
  return error === ApiCommonError.InvalidAddress
    || error === ApiCommonError.DomainNotResolved
    || error === ApiTransactionDraftError.InvalidToAddress
    || error === ApiTransactionDraftError.InvalidAddressFormat;
}

export function errorCodeToTitle(error: ApiAnyDisplayError | string | undefined) {
  return error === ApiTransactionError.UnsuccesfulTransfer ? 'Check Your Activity' : undefined;
}

export function errorCodeToMessage(error: ApiAnyDisplayError | string = ApiCommonError.Unexpected): string {
  const _error = error as ApiAnyDisplayError;
  switch (_error) {
    case ApiTransactionDraftError.InvalidAmount:
      return 'Invalid amount';

    case ApiCommonError.InvalidAddress:
    case ApiTransactionDraftError.InvalidToAddress:
      return 'Invalid address';

    case ApiTransactionDraftError.InvalidStateInit:
      return '$state_init_invalid';

    case ApiTransactionError.MintCardQuoteExpired:
      return 'MintCardQuoteExpired';

    case ApiTransactionError.ForeignReserveKeys:
      return '$qday_foreign_keys_error';

    case ApiTransactionError.MfaRecoveryNotConfirmed:
      return '$mfa_recovery_not_confirmed';

    case ApiTransactionDraftError.InsufficientBalance:
    case ApiTransactionError.InsufficientBalance:
      return 'Insufficient balance';

    case ApiCommonError.DomainNotResolved:
      return 'Domain is not connected to a wallet';

    case ApiTransactionDraftError.WalletNotInitialized:
      return 'Encryption is not possible. The recipient is not a wallet or has no outgoing transactions.';

    case ApiTransactionDraftError.InvalidAddressFormat:
      return 'Invalid address format. Only URL Safe Base64 format is allowed.';

    case ApiTransactionError.PartialTransactionFailure:
      return 'Not all transfers were sent successfully';

    case ApiTransactionError.IncorrectDeviceTime:
      return 'The time on your device is incorrect, sync it and try again.';

    // The SDK answers so when it cannot tell whether the transfer reached the network
    case ApiTransactionError.UnsuccesfulTransfer:
      return '$action_status_unknown_description';

    case EvmSmartAccountError.UserOperationFailed:
      return 'Transfer was unsuccessful. Try again later.';

    case ApiTransactionError.ConcurrentTransaction:
      return 'Another transaction was sent from this wallet simultaneously. Please try again.';

    case ApiTransactionError.TelegramWalletContractMismatch:
      return 'Telegram Wallet contract was not found at this address.';

    case ApiTransactionError.TelegramWalletPublicKeyMismatch:
      return 'Telegram Wallet public key does not match this seed. The wallet may have rotated its key.';

    case ApiTransactionDraftError.InactiveContract:
      return '$transfer_inactive_contract_error';

    case ApiTransactionDraftError.MfaNftBatchLimit:
      return 'MFA NFT transfers support up to 4 NFTs at a time.';

    case ApiHardwareError.HardwareOutdated:
      return '$ledger_outdated';

    case ApiHardwareError.BlindSigningNotEnabled:
      return '$hardware_blind_sign_not_enabled';

    case ApiHardwareError.RejectedByUser:
      return 'Canceled by the user';

    case ApiHardwareError.ProofTooLarge:
      return 'The proof for signing provided by the Dapp is too large';

    case ApiHardwareError.ConnectionBroken:
      return '$ledger_connection_broken';

    case ApiHardwareError.WrongDevice:
      return '$ledger_wrong_device';

    case ApiCommonError.ServerError:
      return window.navigator.onLine
        ? 'An error on the server side. Please try again.'
        : 'No internet connection. Please check your connection and try again.';

    case ApiCommonError.DebugError:
    case EvmSmartAccountError.BundlerNotConfigured:
      return 'Unexpected error. Please let the support know.';

    case ApiCommonError.Unexpected:
      return 'Unexpected';

    case ApiCommonError.InvalidPassword:
      return getDoesUsePinPad() ? 'Wrong passcode, please try again' : 'Wrong password, please try again.';

    case ApiTokenImportError.AddressDoesNotExist:
      return 'Address doesn\'t exist';

    case ApiTokenImportError.NotATokenAddress:
      return 'The address is not a token minter address';

    case ApiSwapError.SlippageError:
      return '$swap_slippage_violation';

    default:
      return error;
  }
}
