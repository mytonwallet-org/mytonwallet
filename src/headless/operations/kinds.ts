import type { HeadlessRuntime, WalletProfile } from '../runtime/runtime';
import type { Contact } from '../stores/contacts';
import type {
  Draft, OperationFacts, OperationFactsByKind, OperationKindName, OperationRequest, RequestOfKind,
} from './ledger';
import type { RequoteProblem, SendOutcome } from './outcome';
import type { PolicyTerms } from './policy';

import { TRANSFER_KIND } from './transfer';

/** What the code shared by all operations needs of each kind. `F` is the facts the kind keeps. */
export interface OperationKind<
  R extends OperationRequest = OperationRequest,
  F extends OperationFacts = OperationFacts,
> {
  /** What the owner's rules weigh besides the value and the limits */
  getPolicyTerms(request: R, facts: F): PolicyTerms;
  /** The facts that may have changed since the operation was prepared, besides whether it became a duplicate */
  refreshFacts?(request: R, facts: F, contacts: Contact[]): F;
  /**
   * The facts that rest on prices, valued again at the prices the runtime holds now. It reads no network, so it runs
   * inside the locked update that starts a send.
   */
  revalue(runtime: HeadlessRuntime, request: R, facts: F): F;
  /** Quotes it again right before sending; a problem sends it back */
  requote(
    runtime: HeadlessRuntime,
    wallet: WalletProfile,
    draft: Draft<R, F>,
    request: R,
  ): Promise<RequoteProblem | undefined>;
  /** Signs and sends it, once the draft is claimed for sending; it is never retried */
  submit(runtime: HeadlessRuntime, wallet: WalletProfile, request: R): Promise<SendOutcome>;
  /** The lines of its summary that say what it does, ahead of the network, the warnings and the review code */
  renderSummaryLines(request: R, facts: F): string[];
  /** What the agent does next once it was sent */
  describeSubmitted(): string;
  /** The label of the button that approves it in an app's dialog */
  getApproveLabel(): string;
  /** The address whose characters 9 to 12 a person types to approve it, when a person must check it */
  getAddressToCheck?(request: R, facts: F): string | undefined;
}

const OPERATION_KINDS: {
  [K in OperationKindName]: OperationKind<RequestOfKind<K>, OperationFactsByKind[K]>
} = {
  transfer: TRANSFER_KIND,
};

export function getOperationKind(request: OperationRequest): OperationKind {
  return OPERATION_KINDS[request.kind];
}
