import React, { memo, useEffect, useMemo, useRef, useState } from '../../../../lib/teact/teact';
import { getActions, getGlobal, withGlobal } from '../../../../global';

import type { ApiChain, ApiNft, ApiNftCollection } from '../../../../api/types';
import type { IAnchorPosition } from '../../../../global/types';
import type { DropdownItem } from '../../../ui/Dropdown';

import {
  GETGEMS_BASE_MAINNET_URL,
  GETGEMS_BASE_TESTNET_URL,
  NFT_FRAGMENT_COLLECTIONS,
  RENEWABLE_TON_DNS_COLLECTIONS,
  TELEGRAM_GIFTS_SUPER_COLLECTION,
} from '../../../../config';
import {
  getIsNftInCollection,
  getVisibleCollectionNfts,
  resolveNftActionSelection,
} from '../../../../global/helpers/nfts';
import {
  selectCurrentAccountId,
  selectCurrentAccountState,
  selectIsCurrentAccountReadOnly,
} from '../../../../global/selectors';
import buildClassName from '../../../../util/buildClassName';
import captureEscKeyListener from '../../../../util/captureEscKeyListener';
import { formatRelativeDays, getCountDaysToDate } from '../../../../util/dateFormat';
import { getDomainsExpirationDate } from '../../../../util/dns';
import { compact } from '../../../../util/iteratees';
import { openUrl } from '../../../../util/openUrl';
import {
  getExplorerName,
  getExplorerNftCollectionUrl,
  getMarketplaceName,
  getMarketplaceNftCollectionUrl,
} from '../../../../util/url';

import useHistoryBack from '../../../../hooks/useHistoryBack';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import Button from '../../../ui/Button';
import DropdownMenu from '../../../ui/DropdownMenu';

import styles from './NftCollectionHeader.module.scss';

type MenuHandler = 'sendAll' | 'fragment' | 'marketplace' | 'explorer' | 'hideAll' | 'burnAll' | 'selectAll'
  | 'removeTab' | 'addTab' | 'renew';

interface OwnProps {
  collection: ApiNftCollection;
  isHidden?: boolean;
}

interface StateProps {
  accountId?: string;
  blacklistedNftAddresses?: string[];
  whitelistedNftAddresses?: string[];
  areUnverifiedNftsHidden?: boolean;
  nfts?: Record<string, ApiNft>;
  orderedAddresses?: string[];
  isTestnet?: boolean;
  isViewMode?: boolean;
  collectionTabs?: ApiNftCollection[];
  dnsExpiration?: Record<string, number>;
  selectedExplorerIds?: Partial<Record<ApiChain, string>>;
}

function NftCollectionHeader({
  accountId,
  collection,
  isHidden,
  nfts,
  orderedAddresses,
  isTestnet,
  isViewMode,
  collectionTabs,
  dnsExpiration,
  selectedExplorerIds,
  blacklistedNftAddresses,
  whitelistedNftAddresses,
  areUnverifiedNftsHidden,
}: OwnProps & StateProps) {
  const {
    closeNftCollection,
    selectNfts,
    startTransfer,
    burnNfts,
    openHideNftModal,
    addCollectionTab,
    removeCollectionTab,
    openDomainRenewalModal,
  } = getActions();

  const lang = useLang();
  const [menuAnchor, setMenuAnchor] = useState<IAnchorPosition>();
  const isMenuOpen = Boolean(menuAnchor);
  const ref = useRef<HTMLButtonElement>();
  const menuRef = useRef<HTMLDivElement>();
  const menuNftsRef = useRef<{ accountId: string; collection: ApiNftCollection; nfts: ApiNft[] }>();

  const isTelegramGifts = collection.chain === 'ton' && collection.address === TELEGRAM_GIFTS_SUPER_COLLECTION;

  const collectionNfts = useMemo(() => {
    if (!nfts) {
      return [];
    }

    return Object.values(nfts).filter((nft) => getIsNftInCollection(nft, collection));
  }, [collection, nfts]);

  const visibleNfts = useMemo(() => getVisibleCollectionNfts({
    nfts: { byAddress: nfts, orderedAddresses }, blacklistedNftAddresses, whitelistedNftAddresses,
  }, areUnverifiedNftsHidden, collection), [
    nfts, orderedAddresses, blacklistedNftAddresses, whitelistedNftAddresses, areUnverifiedNftsHidden, collection,
  ]);
  const canSelectAll = visibleNfts.some(({ isOnSale }) => !isOnSale);
  const canHideAll = visibleNfts.length > 0;

  const dnsExpireInDays = useMemo(() => {
    if (!RENEWABLE_TON_DNS_COLLECTIONS.has(collection.address)) return undefined;
    const date = getDomainsExpirationDate(collectionNfts, undefined, dnsExpiration);

    return date ? getCountDaysToDate(date) : undefined;
  }, [collectionNfts, collection, dnsExpiration]);

  const collectionName = isTelegramGifts
    ? lang('Telegram Gifts')
    : collectionNfts[0]?.collectionName || lang('Unnamed Collection');

  const selectedExplorerId = selectedExplorerIds?.[collection.chain];

  const menuItems: DropdownItem<MenuHandler>[] = useMemo(() => {
    const isInTabs = collectionTabs?.some((e) =>
      e.address === collection.address && e.chain === collection.chain,
    );

    return compact([
      !isViewMode && canSelectAll && {
        name: 'Send All',
        value: 'sendAll',
      } satisfies DropdownItem<MenuHandler>,
      collectionNfts?.[0]?.isOnFragment && {
        name: 'Fragment',
        value: 'fragment',
        fontIcon: 'external',
      } satisfies DropdownItem<MenuHandler>,
      getMarketplaceNftCollectionUrl(collection.chain, collection.address) && {
        name: getMarketplaceName(collection.chain),
        value: 'marketplace',
        fontIcon: 'external',
      },
      !isTelegramGifts && {
        name: getExplorerName(collection.chain, selectedExplorerId),
        value: 'explorer',
        fontIcon: 'external',
      },
      !isViewMode && canHideAll && RENEWABLE_TON_DNS_COLLECTIONS.has(collection.address) && {
        name: collectionNfts.length > 1 ? 'Renew All' : 'Renew',
        value: 'renew',
        description: dnsExpireInDays && dnsExpireInDays < 0
          ? (collectionNfts.length > 1 ? '$expired_many' : 'Expired')
          : lang(collectionNfts.length > 1 ? '$multiple_domains_expire %days%' : '$one_domain_expires %days%', {
            days: formatRelativeDays(lang, dnsExpireInDays!),
          }) as string,
      } satisfies DropdownItem<MenuHandler>,
      canHideAll && {
        name: 'Hide All',
        value: 'hideAll',
      } satisfies DropdownItem<MenuHandler>,
      !isViewMode && canSelectAll && {
        name: 'Burn All',
        value: 'burnAll',
        isDangerous: true,
      } satisfies DropdownItem<MenuHandler>, canSelectAll && {
        name: 'Select All',
        value: 'selectAll',
        withDelimiter: true,
      },
      {
        name: isInTabs ? lang('Remove Tab') : lang('Add Tab'),
        value: isInTabs ? 'removeTab' : 'addTab',
      },
    ]);
  }, [
    collectionNfts, collectionTabs, collection, dnsExpireInDays, isTelegramGifts, isViewMode, lang, selectedExplorerId,
    canSelectAll, canHideAll,
  ]);

  const handleBack = useLastCallback(() => {
    const global = getGlobal();
    if (accountId && selectCurrentAccountId(global) === accountId
      && selectCurrentAccountState(global)?.nfts?.currentCollection === collection) closeNftCollection();
  });

  useHistoryBack({
    isActive: !isHidden,
    onBack: handleBack,
  });

  useEffect(() => (isHidden ? undefined : captureEscKeyListener(handleBack)), [isHidden, handleBack]);

  const getTriggerElement = useLastCallback(() => ref.current);
  const getRootElement = useLastCallback(() => document.body);
  const getMenuElement = useLastCallback(() => menuRef.current);
  const getLayout = useLastCallback(() => ({ withPortal: true }));

  const handleMenuItemClick = useLastCallback((value: MenuHandler) => {
    const global = getGlobal();
    const account = selectCurrentAccountState(global);
    const menu = menuNftsRef.current;
    if (isHidden || !menu || menu.accountId !== accountId || menu.collection !== collection
      || selectCurrentAccountId(global) !== accountId
      || account?.nfts?.currentCollection !== collection) return;

    const getSelection = (includeOnSale = false) => {
      const filter = ({ isOnSale }: ApiNft) => includeOnSale || !isOnSale;
      const expected = menu.nfts.filter(filter);
      const eligible = getVisibleCollectionNfts(
        account, global.settings.areUnverifiedNftsHidden, collection,
      ).filter(filter);
      return expected.length === eligible.length ? resolveNftActionSelection(expected, eligible) : undefined;
    };

    switch (value) {
      case 'sendAll': {
        const selected = getSelection();
        if (selected && !selectIsCurrentAccountReadOnly(global)) startTransfer({ nfts: selected });

        break;
      }

      case 'marketplace': {
        if (isTelegramGifts) {
          const getgemsBaseUrl = isTestnet ? GETGEMS_BASE_TESTNET_URL : GETGEMS_BASE_MAINNET_URL;
          void openUrl(`${getgemsBaseUrl}top-gifts`);
          break;
        }
        const url = getMarketplaceNftCollectionUrl(
          collection.chain,
          collection.address,
          isTestnet,
        );
        if (url) {
          void openUrl(url);
        }

        break;
      }

      case 'explorer': {
        const url = getExplorerNftCollectionUrl(
          collection.chain,
          collection.address,
          isTestnet,
          selectedExplorerId,
        );
        if (url) {
          void openUrl(url);
        }

        break;
      }

      case 'fragment': {
        if (isTelegramGifts) {
          void openUrl('https://fragment.com/gifts');
        } else if (collection.address === NFT_FRAGMENT_COLLECTIONS[0]) {
          void openUrl('https://fragment.com/numbers');
        } else if (collection.address === NFT_FRAGMENT_COLLECTIONS[1]) {
          void openUrl('https://fragment.com');
        } else {
          const collectionSlug = collectionName.toLowerCase().replace(/\W/g, '').replace(/s$/, '');
          void openUrl(`https://fragment.com/gifts/${collectionSlug}`);
        }

        break;
      }

      case 'selectAll': {
        const selected = getSelection();
        if (selected) selectNfts({ nfts: selected });

        break;
      }

      case 'burnAll': {
        const selected = getSelection();
        if (selected && !selectIsCurrentAccountReadOnly(global)) burnNfts({ nfts: selected });

        break;
      }

      case 'hideAll': {
        const selected = getSelection(true);
        if (selected) openHideNftModal({ addresses: selected.map(({ address }) => address), isCollection: true });

        break;
      }

      case 'addTab': {
        addCollectionTab({ collection });

        break;
      }

      case 'removeTab': {
        closeNftCollection();
        removeCollectionTab({ collection });

        break;
      }

      case 'renew': {
        const selected = getSelection(true);
        if (selected && !selectIsCurrentAccountReadOnly(global)) {
          openDomainRenewalModal({ addresses: selected.map(({ address }) => address) });
        }
        break;
      }
    }
  });

  const handleMenuOpen = useLastCallback(() => {
    if (!accountId) return;
    menuNftsRef.current = { accountId, collection, nfts: visibleNfts };
    const { left, right, bottom: y } = ref.current!.getBoundingClientRect();
    // RTL: mirror the anchor edge
    const x = lang.isRtl ? left : right;
    setMenuAnchor({ x, y });
  });

  const handleMenuClose = useLastCallback(() => {
    setMenuAnchor(undefined);
  });

  return (
    <div className={styles.root}>
      <Button
        isSimple
        isText
        ariaLabel={lang('Back')}
        className={styles.backButton}
        onClick={handleBack}
      >
        <i className={buildClassName(styles.backIcon, 'icon-chevron-left')} aria-hidden />
      </Button>

      <div className={styles.content}>
        <div className={styles.title}>{collectionName}</div>
        <div className={styles.amount}>
          {lang('%amount% NFTs', collectionNfts.length, 'i')}
        </div>
      </div>

      <Button isSimple ref={ref} className={styles.menuButton} onClick={handleMenuOpen} ariaLabel={lang('Open Menu')}>
        <i className="icon-menu-dots" aria-hidden />
      </Button>
      <DropdownMenu
        isOpen={isMenuOpen}
        ref={menuRef}
        withPortal
        shouldTranslateOptions
        menuPositionX="right"
        menuAnchor={menuAnchor}
        getTriggerElement={getTriggerElement}
        getRootElement={getRootElement}
        getMenuElement={getMenuElement}
        getLayout={getLayout}
        buttonClassName={styles.menuItem}
        bubbleClassName={styles.menu}
        itemDescriptionClassName={styles.menuItemDescription}
        items={menuItems}
        onSelect={handleMenuItemClick}
        onClose={handleMenuClose}
      />
    </div>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const {
    byAddress: nfts,
    orderedAddresses,
    collectionTabs,
    dnsExpiration,
  } = selectCurrentAccountState(global)?.nfts || {};
  const { blacklistedNftAddresses, whitelistedNftAddresses } = selectCurrentAccountState(global) || {};

  return {
    accountId: selectCurrentAccountId(global),
    blacklistedNftAddresses,
    whitelistedNftAddresses,
    areUnverifiedNftsHidden: global.settings.areUnverifiedNftsHidden,
    nfts,
    orderedAddresses,
    isTestnet: global.settings.isTestnet,
    isViewMode: selectIsCurrentAccountReadOnly(global),
    collectionTabs,
    dnsExpiration,
    selectedExplorerIds: global.settings.selectedExplorerIds,
  };
})(NftCollectionHeader));
