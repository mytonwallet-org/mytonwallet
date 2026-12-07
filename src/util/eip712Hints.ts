import type {
  Eip712Hint,
  Eip712HintResolver,
  Eip712TypedData,
} from '../api/chains/evm/util/eip712Hints';
import type { ApiChain, ApiToken } from '../api/types';
import type { Account, SavedAddress } from '../global/types';

import { createEip712HintResolver } from '../api/chains/evm/util/eip712Hints';

export type { Eip712Hint, Eip712HintResolver, Eip712TypedData };

export interface Eip712HintContext {
  tokensByTokenId: Record<string, ApiToken>;
  /** The chain the request was accepted for; stands in for the domain's chain when the domain names none */
  operationChain?: ApiChain;
  currentAccountId?: string;
  accounts?: Record<string, Account>;
  savedAddresses?: SavedAddress[];
}

/** The hints of a typed data request, with the addresses the wallet knows named from its accounts and saved ones */
export function createWalletEip712HintResolver(
  typedData: Eip712TypedData,
  context: Eip712HintContext,
): Eip712HintResolver {
  return createEip712HintResolver(typedData, {
    tokensByTokenId: context.tokensByTokenId,
    operationChain: context.operationChain,
    getLocalAddressHints: (chain) => buildLocalAddressHints(chain, context),
  });
}

/** The names the wallet itself holds for addresses on `chain`: the signing account, its other accounts, saved ones */
function buildLocalAddressHints(
  chain: ApiChain,
  { currentAccountId, accounts, savedAddresses }: Eip712HintContext,
) {
  const hints = new Map<string, Eip712Hint>();

  for (const { address, chain: savedChain, name } of savedAddresses ?? []) {
    if (savedChain === chain && name) hints.set(address.toLowerCase(), { kind: 'name', name });
  }

  for (const accountId in accounts) {
    const { title, byChain, isTemporary } = accounts[accountId];
    // A temporary account is opened by a link, which also picks its title: that is not a name the user gave
    if (isTemporary || !title || accountId === currentAccountId) continue;

    const address = byChain[chain]?.address.toLowerCase();
    if (address) hints.set(address, { kind: 'name', name: title });
  }

  const ownAddress = currentAccountId && accounts?.[currentAccountId]?.byChain[chain]?.address.toLowerCase();
  if (ownAddress) hints.set(ownAddress, { kind: 'ownAddress' });

  return hints;
}
