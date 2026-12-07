import type { TeactNode } from '../../../lib/teact/teact';
import React from '../../../lib/teact/teact';

import buildClassName from '../../../util/buildClassName';

import useButtonKeyDown from '../../../hooks/useButtonKeyDown';

import styles from './SelectableRow.module.scss';

interface OwnProps {
  isTradeMode?: boolean;
  isDisabled?: boolean;
  testId?: string;
  value?: string;
  children: TeactNode;
  onSelect: NoneToVoidFunction;
}

function SelectableRow({
  isTradeMode,
  isDisabled,
  testId,
  value,
  children,
  onSelect,
}: OwnProps) {
  const handleKeyDown = useButtonKeyDown(onSelect);

  return (
    <div
      className={buildClassName(
        styles.tokenContainer,
        isTradeMode && styles.tokenContainerTrade,
        isDisabled && styles.tokenContainerDisabled,
      )}
      role="button"
      tabIndex={isDisabled ? -1 : 0}
      aria-disabled={isDisabled}
      data-testid={testId}
      data-value={testId ? value : undefined}
      onClick={isDisabled ? undefined : onSelect}
      onKeyDown={isDisabled ? undefined : handleKeyDown}
    >
      {children}
    </div>
  );
}

export default SelectableRow;
