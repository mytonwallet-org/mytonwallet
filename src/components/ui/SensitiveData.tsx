import React, { type TeactNode, useEffect, useState } from '../../lib/teact/teact';

import type { SensitiveDataMaskSkin } from '../common/SensitiveDataMask';

import buildClassName from '../../util/buildClassName';
import buildStyle from '../../util/buildStyle';
import { CONCEAL_DURATION_MS } from '../../util/card/privacy';
import { stopEvent } from '../../util/domEvents';
import getDeterministicRandom from '../../util/getDeterministicRandom';
import { vibrate } from '../../util/haptics';

import useShowTransition from '../../hooks/useShowTransition';
import useTimeout from '../../hooks/useTimeout';

import SensitiveDataDust from '../common/SensitiveDataDust';
import SensitiveDataMask from '../common/SensitiveDataMask';

import styles from './SensitiveData.module.scss';

// Matches iOS native app
export const REVEAL_AUTO_HIDE_DELAY = 5000;

type ColsProps =
  | { cols: number; min?: never; max?: never; seed?: never }
  | { cols?: never; min: number; max: number; seed: string };

type OwnProps = ColsProps & {
  isActive?: boolean;
  rows: number;
  cellSize: number;
  align?: 'left' | 'center' | 'right';
  maskSkin?: SensitiveDataMaskSkin;
  /** Covers the content with the dust of the wallet card instead of the mask, as the large amounts on iOS do */
  withDust?: boolean;
  /** Applied while the content is hidden, to replace a color that would reveal it, as the dust takes that color */
  concealedClassName?: string;
  shouldHoldSize?: boolean;
  className?: string;
  maskClassName?: string;
  contentClassName?: string;
  children: TeactNode;
  /** Called on a click that doesn't reveal the mask. Return `true` to consume the click and keep the content shown */
  onClick?: () => boolean | void;
  onContentHidden?: NoneToVoidFunction;
};

function SensitiveData({
  isActive,
  rows,
  cols,
  min,
  max,
  seed,
  cellSize = 0,
  align = 'left',
  maskSkin,
  withDust,
  concealedClassName,
  shouldHoldSize,
  className,
  maskClassName,
  contentClassName,
  children,
  onClick,
  onContentHidden,
}: OwnProps) {
  const resolvedCols = cols ?? getDeterministicRandom(min, max, seed);
  const [isShown, setIsShown] = useState(false);

  const isMaskActive = isActive && !isShown;

  useEffect(() => {
    if (!isActive && isShown) {
      setIsShown(false);
    }
  }, [isActive, isShown]);

  useTimeout(
    () => setIsShown(false),
    isActive && isShown ? REVEAL_AUTO_HIDE_DELAY : undefined,
  );

  const {
    ref: contentRef,
  } = useShowTransition<HTMLDivElement>({
    isOpen: !isMaskActive,
    noMountTransition: !isMaskActive,
    // The consumer may change the text in `onContentHidden`, as `useFullAmountToggle` shortens the amount there. A
    // text change stops the dust animation, so with the dust the callback waits until the dust covers the text.
    closeDuration: withDust ? CONCEAL_DURATION_MS : undefined,
    className: 'slow',
    onCloseAnimationEnd: onContentHidden,
  });

  const {
    shouldRender: shouldRenderSpoiler,
    ref: spoilerRef,
  } = useShowTransition<HTMLCanvasElement>({
    isOpen: isMaskActive && !withDust,
    withShouldRender: true,
    className: 'slow',
  });

  function handleClick(e: React.UIEvent) {
    stopEvent(e);
    vibrate();

    if (isActive && !isShown) {
      setIsShown(true);
      return;
    }

    if (onClick?.()) return;

    if (isActive) {
      setIsShown(false);
    }
  }

  const isInteractive = isActive || Boolean(onClick);

  const fullClassName = buildClassName(
    styles.wrapper,
    className,
    isMaskActive && concealedClassName,
    isInteractive && styles.interactive,
    styles[align],
  );
  const spoilerClassName = buildClassName(
    styles.spoiler,
    maskClassName,
    styles[align],
  );
  const wrapperStyle = buildStyle(
    `--spoiler-width: calc(${cellSize * resolvedCols}px + var(--sensitive-data-extra-width, 0px))`,
    `min-height: ${cellSize * rows}px`,
    (isMaskActive || shouldHoldSize) && 'min-width: var(--spoiler-width);',
  );
  const contentFullClassName = buildClassName(
    styles.content,
    contentClassName,
    isMaskActive && styles.fixedWidth,
    isMaskActive && styles.noninteractive,
  );

  return (
    <div
      style={wrapperStyle}
      className={fullClassName}
      onClick={isInteractive ? handleClick : undefined}
    >
      {shouldRenderSpoiler && (
        <SensitiveDataMask
          ref={spoilerRef}
          cols={resolvedCols}
          rows={rows}
          cellSize={cellSize}
          skin={maskSkin}
          className={spoilerClassName}
        />
      )}
      {withDust ? (
        <SensitiveDataDust
          isHidden={Boolean(isMaskActive)}
          colorKey={concealedClassName && isMaskActive ? concealedClassName : undefined}
          width={cellSize * resolvedCols}
          height={cellSize * rows}
          className={contentClassName}
        >
          {children}
        </SensitiveDataDust>
      ) : (
        <div ref={contentRef} className={contentFullClassName}>
          {children}
        </div>
      )}
    </div>
  );
}

export default SensitiveData;
