import React, { memo, useMemo } from '../../../../lib/teact/teact';
import { getActions, withGlobal } from '../../../../global';

import type { ApiMfaRecoveryState } from '../../../../api/types';
import type { LangCode } from '../../../../global/types';

import {
  selectCurrentAccountId, selectCurrentAccountState, selectIsMnemonicAccount,
} from '../../../../global/selectors';
import buildClassName from '../../../../util/buildClassName';
import { formatFullDay } from '../../../../util/dateFormat';
import { getLiveRecoveryPhase } from '../../../../util/mfaRecoveryPhase';

import { useDeviceScreen } from '../../../../hooks/useDeviceScreen';
import useLang from '../../../../hooks/useLang';

import Button from '../../../ui/Button';

import styles from './Warnings.module.scss';

type StateProps = {
  recovery?: ApiMfaRecoveryState;
  isStartedHere?: boolean;

  isMnemonicAccount: boolean;
  langCode: LangCode;
};

function MfaRecoveryWarning({ recovery, isStartedHere, isMnemonicAccount, langCode }: StateProps) {
  const { openMfaRecoveryScreen } = getActions();
  const { isLandscape } = useDeviceScreen();
  const lang = useLang();

  const phase = getLiveRecoveryPhase(recovery);
  const isRunning = phase === 'inProgress' || phase === 'readyToFinish';

  const unlockDay = useMemo(() => (
    recovery?.blockedUntil ? formatFullDay(langCode, recovery.blockedUntil * 1000) : undefined
  ), [recovery?.blockedUntil, langCode]);

  if (!isRunning || !isMnemonicAccount) {
    return undefined;
  }

  return (
    <div
      className={buildClassName(styles.wrapper, styles.wrapperStatic, isLandscape && styles.wrapper_landscape)}
    >
      {isStartedHere
        ? (phase === 'readyToFinish' ? lang('2FA Removal Almost Ready') : lang('2FA Removal in Progress'))
        : lang('Someone started removing your 2FA')}
      <p className={styles.text}>
        {isStartedHere
          ? (phase === 'readyToFinish'
            ? lang('The 14-day wait is over - finish it to unlink Telegram.')
            : lang('Completes %date%. Nothing is needed from you until then.', { date: unlockDay }))
          : (phase === 'readyToFinish'
            ? lang('The wait is over and it can be finished at any moment. If this was not you, stop it now and move'
              + ' your funds to a new wallet.')
            : lang('Completes %date%. If this was not you, your recovery phrase is compromised - stop it now and move'
              + ' your funds to a new wallet.', { date: unlockDay }))}
      </p>
      <div className={styles.actions}>
        <Button isSmall className={styles.actionButton} onClick={openMfaRecoveryScreen}>
          {isStartedHere && phase === 'readyToFinish' ? lang('Finish Removal') : lang('More Info')}
        </Button>
      </div>
    </div>
  );
}

export default memo(
  withGlobal(
    (global): StateProps => {
      return {
        recovery: selectCurrentAccountState(global)?.mfaRecovery,
        isStartedHere: selectCurrentAccountState(global)?.mfaRecovery?.isStartedHere,
        isMnemonicAccount: selectIsMnemonicAccount(global),
        langCode: global.settings.langCode,
      };
    },
    (global, _, stickToFirst) => stickToFirst(selectCurrentAccountId(global)),
  )(MfaRecoveryWarning),
);
