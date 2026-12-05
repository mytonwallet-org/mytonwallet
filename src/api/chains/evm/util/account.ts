import type { ApiEVMWallet, EVMChain } from '../../../types';

import { fetchStoredAccount, getAccountChainWallet } from '../../../common/accounts';

export async function fetchEvmWallet(accountId: string, chain: EVMChain): Promise<ApiEVMWallet> {
  const wallet = getAccountChainWallet(await fetchStoredAccount(accountId), chain);

  if (!wallet) {
    throw new Error(`${chain} wallet missing in account ${accountId}`);
  }

  return wallet;
}
