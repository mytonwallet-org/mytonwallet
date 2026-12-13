import React, {
  memo, useEffect, useMemo, useRef, useState,
} from '../../../../lib/teact/teact';
import { getActions, getGlobal, withGlobal } from '../../../../global';

import type { ApiNft, ApiNftCollection } from '../../../../api/types';
import { type IAnchorPosition } from '../../../../global/types';

import { getVisibleCollectionNfts, resolveNftActionSelection } from '../../../../global/helpers/nfts';
import {
  selectCurrentAccountId,
  selectCurrentAccountState,
  selectIsCurrentAccountReadOnly,
} from '../../../../global/selectors';
import buildClassName from '../../../../util/buildClassName';
import captureEscKeyListener from '../../../../util/captureEscKeyListener';
import { formatRelativeDays, getCountDaysToDate } from '../../../../util/dateFormat';
import { getDomainsExpirationDate, isRenewableDnsNft } from '../../../../util/dns';
import { compact } from '../../../../util/iteratees';

import useHistoryBack from '../../../../hooks/useHistoryBack';
import useLang from '../../../../hooks/useLang';
import useLastCallback from '../../../../hooks/useLastCallback';

import Button from '../../../ui/Button';
import { type DropdownItem } from '../../../ui/Dropdown';
import DropdownMenu from '../../../ui/DropdownMenu';

import styles from './NftCollectionHeader.module.scss';

type MenuHandler = 'send' | 'hide' | 'renew' | 'burn' | 'select-all';

interface StateProps {
  accountId?: string;
  isViewMode: boolean;
  byAddress?: Record<string, ApiNft>;
  dnsExpiration?: Record<string, number>;
  selectedNfts?: ApiNft[];
  currentCollection?: ApiNftCollection;
}

function NftSelectionHeader({
  accountId, isViewMode, selectedNfts, byAddress, dnsExpiration, currentCollection,
}: StateProps) {
  const {
    selectAllNfts, clearNftsSelection, startTransfer, burnNfts, openHideNftModal, openDomainRenewalModal,
  } = getActions();

  const lang = useLang();
  const amount = selectedNfts?.length ?? 1;
  const isActive = Boolean(selectedNfts?.length);
  const areAllSelectedRenewableDns = useMemo(() => {
    return selectedNfts?.length
      ? selectedNfts.every((nft) => isRenewableDnsNft(byAddress?.[nft.address]))
      : false;
  }, [byAddress, selectedNfts]);
  const dnsExpireInDays = useMemo(() => {
    if (!areAllSelectedRenewableDns) return undefined;
    const date = getDomainsExpirationDate(selectedNfts ?? [], byAddress, dnsExpiration);

    return date ? getCountDaysToDate(date) : undefined;
  }, [areAllSelectedRenewableDns, dnsExpiration, selectedNfts, byAddress]);
  const tonDnsMultiSelected = (selectedNfts?.length ?? 0) > 1;

  const canTransferSelection = Boolean(selectedNfts?.length && selectedNfts.every(({ address, chain }) => {
    const current = byAddress?.[address];
    return chain === selectedNfts[0].chain && current?.chain === chain && !current.isOnSale;
  }));

  const clearCurrentSelection = useLastCallback(() => {
    const global = getGlobal();
    if (accountId && selectCurrentAccountId(global) === accountId
      && selectCurrentAccountState(global)?.nfts?.currentCollection === currentCollection) clearNftsSelection();
  });

  useHistoryBack({
    isActive,
    onBack: clearCurrentSelection,
  });

  useEffect(() => (
    isActive ? captureEscKeyListener(clearCurrentSelection) : undefined
  ), [isActive, clearCurrentSelection]);

  const menuItems: DropdownItem<MenuHandler>[] = useMemo(() => {
    return compact([
      !isViewMode && canTransferSelection && {
        name: 'Send',
        value: 'send',
      },
      !isViewMode && areAllSelectedRenewableDns && {
        name: tonDnsMultiSelected ? 'Renew All' : 'Renew',
        value: 'renew',
        description: dnsExpireInDays && dnsExpireInDays < 0
          ? (tonDnsMultiSelected ? '$expired_many' : 'Expired')
          : lang(tonDnsMultiSelected ? '$multiple_domains_expire %days%' : '$one_domain_expires %days%', {
            days: formatRelativeDays(lang, dnsExpireInDays!),
          }) as string,
      } satisfies DropdownItem<MenuHandler>,
      {
        name: 'Hide',
        value: 'hide',
      } satisfies DropdownItem<MenuHandler>,
      !isViewMode && canTransferSelection && {
        name: 'Burn',
        value: 'burn',
        isDangerous: true,
      } satisfies DropdownItem<MenuHandler>, {
        name: 'Select All',
        value: 'select-all',
        withDelimiter: true,
      },
    ]);
  }, [areAllSelectedRenewableDns, canTransferSelection, dnsExpireInDays, isViewMode, lang, tonDnsMultiSelected]);

  const [menuAnchor, setMenuAnchor] = useState<IAnchorPosition>();
  const isMenuOpen = Boolean(menuAnchor);
  const ref = useRef<HTMLButtonElement>();
  const menuRef = useRef<HTMLDivElement>();
  const menuSelectionRef = useRef<{ accountId: string; collection?: ApiNftCollection; nfts?: ApiNft[] }>();
  const handleMenuOpen = useLastCallback(() => {
    if (!accountId) return;
    menuSelectionRef.current = { accountId, collection: currentCollection, nfts: selectedNfts };
    const { left, right, bottom: y } = ref.current!.getBoundingClientRect();
    // RTL: mirror the anchor edge
    const x = lang.isRtl ? left : right;
    setMenuAnchor({ x, y });
  });
  const handleMenuClose = useLastCallback(() => {
    setMenuAnchor(undefined);
  });
  const getTriggerElement = useLastCallback(() => ref.current);
  const getRootElement = useLastCallback(() => document.body);
  const getMenuElement = useLastCallback(() => menuRef.current);
  const getLayout = useLastCallback(() => ({ withPortal: true }));

  const handleMenuItemClick = useLastCallback((value: MenuHandler) => {
    const global = getGlobal();
    const account = selectCurrentAccountState(global);
    const accountNfts = account?.nfts;
    const menu = menuSelectionRef.current;
    if (!menu || menu.accountId !== accountId || menu.collection !== currentCollection
      || selectCurrentAccountId(global) !== accountId || !accountNfts
      || accountNfts.currentCollection !== currentCollection
      || accountNfts.selectedNfts !== menu.nfts) return;

    if (value === 'select-all') {
      selectAllNfts({ collectionAddress: currentCollection?.address });
      return;
    }

    const nfts = resolveNftActionSelection(menu.nfts ?? [], getVisibleCollectionNfts(
      account, global.settings.areUnverifiedNftsHidden,
      currentCollection,
    ));
    if (!nfts) return;
    if (value === 'send' || value === 'burn') {
      const isTransferable = nfts.every(({ chain, isOnSale }) => !isOnSale && chain === nfts[0].chain);
      if (!isTransferable || selectIsCurrentAccountReadOnly(global)) return;
    }

    switch (value) {
      case 'send': {
        clearNftsSelection();
        startTransfer({ nfts });
        break;
      }
      case 'hide': {
        clearNftsSelection();
        openHideNftModal({ addresses: nfts.map(({ address }) => address), isCollection: false });
        break;
      }
      case 'burn': {
        clearNftsSelection();
        burnNfts({ nfts });
        break;
      }
      case 'renew': {
        if (!selectIsCurrentAccountReadOnly(global) && nfts.every(isRenewableDnsNft)) {
          openDomainRenewalModal({ addresses: nfts.map(({ address }) => address) });
        }
        break;
      }
    }
  });

  return (
    <div className={styles.root}>
      <Button
        isSimple
        isText
        ariaLabel={lang('Back')}
        className={styles.backButton}
        onClick={clearCurrentSelection}
      >
        <i className={buildClassName(styles.backIcon, 'icon-chevron-left')} aria-hidden />
      </Button>
      <div className={styles.content}>
        <div className={styles.title}>
          {lang('%amount% NFTs Selected', amount, 'i')}
        </div>
      </div>
      <div>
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
    </div>
  );
}

export default memo(withGlobal((global): StateProps => {
  const {
    selectedNfts, byAddress, currentCollection, dnsExpiration,
  } = selectCurrentAccountState(global)?.nfts || {};

  return {
    accountId: selectCurrentAccountId(global),
    selectedNfts,
    byAddress,
    currentCollection,
    dnsExpiration,
    isViewMode: selectIsCurrentAccountReadOnly(global),
  };
})(NftSelectionHeader));
