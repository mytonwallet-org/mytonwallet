import { clamp } from '../../../util/math';
import { DESIGN_PIXEL } from './agentFieldMetrics';

export type DictationHoldZone = 'stop' | 'cancel' | 'send';

const MIN_ZONE_TRAVEL = 24 * DESIGN_PIXEL;

/** The circle stops at either button. The finger can reach its zone even if the circle started over that button. */
export default function getDictationTravel(
  fingerTravel: number, crossTravel: number, sendTravel: number, isRtl: boolean, canSend: boolean,
): { travel: number; zone: DictationHoldZone } {
  const travel = clamp(fingerTravel, Math.min(crossTravel, sendTravel, 0), Math.max(crossTravel, sendTravel, 0));
  const towardCross = isRtl ? fingerTravel : -fingerTravel;
  const zone = towardCross >= Math.max(MIN_ZONE_TRAVEL, Math.abs(crossTravel) / 2)
    ? 'cancel'
    : canSend && -towardCross >= Math.max(MIN_ZONE_TRAVEL, Math.abs(sendTravel) / 2) ? 'send' : 'stop';
  return { travel, zone };
}
