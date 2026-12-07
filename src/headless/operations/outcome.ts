import type { Draft } from './ledger';
import { ApiCommonError, ApiTransactionDraftError, ApiTransactionError } from '../../api/types';

export type SendOutcome = {
  status: 'submitted' | 'failed' | 'indeterminate';
  /** What the send learned; when and by which process it started stays as recorded */
  execution: Partial<Omit<NonNullable<Draft['execution']>, 'startedAt' | 'pid' | 'hostname' | 'runId'>>;
};

/** Why an approved operation cannot run on the quote it was approved with */
export type RequoteProblem = { status: 'failed' | 'superseded'; reason: string };

/** What a fresh quote changed in what the approval rested on, as a reason to ask for a new approval */
export function toChangedProblem(changes: (string | false | undefined)[]): RequoteProblem | undefined {
  const changed = changes.filter(Boolean);

  return changed.length
    ? { status: 'superseded', reason: `Changed since approval: ${changed.join(', ')}. Prepare it again.` }
    : undefined;
}

/** Errors the SDK returns before anything is signed, so the transfer certainly did not happen */
export const NOT_SENT_ERRORS = new Set<string>([
  ApiCommonError.InvalidPassword,
  ApiCommonError.InvalidAddress,
  ApiCommonError.DomainNotResolved,
  ApiTransactionDraftError.InvalidAmount,
  ApiTransactionDraftError.InvalidToAddress,
  ApiTransactionDraftError.InsufficientBalance,
  ApiTransactionDraftError.InvalidStateInit,
  ApiTransactionDraftError.WalletNotInitialized,
  ApiTransactionDraftError.InvalidAddressFormat,
  ApiTransactionDraftError.InactiveContract,
  ApiTransactionError.WrongAddress,
  ApiTransactionError.WrongNetwork,
  ApiTransactionError.FeeTooHigh,
]);
