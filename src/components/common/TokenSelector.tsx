import React, {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiBaseCurrency, ApiChain, ApiCurrencyRates, ApiSwapVersion } from '../../api/types';
import type { TradeDirection } from '../../global/types';
import type { TokenType } from '../../util/tokenSearch';
import type { TradeCategory } from './helpers/buildTradeSections';
import { type AssetPairs, SettingsState, type UserToken } from '../../global/types';

import { ANIMATED_STICKER_MIDDLE_SIZE_PX, CURRENCIES } from '../../config';
import { requestForcedReflow } from '../../lib/fasterdom/fasterdom';
import {
  selectAvailableUserForSwapTokens,
  selectCurrentAccount,
  selectCurrentAccountSettings,
  selectPopularTokens,
  selectSwapTokens,
  selectTokenInfoUserTokens,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { getStablecoinTokenIds } from '../../util/chain';
import { formatCurrency, getShortCurrencySymbol } from '../../util/formatNumber';
import getTestId from '../../util/getTestId';
import { getImportChainByAddress } from '../../util/isValidAddress';
import memoize from '../../util/memoize';
import { disableSwipeToClose, enableSwipeToClose } from '../../util/modalSwipeManager';
import getChainNetworkName from '../../util/swap/getChainNetworkName';
import { findTokensByQuery } from '../../util/tokenSearch';
import { ANIMATED_STICKERS_PATHS } from '../ui/helpers/animatedAssets';
import { buildTradeSections, MIN_OWNED_TOKENS_FOR_CATEGORIES } from './helpers/buildTradeSections';
import { filterAndSortTokens, filterSupportedTokens } from './helpers/tokenSelectorFilters';

import useDebouncedValue from '../../hooks/useDebouncedValue';
import useFocusAfterAnimation from '../../hooks/useFocusAfterAnimation';
import useHistoryBack from '../../hooks/useHistoryBack';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useScrolledState from '../../hooks/useScrolledState';
import useSyncEffect from '../../hooks/useSyncEffect';

import AnimatedIconWithPreview from '../ui/AnimatedIconWithPreview';
import ModalHeader from '../ui/ModalHeader';
import Transition from '../ui/Transition';
import CategoryTabs from './tokenSelector/CategoryTabs';
import FiatCurrencyRow from './tokenSelector/FiatCurrencyRow';
import TokenRow from './tokenSelector/TokenRow';
import TokenRowSkeleton from './tokenSelector/TokenRowSkeleton';

import modalStyles from '../ui/Modal.module.scss';
import styles from './TokenSelector.module.scss';

interface OwnProps {
  isActive?: boolean;
  shouldFilter?: boolean;
  shouldUseSwapTokens?: boolean;
  shouldHideMyTokens?: boolean;
  shouldHideNotSupportedTokens?: boolean;
  isSwapOut?: boolean;
  selectedChain?: ApiChain | ApiChain[];
  searchTokens?: TokenType[];
  noHeader?: boolean;
  searchClassName?: string;
  /** Turns the picker into the Buy / Sell asset browser: category tabs, fiat currencies and the trade grouping */
  tradeDirection?: TradeDirection;
  fiatCurrencies?: ApiBaseCurrency[];
  /**
   * Lists only these tokens, taken from every token the app knows rather than from the swap tokens. They stand in for
   * the account's, popular and swap tokens alike.
   */
  tokenIds?: string[];
  /**
   * Lists only these tokens of the account, hidden ones and those without a balance included, as the Send and Futures
   * forms do. They keep their order, except that the Buy / Sell browser lists them by value.
   */
  accountTokens?: UserToken[];
  /** A balance held outside the wallet, such as an addon's, listed above the wallet's tokens under its own title */
  externalBalance?: { title: string; token: TokenType };
  onClose: NoneToVoidFunction;
  onBack: NoneToVoidFunction;
  onTokenSelect: (token: TokenType) => void;
  onFiatSelect?: (currency: ApiBaseCurrency) => void;
}

interface StateProps {
  token?: TokenType;
  userTokens?: TokenType[];
  popularTokens?: TokenType[];
  swapTokens?: TokenType[];
  tokenInId?: string;
  tokenOutId?: string;
  pairsByTokenId?: Record<string, AssetPairs>;
  swapVersion: ApiSwapVersion;
  baseCurrency: ApiBaseCurrency;
  currencyRates: ApiCurrencyRates;
  isLoading?: boolean;
  error?: string;
  availableChains?: Partial<Record<ApiChain, unknown>>;
  importedTokenIds?: string[];
  isSensitiveDataHidden?: true;
}

enum SearchState {
  Initial,
  Search,
  Loading,
  TokenByAddress,
  Empty,
}

const EMPTY_ARRAY: never[] = [];
const EMPTY_OBJECT = {};
const SEARCH_DEBOUNCE_MS = 200;

function TokenSelector({
  token: tokenProp,
  userTokens: userTokensProp = EMPTY_ARRAY,
  swapTokens = EMPTY_ARRAY,
  popularTokens: popularTokensProp = EMPTY_ARRAY,
  noHeader,
  searchClassName,
  shouldFilter,
  shouldUseSwapTokens,
  baseCurrency,
  currencyRates,
  tokenInId,
  tokenOutId,
  pairsByTokenId,
  swapVersion,
  isActive,
  isLoading,
  error,
  shouldHideMyTokens,
  shouldHideNotSupportedTokens = false,
  availableChains = EMPTY_OBJECT,
  selectedChain,
  searchTokens,
  tradeDirection,
  fiatCurrencies = EMPTY_ARRAY,
  tokenIds,
  accountTokens,
  externalBalance,
  importedTokenIds,
  isSensitiveDataHidden,
  onTokenSelect,
  onFiatSelect,
  onBack,
  onClose,
}: OwnProps & StateProps) {
  const { importToken, resetImportToken, openSettingsWithState } = getActions();
  const lang = useLang();

  const shortBaseSymbol = getShortCurrencySymbol(baseCurrency);
  const scrollContainerRef = useRef<HTMLDivElement>();
  const searchInputRef = useRef<HTMLInputElement>();
  const isTradeMode = Boolean(tradeDirection);

  useEffect(() => {
    if (!isActive) return undefined;

    disableSwipeToClose();

    return enableSwipeToClose;
  }, [isActive]);

  useFocusAfterAnimation(searchInputRef, !isActive);

  const {
    handleScroll: handleContentScroll,
  } = useScrolledState();

  const [searchValue, setSearchValue] = useState('');
  const debouncedSearchValue = useDebouncedValue(searchValue, SEARCH_DEBOUNCE_MS);
  const [isResetButtonVisible, setIsResetButtonVisible] = useState(false);
  const [renderingKey, setRenderingKey] = useState(SearchState.Initial);
  const [searchTokenList, setSearchTokenList] = useState<TokenType[]>([]);
  const [category, setCategory] = useState<TradeCategory>('all');

  const selectedChains = useMemo(
    () => selectedChain && new Set(Array.isArray(selectedChain) ? selectedChain : [selectedChain]),
    [selectedChain],
  );

  // It is necessary to use useCallback instead of useLastCallback here
  const filterTokens = useCallback((tokens: TokenType[]) => {
    return shouldFilter
      ? filterAndSortTokens(tokens, availableChains, tokenInId, pairsByTokenId, swapVersion)
      : tokens;
  }, [shouldFilter, availableChains, tokenInId, pairsByTokenId, swapVersion]);

  const token = useMemo(
    () => tokenProp ? filterTokens([tokenProp])[0] : undefined,
    [tokenProp, filterTokens],
  );

  const userTokens = useMemo(
    () => filterSupportedTokens(userTokensProp, shouldHideNotSupportedTokens, availableChains, selectedChains),
    [userTokensProp, shouldHideNotSupportedTokens, availableChains, selectedChains],
  );

  const allTokens = useMemo(
    () => filterSupportedTokens(
      searchTokens ?? swapTokens,
      shouldHideNotSupportedTokens,
      availableChains,
      selectedChains,
    ),
    [searchTokens, swapTokens, shouldHideNotSupportedTokens, availableChains, selectedChains],
  );

  const popularTokens = useMemo(
    () => filterSupportedTokens(popularTokensProp, shouldHideNotSupportedTokens, availableChains, selectedChains),
    [popularTokensProp, shouldHideNotSupportedTokens, availableChains, selectedChains],
  );

  const userTokensWithFilter = useMemo(() => filterTokens(userTokens), [filterTokens, userTokens]);
  const popularTokensWithFilter = useMemo(() => filterTokens(popularTokens), [filterTokens, popularTokens]);
  const swapTokensWithFilter = useMemo(() => filterTokens(swapTokens), [filterTokens, swapTokens]);

  const isAccountList = Boolean(accountTokens);
  const isFixedList = Boolean(tokenIds || isAccountList);

  // The token being bought or sold cannot be its own counterpart
  const screenTokenId = isFixedList ? undefined
    : tradeDirection === 'buy' ? tokenOutId : tradeDirection === 'sell' ? tokenInId : undefined;

  // While searching, the browser keeps its sections and lists every match in the order of the search ranking
  const tradeQuery = debouncedSearchValue.trim();
  const tradeSections = useMemo(() => {
    if (!tradeDirection) return undefined;

    const matches = tradeQuery ? findTokensByQuery(
      lang,
      swapTokensWithFilter,
      tradeQuery,
      importedTokenIds,
    ) : undefined;

    return buildTradeSections({
      direction: tradeDirection,
      category,
      screenTokenId,
      userTokens: tradeQuery
        ? findTokensByQuery(lang, userTokensWithFilter, tradeQuery, importedTokenIds)
        : userTokensWithFilter,
      shouldListEmptyTokens: isAccountList,
      popularTokens: matches ?? popularTokensWithFilter,
      swapTokens: matches ?? swapTokensWithFilter,
      isStablecoin: getIsStablecoin,
      isSearch: Boolean(matches),
    });
  }, [
    tradeDirection, category, screenTokenId, userTokensWithFilter, isAccountList, popularTokensWithFilter,
    swapTokensWithFilter, tradeQuery, lang, importedTokenIds,
  ]);

  // The tokens "Pay With" offers, which limit its search as well
  const ownedTokens = useMemo(
    () => userTokensWithFilter.filter(({ amount, tokenId }) => (
      (isAccountList || amount > 0n) && tokenId !== screenTokenId
    )),
    [userTokensWithFilter, isAccountList, screenTokenId],
  );

  const filteredTokenList = useMemo(() => {
    const tokensToFilter = tradeDirection === 'buy'
      ? ownedTokens
      : shouldUseSwapTokens ? swapTokensWithFilter : allTokens;
    const enabledTokens = tokensToFilter.filter(({ isDisabled, tokenId }) => (
      (isFixedList || !isDisabled) && tokenId !== screenTokenId
    ));

    return debouncedSearchValue
      ? findTokensByQuery(lang, enabledTokens, debouncedSearchValue, importedTokenIds)
      : enabledTokens;
  }, [
    allTokens, ownedTokens, tradeDirection, screenTokenId, shouldUseSwapTokens, isFixedList, debouncedSearchValue,
    swapTokensWithFilter, lang, importedTokenIds,
  ]);

  const visibleFiatCurrencies = useMemo(() => {
    if (!fiatCurrencies.length || (category !== 'all' && category !== 'fiat')) {
      return EMPTY_ARRAY;
    }

    const query = debouncedSearchValue.trim().toLowerCase();
    if (!query) {
      return fiatCurrencies;
    }

    return fiatCurrencies.filter((currency) => (
      currency.toLowerCase().includes(query) || lang(CURRENCIES[currency].name).toLowerCase().includes(query)
    ));
  }, [fiatCurrencies, category, debouncedSearchValue, lang]);

  // As on iOS, the external balance is matched by its title, name or symbol, and only the All tab shows it
  const visibleExternalBalance = useMemo(() => {
    if (!externalBalance || (category !== 'all')) return undefined;

    const query = debouncedSearchValue.trim().toLowerCase();
    const { title, token: { name, symbol } } = externalBalance;

    return !query || [title, name, symbol].some((text) => text.toLowerCase().includes(query))
      ? externalBalance
      : undefined;
  }, [externalBalance, category, debouncedSearchValue]);

  const areCategoriesShown = tradeSections !== undefined && (
    tradeDirection === 'sell' || ownedTokens.length > MIN_OWNED_TOKENS_FOR_CATEGORIES
  );

  const importChain = isFixedList ? undefined : getImportChainByAddress(searchValue, availableChains);

  const resetSearch = () => {
    setSearchValue('');
  };

  useSyncEffect(() => {
    setIsResetButtonVisible(Boolean(searchValue.length));

    const isValidAddress = Boolean(importChain);
    const hasSearchResults = tradeSections
      ? Boolean(
        tradeSections.my.length || tradeSections.stablecoins.length || tradeSections.tokens.length
        || visibleFiatCurrencies.length || visibleExternalBalance,
      )
      : filteredTokenList.length !== 0 || visibleFiatCurrencies.length !== 0;
    let newRenderingKey = SearchState.Initial;

    if (isLoading && isValidAddress) {
      newRenderingKey = SearchState.Loading;
    } else if (token && isValidAddress) {
      newRenderingKey = SearchState.TokenByAddress;
    } else if (debouncedSearchValue.length && hasSearchResults) {
      newRenderingKey = SearchState.Search;
    } else if (!hasSearchResults) {
      newRenderingKey = SearchState.Empty;
    }

    setRenderingKey(newRenderingKey);

    if (newRenderingKey !== SearchState.Initial) {
      setSearchTokenList(filteredTokenList);
    }
  }, [
    searchTokenList.length, isLoading, searchValue, debouncedSearchValue, token, filteredTokenList,
    visibleFiatCurrencies, visibleExternalBalance, importChain, tradeSections,
  ]);

  useEffect(() => {
    if (importChain) {
      importToken({ chain: importChain, address: searchValue });
      setRenderingKey(SearchState.Loading);
    } else {
      resetImportToken();
    }
  }, [importChain, searchValue]);

  // A selector that stays mounted is shown by its `Transition` in the layout effect that runs after this one, and a hidden
  // list drops a scroll, so the list opens from its top once the layout effects of the frame are done
  useLayoutEffect(() => {
    if (!isActive) return;

    requestForcedReflow(() => () => {
      if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0;
    });
  }, [isActive]);

  const handleBack = useLastCallback(() => {
    searchInputRef.current?.blur();
    resetSearch();
    onBack();
  });

  const handleTokenClick = useLastCallback((selectedToken: TokenType) => {
    onTokenSelect(selectedToken);
    handleBack();
  });

  const handleFiatClick = useLastCallback((currency: ApiBaseCurrency) => {
    onFiatSelect?.(currency);
    handleBack();
  });

  useHistoryBack({
    isActive,
    onBack: handleBack,
  });

  const handleOpenSettings = useLastCallback(() => {
    onClose();
    openSettingsWithState({ state: SettingsState.Assets });
  });

  function renderSearch() {
    return (
      <div
        className={buildClassName(styles.tokenSelectSearchWrapper, isTradeMode && styles.tokenSelectSearchWrapperTrade)}
      >
        <div
          className={buildClassName(
            styles.tokenSelectInputWrapper,
            isTradeMode && styles.tokenSelectInputWrapperTrade,
            searchClassName,
          )}
        >
          <i className={buildClassName(styles.tokenSelectSearchIcon, 'icon-search')} aria-hidden />
          <input
            ref={searchInputRef}
            name="token-search-modal"
            data-testid={isActive ? getTestId('token_picker_search') : undefined}
            className={styles.tokenSelectInput}
            onChange={(e) => setSearchValue(e.target.value)}
            placeholder={lang(isTradeMode ? 'Search' : 'Name or Address...')}
            value={searchValue}
          />
          <Transition
            name="fade"
            activeKey={isResetButtonVisible ? 0 : 1}
            className={styles.tokenSelectSearchResetWrapper}
          >
            {isResetButtonVisible && (
              <button
                type="button"
                className={styles.tokenSelectSearchReset}
                aria-label={lang('Clear')}
                onClick={resetSearch}
              >
                <i className={buildClassName(styles.tokenSelectSearchResetIcon, 'icon-close')} aria-hidden />
              </button>
            )}
          </Transition>
        </div>
      </div>
    );
  }

  function renderToken(currentToken: TokenType, isContentActive: boolean) {
    const isAvailable = Boolean(!shouldFilter || currentToken.canSwap);
    const descriptionText = isAvailable ? getChainNetworkName(currentToken.chain) : lang('Unavailable');

    const valueText = Number(currentToken.totalValue) > 0
      ? formatCurrency(currentToken.totalValue, shortBaseSymbol)
      : currentToken.price === 0
        ? lang('No Price')
        : lang('$token_price_value', {
          value: formatCurrency(currentToken.price, shortBaseSymbol, undefined, true),
        });

    return (
      <TokenRow
        key={currentToken.tokenId}
        isAvailable={isAvailable}
        isInactive={!isContentActive}
        isSensitiveDataHidden={isSensitiveDataHidden}
        isTradeMode={isTradeMode}
        withChainIcon
        descriptionText={descriptionText}
        token={currentToken}
        valueText={valueText}
        testId={isActive && isContentActive ? getTestId('token_selector_row') : undefined}
        onSelect={handleTokenClick}
      />
    );
  }

  function renderTokenGroup(
    tokens: TokenType[], isContentActive: boolean, title: string, shouldShowSettings?: boolean,
  ) {
    return (
      <div className={buildClassName(styles.tokenGroupContainer, isTradeMode && styles.tokenGroupContainerTrade)}>
        <div className={buildClassName(styles.tokenGroupHeader, isTradeMode && styles.tokenGroupHeaderTrade)}>
          <span className={buildClassName(styles.tokenGroupTitle, isTradeMode && styles.tokenGroupTitleAccent)}>
            {title}
          </span>
          {shouldShowSettings && (
            <span
              className={styles.tokenGroupAdditionalTitle}
              onClick={handleOpenSettings}
            >
              {lang('Settings')}
            </span>
          )}
        </div>
        {tokens.map((currentToken) => renderToken(currentToken, isContentActive))}
      </div>
    );
  }

  function renderTradeGroup(tokens: TokenType[], isContentActive: boolean, title?: string) {
    if (!tokens.length) return undefined;

    return title
      ? renderTokenGroup(tokens, isContentActive, title)
      : renderAllTokens(tokens, isContentActive);
  }

  function renderFiatGroup(isContentActive: boolean) {
    if (!visibleFiatCurrencies.length) return undefined;

    return (
      <div className={buildClassName(styles.tokenGroupContainer, styles.tokenGroupContainerTrade)}>
        <div className={buildClassName(styles.tokenGroupHeader, styles.tokenGroupHeaderTrade)}>
          <span className={buildClassName(styles.tokenGroupTitle, styles.tokenGroupTitleAccent)}>{lang('Fiat')}</span>
        </div>
        {visibleFiatCurrencies.map((currency) => (
          <FiatCurrencyRow
            key={currency}
            currency={currency}
            baseCurrency={baseCurrency}
            currencyRates={currencyRates}
            isInactive={!isContentActive}
            onSelect={handleFiatClick}
          />
        ))}
      </div>
    );
  }

  function renderAllTokens(tokens: TokenType[], isContentActive: boolean) {
    return (
      <div className={buildClassName(styles.tokenGroupContainer, isTradeMode && styles.tokenGroupContainerTrade)}>
        {tokens.map((currentToken) => renderToken(currentToken, isContentActive))}
      </div>
    );
  }

  function renderNotFound(shouldPlay: boolean) {
    return (
      <div className={styles.tokenNotFound}>
        <AnimatedIconWithPreview
          play={shouldPlay}
          tgsUrl={ANIMATED_STICKERS_PATHS.noData}
          previewUrl={ANIMATED_STICKERS_PATHS.noDataPreview}
          size={ANIMATED_STICKER_MIDDLE_SIZE_PX}
          noLoop={false}
          nonInteractive
        />
        <span className={styles.tokenNotFoundTitle}>{lang(error ?? 'Not Found')}</span>
        <span className={styles.tokenNotFoundDesc}>{lang('Try another keyword or address.')}</span>
      </div>
    );
  }

  function renderSearchResults(isContentActive: boolean, tokenToImport?: TokenType) {
    if (tokenToImport) {
      return (
        <div className={styles.tokenGroupContainer}>
          {renderToken(tokenToImport, isContentActive)}
        </div>
      );
    }

    return (
      <>
        <TokenRowSkeleton />
        <TokenRowSkeleton />
        <TokenRowSkeleton />
        <TokenRowSkeleton />
        <TokenRowSkeleton />
      </>
    );
  }

  function renderTokenGroups(isContentActive: boolean) {
    if (tradeSections) {
      const myGroup = renderTradeGroup(tradeSections.my, isContentActive, lang('My'));
      const externalGroup = visibleExternalBalance && renderTokenGroup(
        [visibleExternalBalance.token], isContentActive, visibleExternalBalance.title,
      );

      if (tradeDirection === 'buy') {
        return (
          <>
            {externalGroup}
            {renderFiatGroup(isContentActive)}
            {myGroup}
          </>
        );
      }

      return (
        <>
          {externalGroup}
          {myGroup}
          {renderFiatGroup(isContentActive)}
          {renderTradeGroup(tradeSections.stablecoins, isContentActive, lang('Stablecoins'))}
          {/* The remaining search matches go without a title, as in the native apps */}
          {renderTradeGroup(tradeSections.tokens, isContentActive, tradeQuery ? undefined : lang('Tokens'))}
        </>
      );
    }

    return (
      <>
        {!shouldHideMyTokens && renderTokenGroup(userTokensWithFilter, isContentActive, lang('MY'), !isFixedList)}
        {!isFixedList && renderTokenGroup(popularTokensWithFilter, isContentActive, lang('Popular'))}
      </>
    );
  }

  function renderContent(isContentActive: boolean, isFrom: boolean, currentKey: SearchState) {
    switch (currentKey) {
      case SearchState.Initial:
        return renderTokenGroups(isContentActive);
      case SearchState.Loading:
        return renderSearchResults(isContentActive);
      case SearchState.Search:
        return isTradeMode ? renderTokenGroups(isContentActive) : renderAllTokens(searchTokenList, isContentActive);
      case SearchState.TokenByAddress:
        return renderSearchResults(isContentActive, token);
      case SearchState.Empty:
        return renderNotFound(isContentActive);
    }
  }

  return (
    <>
      {!noHeader && (
        <ModalHeader
          title={lang(isTradeMode ? (tradeDirection === 'buy' ? 'Pay With' : 'You Receive') : 'Select Token')}
          titleTestId={isActive ? getTestId('token_selector_title') : undefined}
          onBackButtonClick={handleBack}
          onClose={onClose}
        />
      )}

      <div
        ref={scrollContainerRef}
        className={buildClassName(styles.tokenSelectContent, modalStyles.transitionFullWidth, 'custom-scroll')}
        onScroll={handleContentScroll}
      >
        {renderSearch()}
        {areCategoriesShown && (
          <CategoryTabs
            isActive={isActive}
            category={category}
            hasFiat={fiatCurrencies.length > 0}
            onChange={setCategory}
          />
        )}
        <Transition name="fade" activeKey={renderingKey}>
          {renderContent}
        </Transition>
      </div>
    </>
  );
}

export default memo(withGlobal<OwnProps>((global, ownProps): StateProps => {
  const { baseCurrency, isSensitiveDataHidden } = global.settings;
  const { isLoading, token, error } = global.settings.importToken ?? {};
  const { tokenInId, tokenOutId } = global.currentSwap ?? {};
  const { swapVersion } = global;
  const pairsByTokenId = global.swapPairs?.byTokenId;
  const listedTokens = ownProps.accountTokens
    ?? (ownProps.tokenIds && selectListedTokens(selectTokenInfoUserTokens(global), ownProps.tokenIds));
  const userTokens = listedTokens ?? selectAvailableUserForSwapTokens(global, ownProps.isSwapOut);
  const popularTokens = listedTokens ?? selectPopularTokens(global);
  const swapTokens = listedTokens ?? selectSwapTokens(global);
  const availableChains = selectCurrentAccount(global)?.byChain;
  const importedTokenIds = selectCurrentAccountSettings(global)?.importedTokenIds;

  return {
    baseCurrency,
    currencyRates: global.currencyRates,
    isLoading,
    token,
    error,
    pairsByTokenId,
    swapVersion,
    tokenInId,
    tokenOutId,
    userTokens,
    popularTokens,
    swapTokens,
    availableChains,
    importedTokenIds,
    isSensitiveDataHidden,
  };
})(TokenSelector));

/** The known tokens a caller lists, kept in the known tokens' order, which is by name */
const selectListedTokens = memoize((tokens: UserToken[] | undefined, tokenIds: string[]) => {
  const listed = new Set(tokenIds);

  return tokens?.filter(({ tokenId }) => listed.has(tokenId));
});

function getIsStablecoin(tokenId: string) {
  return getStablecoinTokenIds().has(tokenId);
}
