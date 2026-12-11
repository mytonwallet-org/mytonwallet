import React from '../../../lib/teact/teact';

import buildClassName from '../../../util/buildClassName';
import { formatChartDate } from '../../../util/dateFormat';

import useLang from '../../../hooks/useLang';

import SensitiveData from '../../ui/SensitiveData';

import styles from './PlotMarkerDetails.module.scss';

export interface PlotMarkerDetailsRow {
  key: string;
  /** Milliseconds */
  time: number;
  title: string;
  amount: string;
  amountTone?: 'positive' | 'negative';
}

interface OwnProps {
  rows: PlotMarkerDetailsRow[];
  isSensitiveDataHidden?: boolean;
}

const AMOUNT_MASK = { min: 4, max: 10, rows: 2, cellSize: 8 };

function PlotMarkerDetails({ rows, isSensitiveDataHidden }: OwnProps) {
  const lang = useLang();

  const isSingle = rows.length === 1;

  return (
    <>
      {isSingle && <span className={styles.time}>{formatChartDate(lang.code!, rows[0].time)}</span>}
      {rows.map(({ key, time, title, amount, amountTone }) => (
        <span key={key} className={styles.row}>
          <span className={styles.text}>
            <span className={styles.title}>{title}</span>
            {!isSingle && <span className={styles.date}>{formatChartDate(lang.code!, time)}</span>}
          </span>
          <SensitiveData
            isActive={isSensitiveDataHidden}
            {...AMOUNT_MASK}
            seed={key}
            align="right"
            className={buildClassName(styles.amount, amountTone && styles[amountTone])}
          >
            {amount}
          </SensitiveData>
        </span>
      ))}
    </>
  );
}

export default PlotMarkerDetails;
