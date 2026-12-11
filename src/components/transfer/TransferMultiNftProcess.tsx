import React, { memo } from '../../lib/teact/teact';

import type { ApiNft } from '../../api/types';

import useLang from '../../hooks/useLang';

import Button from '../ui/Button';
import ModalHeader from '../ui/ModalHeader';
import NftChips from './NftChips';
import NftInfo from './NftInfo';

import modalStyles from '../ui/Modal.module.scss';
import styles from './Transfer.module.scss';

interface OwnProps {
  nfts: ApiNft[];
  sentNftsCount?: number;
  onClose: NoneToVoidFunction;
}

function TransferMultiNftProcess({
  nfts,
  sentNftsCount = 0,
  onClose,
}: OwnProps) {
  const lang = useLang();

  return (
    <>
      <ModalHeader title={lang('Action Partially Completed')} />

      <div className={modalStyles.transitionContent}>
        <div className={styles.infoBox}>
          {lang('$action_partially_completed_description', { completed: sentNftsCount, total: nfts.length })}
        </div>
        {nfts.length === 1 ? <NftInfo nft={nfts[0]} /> : <NftChips nfts={nfts} />}
        <div className={modalStyles.buttons}>
          <Button onClick={onClose} isPrimary>{lang('Close')}</Button>
        </div>
      </div>
    </>
  );
}

export default memo(TransferMultiNftProcess);
