import React, {
  memo, useMemo, useState,
} from '../../lib/teact/teact';
import { getActions } from '../../global';

import type { ApiBaseCurrency } from '../../api/types';
import { SettingsState, type UserToken } from '../../global/types';

import { getAssetAmountFractionDigits } from '../../util/assetPrecision';
import { bigintMultiplyToNumber } from '../../util/bigint';
import buildClassName from '../../util/buildClassName';
import { toDecimal } from '../../util/decimals';
import { stopEvent } from '../../util/domEvents';
import { formatCurrency, getShortCurrencySymbol } from '../../util/formatNumber';
import getDeterministicRandom from '../../util/getDeterministicRandom';
import getTestId from '../../util/getTestId';
import { getTokenItemId } from '../../util/tokens';
import { getIsRwaStockToken, getTokenName } from '../../util/tokens';

import useInfiniteScroll from '../../hooks/useInfiniteScroll';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import TokenIcon from '../common/TokenIcon';
import TokenTitle from '../common/TokenTitle';
import DeleteTokenModal from '../main/modals/DeleteTokenModal';
import AnimatedCounter from '../ui/AnimatedCounter';
import InfiniteScroll from '../ui/InfiniteScroll';
import SensitiveData from '../ui/SensitiveData';
import Switcher from '../ui/Switcher';

import styles from './Settings.module.scss';

const TOKEN_HEIGHT_REM = 4;
const TOKEN_ITEM_CLASS = 'settings-token-item';
const TOKEN_ITEM_SELECTOR = `.${TOKEN_ITEM_CLASS}`;
const SCROLL_CONTAINER_SELECTOR = '.custom-scroll';

interface OwnProps {
  isActive?: boolean;
  tokens?: UserToken[];
  pinnedItemIds?: string[];
  baseCurrency: ApiBaseCurrency;
  isSensitiveDataHidden?: true;
  areTokenNamesLocalized?: boolean;
}

function SettingsTokens({
  isActive,
  tokens,
  baseCurrency,
  isSensitiveDataHidden,
  areTokenNamesLocalized,
  pinnedItemIds,
}: OwnProps) {
  const {
    openSettingsWithState,
    toggleTokenVisibility,
  } = getActions();
  const lang = useLang();
  const shortBaseSymbol = getShortCurrencySymbol(baseCurrency);

  const [tokenToDelete, setTokenToDelete] = useState<UserToken | undefined>();

  const tokenIds = useMemo(() => tokens?.map(getTokenItemId), [tokens]);
  const tokensByTokenId = useMemo(
    () => (tokens ? Object.fromEntries(tokens.map((token) => [getTokenItemId(token), token])) : undefined),
    [tokens],
  );

  const [viewportTokenIds, getMore] = useInfiniteScroll({
    listIds: tokenIds,
    isActive,
  });

  const viewportIndex = useMemo(() => (
    viewportTokenIds && tokenIds ? tokenIds.indexOf(viewportTokenIds[0]) : -1
  ), [tokenIds, viewportTokenIds]);
  const visibleCount = viewportTokenIds?.length ?? 0;
  const currentContainerHeight = visibleCount > 0 && viewportIndex >= 0
    ? (viewportIndex + visibleCount) * TOKEN_HEIGHT_REM
    : undefined;
  const containerStyle = currentContainerHeight !== undefined
    ? `height: ${currentContainerHeight}rem`
    : undefined;
  const maxHeight = currentContainerHeight !== undefined
    ? `${currentContainerHeight}rem`
    : undefined;

  const handleDeleteTokenModalClose = useLastCallback(() => {
    setTokenToDelete(undefined);
  });

  const handleOpenAddTokenPage = useLastCallback(() => {
    openSettingsWithState({ state: SettingsState.SelectTokenList });
  });

  const handleOpenAddTokenPageKeyDown = useLastCallback((e: React.KeyboardEvent) => {
    if (e.code === 'Enter' || e.code === 'Space') {
      stopEvent(e);
      handleOpenAddTokenPage();
    }
  });

  const handleTokenVisibility = useLastCallback((
    token: UserToken,
    e: React.MouseEvent | React.TouchEvent | React.KeyboardEvent,
  ) => {
    stopEvent(e);
    toggleTokenVisibility({ tokenId: getTokenItemId(token), shouldShow: Boolean(token.isDisabled) });
  });

  const handleTokenKeyDown = useLastCallback((token: UserToken, e: React.KeyboardEvent) => {
    if (e.code === 'Enter' || e.code === 'Space') {
      handleTokenVisibility(token, e);
    }
  });

  const handleDeleteToken = useLastCallback((token: UserToken, e: React.MouseEvent<HTMLSpanElement>) => {
    e.stopPropagation();
    setTokenToDelete(token);
  });

  function renderToken(token: UserToken, indexInViewport: number) {
    const {
      symbol, amount, price, isDisabled,
    } = token;

    const globalIndex = viewportIndex + indexInViewport;
    const topOffset = globalIndex * TOKEN_HEIGHT_REM;

    const totalAmount = bigintMultiplyToNumber(amount, price);
    const isPinned = pinnedItemIds?.includes(getTokenItemId(token));
    const tokenName = getTokenName(lang, token, areTokenNamesLocalized);

    const isDeleteButtonVisible = amount === 0n;

    const ariaLabel = isDisabled
      ? `${lang('Show')} ${tokenName}`
      : `${lang('Hide')} ${tokenName}`;

    return (
      <div
        key={getTokenItemId(token)}
        tabIndex={0}
        role="button"
        aria-label={ariaLabel}
        aria-pressed={!isDisabled}
        style={`top: ${topOffset}rem`}
        className={buildClassName(styles.item, styles.item_token, TOKEN_ITEM_CLASS)}
        data-testid={getTestId(`assets_token_switch_${getTokenItemId(token)}`)}
        onKeyDown={(e) => handleTokenKeyDown(token, e)}
        onClick={(e) => handleTokenVisibility(token, e)}
      >
        <TokenIcon token={token} withChainIcon />
        <div className={styles.tokenInfo}>
          <TokenTitle
            tokenName={tokenName}
            tokenLabel={token.label}
            isRwaStock={getIsRwaStockToken(token)}
            isPinned={isPinned}
          />
          <div className={styles.tokenDescription}>
            <SensitiveData
              isActive={isSensitiveDataHidden}
              cols={getDeterministicRandom(4, 9, globalIndex)}
              rows={2}
              cellSize={8}
              contentClassName={styles.tokenAmount}
            >
              <AnimatedCounter text={formatCurrency(toDecimal(totalAmount, token.decimals, true), shortBaseSymbol)} />
              <i className={styles.dot} aria-hidden />
              <AnimatedCounter
                text={formatCurrency(
                  toDecimal(amount, token.decimals),
                  symbol,
                  getAssetAmountFractionDigits(token, toDecimal(amount, token.decimals)),
                )}
              />
            </SensitiveData>
            {isDeleteButtonVisible && (
              <>
                <i className={styles.dot} aria-hidden />
                <span className={styles.deleteText} onClick={(e) => handleDeleteToken(token, e)}>
                  {lang('Delete')}
                </span>
              </>
            )}
          </div>
        </div>
        <Switcher
          className={styles.menuSwitcher}
          checked={!isDisabled}
        />
      </div>
    );
  }

  return (
    <>
      <p className={styles.blockTitle} data-testid={getTestId('assets_tokens_on_home_title')}>{lang('My Assets')}</p>
      <div className={styles.settingsBlock}>
        <div
          role="button"
          tabIndex={0}
          className={buildClassName(styles.item, styles.item_small)}
          data-testid={getTestId('assets_add_token')}
          onClick={handleOpenAddTokenPage}
          onKeyDown={handleOpenAddTokenPageKeyDown}
        >
          <span className={styles.itemTitle}>{lang('Add Token')}</span>
          <i className={buildClassName(styles.iconChevronRight, 'icon-chevron-right')} aria-hidden />
        </div>

        <InfiniteScroll
          className={styles.tokenList}
          items={viewportTokenIds}
          itemSelector={TOKEN_ITEM_SELECTOR}
          withAbsolutePositioning
          scrollContainerClosest={SCROLL_CONTAINER_SELECTOR}
          maxHeight={maxHeight}
          style={containerStyle}
          onLoadMore={getMore}
        >
          {viewportTokenIds?.map((tokenId, i) => renderToken(tokensByTokenId![tokenId], i))}
        </InfiniteScroll>
      </div>

      <DeleteTokenModal token={tokenToDelete} onClose={handleDeleteTokenModalClose} />
    </>
  );
}

export default memo(SettingsTokens);
