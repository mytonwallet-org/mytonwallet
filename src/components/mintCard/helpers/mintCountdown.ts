import type { ApiCardInfo } from '../../../api/types';

import { DAY, HOUR, MINUTE, SECOND } from '../../../util/dateFormat';
import { toNativeDigits } from '../../../util/nativeDigits';

/**
 * Returns when the mint starts, or `undefined` if there should be no countdown.
 * Only a card with nothing left to mint gets one - if some cards are left, they are on sale already.
 */
export function getMintStartsAt({ notMinted, startsAt }: ApiCardInfo) {
  if (notMinted !== 0 || !startsAt) return undefined;

  const timestamp = Date.parse(startsAt);

  return Number.isNaN(timestamp) ? undefined : timestamp;
}

/** Whole seconds left to the start, rounded up, so the countdown reaches zero only at the start itself */
export function getMintSecondsLeft(startsAt: number, now: number) {
  return Math.max(0, Math.ceil((startsAt - now) / SECOND));
}

/** Which units the countdown shows, from the largest unit that is not zero: see `formatMintCountdown` */
export const MINT_COUNTDOWN_STAGES = ['years', 'months', 'days', 'time'] as const;

export type MintCountdownStage = typeof MINT_COUNTDOWN_STAGES[number];

export function getMintCountdownStage(startsAt: number, secondsLeft: number): MintCountdownStage {
  const { years, months, days } = getMintCountdownParts(startsAt, secondsLeft);

  return years ? 'years' : months ? 'months' : days ? 'days' : 'time';
}

const UNIT_KEYS = {
  year: '$mint_countdown_years',
  month: '$mint_countdown_months',
  day: '$mint_countdown_days',
  hour: '$mint_countdown_hours',
  minute: '$mint_countdown_minutes',
} as const;

export type MintCountdownUnitKey = typeof UNIT_KEYS[keyof typeof UNIT_KEYS];

/**
 * The time left in its two largest units, so the text keeps its units and its length while it counts down: years and
 * months from a year on ("1y 0mo"), months and days from a month on ("2mo 3d"), days, hours and minutes from a day on
 * ("3d 05h 04m", hours and minutes in two digits), and "23:45:59" under a day. A unit's label comes from the locale and
 * follows its number, with a no-break space in the languages that put one there. Every digit is in the glyphs of the
 * interface language, so Arabic and Persian never mix them with Latin ones.
 */
export function formatMintCountdown(
  translate: (key: MintCountdownUnitKey) => string,
  startsAt: number,
  secondsLeft: number,
) {
  const { years, months, days, hours, minutes, seconds } = getMintCountdownParts(startsAt, secondsLeft);
  const formatUnit = (value: number, unit: keyof typeof UNIT_KEYS, minimumDigits = 1) => (
    `${String(value).padStart(minimumDigits, '0')}${translate(UNIT_KEYS[unit])}`
  );

  switch (getMintCountdownStage(startsAt, secondsLeft)) {
    case 'years':
      return toNativeDigits(`${formatUnit(years, 'year')} ${formatUnit(months, 'month')}`);
    case 'months':
      return toNativeDigits(`${formatUnit(months, 'month')} ${formatUnit(days, 'day')}`);
    case 'days':
      return toNativeDigits(
        `${formatUnit(days, 'day')} ${formatUnit(hours, 'hour', 2)} ${formatUnit(minutes, 'minute', 2)}`,
      );
    default:
      return toNativeDigits([hours, minutes, seconds].map((value) => String(value).padStart(2, '0')).join(':'));
  }
}

/** Each form of the countdown with two digits in every number. The digits are tabular, so this is its widest. */
export function getMintCountdownWidestForms(translate: (key: MintCountdownUnitKey) => string) {
  const formatUnit = (unit: keyof typeof UNIT_KEYS) => `00${translate(UNIT_KEYS[unit])}`;

  return [
    `${formatUnit('year')} ${formatUnit('month')}`,
    `${formatUnit('month')} ${formatUnit('day')}`,
    `${formatUnit('day')} ${formatUnit('hour')} ${formatUnit('minute')}`,
    '00:00:00',
  ].map(toNativeDigits);
}

/**
 * Splits the time left into Gregorian calendar units in UTC, counted from `secondsLeft` before the start. A month
 * lands on the same day of the month, or on the last day of a shorter month.
 */
function getMintCountdownParts(startsAt: number, secondsLeft: number) {
  const fromDate = new Date(startsAt - secondsLeft * SECOND);
  const toDate = new Date(startsAt);
  let totalMonths = 12 * (toDate.getUTCFullYear() - fromDate.getUTCFullYear())
    + toDate.getUTCMonth() - fromDate.getUTCMonth();

  while (addUtcMonths(fromDate, totalMonths) > startsAt) {
    totalMonths -= 1;
  }

  const rest = startsAt - addUtcMonths(fromDate, totalMonths);

  return {
    years: Math.floor(totalMonths / 12),
    months: totalMonths % 12,
    days: Math.floor(rest / DAY),
    hours: Math.floor((rest % DAY) / HOUR),
    minutes: Math.floor((rest % HOUR) / MINUTE),
    seconds: Math.floor((rest % MINUTE) / SECOND),
  };
}

/** Keeps the time of day, and a day the target month lacks, such as the 31st in February, becomes its last day */
function addUtcMonths(date: Date, months: number) {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + months;
  // Day 0 of the month after the target one is the last day of the target month
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const result = new Date(date);

  result.setUTCFullYear(year, month, Math.min(date.getUTCDate(), lastDay));

  return result.getTime();
}
