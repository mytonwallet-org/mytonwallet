import React, {
  memo, useMemo, useRef, useState,
} from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type { ApiBaseCurrency, ApiChain, ApiCurrencyRates, ApiNft, ApiStakingState } from '../../api/types';
import { SettingsState, type UserToken } from '../../global/types';

import { CURRENCIES, TINY_TRANSFER_MAX_COST, TOKEN_CHANGE_THRESHOLDS } from '../../config';
import { getIsNftHideable } from '../../global/helpers/nfts';
import {
  selectAccountStakingStates,
  selectCurrentAccountChainDisplay,
  selectCurrentAccountId,
  selectCurrentAccountSettings,
  selectCurrentAccountState,
  selectCurrentAccountTokens,
  selectHasLocalizedTokenNames,
} from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { getChainTitle } from '../../util/chain';
import { formatPercent } from '../../util/formatNumber';
import getTestId from '../../util/getTestId';
import { MEMO_EMPTY_ARRAY } from '../../util/memo';
import getChainNetworkIcon from '../../util/swap/getChainNetworkIcon';

import useHistoryBack from '../../hooks/useHistoryBack';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useScrolledState from '../../hooks/useScrolledState';
import useTokensWithStaking from '../../hooks/useTokensWithStaking';

import Dropdown, { type DropdownItem } from '../ui/Dropdown';
import IconWithTooltip from '../ui/IconWithTooltip';
import Switcher from '../ui/Switcher';
import SettingsHeader from './SettingsHeader';
import SettingsTokens from './SettingsTokens';

import styles from './Settings.module.scss';

const MAX_STACKED_CHAINS = 10;

interface OwnProps {
  isActive?: boolean;
  onBackClick: NoneToVoidFunction;
}

interface StateProps {
  isInvestorViewEnabled?: boolean;
  areTinyTransfersHidden?: boolean;
  areUnverifiedNftsHidden?: boolean;
  areTokensWithNoCostHidden?: boolean;
  areTokenNamesLocalized?: boolean;
  hasLocalizedTokenNames?: boolean;
  areChainBadgesShown?: boolean;
  tokenChangeThreshold: number;
  isSensitiveDataHidden?: true;
  baseCurrency: ApiBaseCurrency;
  tokens?: UserToken[];
  pinnedItemIds?: string[];
  alwaysHiddenItemIds?: string[];
  accountChainCount: number;
  visibleChains: ApiChain[];
  nftsByAddress?: Record<string, ApiNft>;
  blacklistedNftAddresses: string[];
  whitelistedNftAddresses: string[];
  states?: ApiStakingState[];
  currencyRates?: ApiCurrencyRates;
}

function SettingsAssets({
  isActive,
  isInvestorViewEnabled,
  isSensitiveDataHidden,
  areTinyTransfersHidden,
  areUnverifiedNftsHidden,
  areTokensWithNoCostHidden,
  areTokenNamesLocalized,
  hasLocalizedTokenNames,
  areChainBadgesShown,
  tokenChangeThreshold,
  baseCurrency,
  tokens,
  pinnedItemIds,
  alwaysHiddenItemIds = MEMO_EMPTY_ARRAY,
  accountChainCount,
  visibleChains,
  nftsByAddress,
  blacklistedNftAddresses,
  whitelistedNftAddresses,
  states,
  currencyRates,
  onBackClick,
}: OwnProps & StateProps) {
  const {
    toggleTinyTransfersHidden,
    toggleUnverifiedNftsHidden,
    toggleLocalizedTokenNames,
    toggleChainBadges,
    toggleInvestorView,
    toggleTokensWithNoCost,
    changeBaseCurrency,
    setTokenChangeThreshold,
    setSettingsState,
  } = getActions();

  const lang = useLang();

  const scrollContainerRef = useRef<HTMLDivElement>();

  const tokensWithStaking = useTokensWithStaking({
    tokens,
    states,
    baseCurrency,
    currencyRates,
    pinnedItemIds,
    alwaysHiddenItemIds,
  });

  useHistoryBack({ isActive, onBack: onBackClick });

  const {
    handleScroll: handleContentScroll,
    isScrolled,
  } = useScrolledState();

  const currencyItems = useMemo<DropdownItem<ApiBaseCurrency>[]>(() => (
    Object.entries(CURRENCIES)
      .map(([currency, { name }]) => ({ value: currency as keyof typeof CURRENCIES, name }))
  ), []);

  const changeThresholdItems = useMemo<DropdownItem[]>(() => (
    TOKEN_CHANGE_THRESHOLDS.map((threshold) => ({
      value: String(threshold),
      name: threshold ? formatPercent(threshold) : lang('$settings_token_change_threshold_off'),
    }))
  ), [lang]);

  const handleTinyTransfersHiddenToggle = useLastCallback(() => {
    toggleTinyTransfersHidden({ isEnabled: !areTinyTransfersHidden });
  });

  const handleUnverifiedNftsHiddenToggle = useLastCallback(() => {
    toggleUnverifiedNftsHidden({ isEnabled: !areUnverifiedNftsHidden });
  });

  const handleLocalizedTokenNamesToggle = useLastCallback(() => {
    toggleLocalizedTokenNames({ isEnabled: !areTokenNamesLocalized });
  });

  const handleInvestorViewToggle = useLastCallback(() => {
    toggleInvestorView({ isEnabled: !isInvestorViewEnabled });
  });

  const handleOpenHiddenNfts = useLastCallback(() => {
    setSettingsState({ state: SettingsState.HiddenNfts });
  });

  const handleOpenChains = useLastCallback(() => {
    setSettingsState({ state: SettingsState.Chains });
  });

  const handleChainBadgesToggle = useLastCallback(() => {
    toggleChainBadges({ isEnabled: !areChainBadgesShown });
  });

  // Collapse into the badge only when it hides at least two chains
  const { stackedChains, collapsedChainCount } = useMemo(() => {
    const stacked = visibleChains.length > MAX_STACKED_CHAINS + 1
      ? visibleChains.slice(0, MAX_STACKED_CHAINS)
      : visibleChains;

    return { stackedChains: stacked, collapsedChainCount: visibleChains.length - stacked.length };
  }, [visibleChains]);

  const handleTokensWithNoPriceToggle = useLastCallback(() => {
    toggleTokensWithNoCost({ isEnabled: !areTokensWithNoCostHidden });
  });

  const handleChangeThresholdChange = useLastCallback((threshold: string) => {
    setTokenChangeThreshold({ threshold: Number(threshold) });
  });

  const [localBaseCurrency, setLocalBaseCurrency] = useState(baseCurrency);

  const handleBaseCurrencyChange = useLastCallback((currency: ApiBaseCurrency) => {
    setLocalBaseCurrency(currency);
    changeBaseCurrency({ currency });
  });

  const {
    shouldRenderHiddenNftsSection,
    hiddenNftsCount,
  } = useMemo(() => {
    const nfts = Object.values(nftsByAddress || {});
    const blacklistedAddressesSet = new Set(blacklistedNftAddresses);
    const whitelistedAddressesSet = new Set(whitelistedNftAddresses);
    const getIsHideable = (nft: ApiNft) => getIsNftHideable(nft, blacklistedAddressesSet, areUnverifiedNftsHidden);
    const shouldRender = nfts.some(getIsHideable);
    const hiddenNfts = nfts.filter(
      (nft) => !whitelistedAddressesSet.has(nft.address) && getIsHideable(nft),
    );

    return {
      shouldRenderHiddenNftsSection: shouldRender,
      hiddenNftsCount: hiddenNfts.length,
    };
  }, [nftsByAddress, blacklistedNftAddresses, whitelistedNftAddresses, areUnverifiedNftsHidden]);

  return (
    <div className={styles.slide}>
      <SettingsHeader title={lang('Assets & Activity')} isScrolled={isScrolled} onBackClick={onBackClick} />

      <div
        className={buildClassName(styles.content, 'custom-scroll')}
        onScroll={handleContentScroll}
        ref={scrollContainerRef}
      >
        <div className={styles.settingsBlock}>
          <Dropdown
            label={lang('Base Currency')}
            testId={getTestId('assets_base_currency')}
            items={currencyItems}
            selectedValue={baseCurrency}
            theme="light"
            shouldTranslateOptions
            className={buildClassName(styles.item, styles.item_small)}
            onChange={handleBaseCurrencyChange}
            isLoading={localBaseCurrency !== baseCurrency}
          />
          <div className={buildClassName(styles.item, styles.item_small)} onClick={handleInvestorViewToggle}>
            <div>
              <span className={styles.itemTitle}>{lang('Investor View')}</span>
              {' '}
              <IconWithTooltip
                message={lang('Focus on asset value rather than current balance')}
                iconClassName={styles.iconQuestion}
              />
            </div>

            <Switcher
              className={styles.menuSwitcher}
              label={lang('Investor View')}
              checked={isInvestorViewEnabled}
            />
          </div>
          <div
            className={buildClassName(styles.item, styles.item_small)}
            data-testid={getTestId('assets_hide_tiny_transfers')}
            onClick={handleTinyTransfersHiddenToggle}
          >
            <div>
              <span className={styles.itemTitle}>{lang('Hide Tiny Transfers and Spam')}</span>
              {' '}
              <IconWithTooltip
                message={
                  lang(
                    '$tiny_transfers_help',
                    { value: TINY_TRANSFER_MAX_COST },
                  ) as string
                }
                tooltipClassName={buildClassName(styles.wideTooltip)}
                iconClassName={styles.iconQuestion}
              />
            </div>

            <Switcher
              className={styles.menuSwitcher}
              label={lang('Hide Tiny Transfers and Spam')}
              checked={areTinyTransfersHidden}
            />
          </div>
          <div
            className={buildClassName(styles.item, styles.item_small)}
            data-testid={getTestId('assets_hide_unverified_nfts')}
            onClick={handleUnverifiedNftsHiddenToggle}
          >
            <span className={styles.itemTitle}>{lang('Hide Unverified NFTs')}</span>

            <Switcher
              className={styles.menuSwitcher}
              label={lang('Hide Unverified NFTs')}
              checked={areUnverifiedNftsHidden}
            />
          </div>
        </div>
        {
          shouldRenderHiddenNftsSection && (
            <div className={styles.settingsBlock}>
              <div
                className={buildClassName(styles.item, styles.item_small)}
                data-testid={getTestId('assets_hidden_nfts')}
                onClick={handleOpenHiddenNfts}
              >
                <span className={styles.itemTitle}>{lang('Hidden NFTs')}</span>
                <div className={styles.itemInfo}>
                  {hiddenNftsCount}
                  <i className={buildClassName(styles.iconChevronRight, 'icon-chevron-right')} aria-hidden />
                </div>
              </div>
            </div>
          )
        }
        {accountChainCount > 1 && (
          <>
            <p className={styles.blockTitle}>{lang('Blockchains')}</p>
            <div className={buildClassName(styles.settingsBlock, styles.settingsBlockWithDescription)}>
              <div
                className={buildClassName(styles.item, styles.item_small)}
                data-testid={getTestId('assets_blockchains')}
                onClick={handleOpenChains}
              >
                <div className={styles.chainIconList}>
                  {stackedChains.map((chain) => (
                    <img
                      key={chain}
                      src={getChainNetworkIcon(chain)}
                      alt={getChainTitle(chain)}
                      className={styles.stackedChainIcon}
                    />
                  ))}
                  {collapsedChainCount > 0 && (
                    <span className={styles.stackedChainMore}>
                      +{collapsedChainCount}
                    </span>
                  )}
                </div>
                <i className={buildClassName(styles.iconChevronRight, 'icon-chevron-right')} aria-hidden />
              </div>
              <div className={buildClassName(styles.item, styles.item_small)} onClick={handleChainBadgesToggle}>
                <span className={styles.itemTitle}>{lang('Blockchain Badges')}</span>

                <Switcher
                  className={styles.menuSwitcher}
                  label={lang('Blockchain Badges')}
                  checked={areChainBadgesShown}
                />
              </div>
            </div>
            <p className={styles.blockDescription}>{lang('$settings_blockchain_badges_description')}</p>
          </>
        )}
        <p className={styles.blockTitle}>{lang('Token Settings')}</p>
        <div className={styles.settingsBlock}>
          <div className={buildClassName(styles.item, styles.item_small)} onClick={handleTokensWithNoPriceToggle}>
            <div>
              <span className={styles.itemTitle}>{lang('Hide Tokens With No Cost')}</span>
              {' '}
              <IconWithTooltip
                message={
                  lang(
                    '$hide_tokens_no_cost_help',
                    { value: TINY_TRANSFER_MAX_COST },
                  ) as string
                }
                tooltipClassName={buildClassName(styles.wideTooltip)}
                iconClassName={styles.iconQuestion}
              />
            </div>

            <Switcher
              className={styles.menuSwitcher}
              label={lang('Hide Tokens With No Cost')}
              checked={areTokensWithNoCostHidden}
            />
          </div>
          {hasLocalizedTokenNames && (
            <div className={buildClassName(styles.item, styles.item_small)} onClick={handleLocalizedTokenNamesToggle}>
              <span className={styles.itemTitle}>{lang('Localized Token Names')}</span>

              <Switcher
                className={styles.menuSwitcher}
                label={lang('Localized Token Names')}
                checked={areTokenNamesLocalized}
              />
            </div>
          )}
        </div>
        <div className={buildClassName(styles.settingsBlock, styles.settingsBlockWithDescription)}>
          <Dropdown
            label={lang('$settings_token_change_threshold')}
            testId={getTestId('assets_change_threshold')}
            items={changeThresholdItems}
            selectedValue={String(tokenChangeThreshold)}
            theme="light"
            className={buildClassName(styles.item, styles.item_small)}
            onChange={handleChangeThresholdChange}
          />
        </div>
        <p className={styles.blockDescription}>{lang('$settings_token_change_threshold_description')}</p>

        <SettingsTokens
          isActive={isActive}
          isSensitiveDataHidden={isSensitiveDataHidden}
          areTokenNamesLocalized={areTokenNamesLocalized}
          tokens={tokensWithStaking}
          pinnedItemIds={pinnedItemIds}
          baseCurrency={baseCurrency}
        />
      </div>
    </div>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const {
    isInvestorViewEnabled,
    areTinyTransfersHidden,
    areUnverifiedNftsHidden,
    areTokensWithNoCostHidden,
    areTokenNamesLocalized,
    areChainBadgesShown,
    tokenChangeThreshold,
    baseCurrency,
    isSensitiveDataHidden,
  } = global.settings;

  const { pinnedItemIds, alwaysHiddenItemIds } = selectCurrentAccountSettings(global) ?? {};
  const { defaultOrder, visibleChains } = selectCurrentAccountChainDisplay(global) ?? {};

  const currentAccountId = selectCurrentAccountId(global);
  const {
    blacklistedNftAddresses = MEMO_EMPTY_ARRAY,
    whitelistedNftAddresses = MEMO_EMPTY_ARRAY,
    nfts: {
      byAddress: nftsByAddress,
    } = {},
  } = selectCurrentAccountState(global) || {};

  return {
    isInvestorViewEnabled,
    areTinyTransfersHidden,
    areUnverifiedNftsHidden,
    areTokensWithNoCostHidden,
    areTokenNamesLocalized,
    hasLocalizedTokenNames: selectHasLocalizedTokenNames(global),
    areChainBadgesShown,
    tokenChangeThreshold,
    baseCurrency,
    tokens: selectCurrentAccountTokens(global),
    pinnedItemIds,
    alwaysHiddenItemIds,
    accountChainCount: defaultOrder?.length ?? 0,
    visibleChains: visibleChains ?? MEMO_EMPTY_ARRAY,
    nftsByAddress,
    blacklistedNftAddresses,
    whitelistedNftAddresses,
    isSensitiveDataHidden,
    states: selectAccountStakingStates(global, currentAccountId!),
    currencyRates: global.currencyRates,
  };
})(SettingsAssets));
