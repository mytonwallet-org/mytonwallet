import type { LangCode } from '../global/types';
import type { LangFn } from './langProvider';

import { toNativeDigits } from './nativeDigits';
import withCache from './withCache';

export const SECOND = 1000;
export const MINUTE = SECOND * 60;
export const HOUR = MINUTE * 60;
export const DAY = HOUR * 24;
export const YEAR = 365 * DAY;

const formatDayToStringWithCache = withCache((
  langCode: LangCode,
  dayStartAt: number,
  noYear?: boolean,
  monthFormat: 'short' | 'long' | 'numeric' | false = 'short',
  noDay?: boolean,
  withTime = false,
) => {
  return new Date(dayStartAt).toLocaleString(
    langCode,
    {
      year: noYear ? undefined : 'numeric',
      month: monthFormat || undefined,
      day: noDay ? undefined : 'numeric',
      hour: withTime ? 'numeric' : undefined,
      minute: withTime ? 'numeric' : undefined,
      hourCycle: 'h23',
    },
  );
});

export function formatRelativeHumanDateTime(
  langCode: LangCode = 'en',
  time: number,
  /**
   * How many units the result may carry, largest first. Across a span of days the smallest of them is noise that
   * changes every minute while the answer does not, so a caller measuring in days asks for two.
   */
  maxUnits?: number,
) {
  const total = time - Date.now();
  const minutes = Math.floor((total / 1000 / 60) % 60);
  const hours = Math.floor((total / (1000 * 3600)) % 24);
  const days = Math.floor(total / 1000 / 3600 / 24);

  const rtf = new Intl.RelativeTimeFormat(langCode, {
    localeMatcher: 'best fit',
    numeric: 'always',
    style: 'long',
  });

  const formatUnit = (value: number, unit: 'day' | 'hour' | 'minute') => {
    const parts = rtf.formatToParts(value, unit);
    const numericIndex = parts.findIndex(({ type }) => type !== 'literal');
    // Singular and dual relative forms can consist only of literal text
    const formatted = numericIndex === -1
      ? new Intl.NumberFormat(langCode, { style: 'unit', unit, unitDisplay: 'long' }).format(value)
      : parts.slice(numericIndex).map(({ value: part }) => part).join('');
    return formatted.replace(' ', '\u00A0');
  };

  const result: string[] = [];

  if (days > 0) {
    result.push(formatUnit(days, 'day'));
  }
  if (hours > 0) {
    result.push(formatUnit(hours, 'hour'));
  }
  if (minutes > 0) {
    result.push(formatUnit(minutes, 'minute'));
  }

  return (maxUnits === undefined ? result : result.slice(0, maxUnits)).join(' ');
}

export function formatHumanDay(lang: LangFn, datetime: string | number) {
  if (isToday(datetime)) {
    return lang('Today');
  }

  if (isYesterday(datetime)) {
    return lang('Yesterday');
  }

  return formatFullDay(lang.code!, datetime);
}

export function formatFullDay(langCode: LangCode, datetime: string | number | Date) {
  const date = new Date(datetime);
  const dayStartAt = getDayStartAt(date);
  const today = getDayStart(new Date());
  const noYear = date.getFullYear() === today.getFullYear();

  return formatDayToStringWithCache(langCode, dayStartAt, noYear, 'long');
}

export function formatShortDay(langCode: LangCode, datetime: string | number | Date, withTime = false, noYear = false) {
  const date = new Date(datetime);
  const dayStartAt = getDayStartAt(date);
  const today = getDayStart(new Date());
  const todayStartAt = getDayStartAt(today);
  const noDate = withTime && dayStartAt === todayStartAt;
  const targetAt = withTime ? getMinuteStart(date).getTime() : dayStartAt;

  noYear ||= date.getFullYear() === today.getFullYear();

  return formatDayToStringWithCache(langCode, targetAt, noYear, !noDate && 'short', noDate, withTime);
}

export function formatShortMonth(langCode: LangCode, datetime: string | number | Date) {
  const date = new Date(datetime);
  const monthStartAt = new Date(date.getFullYear(), date.getMonth()).getTime();

  return formatDayToStringWithCache(langCode, monthStartAt, false, 'short', true);
}

export function formatChartDate(langCode: LangCode, datetime: string | number | Date) {
  const isCurrentYear = new Date(datetime).getFullYear() === new Date().getFullYear();
  return formatShortDay(langCode, datetime, isCurrentYear, isCurrentYear);
}

export function formatDateRange(langCode: LangCode, startTs: number, endTs: number) {
  return `${formatShortDay(langCode, startTs)} – ${formatShortDay(langCode, endTs)}`;
}

/** The day and the time of an activity row, as in "Aug 11 · 14:20" or "Today · 14:20" */
export function formatDayAndTime(lang: LangFn, time: number) {
  const day = isToday(time) ? lang('Today') : formatShortDay(lang.code!, time);

  return `${day} · ${formatTime(time)}`;
}

/** When saved data was read: a time today, or a day and time before */
export function formatSavedTime(lang: LangFn, readAt: number, now: number) {
  return getDayStartAt(readAt) === getDayStartAt(now) ? formatTime(readAt) : formatDayAndTime(lang, readAt);
}

export function formatTime(datetime: string | number) {
  const date = new Date(datetime);

  return toNativeDigits(`${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`);
}

/** A number of days, hours or minutes, as in "3h". The number and the unit stay on one line. */
export function formatTimeUnit(langCode: LangCode, value: number, unit: 'day' | 'hour' | 'minute' | 'second') {
  return new Intl.NumberFormat(langCode, { style: 'unit', unit, unitDisplay: 'narrow' })
    .format(value)
    .replace(' ', '\u00A0');
}

export function getCountDaysToDate(datetime: string | number | Date) {
  const today = new Date();
  const date = datetime instanceof Date ? datetime
    : new Date(datetime);

  return Math.ceil((date.getTime() - today.getTime()) / DAY);
}

/**
 * The duration in the largest unit it fills: seconds, minutes, hours or days. `round` makes a whole count of that
 * unit, such as `Math.floor` for the time that has passed and `Math.ceil` for the time that is left.
 */
export function formatDuration(lang: LangFn, duration: number, round: (value: number) => number) {
  const seconds = round(duration / SECOND);
  if (seconds < MINUTE / SECOND) return lang('second', seconds, undefined, seconds);

  const minutes = round(duration / MINUTE);
  if (minutes < HOUR / MINUTE) return lang('minute', minutes, undefined, minutes);

  const hours = round(duration / HOUR);
  if (hours < DAY / HOUR) return lang('hour', hours, undefined, hours);

  const days = round(duration / DAY);
  return lang('day', days, undefined, days);
}

// `$in_days` is a pure plural ("in N days"). `today`/`tomorrow` are handled separately because
// the CLDR `one` plural category (e.g. ru/uk: 1, 21, 31, 61...) cannot isolate exactly 1 day.
export function formatRelativeDays(lang: LangFn, days: number, format?: 'i') {
  if (days === 0) return lang('$relative_today');
  if (days === 1) return lang('$relative_tomorrow');

  return lang('$in_days', days, format);
}

export function getDayStart(datetime: number | Date) {
  const date = new Date(datetime);
  date.setHours(0, 0, 0, 0);
  return date;
}

export function getDayStartAt(datetime: number | Date) {
  return getDayStart(datetime).getTime();
}

export function getMinuteStart(datetime: number | Date) {
  const date = new Date(datetime);
  date.setSeconds(0, 0);
  return date;
}

export function isToday(datetime: string | number) {
  return getDayStartAt(new Date()) === getDayStartAt(new Date(datetime));
}

function isYesterday(datetime: string | number) {
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);

  return getDayStartAt(yesterday) === getDayStartAt(new Date(datetime));
}
