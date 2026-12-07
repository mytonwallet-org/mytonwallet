import React, { memo } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { ApiPerpsFundingRequirements } from '../../../api/types';
import type { PerpsCurrency } from '../../../global/types';
import type { LangFn } from '../../../util/langProvider';

import { ARBITRUM, ARBITRUM_USDC_MAINNET } from '../../../config';
import { Big } from '../../../lib/big.js';
import { formatNumber } from '../../../util/formatNumber';
import { toNativeDigits } from '../../../util/nativeDigits';
import { formatPerpsMoneyRounded } from '../helpers/formatPerps';

import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';

import TradeNotice from '../../swap/TradeNotice';

const AMOUNT_FRACTION_DIGITS = 2;

interface OwnProps {
  block: PerpsFundingBlock;
}

type PerpsFundingBlock = {
  title: string;
  description: string;
  /** The text of the main button of the form */
  buttonText: string;
  action: 'receive' | 'swap';
  tokenId: string;
  tokenSymbol: string;
};

function FundingNotice({ block }: OwnProps) {
  const { openReceiveModal, startSwap } = getActions();
  const lang = useLang();

  const handleAction = useLastCallback(() => {
    if (block.action === 'receive') {
      openReceiveModal({ chain: ARBITRUM.chain });
    } else {
      startSwap({ tokenOutId: block.tokenId });
    }
  });

  const labelKey = block.action === 'receive' ? 'PerpsReceiveToken' : 'Buy %token%';

  return (
    <TradeNotice
      title={block.title}
      message={block.description}
      actionTitle={lang(labelKey, { token: block.tokenSymbol })}
      onActionClick={handleAction}
    />
  );
}

export default memo(FundingNotice);

/**
 * What the account lacks on Arbitrum to pay for the trade: USDC for the deposit, ETH for the network fee, or both.
 * The notice shows before any amount is typed, so the user can top up first.
 */
export function getPerpsFundingBlock(
  lang: LangFn,
  funding: ApiPerpsFundingRequirements,
  currency: PerpsCurrency,
  isEdit: boolean,
): PerpsFundingBlock | undefined {
  if (!funding.needsUsdc && !funding.needsEth) return undefined;

  // A wallet without ETH pays the network fee in USDC, so buying only the deposit would leave the fee unpaid
  const minUsdc = formatAmountRoundedUp(Big(funding.requiredUsdc).plus(funding.requiredGasUsdc));
  const feeEth = formatAmountRoundedUp(funding.requiredEth);
  const isWalletEmpty = !isEdit && Big(funding.usdcBalance).eq(0) && Big(funding.ethBalance).eq(0);

  if (funding.needsUsdc && (isWalletEmpty || funding.needsEth)) {
    return {
      title: lang('PerpsFundingMissingTitle'),
      description: funding.needsEth
        ? lang('$perps_funding_missing', { minUSDC: minUsdc, feeETH: feeEth }) as string
        : lang('$perps_funding_usdc', { minUSDC: minUsdc }) as string,
      buttonText: lang('Not Enough Funds'),
      action: 'receive',
      tokenId: ARBITRUM_USDC_MAINNET.tokenId,
      tokenSymbol: ARBITRUM_USDC_MAINNET.symbol,
    };
  }

  if (funding.needsUsdc) {
    return {
      title: lang('$not_enough_symbol_lowercase', { symbol: ARBITRUM_USDC_MAINNET.symbol }) as string,
      description: lang(isEdit ? '$perps_funding_usdc_increase' : '$perps_funding_usdc', {
        minUSDC: minUsdc,
      }) as string,
      buttonText: lang('Not Enough %symbol%', { symbol: ARBITRUM_USDC_MAINNET.symbol }) as string,
      action: 'swap',
      tokenId: ARBITRUM_USDC_MAINNET.tokenId,
      tokenSymbol: ARBITRUM_USDC_MAINNET.symbol,
    };
  }

  return {
    title: lang('PerpsFundingGasTitle'),
    description: lang('$perps_funding_gas', {
      feeETH: feeEth,
      feeFiat: formatPerpsMoneyRounded(funding.requiredEthUsd, currency),
    }) as string,
    buttonText: lang('Not Enough %symbol%', { symbol: ARBITRUM.symbol }) as string,
    action: 'receive',
    tokenId: ARBITRUM.tokenId,
    tokenSymbol: ARBITRUM.symbol,
  };
}

function formatAmountRoundedUp(value: Big | string) {
  return toNativeDigits(formatNumber(value, AMOUNT_FRACTION_DIGITS, undefined, undefined, Big.roundUp));
}
