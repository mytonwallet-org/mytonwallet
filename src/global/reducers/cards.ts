import type { ApiFetchEstimateDieselResult, ApiMwCardType } from '../../api/types';
import type { ExplainedTransferFee } from '../../util/fee/transferFee';
import type { GlobalState, MintCardPayment } from '../types';
import { MintCardState } from '../types';

import { selectIsHardwareAccount } from '../selectors';
import { resetHardware } from './hardware';

export function updateMintCards(
  global: GlobalState,
  update: Partial<GlobalState['currentMintCard']>,
): GlobalState {
  return {
    ...global,
    currentMintCard: {
      ...global.currentMintCard,
      ...update,
    },
  };
}

/** Opens the confirmation of a card's payment: the password, or the hardware wallet's connection */
export function startMintCardConfirmation(
  global: GlobalState,
  type: ApiMwCardType,
  payment: MintCardPayment,
  gasless?: { diesel: ApiFetchEstimateDieselResult; explainedFee: ExplainedTransferFee },
): GlobalState {
  if (selectIsHardwareAccount(global)) {
    global = resetHardware(global, 'ton');
    global = updateMintCards(global, { state: MintCardState.ConnectHardware });
  } else {
    global = updateMintCards(global, { state: MintCardState.Password });
  }

  return updateMintCards(global, {
    type,
    payment,
    diesel: gasless?.diesel,
    explainedFee: gasless?.explainedFee,
    isLoading: false,
  });
}
