import type { LangCode } from '../global/types';
import type { LangFn } from './langProvider';

import {
  DAY, formatDuration, formatRelativeDays, formatRelativeHumanDateTime, HOUR, MINUTE, SECOND,
} from './dateFormat';

describe('formatDuration', () => {
  const lang = ((key: string, value: number) => `${value} ${key}`) as unknown as LangFn;

  it('counts the time that has passed down and the time that is left up, in the largest unit it fills', () => {
    expect(formatDuration(lang, 59 * SECOND, Math.floor)).toBe('59 second');
    expect(formatDuration(lang, HOUR - SECOND, Math.floor)).toBe('59 minute');
    expect(formatDuration(lang, HOUR - SECOND, Math.ceil)).toBe('1 hour');
    expect(formatDuration(lang, DAY + 23 * HOUR, Math.floor)).toBe('1 day');
    expect(formatDuration(lang, MINUTE + SECOND, Math.ceil)).toBe('2 minute');
  });
});

describe('formatRelativeDays', () => {
  function createLangSpy() {
    const calls: Array<{ key: string; value?: number; format?: string }> = [];
    const lang = ((key: string, value?: number, format?: string) => {
      calls.push({ key, value, format });
      return key;
    }) as unknown as LangFn;

    return { lang, calls };
  }

  it('uses the dedicated "today" key for 0 days (never the plural)', () => {
    const { lang, calls } = createLangSpy();

    expect(formatRelativeDays(lang, 0)).toBe('$relative_today');
    expect(calls).toEqual([{ key: '$relative_today', value: undefined, format: undefined }]);
  });

  it('uses the dedicated "tomorrow" key for exactly 1 day (never the plural)', () => {
    const { lang, calls } = createLangSpy();

    expect(formatRelativeDays(lang, 1)).toBe('$relative_tomorrow');
    expect(calls).toEqual([{ key: '$relative_tomorrow', value: undefined, format: undefined }]);
  });

  // Regression: the Slavic `one` plural category covers 21, 31, 61… which must read
  // "in N days", not "tomorrow". Those values must go through the `$in_days` plural.
  it.each([2, 5, 21, 61])('uses the $in_days plural for %i days', (days) => {
    const { lang, calls } = createLangSpy();

    formatRelativeDays(lang, days);
    expect(calls).toEqual([{ key: '$in_days', value: days, format: undefined }]);
  });

  it('forwards the number format flag to the plural', () => {
    const { lang, calls } = createLangSpy();

    formatRelativeDays(lang, 61, 'i');
    expect(calls).toEqual([{ key: '$in_days', value: 61, format: 'i' }]);
  });
});

describe('formatRelativeHumanDateTime', () => {
  const now = 1_800_000_000_000;
  beforeEach(() => jest.spyOn(Date, 'now').mockReturnValue(now));
  afterEach(() => jest.restoreAllMocks());

  it.each<[number, string]>([
    [DAY, 'يوم'], [2 * DAY, 'يومان'],
    [HOUR, 'ساعة'], [2 * HOUR, 'ساعتان'],
    [MINUTE, 'دقيقة'], [2 * MINUTE, 'دقيقتان'],
  ])('formats Arabic singular and dual durations (%ims)', (duration, expected) => {
    expect(formatRelativeHumanDateTime('ar', now + duration)).toBe(expected);
  });

  it.each([
    DAY + 5 * HOUR + 30 * MINUTE,
    5 * DAY + 2 * HOUR + 30 * MINUTE,
    5 * DAY + 5 * HOUR + MINUTE,
    2 * DAY + 7 * HOUR + 40 * MINUTE,
  ])('formats Arabic mixed durations with any unit limit (%ims)', (duration) => {
    for (const maxUnits of [undefined, 1, 2]) {
      expect(formatRelativeHumanDateTime('ar', now + duration, maxUnits)).not.toBe('');
    }
  });

  it.each<[number, number, string]>([
    [DAY + 2 * HOUR + MINUTE, 1, 'يوم'],
    [2 * DAY + HOUR + 2 * MINUTE, 2, 'يومان ساعة'],
  ])('limits Arabic durations to the largest units (%ims, %i units)', (duration, maxUnits, expected) => {
    expect(formatRelativeHumanDateTime('ar', now + duration, maxUnits)).toBe(expected);
  });

  it.each<[LangCode, string]>([
    ['en', '1\u00A0day 2\u00A0hours 1\u00A0minute'],
    ['es', '1\u00A0día 2\u00A0horas 1\u00A0minuto'],
    ['ru', '1\u00A0день 2\u00A0часа 1\u00A0минуту'],
    ['zh-Hans', '1天后 2小时后 1分钟后'],
    ['zh-Hant', '1\u00A0天後 2\u00A0小時後 1\u00A0分鐘後'],
    ['tr', '1\u00A0gün sonra 2\u00A0saat sonra 1\u00A0dakika sonra'],
    ['de', '1\u00A0Tag 2\u00A0Stunden 1\u00A0Minute'],
    ['th', '1\u00A0วัน 2\u00A0ชั่วโมง 1\u00A0นาที'],
    ['uk', '1\u00A0день 2\u00A0години 1\u00A0хвилину'],
    ['pl', '1\u00A0dzień 2\u00A0godziny 1\u00A0minutę'],
    ['fa', '۱\u00A0روز دیگر ۲\u00A0ساعت بعد ۱\u00A0دقیقه بعد'],
    ['it', '1\u00A0giorno 2\u00A0ore 1\u00A0minuto'],
  ])('preserves the existing duration text in %s', (langCode, expected) => {
    expect(formatRelativeHumanDateTime(langCode, now + DAY + 2 * HOUR + MINUTE)).toBe(expected);
  });
});
