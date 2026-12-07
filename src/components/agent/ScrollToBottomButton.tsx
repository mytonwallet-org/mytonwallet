import React, { memo } from '../../lib/teact/teact';

import buildClassName from '../../util/buildClassName';

import useLang from '../../hooks/useLang';
import useShowTransition from '../../hooks/useShowTransition';

import styles from './ScrollToBottomButton.module.scss';

interface OwnProps {
  isVisible: boolean;
  /** Points up, to the newest posts at the top of News's stream */
  isPointingUp?: boolean;
  className?: string;
  onClick: NoneToVoidFunction;
}

function ScrollToBottomButton({
  isVisible, isPointingUp = false, className, onClick,
}: OwnProps) {
  const lang = useLang();
  const { ref, shouldRender } = useShowTransition<HTMLButtonElement>({
    isOpen: isVisible,
    withShouldRender: true,
  });

  if (!shouldRender) return undefined;

  return (
    <button
      ref={ref}
      type="button"
      className={buildClassName(styles.button, className)}
      aria-label={lang(isPointingUp ? 'Scroll To Top' : 'Scroll To Bottom')}
      onClick={onClick}
    >
      <i className={buildClassName('icon-chevron-down-alt', isPointingUp && styles.iconUp)} aria-hidden />
    </button>
  );
}

export default memo(ScrollToBottomButton);
