import React, { memo, useRef } from '../../lib/teact/teact';
import { withGlobal } from '../../global';

import type { StoredDappConnection } from '../../api/dappProtocols/storage';
import type { ConfirmationAsset, ConfirmationRecipient } from './helpers/confirmationHeader';

import { TONCOIN } from '../../config';
import {
  selectCurrentAccountId,
  selectIsGramDiamondEnabled,
  selectIsMultichainAccount,
} from '../../global/selectors';
import { getDoesUsePinPad } from '../../util/biometrics';
import buildClassName from '../../util/buildClassName';
import { toDecimal } from '../../util/decimals';
import { getIsCurrencySymbolAtStart } from '../../util/formatNumber';
import { splitNftNumber } from '../../util/splitNftNumber';
import { getIsChainBadgeShown } from '../../util/tokens';
import { SPIN_CARD_CLASS, SPIN_COIN_CLASS } from '../successToast/helpers/spinClasses';

import useLang from '../../hooks/useLang';
import useSuccessToastSource from '../successToast/hooks/useSuccessToastSource';

import Image from '../ui/Image';
import WalletAvatar from '../ui/WalletAvatar';
import GramDiamond from './GramDiamond';
import HeroAmount from './HeroAmount';
import NftImage from './NftImage';
import TokenIcon from './TokenIcon';

import styles from './ConfirmationHeader.module.scss';

interface OwnProps {
  assets: ConfirmationAsset[];
  /** Shown in place of the assets when there are none */
  title?: string;
  /** The plural title of two or more assets */
  countLangKey?: keyof typeof COUNT_PLACEHOLDERS;
  /** Absent means a minus sign */
  amountSign?: 'plus' | 'none';
  subtitle?: string;
  subtitlePrefix?: string;
  recipient?: ConfirmationRecipient;
  dapp?: StoredDappConnection;
  footnote?: string;
}

interface StateProps {
  isMultichainAccount: boolean;
  areChainBadgesShown?: boolean;
  isSensitiveDataHidden?: true;
  isGramDiamondEnabled: boolean;
}

const DAPP_ICON_FALLBACK_CLASS_NAME = buildClassName(styles.dappIconFallback, 'icon-laptop');
const COUNT_PLACEHOLDERS = {
  $many_transactions: 'count',
  '%amount% NFTs': 'amount',
  '$domains_amount %count%': 'count',
} as const;
const MAX_STACK_SIZE = 10;
// Larger stacks overlap their icons twice as much, as on iOS
const LOOSE_STACK_MAX_SIZE = 3;
// The end of a dApp name stays visible when the name is truncated, as with middle truncation on iOS
const DAPP_NAME_TAIL_LENGTH = 6;

function ConfirmationHeader({
  assets,
  title,
  countLangKey,
  amountSign,
  subtitle,
  subtitlePrefix,
  recipient,
  dapp,
  footnote,
  isMultichainAccount,
  areChainBadgesShown,
  isSensitiveDataHidden,
  isGramDiamondEnabled,
}: OwnProps & StateProps) {
  const lang = useLang();
  const ref = useRef<HTMLDivElement>();
  const isPinPadLayout = getDoesUsePinPad();

  useSuccessToastSource(ref);

  function renderIcon() {
    if (assets.length === 1) {
      const [asset] = assets;

      if (isGramDiamondEnabled && asset.type === 'token' && asset.token.tokenId === TONCOIN.tokenId) {
        return <GramDiamond className={buildClassName(styles.diamond, SPIN_COIN_CLASS)} />;
      }

      // The spin class goes on the icon only, so the chain badge does not spin
      return asset.type === 'token' ? (
        <TokenIcon
          token={asset.token}
          size="xxx-large"
          iconClassName={SPIN_COIN_CLASS}
          withChainIcon={isMultichainAccount && getIsChainBadgeShown(asset.token, areChainBadgesShown)}
        />
      ) : (
        <NftImage url={asset.thumbnail} alt={asset.name} className={buildClassName(styles.nftImage, SPIN_CARD_CLASS)} />
      );
    }

    return (
      <div className={buildClassName(styles.stack, assets.length > LOOSE_STACK_MAX_SIZE && styles.stack_dense)}>
        {assets.slice(0, MAX_STACK_SIZE).map((asset, index) => (
          <div key={index} className={styles.stackSlot}>
            {asset.type === 'token'
              ? (
                <TokenIcon
                  token={asset.token}
                  size="xxx-large"
                  iconClassName={buildClassName(styles.stackIcon, SPIN_COIN_CLASS)}
                />
              )
              : (
                <NftImage
                  url={asset.thumbnail}
                  alt={asset.name}
                  className={buildClassName(styles.nftImage, styles.stackIcon, SPIN_CARD_CLASS)}
                />
              )}
          </div>
        ))}
      </div>
    );
  }

  function renderTitle() {
    if (!assets.length) {
      return <div className={styles.title}>{title}</div>;
    }

    if (assets.length > 1) {
      const count = assets.length;
      const countNode = <span className={styles.countValue}>{count}</span>;

      return (
        <div className={buildClassName(styles.title, styles.secondary)}>
          {lang(countLangKey!, { [COUNT_PLACEHOLDERS[countLangKey!]]: countNode }, undefined, count)}
        </div>
      );
    }

    const [asset] = assets;
    if (asset.type === 'token') {
      const { token, amount, valueInCurrency } = asset;
      const symbol = valueInCurrency?.symbol ?? token.symbol;
      const isSymbolAtStart = Boolean(valueInCurrency) && getIsCurrencySymbolAtStart(symbol);

      return (
        <HeroAmount
          value={valueInCurrency?.amount ?? toDecimal(amount, token.decimals)}
          decimals={token.decimals}
          prefix={isSymbolAtStart ? symbol : undefined}
          suffix={isSymbolAtStart ? undefined : symbol}
          isPositive={amountSign === 'plus'}
          isNegative={!amountSign}
          isSensitiveDataHidden={isSensitiveDataHidden}
          className={styles.amount}
        />
      );
    }

    const { name, nftNumber } = splitNftNumber(asset.name || lang('NFT'));

    return (
      <div className={styles.title}>
        {name}
        {nftNumber && <span className={styles.secondary}> {nftNumber}</span>}
      </div>
    );
  }

  function renderSubtitle() {
    if (subtitle && !recipient && !dapp) {
      return <div className={styles.hint}>{subtitle}</div>;
    }

    if (!recipient && !dapp) return undefined;

    return (
      <div className={styles.subtitle}>
        {subtitlePrefix && <span className={styles.subtitlePrefix}>{subtitlePrefix}</span>}
        {recipient?.type === 'wallet' && (
          <WalletAvatar
            title={recipient.name}
            accountId={recipient.accountId}
            imageUrl={recipient.imageUrl}
            className={styles.avatar}
          />
        )}
        {recipient && (
          <span className={styles.subtitleText}>
            {recipient.type === 'wallet' ? recipient.name : recipient.text}
          </span>
        )}
        {dapp && (
          <>
            <Image
              url={dapp.iconUrl}
              alt={dapp.name}
              forceLoaded
              className={styles.dappIcon}
              imageClassName={styles.dappIconImage}
              fallbackClassName={DAPP_ICON_FALLBACK_CLASS_NAME}
            />
            {renderDappName(dapp.name)}
          </>
        )}
      </div>
    );
  }

  return (
    <div
      ref={ref}
      className={buildClassName(
        styles.root,
        !assets.length && styles.root_noIcon,
        isPinPadLayout && styles.root_pinPad,
      )}
    >
      {assets.length > 0 && (
        <div
          className={buildClassName(
            styles.icon,
            isPinPadLayout && styles.icon_pinPad,
          )}
        >
          {renderIcon()}
        </div>
      )}
      {renderTitle()}
      {renderSubtitle()}
      {footnote && <div className={styles.footnote}>{footnote}</div>}
    </div>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const currentAccountId = selectCurrentAccountId(global);
  const { areChainBadgesShown, isSensitiveDataHidden } = global.settings;

  return {
    isMultichainAccount: currentAccountId ? selectIsMultichainAccount(global, currentAccountId) : false,
    areChainBadgesShown,
    isSensitiveDataHidden,
    isGramDiamondEnabled: selectIsGramDiamondEnabled(global),
  };
})(ConfirmationHeader));

function renderDappName(name: string) {
  const characters = Array.from(name);
  if (characters.length <= DAPP_NAME_TAIL_LENGTH * 2) {
    return <span className={styles.subtitleText}>{name}</span>;
  }

  return (
    <span className={styles.dappName}>
      <span className={styles.subtitleText}>{characters.slice(0, -DAPP_NAME_TAIL_LENGTH).join('')}</span>
      <span className={styles.dappNameTail}>{characters.slice(-DAPP_NAME_TAIL_LENGTH).join('')}</span>
    </span>
  );
}
