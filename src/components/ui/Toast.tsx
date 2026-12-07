import type { TeactNode } from '../../lib/teact/teact';
import React, { useEffect } from '../../lib/teact/teact';

import type { ToastAnimatedIcon } from '../../global/types';

import buildClassName from '../../util/buildClassName';
import captureEscKeyListener from '../../util/captureEscKeyListener';
import { stopEvent } from '../../util/domEvents';
import { IS_ELECTRON } from '../../util/windowEnvironment';

import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';
import useShowTransition from '../../hooks/useShowTransition';
import useTimeout from '../../hooks/useTimeout';

import AnimatedIconWithPreview from './AnimatedIconWithPreview';
import Portal from './Portal';

import styles from './Toast.module.scss';

type OwnProps = {
  isOpen: boolean;
  /** Keeps the toast open until `isOpen` is false, instead of closing it after `DURATION_MS` */
  isPersistent?: boolean;
  message: TeactNode;
  description?: string;
  icon?: string;
  animatedIcon?: ToastAnimatedIcon;
  iconContent?: TeactNode;
  actionText?: string;
  onAction?: NoneToVoidFunction;
  /** Called on a tap, before the toast closes */
  onClick?: NoneToVoidFunction;
  /**
   * Called after the toast closes. A persistent toast calls it when the user closes it, and the owner then sets
   * `isOpen` to false.
   */
  onDismiss?: NoneToVoidFunction;
};

const DURATION_MS = 5000;

function Toast({
  isOpen, isPersistent, message, description, icon, animatedIcon, iconContent, actionText, onAction, onClick, onDismiss,
}: OwnProps) {
  const [isClosed, markClosed] = useFlag();
  const [isHovered, markHovered, unmarkHovered] = useFlag();

  const isShown = isOpen && !isClosed;
  const hasAction = Boolean(onAction);
  const hasIconPlace = Boolean(animatedIcon || iconContent);
  const dismiss = isPersistent ? onDismiss : markClosed;

  const { ref, shouldRender } = useShowTransition({
    isOpen: isShown,
    withShouldRender: true,
    onCloseAnimationEnd: isPersistent ? undefined : onDismiss,
  });

  useTimeout(markClosed, isShown && !isPersistent && !isHovered ? DURATION_MS : undefined);

  useEffect(() => (isShown && dismiss ? captureEscKeyListener(dismiss) : undefined), [isShown, dismiss]);

  const handleClick = useLastCallback(() => {
    onClick?.();
    dismiss?.();
  });

  const handleActionClick = useLastCallback((e: React.MouseEvent) => {
    stopEvent(e);

    onAction!();
    dismiss?.();
  });

  if (!shouldRender) return undefined;

  return (
    <Portal
      className={buildClassName(
        styles.container,
        IS_ELECTRON && styles.container_electron,
        hasAction && styles.container_withAction,
      )}
    >
      <div
        ref={ref}
        className={buildClassName(styles.toast, !onClick && !dismiss && styles.toast_static)}
        onClick={handleClick}
        onMouseEnter={markHovered}
        onMouseLeave={unmarkHovered}
      >
        <div className={buildClassName(styles.content, hasAction && styles.content_withAction)} role="alert">
          {icon && <i className={buildClassName(styles.icon, icon)} aria-hidden />}
          {hasIconPlace && (
            <span className={styles.iconPlace} aria-hidden>
              <span className={styles.iconFrame}>
                {animatedIcon ? (
                  <AnimatedIconWithPreview
                    tgsUrl={animatedIcon.tgsUrl}
                    previewUrl={animatedIcon.previewUrl}
                    size={animatedIcon.size}
                    nonInteractive
                    forceOnHeavyAnimation
                  />
                ) : iconContent}
              </span>
            </span>
          )}
          {message}
          {description && <span className={styles.description}>{description}</span>}
        </div>
        {hasAction && (
          <button type="button" className={styles.action} onClick={handleActionClick}>
            {actionText}
          </button>
        )}
      </div>
    </Portal>
  );
}

export default Toast;
