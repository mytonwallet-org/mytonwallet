import React, { memo, useEffect } from '../../lib/teact/teact';
import { withGlobal } from '../../global';

import type { Theme } from '../../global/types';

import { ANIMATED_STICKER_ICON_PX, ANIMATED_STICKER_ICON_SPEED } from '../../config';
import { selectCurrentAccountSettings } from '../../global/selectors';
import { ACCENT_COLORS } from '../../util/accentColor/constants';
import buildClassName from '../../util/buildClassName';
import { IS_TOUCH_ENV } from '../../util/windowEnvironment';
import { ANIMATED_STICKERS_PATHS } from '../ui/helpers/animatedAssets';

import useAppTheme from '../../hooks/useAppTheme';
import useFlag from '../../hooks/useFlag';
import useLastCallback from '../../hooks/useLastCallback';
import useLockTip from './hooks/useLockTip';

import AnimatedIconWithPreview from '../ui/AnimatedIconWithPreview';
import Button from '../ui/Button';
import Spinner from '../ui/Spinner';

import buttonStyles from './ActionButton.module.scss';
import styles from './ActionTile.module.scss';

type IconKey = 'iconLong' | 'iconShort' | 'iconAdjust' | 'iconClose';

// The same colors as `--color-green` and `--color-red`
const TONE_COLORS: Partial<Record<IconKey, string>> = {
  iconLong: '#2CD36F',
  iconShort: '#F35B5B',
};

interface OwnProps {
  icon: IconKey;
  label: string;
  isDisabled?: boolean;
  /** The action prepares before it opens, and the tile shows a spinner instead of its icon meanwhile */
  isLoading?: boolean;
  lockReason?: string;
  onClick?: NoneToVoidFunction;
}

interface StateProps {
  theme: Theme;
  accentColorIndex?: number;
}

function ActionTile({
  icon, label, isDisabled, isLoading, lockReason, theme, accentColorIndex, onClick,
}: OwnProps & StateProps) {
  const appTheme = useAppTheme(theme);
  const stickerPaths = ANIMATED_STICKERS_PATHS[appTheme];
  const accentColor = accentColorIndex !== undefined ? ACCENT_COLORS[appTheme][accentColorIndex] : undefined;
  const [isAnimating, play, stop] = useFlag();

  // The spinner unmounts a playing icon before it reports the end, which would replay it once the spinner hides
  useEffect(() => {
    if (isLoading) stop();
  }, [isLoading, stop]);

  const handleAction = useLastCallback(() => {
    if (IS_TOUCH_ENV) {
      play();
    }
    onClick?.();
  });
  const {
    rootRef, tipRef, shouldRenderTip, handleClick,
  } = useLockTip(lockReason, handleAction);

  return (
    <div ref={rootRef} className={styles.wrapper}>
      <Button
        isSimple
        isDisabled={!lockReason && (isDisabled || isLoading)}
        className={buildClassName(styles.root, lockReason && styles.locked)}
        ariaLabel={lockReason ? `${label}. ${lockReason}` : undefined}
        onClick={handleClick}
        onMouseEnter={!IS_TOUCH_ENV && !isDisabled && !lockReason ? play : undefined}
      >
        {isLoading ? <Spinner className={styles.spinner} /> : lockReason ? (
          <i className={buildClassName(styles.lockIcon, 'icon-lock')} aria-hidden />
        ) : (
          <AnimatedIconWithPreview
            play={isAnimating}
            size={ANIMATED_STICKER_ICON_PX}
            speed={ANIMATED_STICKER_ICON_SPEED}
            className={styles.icon}
            color={TONE_COLORS[icon] ?? accentColor}
            nonInteractive
            forceOnHeavyAnimation
            tgsUrl={stickerPaths[icon]}
            previewUrl={stickerPaths.preview[icon]}
            onEnded={stop}
          />
        )}
        <span className={styles.label}>{label}</span>
      </Button>
      {shouldRenderTip && (
        <div ref={tipRef} role="tooltip" className={buildClassName(buttonStyles.tip, buttonStyles.tip_below)}>
          {lockReason}
        </div>
      )}
    </div>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  return {
    theme: global.settings.theme,
    accentColorIndex: selectCurrentAccountSettings(global)?.accentColorIndex,
  };
})(ActionTile));
