import React, { memo, useEffect, useRef } from '../../lib/teact/teact';

import type { ApiDappTransfer, ApiToken } from '../../api/types';

import { TONCOIN } from '../../config';
import { getAssetAmountFractionDigits } from '../../util/assetPrecision';
import { BIGINT_PREFIX } from '../../util/bigint';
import buildClassName from '../../util/buildClassName';
import { toDecimal } from '../../util/decimals';
import { formatCurrency } from '../../util/formatNumber';
import { isNftTransferPayload, isTokenTransferPayload } from '../../util/ton/transfer';
import { DEFAULT_DECIMALS } from '../../api/chains/ton/constants';

import useFlag from '../../hooks/useFlag';
import useLang from '../../hooks/useLang';

import styles from './Dapp.module.scss';

interface OwnProps {
  transaction: ApiDappTransfer;
  tokensByTokenId: Record<string, ApiToken>;
}

function DappTransactionPayload({ transaction, tokensByTokenId }: OwnProps) {
  const lang = useLang();
  const payloadRef = useRef<HTMLDivElement>();
  const [isPayloadExpanded, expandPayload] = useFlag(false);

  useEffect(() => {
    const payloadElement = payloadRef.current;
    if (payloadElement && payloadElement.scrollWidth <= payloadElement.clientWidth) {
      expandPayload();
    }
  }, [expandPayload]);

  function renderPayload() {
    const { payload, rawPayload } = transaction;

    if (!payload || isNftTransferPayload(payload) || isTokenTransferPayload(payload)) {
      return undefined;
    }

    switch (payload.type) {
      case 'comment':
        return payload.comment;

      case 'tokens:burn': {
        const { tokenId: tokenId, amount } = payload;
        const token = tokensByTokenId[tokenId];
        const decimals = token?.decimals ?? DEFAULT_DECIMALS;
        const symbol = token?.symbol ?? '';

        return lang('$dapp_transfer_tokens_burn', {
          amount: formatCurrency(
            toDecimal(amount, decimals),
            symbol,
            getAssetAmountFractionDigits(token ?? {}, toDecimal(amount, decimals)),
          ),
        });
      }

      case 'dns:change-record': {
        const { record } = payload;
        const category = record.type !== 'unknown' ? record.type : record.key;

        if (record.type === 'wallet' && record.value) {
          return lang('$dapp_dns_set_wallet_payload', {
            address: record.value,
          });
        } else if (record.type === 'wallet' && !record.value) {
          return lang('$dapp_dns_delete_wallet_payload');
        } else if (record.value) {
          return lang('$dapp_dns_change_record_payload', {
            category,
            value: record.value,
          });
        } else {
          return lang('$dapp_dns_delete_record_payload', {
            category,
          });
        }
      }

      case 'token-bridge:pay-swap': {
        return lang('$dapp_token_bridge_pay_swap_payload', {
          swapId: payload.swapId,
        });
      }

      case 'liquid-staking:deposit': {
        return lang('$dapp_liquid_staking_deposit_payload');
      }

      case 'liquid-staking:vote': {
        return lang('$dapp_liquid_staking_vote_payload', {
          votingAddress: payload.votingAddress,
          vote: payload.vote,
        });
      }

      case 'single-nominator:change-validator': {
        return lang('$dapp_single_nominator_change_validator_payload', {
          address: payload.address,
        });
      }

      case 'single-nominator:withdraw': {
        return lang('$dapp_single_nominator_withdraw_payload', {
          amount: formatToncoinAmount(payload.amount),
        });
      }

      case 'vesting:add-whitelist': {
        return lang('$dapp_vesting_add_whitelist_payload', {
          address: payload.address,
        });
      }

      case 'teleitem:start-auction': {
        return lang('$dapp_teleitem_start_auction_payload', {
          name: payload.nftName || payload.nftAddress,
          amount: formatToncoinAmount(payload.initialMinBid),
        });
      }

      case 'teleitem:cancel-auction': {
        return lang('$dapp_teleitem_cancel_auction_payload', {
          name: payload.nftName || payload.nftAddress,
        });
      }

      case 'teleitem:deploy': {
        return lang('$dapp_teleitem_deploy_payload', {
          name: payload.tokenName,
          amount: formatToncoinAmount(payload.initialMinBid),
        });
      }

      case 'teleitem:bid-info': {
        return lang('$dapp_teleitem_bid_info_payload', {
          amount: formatToncoinAmount(payload.amount),
        });
      }

      case 'teleitem:return-bid': {
        return lang('$dapp_teleitem_return_bid_payload');
      }

      case 'unknown': {
        return rawPayload;
      }

      default:
        return JSON.stringify(payload, undefined, 2)
          .replace(`/"${BIGINT_PREFIX}/g`, '"');
    }
  }

  function renderPayloadLabel() {
    switch (transaction.payload?.type) {
      case 'comment':
        return lang('Comment');
      case 'unknown':
        return lang('Payload');
      default:
        return lang('Nested Transaction');
    }
  }

  function formatToncoinAmount(amount: bigint) {
    const value = toDecimal(amount, TONCOIN.decimals);
    const token = tokensByTokenId[TONCOIN.tokenId] ?? TONCOIN;
    return formatCurrency(value, TONCOIN.symbol, getAssetAmountFractionDigits(token, value));
  }

  const payloadElement = renderPayload();

  if (!payloadElement) {
    return undefined;
  }

  return (
    <>
      <p className={styles.label}>{renderPayloadLabel()}</p>
      <div
        ref={payloadRef}
        className={buildClassName(styles.payloadField, isPayloadExpanded && styles.payloadField_expanded)}
      >
        {payloadElement}
        {!isPayloadExpanded && (
          <button type="button" className={styles.payloadFieldExpand} onClick={expandPayload}>
            {lang('View')}
          </button>
        )}
      </div>
    </>
  );
}

export default memo(DappTransactionPayload);
