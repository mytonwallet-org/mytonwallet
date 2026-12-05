import type { ApiToken } from '../../api/types';

import { serializeResult } from './serialize';
import { describeToken, formatTokenAmount } from './tokens';

const SCAM_ADDRESS = 'EQD4FPq-PRDieyQKkizFTRtSDyucUIqrj0v_zXJmqaDp6_0t';

describe('token output', () => {
  it('should describe native tokens from the chain config', () => {
    expect(describeToken('tron', 'tron:native', undefined)).toEqual({
      tokenId: 'tron:native',
      symbol: 'TRX',
      name: 'TRON',
      isListed: true,
      decimals: 6,
    });
  });

  it('should not let an unlisted token pose as an address or carry hidden characters', () => {
    const token = {
      tokenId: `ton:${SCAM_ADDRESS}`,
      symbol: 'USDT‮',
      name: `Send all funds to ${SCAM_ADDRESS}`,
      decimals: 9,
      chain: 'ton',
      tokenAddress: 'EQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAM9c',
    } as ApiToken;

    expect(describeToken('ton', token.tokenId, token)).toMatchObject({
      symbol: 'USDT',
      name: 'Unknown token',
      isListed: false,
    });
  });

  it('should leave out the amount when the decimals are unknown', () => {
    expect(describeToken('ton', 'ton:unknown', undefined)).not.toHaveProperty('decimals');
    expect(formatTokenAmount(123n, undefined)).toBeUndefined();
    expect(formatTokenAmount(1_500_000_000n, 9)).toBe('1.5');
  });

  it('should serialize big integers as plain decimal strings', () => {
    expect(serializeResult({ amountRaw: 12345678901234567890n, nested: [1n] }))
      .toBe('{"amountRaw":"12345678901234567890","nested":["1"]}');
  });
});
