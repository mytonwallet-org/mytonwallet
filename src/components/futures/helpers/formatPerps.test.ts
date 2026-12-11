import type { ApiPerpsFill, ApiPerpsMarketAsset, ApiPerpsOperation, ApiPerpsQuote } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import { WHOLE_PART_DELIMITER } from '../../../config';
import { MISSING_VALUE } from '../../../util/formatNumber';
import {
  formatPerpsFeedbackMoney,
  formatPerpsFeeRounded,
  formatPerpsFillSlippage,
  formatPerpsFundingPercent,
  formatPerpsMoney,
  formatPerpsMoneyRounded,
  formatPerpsNetworkFee,
  formatPerpsQuantity,
  formatPerpsRoundedNumber,
  formatPerpsSignedMoney,
  formatPerpsSignedMoneyRounded,
  formatPerpsSlippage,
  formatPerpsUsdcRounded,
  getFillActivityTitle,
  getOperationActivityTitle,
  getPerpsErrorText,
  getPerpsValueTone,
  getUncertainOperationTitle,
} from './formatPerps';

const lang = ((key: string, vars?: Record<string, string>) => (
  vars ? `${key} ${Object.values(vars).join(' ')}` : key
)) as LangFn;

const USD: PerpsCurrency = { code: 'USD', rate: '1' };
const RUB: PerpsCurrency = { code: 'RUB', rate: '80' };
const GRAM: PerpsCurrency = { code: 'TON', rate: '0.3136' };
const BTC: PerpsCurrency = { code: 'BTC', rate: '0.00001' };

function buildQuote(quote: Partial<ApiPerpsQuote>) {
  return { paymentAmount: '20', ...quote } as ApiPerpsQuote;
}

describe('formatPerpsNetworkFee', () => {
  it('shows the gas of a deposit in dollars, or in ETH while its price is unknown', () => {
    const quote = buildQuote({ estimatedNetworkFeeUsd: '0.25', estimatedNetworkFeeEth: '0.0001' });

    expect(formatPerpsNetworkFee(quote, USD)).toContain('0.25');
    expect(formatPerpsNetworkFee(buildQuote({ estimatedNetworkFeeEth: '0.0001' }), USD)).toContain('ETH');
  });

  it('shows the gas in USDC when the wallet lacks ETH for it', () => {
    expect(formatPerpsNetworkFee(buildQuote({ estimatedNetworkFeeUsdc: '0.024' }), USD)).toBe('0.024 USDC');
  });

  it('shows a dash for a deposit the SDK could not estimate', () => {
    expect(formatPerpsNetworkFee(buildQuote({}), USD)).toBe(MISSING_VALUE);
  });

  it.each([
    ['an order paid from the Hyperliquid balance', { funding: 'balance' as const }],
    ['a reduce, which returns the margin', { receiveStatus: 'pending' as const }],
    ['a change without a deposit', { paymentAmount: '0' }],
  ])('leaves out %s', (_, quote) => {
    expect(formatPerpsNetworkFee(buildQuote(quote), USD)).toBeUndefined();
  });
});

describe('prices', () => {
  it('shows a price below a cent as it is, unlike a fee', () => {
    expect(formatPerpsMoney('0.004', USD)).toBe('$0.004');
    expect(formatPerpsFeeRounded('0.004', USD)).toBe('<$0.01');
  });
});

describe('base currency', () => {
  it('converts dollars at the rate of the currency', () => {
    expect(formatPerpsMoney('52.05', RUB)).toBe(`₽4${WHOLE_PART_DELIMITER}164`);
    expect(formatPerpsSignedMoney('-1.5', RUB)).toBe('\u2212\u202F₽120');
  });

  it('shows a fee below the smallest unit of the currency as less than it', () => {
    expect(formatPerpsFeeRounded('0.0001', RUB)).toBe('<₽0.01');
    expect(formatPerpsFeeRounded('0.25', RUB)).toBe('₽20');
  });

  it('puts a currency code after the amount', () => {
    expect(formatPerpsMoney('100', { code: 'BTC', rate: '0.00001' })).toBe('0.001 BTC');
  });
});

describe('rounded amounts of a review', () => {
  it('rounds an amount of at least one unit to whole units, half up, in the base currency', () => {
    expect(formatPerpsMoneyRounded('11.5', USD)).toBe('$12');
    expect(formatPerpsMoneyRounded('11.49', USD)).toBe('$11');
    expect(formatPerpsMoneyRounded('11.69', RUB)).toBe('₽935');
    expect(formatPerpsMoneyRounded('11.69', GRAM)).toBe('4 GRAM');
    expect(formatPerpsUsdcRounded('11.69')).toBe('12 USDC');
  });

  it('keeps the digits of an amount below one unit', () => {
    expect(formatPerpsMoneyRounded('0.22', USD)).toBe('$0.22');
    expect(formatPerpsUsdcRounded('0.021')).toBe('0.021 USDC');
  });

  it('rounds bitcoins half up to four decimals and keeps the digits of a smaller amount', () => {
    expect(formatPerpsMoneyRounded('308.9', BTC)).toBe('0.0031 BTC');
    expect(formatPerpsMoneyRounded('35', BTC)).toBe('0.0004 BTC');
    expect(formatPerpsMoneyRounded('34.99', BTC)).toBe('0.0003 BTC');
    expect(formatPerpsMoneyRounded('1230', BTC)).toBe('0.0123 BTC');
    expect(formatPerpsMoneyRounded('123456', BTC)).toBe('1.2346 BTC');
    expect(formatPerpsMoneyRounded('5', BTC)).toBe('0.00005 BTC');
  });

  it('rounds a profit or a loss and keeps its sign', () => {
    expect(formatPerpsSignedMoneyRounded('-165.69', USD)).toBe('\u2212\u202F$166');
    expect(formatPerpsSignedMoneyRounded('0.38', USD)).toBe('+\u202F$0.38');
    expect(formatPerpsSignedMoneyRounded('0', USD)).toBe('$0');
  });

  it('rounds an amount in the base currency for a large figure', () => {
    expect(formatPerpsRoundedNumber('1234.5', USD)).toBe(`1${WHOLE_PART_DELIMITER}235`);
    expect(formatPerpsRoundedNumber('0.0123', BTC)).toBe('0.0123');
    expect(formatPerpsRoundedNumber('0.42', USD)).toBe('0.42');
  });

  it('formats a fractional fee below one unit and rounds a larger fee to whole units', () => {
    expect(formatPerpsFeeRounded('0.22', USD)).toBe('$0.22');
    expect(formatPerpsFeeRounded('1.5', USD)).toBe('$2');
  });
});

describe('formatPerpsFeedbackMoney', () => {
  it('keeps both cents in operation feedback without changing whole units or smaller amounts', () => {
    expect(formatPerpsFeedbackMoney('0.5', USD)).toBe('$0.50');
    expect(formatPerpsFeedbackMoney('0.5', USD, true)).toBe('+\u202F$0.50');
    expect(formatPerpsFeedbackMoney('-0.5', USD, true)).toBe('\u2212\u202F$0.50');
    expect(formatPerpsFeedbackMoney('0.005', USD, true)).toBe('+\u202F$0.005');
    expect(formatPerpsFeedbackMoney('1.5', USD, true)).toBe('+\u202F$2');
    expect(formatPerpsFeedbackMoney('50000', BTC, true)).toBe('+\u202F0.5 BTC');
  });
});

describe('formatPerpsSignedMoney and getPerpsValueTone', () => {
  it('shows zero without a sign and a colour, as on iOS', () => {
    expect(formatPerpsSignedMoney('0', USD)).toBe('$0');
    expect(getPerpsValueTone('0')).toBeUndefined();
    expect(getPerpsValueTone('-1')).toBe('negative');
  });
});

describe('formatPerpsQuantity', () => {
  it('groups the digits of a coin amount', () => {
    expect(formatPerpsQuantity('BTC', '-1250.005')).toBe(`1${WHOLE_PART_DELIMITER}250.005 BTC`);
  });
});

describe('formatPerpsFundingPercent', () => {
  it('rounds the rate to six decimals', () => {
    const asset = { context: { fundingPercent: '0.00123456789' } } as ApiPerpsMarketAsset;

    expect(formatPerpsFundingPercent(asset)).toBe('0.001235%');
  });
});

describe('getPerpsErrorText', () => {
  it.each([
    ['rounds a minimum up to a cent that passes', '10.001', false, '10.01'],
    ['keeps a minimum in whole cents', '10', false, '10'],
    ['adds a cent to an exclusive minimum rounded down', '5.009', true, '5.01'],
    ['adds a cent to an exclusive minimum in whole cents', '5', true, '5.01'],
  ])('%s, as on iOS', (_, minimumAmount, isMinimumExclusive, shown) => {
    expect(getPerpsErrorText(lang, 'PerpsAmountTooSmall', { minimumAmount, isMinimumExclusive }))
      .toBe(`$perps_minimum_amount ${shown} USDC`);
  });

  it.each([
    ['about four significant digits', 'TON', 3.2, '3.129'],
    ['at least whole cents', 'TRX', 0.3, '33.37'],
    ['as many decimals as a small amount needs', 'BTC', 100_000, '0.0001001'],
  ])('tells a minimum in the token the order pays with, rounded up to %s, as on iOS', (_, symbol, priceUsd, shown) => {
    // 10.001 USDC is shown as 10.01, and 10.01 / 3.2 = 3.128125, 10.01 / 0.3 = 33.3666…, 10.01 / 100000 = 0.0001001
    expect(getPerpsErrorText(lang, 'PerpsAmountTooSmall', { minimumAmount: '10.001' }, { symbol, priceUsd }))
      .toBe(`$perps_minimum_amount ${shown} ${symbol}`);
  });

  it('tells a minimum in USDC when the order pays with USDC', () => {
    const payment = { symbol: 'USDC', priceUsd: 0.9998 };

    expect(getPerpsErrorText(lang, 'PerpsAmountTooSmall', { minimumAmount: '10' }, payment))
      .toBe('$perps_minimum_amount 10 USDC');
  });

  it('tells by how much a reduce must exceed the bridge fee', () => {
    expect(getPerpsErrorText(lang, 'PerpsAmountTooSmall', { minimumReduction: '1.2345678' }))
      .toBe('$perps_minimum_reduction 1.234568');
  });

  it('tells the balance an order needs and the balance there is', () => {
    expect(getPerpsErrorText(lang, 'PerpsInsufficientBalance', { requiredBalance: '3.01', availableBalance: '0.5' }))
      .toBe('$perps_required_balance 3.01 0.5');
    expect(getPerpsErrorText(lang, 'PerpsInsufficientBalance', { availableBalance: '0.5' }))
      .toBe('$perps_available_balance 0.5');
  });

  it('names the origin token when a Near Intents deposit is short', () => {
    expect(getPerpsErrorText(lang, 'PerpsInsufficientDeposit', {
      requiredBalance: '1.5', availableBalance: '0.2', symbol: 'TON',
    })).toBe('$perps_required_deposit 1.5 0.2 TON');
  });

  it('shows the text of the code without the amounts it needs', () => {
    expect(getPerpsErrorText(lang, 'PerpsAmountTooSmall')).toBe('PerpsAmountTooSmall');
    expect(getPerpsErrorText(lang, 'PerpsInsufficientBalance', { requiredBalance: '3.01' }))
      .toBe('PerpsInsufficientBalance');
    expect(getPerpsErrorText(lang, 'PerpsQuoteExpired', { minimumAmount: '10' })).toBe('PerpsQuoteExpired');
  });
});

describe('slippage', () => {
  it.each([[0.005, '0.5%'], [0.01, '1%'], [0.02, '2%'], [0.05, '5%']])('offers %p as %s', (slippage, expected) => {
    expect(formatPerpsSlippage(slippage)).toBe(expected);
  });

  it.each([
    ['-0.001234', '−0.12%'], ['0.0015', '+0.15%'], ['-0.0215', '−2.15%'], ['0.00004', '0%'],
  ])('shows the slippage of a trade %s as %s', (slippage, expected) => {
    expect(formatPerpsFillSlippage(slippage)).toBe(expected);
  });
});

describe('activity titles', () => {
  function buildOperation(operation: Partial<ApiPerpsOperation>) {
    return {
      id: 'op', assetId: 'BTC', kind: 'close', state: 'failed', createdAt: 0, ...operation,
    } as ApiPerpsOperation;
  }

  it('names what didn\'t happen once an order failed, as a failed swap, rather than the trade it didn\'t make', () => {
    const operation = buildOperation({ kind: 'close' });

    expect(getOperationActivityTitle(lang, operation, 'BTC', 'failed')).toBe('$perps_activity_close_action BTC');
    expect(getOperationActivityTitle(lang, operation, 'BTC', 'underWay')).toBe('$perps_activity_closing BTC');
    expect(getOperationActivityTitle(lang, operation, 'BTC', 'done')).toBe('$perps_activity_closed BTC');
  });

  it('names the withdrawal of a close that filled and stopped at sending its proceeds', () => {
    const operation = buildOperation({ kind: 'close', orderId: 1, orderStatus: 'filled' });

    expect(getOperationActivityTitle(lang, operation, 'BTC', 'failed')).toBe('Futures Withdrawal');
  });

  it('reads an order that may have gone through as under way, and a filled close as its withdrawal', () => {
    expect(getOperationActivityTitle(lang, buildOperation({ kind: 'close' }), 'BTC', 'failed', true))
      .toBe('$perps_activity_closing BTC');
    expect(getOperationActivityTitle(
      lang, buildOperation({ kind: 'close', orderId: 1, orderStatus: 'filled' }), 'BTC', 'done', true,
    )).toBe('Futures Withdrawal');
  });

  it('titles the banner and the toast of what may have gone through as while that step ran', () => {
    const quote = buildQuote({ leverage: 2, side: 'long' });
    const operation = buildOperation({ kind: 'close', withdrawalAmount: '12' });

    expect(getUncertainOperationTitle(lang, operation, 'trade', { quote, symbol: 'BTC' })).toBe(
      'Closing %leverage% %side% %asset% 2x $perps_feedback_long BTC',
    );
    expect(getUncertainOperationTitle(lang, operation, 'deposit', { quote, symbol: 'BTC' }))
      .toBe('$perps_adding 20 USDC');
    expect(getUncertainOperationTitle(lang, operation, 'withdrawal', { quote, symbol: 'BTC' }))
      .toBe('$perps_withdrawing 12 USDC');
    expect(getUncertainOperationTitle(lang, operation, 'withdrawal', { isSensitiveDataHidden: true }))
      .toBe('$perps_withdrawing ••••');
  });

  it('names a failed trade by its action and a trade by what it did', () => {
    const fill = { coin: 'BTC', eventKind: 'closed', time: 0, feeToken: 'USDC' } as ApiPerpsFill;

    expect(getFillActivityTitle(lang, { ...fill, status: 'failed' }, 'BTC')).toBe('$perps_activity_close_action BTC');
    expect(getFillActivityTitle(lang, fill, 'BTC')).toBe('$perps_activity_closed BTC');
  });
});
