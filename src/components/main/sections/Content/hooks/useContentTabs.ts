import { useEffect, useMemo, useRef } from '../../../../../lib/teact/teact';
import { getActions, getGlobal } from '../../../../../global';

import type { ApiChain, ApiNft, ApiNftCollection, ApiStakingState } from '../../../../../api/types';
import type { DropdownItem } from '../../../../ui/Dropdown';
import type { TabWithProperties } from '../../../../ui/TabList';
import { type Account, ContentTab, SettingsState } from '../../../../../global/types';

import { DEFAULT_CHAIN, STAKING_POSITION_ID_PREFIX } from '../../../../../config';
import { selectCurrentAccountState } from '../../../../../global/selectors';
import { getChainsSupportingNft, getOrderedAccountChains } from '../../../../../util/chain';
import { compact } from '../../../../../util/iteratees';
import { getIsActiveStakingState } from '../../../../../util/staking';
import useNftCollectionMenuItems, { HIDDEN_NFTS_VALUE } from './useNftCollectionMenuItems';

import useEffectOnce from '../../../../../hooks/useEffectOnce';
import useLang from '../../../../../hooks/useLang';
import useLastCallback from '../../../../../hooks/useLastCallback';
import useSyncEffect from '../../../../../hooks/useSyncEffect';

const MAIN_CONTENT_TABS_LENGTH = Object.values(ContentTab).length / 2;

interface OwnProps {
  byChain?: Account['byChain'];
  nfts?: Record<string, ApiNft>;
  blacklistedNftAddresses?: string[];
  whitelistedNftAddresses?: string[];
  areUnverifiedNftsHidden?: boolean;
  collectionTabs?: ApiNftCollection[];
  activeContentTab?: ContentTab;
  activityReturnContentTab?: ContentTab;
  currentCollection?: ApiNftCollection;
  currentTokenId?: string;
  states?: ApiStakingState[];
  hasVesting: boolean;
  alwaysHiddenItemIds?: string[];
  tokensCount: number;
}

export default function useContentTabs({
  byChain,
  nfts,
  blacklistedNftAddresses,
  whitelistedNftAddresses,
  areUnverifiedNftsHidden,
  collectionTabs,
  activeContentTab,
  activityReturnContentTab,
  currentCollection,
  currentTokenId,
  states,
  hasVesting,
  alwaysHiddenItemIds,
  tokensCount,
}: OwnProps) {
  const {
    selectToken,
    showTokenActivity,
    setActiveContentTab,
    openNftCollection,
    closeNftCollection,
    openSettingsWithState,
  } = getActions();

  const lang = useLang();
  const activeNftKeyRef = useRef(0);

  const numberOfStaking = useMemo(() => {
    if (!states) return 0;

    const hiddenTokenIds = new Set(alwaysHiddenItemIds);
    return states
      .filter(getIsActiveStakingState)
      .filter((state) => !hiddenTokenIds.has(`${STAKING_POSITION_ID_PREFIX}${state.tokenId}`))
      .length;
  }, [states, alwaysHiddenItemIds]);

  // Forces the NFT subtree to remount on every collection switch so that
  // virtualization/scroll state from the previous collection is discarded.
  // Incrementing (rather than toggling) keeps the key unique across rapid
  // switches between three or more collections within a single `Transition` cycle.
  useSyncEffect(() => {
    if (currentCollection) {
      activeNftKeyRef.current += 1;
    } else {
      activeNftKeyRef.current = 0;
    }
  }, [currentCollection]);

  const handleNftsMenuButtonClick = useLastCallback((value: string) => {
    if (value === HIDDEN_NFTS_VALUE) {
      openSettingsWithState({ state: SettingsState.HiddenNfts });
    } else {
      const [address, chain] = parseCollectionId(value);
      openNftCollection({ chain: chain || DEFAULT_CHAIN, address }, { forceOnHeavyAnimation: true });
    }
  });

  const collections = useNftCollectionMenuItems({
    nfts,
    blacklistedNftAddresses,
    whitelistedNftAddresses,
    areUnverifiedNftsHidden,
  });
  const {
    items: nftCollections,
    nameByKey: nftCollectionNameByKey,
    shouldRenderHiddenNftsSection,
  } = collections;

  const visibleCollectionTabs = useMemo(() => (
    collectionTabs?.filter((tab) => nftCollectionNameByKey.has(`${tab.chain}_${tab.address}`)) ?? []
  ), [collectionTabs, nftCollectionNameByKey]);

  // Auto close collection when all nfts of this collection have left the wallet
  useEffect(() => {
    if (!currentCollection) return;
    const key = `${currentCollection.chain}_${currentCollection.address}`;
    if (!nftCollectionNameByKey.has(key)) {
      closeNftCollection();
    }
  }, [currentCollection, nftCollectionNameByKey, closeNftCollection]);

  const totalTokensAmount = tokensCount + (hasVesting ? 1 : 0) + numberOfStaking;

  const [mainContentTabsCount, tabs] = useMemo(() => {
    const nftChains = getChainsSupportingNft();
    const doesSupportNft = byChain && getOrderedAccountChains(byChain).some((chain) => nftChains.has(chain));

    const mainContentTabs = compact([
      { id: ContentTab.Assets, title: lang('Assets') },
      { id: ContentTab.Activity, title: lang('Activity') },
      doesSupportNft && {
        id: ContentTab.Nft,
        title: lang('Collectibles'),
        menuItems: shouldRenderHiddenNftsSection
          ? [
            ...nftCollections,
            {
              name: lang('Hidden NFTs'),
              value: HIDDEN_NFTS_VALUE,
              withDelimiter: true,
            } as DropdownItem,
          ]
          : nftCollections,
        onMenuItemClick: handleNftsMenuButtonClick,
      },
    ]);

    const collectionTabsItems = compact(visibleCollectionTabs.map((tab, index) => {
      const name = nftCollectionNameByKey.get(`${tab.chain}_${tab.address}`);
      if (!name) return undefined;

      return {
        id: MAIN_CONTENT_TABS_LENGTH + index,
        title: name,
      };
    }));

    return [
      mainContentTabs.length,
      [...mainContentTabs, ...collectionTabsItems] as TabWithProperties<ContentTab>[],
    ] as const;
  }, [
    visibleCollectionTabs, byChain, lang, nftCollections, nftCollectionNameByKey, shouldRenderHiddenNftsSection,
  ]);

  const activeTabIndex = useMemo(
    () => {
      const tabIndex = tabs.findIndex((tab) => tab.id === activeContentTab);

      // `activeContentTab` can hold a value that is not a visible tab (`Overview` or an overlay section
      // like `Agent`), so fall back to the first tab by index
      return tabIndex === -1 ? 0 : tabIndex;
    },
    [tabs, activeContentTab],
  );

  const contentTransitionKey = useMemo(() => {
    if (!currentCollection || tabs[activeTabIndex].id === ContentTab.Nft) return activeTabIndex;

    const nftCollectionIndex = visibleCollectionTabs.findIndex((e) => e.address === currentCollection.address);

    return nftCollectionIndex === -1 ? activeTabIndex : mainContentTabsCount + nftCollectionIndex;
  }, [activeTabIndex, visibleCollectionTabs, currentCollection, mainContentTabsCount, tabs]);

  useEffectOnce(() => {
    // In portrait `activeContentTab` is the tab under an open token, which a market token leaves empty,
    // so only the stored tab tells whether the wallet still has to choose one
    if (selectCurrentAccountState(getGlobal())?.activeContentTab !== undefined) return;

    setActiveContentTab({ tab: currentTokenId !== undefined ? ContentTab.Activity : ContentTab.Overview });
  });

  const handleHeaderBackClick = useLastCallback(() => {
    // `activityReturnContentTab` stays stored after a token closes, so it counts only while a token is open
    const returnTab = currentTokenId !== undefined
      && activeContentTab === ContentTab.Activity
      && activityReturnContentTab !== undefined
      ? activityReturnContentTab
      : ContentTab.Overview;
    selectToken({ tokenId: undefined }, { forceOnHeavyAnimation: true });
    setActiveContentTab({ tab: returnTab });
  });

  const handleSwitchTab = useLastCallback((tab: ContentTab) => {
    const tabIndex = tabs.findIndex(({ id }) => id === tab);
    if (tabIndex >= mainContentTabsCount) {
      const collection = visibleCollectionTabs[tabIndex - mainContentTabsCount];
      openNftCollection(collection, { forceOnHeavyAnimation: true });
      return;
    }

    selectToken({ tokenId: undefined }, { forceOnHeavyAnimation: true });

    // The default screen is Overview, not Assets
    const targetTab = tab === ContentTab.Assets ? ContentTab.Overview : tab;
    setActiveContentTab({ tab: targetTab });
  });

  const handleClickAsset = useLastCallback((tokenId: string) => {
    showTokenActivity({ tokenId, returnTab: ContentTab.Assets });
  });

  return {
    tabs,
    mainContentTabsCount,
    activeTabIndex,
    contentTransitionKey,
    collections,
    visibleCollectionTabs,
    totalTokensAmount,
    backHeaderTitle: lang(getBackHeaderTitle(activeContentTab)),
    activeNftKey: activeNftKeyRef.current,
    handleSwitchTab,
    handleHeaderBackClick,
    handleClickAsset,
  };
}

function getBackHeaderTitle(tab?: ContentTab) {
  switch (tab) {
    case ContentTab.Activity:
      return 'Activity';
    case ContentTab.Nft:
      return 'Collectibles';
    default:
      return 'Assets';
  }
}

function parseCollectionId(id: string) {
  return id.split('@') as [address: string, chain: ApiChain];
}
