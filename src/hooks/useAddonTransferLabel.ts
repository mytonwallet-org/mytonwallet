import { useMemo } from '../lib/teact/teact';

import type { ApiTokenWithPrice, ApiTransaction } from '../api/types';
import type { Account } from '../global/types';

import { getUiAddon } from '../addons';

/** Whether a wallet transfer moved money to or from the addon, which its title and icon then say */
export default function useAddonTransferLabel(
  transaction: ApiTransaction | undefined,
  addonTransferData: unknown,
  tokensByTokenId: Record<string, ApiTokenWithPrice> | undefined,
  accounts: Record<string, Account> | undefined,
) {
  const token = transaction ? tokensByTokenId?.[transaction.tokenId] : undefined;

  return useMemo(() => {
    const activity = getUiAddon()?.activity;
    if (!transaction || addonTransferData === undefined || !activity) return undefined;

    return activity.getTransferLabel(transaction, addonTransferData, { token, accounts });
  }, [transaction, addonTransferData, token, accounts]);
}
