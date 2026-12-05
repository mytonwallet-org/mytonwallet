import type { TeactNode } from '../../lib/teact/teact';
import React from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';
import { handleUrlClick } from '../../util/openUrl';

import IconWithTooltip from '../ui/IconWithTooltip';

import styles from './TokenTrade.module.scss';

interface OwnProps {
  title: string;
  value?: TeactNode;
  /** Shown in place of a missing `value` */
  emptyValue: string;
  /** The explanation that the info icon next to the title shows */
  hint?: TeactNode;
  isError?: boolean;
  /** Makes the whole row a link with a chevron at its end; `onClick` runs as it opens */
  href?: string;
  /** Makes the whole row a button with a chevron at its end */
  onClick?: NoneToVoidFunction;
}

/** A row of a trade details menu: the title with its hint and the value */
function TradeMenuRow({
  title, value, emptyValue, hint, isError, href, onClick,
}: OwnProps) {
  const content = (
    <>
      <span className={buildClassName(styles.menuRowTitle, isError && styles.menuRowError)}>
        {title}
        {hint !== undefined && (
          <IconWithTooltip
            message={hint}
            size="small"
            iconClassName={styles.menuTooltipIcon}
            tooltipClassName={styles.menuTooltip}
          />
        )}
      </span>
      <span className={buildClassName(styles.menuRowValue, isError && styles.menuRowError)}>
        {value ?? emptyValue}
      </span>
    </>
  );

  const chevron = <i className={buildClassName(styles.menuRowChevron, 'icon-chevron-right')} aria-hidden />;

  if (href) {
    function handleLinkClick(e: React.MouseEvent<HTMLAnchorElement>) {
      onClick?.();
      handleUrlClick(e);
    }

    return (
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className={buildClassName(styles.menuRow, styles.menuRowInteractive, styles.menuRowLink)}
        onClick={handleLinkClick}
      >
        {content}
        {chevron}
      </a>
    );
  }

  if (!onClick) {
    return <div className={styles.menuRow}>{content}</div>;
  }

  return (
    <button
      type="button"
      className={buildClassName(styles.menuRow, styles.menuRowInteractive, styles.menuRowButton)}
      onClick={onClick}
    >
      {content}
      {chevron}
    </button>
  );
}

export default TradeMenuRow;
