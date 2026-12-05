import { REM } from '../../../util/windowEnvironment';

/**
 * A pixel of the field's design and of Telegram's voice recording, which the dictation is measured in. It follows the
 * root font size, taken as 16 where it is not computed.
 */
export const DESIGN_PIXEL = (REM || 16) / 16;
/** The field's round buttons and their inset from its ends, as `$buttonSize` and `$buttonInset` in `_agentField.scss` */
export const FIELD_BUTTON_SIZE = 36 * DESIGN_PIXEL;
export const FIELD_BUTTON_INSET = 4 * DESIGN_PIXEL;
/** From the field's end to the far side of its end button, and how far a button steps aside, as `$buttonStep` */
export const FIELD_BUTTON_STEP = FIELD_BUTTON_SIZE + FIELD_BUTTON_INSET;
/** The circle the user records with, as `$dictationCircleSize` */
export const DICTATION_CIRCLE_SIZE = 54 * DESIGN_PIXEL;
