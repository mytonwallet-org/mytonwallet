import { useEffect, useRef } from '../../../lib/teact/teact';

import { requestMutation } from '../../../lib/fasterdom/fasterdom';
import captureEscKeyListener from '../../../util/captureEscKeyListener';

import useFlag from '../../../hooks/useFlag';
import useLastCallback from '../../../hooks/useLastCallback';
import useShowTransition from '../../../hooks/useShowTransition';

const WINDOW_GUTTER = 16;

export default function useLockTip(lockReason: string | undefined, onClick?: NoneToVoidFunction) {
  const [isTipOpen, openTip, closeTip] = useFlag();
  const rootRef = useRef<HTMLDivElement>();
  const { shouldRender: shouldRenderTip, ref: tipRef } = useShowTransition({
    isOpen: isTipOpen && Boolean(lockReason),
    withShouldRender: true,
  });

  useEffect(() => {
    if (!isTipOpen) return undefined;

    const handlePointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) closeTip();
    };
    document.addEventListener('pointerdown', handlePointerDown, true);
    document.addEventListener('scroll', closeTip, true);
    const releaseEscape = captureEscKeyListener(closeTip);

    return () => {
      document.removeEventListener('pointerdown', handlePointerDown, true);
      document.removeEventListener('scroll', closeTip, true);
      releaseEscape();
    };
  }, [isTipOpen, closeTip]);

  useEffect(() => {
    if (!lockReason) closeTip();
  }, [lockReason, closeTip]);

  useEffect(() => {
    const tip = tipRef.current;
    if (!shouldRenderTip || !tip) return;

    const { left, right } = tip.getBoundingClientRect();
    const shift = Math.max(0, WINDOW_GUTTER - left) - Math.max(0, right - (window.innerWidth - WINDOW_GUTTER));
    requestMutation(() => {
      tip.style.setProperty('--tip-shift', `${shift}px`);
    });
  }, [shouldRenderTip, tipRef]);

  const handleClick = useLastCallback(() => {
    if (!lockReason) {
      onClick?.();
      return;
    }

    if (isTipOpen) {
      closeTip();
    } else {
      openTip();
    }
  });

  return {
    rootRef, tipRef, shouldRenderTip, handleClick,
  };
}
