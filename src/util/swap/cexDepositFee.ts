import type { ApiSwapActivity } from '../../api/types';

import { canCexDepositBeGasless } from '../fee/swapFee';

/**
 * The deposit of a CEX swap that a relayer may have paid for. Its fee is then a token transfer only the chain
 * knows, while the backend row keeps the native estimate the order was created with.
 */
export function getRelayableCexDepositHash(swap: Pick<ApiSwapActivity, 'cex' | 'from' | 'hashes' | 'transactionIds'>) {
  if (!swap.cex || !canCexDepositBeGasless(swap.from)) return undefined;

  // The wallet records the transaction it sent; the exchange names its own only later and in its own spelling
  return swap.hashes[0] ?? swap.transactionIds.outgoing?.hash;
}
