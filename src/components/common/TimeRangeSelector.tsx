import React, { memo } from '../../lib/teact/teact';

import type { ApiPriceHistoryPeriod } from '../../api/types';

import buildClassName from '../../util/buildClassName';
import buildStyle from '../../util/buildStyle';
import { TIME_RANGES } from '../../util/portfolio/timeRange';
import { SWIPE_DISABLED_CLASS_NAME } from '../../util/swipeController';

import useDraggablePill from '../../hooks/useDraggablePill';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Pill from './Pill';

import styles from './TimeRangeSelector.module.scss';

interface RangeButtonProps {
  index: number;
  isActive: boolean;
  isSelected: boolean;
  label: string;
  onClick: (index: number) => void;
}

interface BaseProps {
  /** Drops the frosted-glass surface for a flat one, for use on top of an opaque card */
  isPlain?: boolean;
  className?: string;
}

/** The token chart's ranges */
interface TokenRangeProps extends BaseProps {
  value: ApiPriceHistoryPeriod;
  ranges?: undefined;
  labels?: undefined;
  onChange: (range: ApiPriceHistoryPeriod) => void;
}

/** Other ranges, which bring their translated labels */
interface CustomRangeProps<T extends string> extends BaseProps {
  value: T;
  ranges: readonly T[];
  labels: Record<T, string>;
  onChange: (range: T) => void;
}

type OwnProps<T extends string> = TokenRangeProps | CustomRangeProps<T>;

// The range value matches the backend (`1D/7D/…`); these are the short display labels
const RANGE_LABEL_KEYS: Record<ApiPriceHistoryPeriod, string> = {
  ALL: 'All',
  '1Y': 'Y',
  '3M': '3M',
  '1M': 'M',
  '7D': 'W',
  '1D': 'D',
};

function TimeRangeSelector<T extends string>(props: OwnProps<T>) {
  const { isPlain, className } = props;
  const lang = useLang();

  const ranges: readonly string[] = props.ranges ?? TIME_RANGES;
  const activeIndex = Math.max(0, ranges.indexOf(props.value));

  const handleSelect = useLastCallback((index: number) => {
    if (props.ranges) {
      const range = props.ranges[index];
      if (range !== undefined) props.onChange(range);
    } else {
      const range = TIME_RANGES[index];
      if (range !== undefined) props.onChange(range);
    }
  });

  function getLabel(index: number) {
    return props.ranges ? props.labels[props.ranges[index]] : lang(RANGE_LABEL_KEYS[TIME_RANGES[index]]);
  }

  const {
    capsuleRef,
    isDragging,
    squeeze,
    renderedActiveIndex,
    pointerHandlers,
  } = useDraggablePill({
    tabCount: ranges.length,
    activeIndex,
    onCommit: handleSelect,
  });

  const rootStyle = buildStyle(
    `--tab-count: ${ranges.length}`,
    `--active-index: ${activeIndex}`,
  );

  return (
    <div
      ref={capsuleRef}
      role="tablist"
      className={buildClassName(
        styles.root,
        isPlain && styles.plain,
        isDragging && styles.dragging,
        SWIPE_DISABLED_CLASS_NAME,
        className,
      )}
      style={rootStyle}
      {...pointerHandlers}
    >
      <Pill isDragging={isDragging} squeeze={squeeze} />
      {ranges.map((range, index) => (
        <RangeButton
          key={range}
          index={index}
          isActive={renderedActiveIndex === index}
          isSelected={range === props.value}
          label={getLabel(index)}
          onClick={handleSelect}
        />
      ))}
    </div>
  );
}

export default memo(TimeRangeSelector);

function RangeButtonItem({
  index, isActive, isSelected, label, onClick,
}: RangeButtonProps) {
  const handleClick = useLastCallback(() => onClick(index));

  return (
    <button
      type="button"
      role="tab"
      aria-selected={isSelected}
      className={buildClassName(styles.option, isActive && styles.optionActive)}
      onClick={handleClick}
    >
      {label}
    </button>
  );
}

const RangeButton = memo(RangeButtonItem);
