import type { ApiNetwork } from '../../../types';

import { TRX } from '../../../../config';
import { buildTokenId } from '../../../../util/tokenId';
import { NETWORK_CONFIG } from '../constants';

export function getTokenIds(network: ApiNetwork) {
  const { usdtAddress } = NETWORK_CONFIG[network];
  const usdtTokenId = buildTokenId('tron', usdtAddress);
  return [TRX.tokenId, usdtTokenId];
}
