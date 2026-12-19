import type { ApiCardInfo } from '../../../api/types';
import type { MintCountdownUnitKey } from './mintCountdown';

import { setNativeDigitsLang } from '../../../util/nativeDigits';
import { formatMintCountdown, getMintCountdownStage, getMintSecondsLeft, getMintStartsAt } from './mintCountdown';

const SOLD_OUT: ApiCardInfo = { all: 100, notMinted: 0, price: 10 };

// The unit labels of en.yaml, ru.yaml and fa.yaml
const UNITS: Record<'en' | 'ru' | 'fa', Record<MintCountdownUnitKey, string>> = {
  en: {
    $mint_countdown_years: 'y',
    $mint_countdown_months: 'mo',
    $mint_countdown_days: 'd',
    $mint_countdown_hours: 'h',
    $mint_countdown_minutes: 'm',
  },
  ru: {
    $mint_countdown_years: '\u00A0г',
    $mint_countdown_months: '\u00A0мес',
    $mint_countdown_days: '\u00A0д',
    $mint_countdown_hours: '\u00A0ч',
    $mint_countdown_minutes: '\u00A0мин',
  },
  fa: {
    $mint_countdown_years: '\u00A0سال',
    $mint_countdown_months: '\u00A0ماه',
    $mint_countdown_days: '\u00A0روز',
    $mint_countdown_hours: '\u00A0ساعت',
    $mint_countdown_minutes: '\u00A0دقیقه',
  },
};

describe('getMintStartsAt', () => {
  it('parses UTC, fractional seconds and timezone offsets', () => {
    expect(getMintStartsAt({ ...SOLD_OUT, startsAt: '2027-01-15T08:00:00Z' })).toBe(Date.UTC(2027, 0, 15, 8));
    expect(getMintStartsAt({ ...SOLD_OUT, startsAt: '2027-01-15T08:00:00.250Z' }))
      .toBe(Date.UTC(2027, 0, 15, 8, 0, 0, 250));
    expect(getMintStartsAt({ ...SOLD_OUT, startsAt: '2027-01-15T11:00:00+03:00' })).toBe(Date.UTC(2027, 0, 15, 8));
  });

  it('shows no countdown while supply is left or the start time is unusable', () => {
    expect(getMintStartsAt({ ...SOLD_OUT, notMinted: 5, startsAt: '2027-01-15T08:00:00Z' })).toBeUndefined();
    expect(getMintStartsAt(SOLD_OUT)).toBeUndefined();
    expect(getMintStartsAt({ ...SOLD_OUT, startsAt: 'soon' })).toBeUndefined();
  });
});

describe('getMintSecondsLeft', () => {
  it('rounds a part of a second up and stops at zero once the start has passed', () => {
    expect(getMintSecondsLeft(Date.parse('2027-01-01T00:01:00Z'), Date.parse('2027-01-01T00:00:00.800Z'))).toBe(60);
    expect(getMintSecondsLeft(Date.parse('2027-01-01T00:00:00Z'), Date.parse('2027-01-01T00:00:05Z'))).toBe(0);
  });
});

describe('formatMintCountdown', () => {
  it.each([
    ['2026-12-17T15:00:00Z', '2028-02-20T18:04:05Z', '1y 2mo'],
    ['2028-02-29T00:00:00Z', '2029-02-28T00:00:00Z', '1y 0mo'],
    ['2026-12-17T00:00:00Z', '2027-12-22T00:00:00Z', '1y 0mo'],
    ['2026-12-17T15:00:00Z', '2027-01-17T15:00:00Z', '1mo 0d'],
    ['2027-01-31T00:00:00Z', '2027-03-01T00:00:00Z', '1mo 1d'],
    ['2027-01-31T00:00:00Z', '2027-02-28T00:00:00Z', '1mo 0d'],
    ['2027-01-31T00:00:00Z', '2027-03-31T00:00:00Z', '2mo 0d'],
    ['2027-01-01T00:00:00Z', '2027-01-04T05:00:00Z', '3d 05h 00m'],
    ['2027-01-01T00:00:00Z', '2027-01-04T05:04:59Z', '3d 05h 04m'],
    ['2027-01-01T00:00:00Z', '2027-01-02T00:00:00Z', '1d 00h 00m'],
    ['2027-01-01T00:00:00Z', '2027-01-01T23:45:59Z', '23:45:59'],
    ['2027-01-01T00:00:00Z', '2027-01-01T01:01:01Z', '01:01:01'],
    ['2027-01-01T00:00:00.800Z', '2027-01-01T00:01:00Z', '00:01:00'],
    ['2027-01-01T00:00:05Z', '2027-01-01T00:00:00Z', '00:00:00'],
  ])('shows the time from %s to %s as "%s"', (now, startsAt, text) => {
    expect(formatAt(now, startsAt)).toBe(text);
  });

  it('puts each unit label after its number, with the space the language puts there', () => {
    const startsAt = Date.parse('2028-03-04T05:04:00Z');
    const fromDaysAt = Date.parse('2028-03-01T00:00:00Z');

    const formatRu = (now: number) => (
      formatMintCountdown((key) => UNITS.ru[key], startsAt, getMintSecondsLeft(startsAt, now))
    );

    expect(formatRu(Date.parse('2027-01-01T00:00:00Z'))).toBe('1\u00A0г 2\u00A0мес');
    expect(formatRu(fromDaysAt)).toBe('3\u00A0д 05\u00A0ч 04\u00A0мин');
  });

  it('writes every digit in Persian glyphs, units and time alike', () => {
    setNativeDigitsLang('fa');
    const startsAt = Date.parse('2027-01-04T05:04:00Z');
    const formatFa = (now: string) => (
      formatMintCountdown((key) => UNITS.fa[key], startsAt, getMintSecondsLeft(startsAt, Date.parse(now)))
    );
    const days = formatFa('2027-01-01T00:00:00Z');
    const time = formatFa('2027-01-03T06:01:59Z');
    setNativeDigitsLang();

    expect(days).toBe('۳\u00A0روز ۰۵\u00A0ساعت ۰۴\u00A0دقیقه');
    expect(time).toBe('۲۳:۰۲:۰۱');
  });
});

describe('getMintCountdownStage', () => {
  it.each([
    ['2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z', 'years'],
    ['2027-01-01T00:00:00Z', '2027-12-31T23:59:59Z', 'months'],
    ['2027-01-01T00:00:00Z', '2027-02-01T00:00:00Z', 'months'],
    ['2027-01-01T00:00:00Z', '2027-01-31T23:59:59Z', 'days'],
    ['2027-01-01T00:00:00Z', '2027-01-02T00:00:00Z', 'days'],
    ['2027-01-01T00:00:00Z', '2027-01-01T23:59:59Z', 'time'],
  ])('counts from %s to %s in %s', (now, startsAt, stage) => {
    const startsAtTime = Date.parse(startsAt);

    expect(getMintCountdownStage(startsAtTime, getMintSecondsLeft(startsAtTime, Date.parse(now)))).toBe(stage);
  });
});

function formatAt(now: string, startsAt: string) {
  const startsAtTime = Date.parse(startsAt);

  return formatMintCountdown((key) => UNITS.en[key], startsAtTime, getMintSecondsLeft(startsAtTime, Date.parse(now)));
}
