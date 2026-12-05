declare const OWNER_PROOF_BRAND: unique symbol;

/** An interactive terminal, or an approval dialog of the agent host that the model cannot answer */
export type OwnerChannel = 'tty' | 'elicitation';

/**
 * Evidence that the wallet owner, not an agent, asked for a change. Functions that widen what an agent may do, or
 * reveal custody material, require one. Only the owner channels create it.
 */
export interface OwnerProof {
  readonly via: OwnerChannel;
  readonly [OWNER_PROOF_BRAND]: true;
}

export function createOwnerProof(via: OwnerChannel) {
  return { via } as OwnerProof;
}
