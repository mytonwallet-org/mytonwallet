import { isNativeTokenIdentifier } from './transferValidation';

describe('isNativeTokenIdentifier', () => {
  it.each(['GRAM', 'gram', 'TON', 'ton:native', 'Toncoin', 'toncoin'])('takes %s for the native coin', (identifier) => {
    expect(isNativeTokenIdentifier(identifier)).toBe(true);
  });

  const USDT_ON_TON = 'ton:EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';

  it.each(['usdt', USDT_ON_TON, 'tron'])('does not take %s', (identifier) => {
    expect(isNativeTokenIdentifier(identifier)).toBe(false);
  });
});
