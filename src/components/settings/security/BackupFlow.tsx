import React, { memo, useState } from '../../../lib/teact/teact';

import resolveSlideTransitionName from '../../../util/resolveSlideTransitionName';

import useLastCallback from '../../../hooks/useLastCallback';

import Transition from '../../ui/Transition';
import Backup from '../backup/Backup';
import BackupPrivateKey from '../backup/BackupPrivateKey';
import BackupSafetyRules from '../backup/BackupSafetyRules';
import BackupSecretWords from '../backup/BackupSecretWords';

import styles from '../Settings.module.scss';

export const enum BackupSlide {
  Menu,
  SafetyRules,
  SecretWords,
  PrivateKey,
}

interface OwnProps {
  isActive: boolean;
  isSlideActive: boolean;
  currentSlide: BackupSlide;
  isMultichainAccount: boolean;
  currentAccountId: string;
  initialBackupType: 'key' | 'words';
  initialHasMnemonicWallet: boolean;
  onSlideChange: (slide: BackupSlide) => void;
  onClose: NoneToVoidFunction;
  onSettingsClose: NoneToVoidFunction;
}

function BackupFlow({
  isActive,
  isSlideActive,
  currentSlide,
  isMultichainAccount,
  currentAccountId,
  initialBackupType,
  initialHasMnemonicWallet,
  onSlideChange,
  onClose,
  onSettingsClose,
}: OwnProps) {
  const [backupType, setBackupType] = useState<'key' | 'words'>(initialBackupType);
  const [hasMnemonicWallet] = useState(initialHasMnemonicWallet);

  const handleOpenSecretWordsSafetyRules = useLastCallback(() => {
    setBackupType('words');
    onSlideChange(BackupSlide.SafetyRules);
  });

  const handleOpenPrivateKeySafetyRules = useLastCallback(() => {
    setBackupType('key');
    onSlideChange(BackupSlide.SafetyRules);
  });

  const handleOpenSecretWords = useLastCallback(() => {
    onSlideChange(BackupSlide.SecretWords);
  });

  const handleOpenPrivateKey = useLastCallback(() => {
    onSlideChange(BackupSlide.PrivateKey);
  });

  const isBackupDataSlideActive = currentSlide === BackupSlide.SecretWords
    || currentSlide === BackupSlide.PrivateKey
    || currentSlide === BackupSlide.SafetyRules;

  function renderContent(isFlowSlideActive: boolean, isFrom: boolean, currentKey: BackupSlide) {
    const isScreenActive = isActive && isSlideActive && isFlowSlideActive;

    switch (currentKey) {
      case BackupSlide.Menu:
        return (
          <Backup
            isActive={isScreenActive}
            isMultichainAccount={isMultichainAccount}
            hasMnemonicWallet={hasMnemonicWallet}
            onBackClick={onClose}
            onOpenPrivateKeySafetyRules={handleOpenPrivateKeySafetyRules}
            onOpenSecretWordsSafetyRules={handleOpenSecretWordsSafetyRules}
            onOpenSettingsSlide={onClose}
          />
        );

      case BackupSlide.SafetyRules:
        return (
          <BackupSafetyRules
            isActive={isScreenActive}
            backupType={backupType}
            onBackClick={onClose}
            onSubmit={backupType === 'key' ? handleOpenPrivateKey : handleOpenSecretWords}
          />
        );

      case BackupSlide.SecretWords:
        return (
          <BackupSecretWords
            isActive={isScreenActive}
            isBackupSlideActive={isBackupDataSlideActive}
            currentAccountId={currentAccountId}
            onBackClick={onClose}
            onSubmit={onSettingsClose}
          />
        );

      case BackupSlide.PrivateKey:
        return (
          <BackupPrivateKey
            isActive={isScreenActive}
            isBackupSlideActive={isBackupDataSlideActive}
            currentAccountId={currentAccountId}
            onBackClick={onClose}
            onSubmit={onSettingsClose}
          />
        );

      default:
        return undefined;
    }
  }

  return (
    <Transition
      name={resolveSlideTransitionName()}
      slideClassName={styles.slide}
      activeKey={currentSlide}
      shouldCleanup
    >
      {renderContent}
    </Transition>
  );
}

export default memo(BackupFlow);
