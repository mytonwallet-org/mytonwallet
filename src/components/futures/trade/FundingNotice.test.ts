import type { ApiPerpsFundingRequirements } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import { getPerpsFundingBlock } from './FundingNotice';

const lang = ((key: string, vars?: Record<string, string>) => {
  if (vars?.symbol) return key.replace('%symbol%', vars.symbol);
  return vars ? [key, vars.minUSDC, vars.feeETH].filter(Boolean).join(' ') : key;
}) as LangFn;

const USD: PerpsCurrency = { code: 'USD', rate: '1' };

const FUNDING: ApiPerpsFundingRequirements = {
  requiredUsdc: '10.2',
  requiredBridgeFeeUsdc: '0',
  requiredGasUsdc: '0',
  requiredEth: '0',
  requiredEthUsd: '0',
  usdcBalance: '0',
  ethBalance: '0',
  needsUsdc: true,
  needsEth: false,
};

describe('getPerpsFundingBlock', () => {
  it('offers to receive USDC including the gasless fee for an empty wallet opening a position', () => {
    expect(getPerpsFundingBlock(lang, { ...FUNDING, requiredGasUsdc: '0.5' }, USD, false)).toMatchObject({
      title: 'PerpsFundingMissingTitle',
      description: '$perps_funding_usdc 10.7',
      buttonText: 'Not Enough Funds',
      action: 'receive',
      tokenSymbol: 'USDC',
    });
  });

  it.each([
    { usdcBalance: '1', ethBalance: '0' },
    { usdcBalance: '0', ethBalance: '0.001' },
  ])('offers to swap the deposit and gasless fee for a nonempty insufficient wallet: %j', (balances) => {
    const funding = { ...FUNDING, ...balances };
    expect(getPerpsFundingBlock(lang, funding, USD, false)?.description).toBe('$perps_funding_usdc 10.2');
    expect(getPerpsFundingBlock(lang, { ...funding, requiredGasUsdc: '0.5' }, USD, false)).toMatchObject({
      description: '$perps_funding_usdc 10.7',
      buttonText: 'Not Enough USDC',
      action: 'swap',
      tokenSymbol: 'USDC',
    });
  });

  it('keeps the combined funding notice when ETH is explicitly required', () => {
    expect(getPerpsFundingBlock(lang, { ...FUNDING, requiredEth: '0.001', needsEth: true }, USD, false)).toMatchObject({
      title: 'PerpsFundingMissingTitle',
      description: '$perps_funding_missing 10.2 0.001',
      buttonText: 'Not Enough Funds',
      action: 'receive',
    });
  });

  it('keeps the increase notice for an empty wallet editing a position', () => {
    expect(getPerpsFundingBlock(lang, { ...FUNDING, requiredGasUsdc: '0.5' }, USD, true)).toMatchObject({
      description: '$perps_funding_usdc_increase 10.7',
      buttonText: 'Not Enough USDC',
      action: 'swap',
      tokenSymbol: 'USDC',
    });
  });

  it('rounds the amounts to top up upwards, so that they are enough', () => {
    const funding = { ...FUNDING, usdcBalance: '1', requiredUsdc: '10.219153', requiredGasUsdc: '0.000001' };
    expect(getPerpsFundingBlock(lang, funding, USD, false)?.description).toBe('$perps_funding_usdc 10.22');

    const gasFunding = { ...FUNDING, needsUsdc: false, needsEth: true, requiredEth: '0.0000120001' };
    expect(getPerpsFundingBlock(lang, gasFunding, USD, false)?.description).toBe('$perps_funding_gas 0.000013');
  });

  it('shows no warning when the funding source has enough funds', () => {
    expect(getPerpsFundingBlock(lang, { ...FUNDING, needsUsdc: false }, USD, false)).toBeUndefined();
  });
});
