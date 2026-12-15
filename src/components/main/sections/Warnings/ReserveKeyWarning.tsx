import React, { memo } from '../../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../../global';

import { RESERVE_KEY_BANNER_ID } from '../../../../global/helpers/reserveKey';
import { selectCurrentAccountId, selectReserveKeyWarningAddress } from '../../../../global/selectors';

import useLastCallback from '../../../../hooks/useLastCallback';
import useShowTransition from '../../../../hooks/useShowTransition';

import InfoBanner from '../../../common/InfoBanner';

import styles from './Warnings.module.scss';

interface StateProps {
  accountId?: string;
  isShown: boolean;
}

const INVITATION = {
  id: RESERVE_KEY_BANNER_ID,
  infoBanner: {
    title: '$qp_banner_title',
    description: '$qp_banner_text',
    actionButton: { title: 'Prepare Wallet' },
  },
};

function ReserveKeyWarning({ accountId, isShown }: StateProps) {
  const { openReserveKeyModal, dismissHomeBanner } = getActions();
  const { shouldRender, ref } = useShowTransition({ isOpen: isShown, noMountTransition: true, withShouldRender: true });

  const handleOpen = useLastCallback(() => openReserveKeyModal());
  const handleClose = useLastCallback(() => dismissHomeBanner({ accountId: accountId!, id: RESERVE_KEY_BANNER_ID }));

  if (!shouldRender) return undefined;

  return (
    <div ref={ref} className={styles.reserveKeyInvitation}>
      <InfoBanner banner={INVITATION} onActionClick={handleOpen} onClose={handleClose} />
    </div>
  );
}

export default memo(
  withGlobal(
    (global): StateProps => ({
      accountId: selectCurrentAccountId(global),
      isShown: Boolean(selectReserveKeyWarningAddress(global)),
    }),
    (global, _, stickToFirst) => stickToFirst(selectCurrentAccountId(global)),
  )(ReserveKeyWarning),
);
