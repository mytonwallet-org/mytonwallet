import React, { memo } from '../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../global';

import { ANIMATED_STICKER_BIG_SIZE_PX, MFA_INSTALL_FEE, TONCOIN } from '../../../config';
import { selectCurrentAccount, selectIsMnemonicAccount } from '../../../global/selectors';
import buildClassName from '../../../util/buildClassName';
import { toDecimal } from '../../../util/decimals';
import { formatCurrency } from '../../../util/formatNumber';
import { ANIMATED_STICKERS_PATHS } from '../../ui/helpers/animatedAssets';

import useInterval from '../../../hooks/useInterval';
import useLang from '../../../hooks/useLang';

import AnimatedIconWithPreview from '../../ui/AnimatedIconWithPreview';
import Button from '../../ui/Button';
import WalletAvatar from '../../ui/WalletAvatar';

import settingsStyles from '../Settings.module.scss';
import styles from './Mfa.module.scss';

import benefitKeyImg from '../../../assets/settings/mfa/benefit_key.svg';
import benefitTelegramImg from '../../../assets/settings/mfa/benefit_telegram.svg';

interface OwnProps {
  isSlideActive?: boolean;
  openMfaPassword: () => void;
  openMfaRecovery: NoneToVoidFunction;
}

interface StateProps {
  isMnemonicAccount: boolean;
  removeMfa?: {
    requestId: string;
  };
  mfa: {
    user?: {
      name: string;
      username?: string;
      avatarUrl?: string;
    };
  };
}

function ManageMfa({
  isSlideActive,
  removeMfa,
  isMnemonicAccount,
  mfa,
  openMfaPassword,
  openMfaRecovery,
}: OwnProps & StateProps) {
  const lang = useLang();

  const { updateRemoveMfaRequest } = getActions();

  const isConfirming = !!removeMfa;
  const telegramAccountName = mfa.user?.name ?? lang('My Telegram Account');
  const telegramAccountUsername = mfa.user?.username ? `@${mfa.user.username}` : lang('Without username');

  useInterval(() => {
    if (isSlideActive && removeMfa) updateRemoveMfaRequest();
  }, 1000);

  return (
    <>
      <AnimatedIconWithPreview
        tgsUrl={isConfirming ? ANIMATED_STICKERS_PATHS.wait : ANIMATED_STICKERS_PATHS.snitch}
        previewUrl={isConfirming ? ANIMATED_STICKERS_PATHS.waitPreview : ANIMATED_STICKERS_PATHS.snitchPreview}
        play={isSlideActive}
        size={ANIMATED_STICKER_BIG_SIZE_PX}
        nonInteractive
        noLoop={false}
        className={settingsStyles.sticker}
      />

      <div className={styles.title}>
        {lang('Confirm with')}{' '}
        <span>
          <i className={buildClassName('icon-telegram-filled', styles.icon)} aria-hidden />{' '}
          Telegram
        </span>
      </div>

      <div className={styles.account}>
        <div className={styles.accountDescription}>
          {lang('My Telegram Account')}
        </div>
        <div className={buildClassName(styles.block, styles.accountBlock)}>
          <WalletAvatar title={telegramAccountName.slice(0, 2)} imageUrl={mfa.user?.avatarUrl} />

          <div className={styles.accountInfo}>
            <div className={styles.accountName}>{telegramAccountName}</div>

            {telegramAccountUsername && <div className={styles.accountUsername}>{telegramAccountUsername}</div>}
          </div>
        </div>
      </div>

      <div className={styles.benefitsContainer}>
        <div className={styles.block}>
          <img src={benefitTelegramImg} alt="" className={styles.benefitIcon} />

          <p className={styles.benefitText}>
            {lang('Sign transfers and important actions with your passcode, then confirm them in Telegram.')}
          </p>
        </div>

        <div className={styles.block}>
          <img src={benefitKeyImg} alt="" className={styles.benefitIcon} />

          <p className={styles.benefitText}>
            {lang('This helps protect your funds even if your recovery phrase or keys are compromised.')}
          </p>
        </div>
      </div>

      <div className={styles.actions}>
        <span
          className={styles.feeInfo}
        >
          {lang('Connection Fee:')} {formatCurrency(toDecimal(MFA_INSTALL_FEE), TONCOIN.symbol)}
        </span>
        <Button
          isDestructive
          isLoading={isConfirming}
          className={styles.button}
          onClick={openMfaPassword}
        >
          {lang('Unlink Account')}
        </Button>
        {isMnemonicAccount && (
          <Button isText className={styles.textButton} onClick={openMfaRecovery}>
            {lang('Lost access to Telegram?')}
          </Button>
        )}
      </div>
    </>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  const account = selectCurrentAccount(global);
  const { removeMfa } = global.settings;

  return {
    removeMfa,
    isMnemonicAccount: selectIsMnemonicAccount(global),
    mfa: account!.byChain.ton!.mfa!,
  };
})(ManageMfa));
