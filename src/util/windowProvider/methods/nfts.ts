import { getGlobal } from '../../../global';

import type { ApiChain } from '../../../api/types';

import { getAppliedNftSnapshotVersion } from '../../../global/helpers/nfts';

export function getNftSnapshotVersion(accountId: string, chain: ApiChain) {
  return getAppliedNftSnapshotVersion(chain, getGlobal().byAccountId[accountId]?.nfts);
}
