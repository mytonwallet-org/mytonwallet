import type { TeactNode } from '../../lib/teact/teact';
import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';

import Button from '../ui/Button';

import styles from './BackHeader.module.scss';

interface OwnProps {
  title: TeactNode;
  withNotchOnScroll?: boolean;
  isScrolled?: boolean;
  /** A button at the end, across from Back */
  action?: TeactNode;
  onBackClick: NoneToVoidFunction;
}

function BackHeader({
  title, withNotchOnScroll, isScrolled, action, onBackClick,
}: OwnProps) {
  const lang = useLang();

  return (
    <div
      className={buildClassName(
        styles.root,
        withNotchOnScroll && 'with-notch-on-scroll',
        isScrolled && 'is-scrolled',
      )}
    >
      <Button
        className={buildClassName(styles.backButton, withNotchOnScroll && styles.backButtonNoPadding)}
        isSimple
        isText
        onClick={onBackClick}
      >
        <i className={buildClassName(styles.backIcon, 'icon-chevron-left')} aria-hidden />
        <span>{lang('Back')}</span>
      </Button>
      <h3 className={styles.title}>{title}</h3>
      <div className={styles.action}>{action}</div>
    </div>
  );
}

export default memo(BackHeader);
