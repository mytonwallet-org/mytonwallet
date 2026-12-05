import { enclave } from '../../../enclave';
import { getIsEnclaveSessionHeld } from '../../helpers/enclave';
import { addActionHandler } from '../../index';

addActionHandler('setEnclaveSession', (global, actions, enclaveSession) => {
  return { ...global, enclaveSession };
});

/**
 * Called by a flow that asked for more than one secret read once it stops needing them, so a budget
 * it overshot by does not stay spendable. Time-based sessions survive it - they are meant to be
 * reused until they run out - which is why a flow may call it without knowing which kind it got.
 *
 * A flow that holds the session keeps it, and gives it back when it drops its last hold. The action
 * runs after the code that dispatched it, so a flow can take the session in between, as the multichain
 * upgrade does when the password form dispatches it right before the operation lets go.
 */
addActionHandler('releaseEnclaveSession', (global, actions, { enclaveToken }) => {
  if (getIsEnclaveSessionHeld(enclaveToken)) return global;

  void enclave.releaseSession(enclaveToken);

  const { token, validUntil } = global.enclaveSession ?? {};
  if (token !== enclaveToken || validUntil !== undefined) return global;

  return { ...global, enclaveSession: undefined };
});
