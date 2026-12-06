import React from '../../lib/teact/teact';

import type { ApiNetwork } from '../../api/types';

import renderText from '../../global/helpers/renderText';
import { callApi } from '../../api';

import useAsync from '../../hooks/useAsync';
import useLang from '../../hooks/useLang';

import ReserveKeyRegistrationInfo from '../common/ReserveKeyRegistrationInfo';
import InteractiveTextField from '../ui/InteractiveTextField';

import styles from './Transfer.module.scss';

interface OwnProps {
  binPayload?: string;
  stateInit?: string;
  network: ApiNetwork;
  reserveWallet?: string;
}

export default function TransferSigningData({ binPayload, stateInit, network, reserveWallet }: OwnProps) {
  const lang = useLang();
  const { result } = useAsync(async () => {
    if (!reserveWallet || !binPayload || stateInit) return undefined;
    const fields = await callApi('previewReserveKeyRegistration', network, reserveWallet, binPayload);
    return fields && { fields, binPayload, network, reserveWallet };
  }, [binPayload, network, reserveWallet, stateInit]);
  const preview = result && !stateInit && result.binPayload === binPayload
    && result.network === network && result.reserveWallet === reserveWallet ? result.fields : undefined;

  const rawPayload = binPayload && (
    <InteractiveTextField text={binPayload} copyNotification={lang('Data Copied')} className={styles.addressWidget} />
  );
  if (preview) {
    return (
      <>
        <ReserveKeyRegistrationInfo registration={preview} isTestnet={network === 'testnet'} />
        <details className={styles.rawSigningData}>
          <summary>{lang('$qday_raw_boc')}</summary>
          {rawPayload}
        </details>
      </>
    );
  }

  return (
    <>
      {binPayload && (
        <>
          <div className={styles.label}>{lang('Signing Data')}</div>
          {rawPayload}
        </>
      )}
      {stateInit && (
        <>
          <div className={styles.label}>{lang('Contract Initialization Data')}</div>
          <InteractiveTextField
            text={stateInit}
            copyNotification={lang('Data Copied')}
            className={styles.addressWidget}
          />
        </>
      )}
      <div className={styles.error}>{renderText(lang('$signature_warning'))}</div>
    </>
  );
}
