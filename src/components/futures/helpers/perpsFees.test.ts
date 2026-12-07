import type { ApiPerpsBalanceWithdrawalQuote } from '../../../api/types';
import type { LangFn } from '../../../util/langProvider';

import { MISSING_VALUE } from '../../../util/formatNumber';
import { formatPerpsUsdc } from './formatPerps';
import { buildPerpsWithdrawalFee } from './perpsFees';

const lang = ((key: string) => key) as LangFn;

describe('buildPerpsWithdrawalFee', () => {
  const withdrawal = { bridgeFee: '0.2', amount: '9.91' } as ApiPerpsBalanceWithdrawalQuote;

  it('sums the bridge fee and the fee of the first withdrawal', () => {
    const { total, lines } = buildPerpsWithdrawalFee(lang, { ...withdrawal, firstTransferFee: '1' });

    expect(total).toBe(formatPerpsUsdc('1.2'));
    expect(lines.map(({ label }) => label)).toEqual(['PerpsBridgeFee', 'PerpsFirstWithdrawalFee']);
  });

  it('charges only the bridge fee once the first withdrawal is paid', () => {
    const { total, lines } = buildPerpsWithdrawalFee(lang, withdrawal);

    expect(total).toBe(formatPerpsUsdc('0.2'));
    expect(lines).toEqual([{ label: 'PerpsBridgeFee', value: formatPerpsUsdc('0.2') }]);
  });

  it('shows a dash for a fee that is not a number', () => {
    expect(buildPerpsWithdrawalFee(lang, { ...withdrawal, bridgeFee: '' }).total).toBe(MISSING_VALUE);
  });
});
