import React, { memo, type TeactNode, useEffect, useState } from '../../lib/teact/teact';

import type { ApiSwapAsset, ApiToken } from '../../api/types';
import type { UserSwapToken, UserToken } from '../../global/types';

import buildClassName from '../../util/buildClassName';
import { preloadedImageUrls } from '../../util/preloadImage';
import getChainNetworkIcon from '../../util/swap/getChainNetworkIcon';
import { getIsNativeStakedToken, getIsNativeToken, getIsRwaStockToken } from '../../util/tokens';
import { ATTACHMENT_CLASS } from '../successToast/helpers/spinClasses';

import useLastCallback from '../../hooks/useLastCallback';

import styles from './TokenIcon.module.scss';

interface OwnProps {
  token: UserToken | UserSwapToken | ApiSwapAsset | ApiToken;
  withChainIcon?: boolean;
  chainIconTestId?: string;
  size?: 'x-small' | 'small' | 'middle' | 'large' | 'xx-large' | 'xxx-large';
  className?: string;
  iconClassName?: string;
  children?: TeactNode;
}

function TokenIcon({
  token, size, withChainIcon, chainIconTestId, className, iconClassName, children,
}: OwnProps) {
  const { symbol, image, chain, tokenId } = token;
  const [loadedImage, setLoadedImage] = useState<string>();
  const [failedImage, setFailedImage] = useState<string>();
  const isNativeToken = getIsNativeToken(tokenId);
  const isNativeTokenStaking = getIsNativeStakedToken(
    tokenId,
  ) || ('isStaking' in token && token.isStaking && isNativeToken);
  const isImageFailed = Boolean(image) && failedImage === image;
  const shouldRenderImage = Boolean(image) && !isImageFailed;
  const isSquare = getIsRwaStockToken(token);
  const shapeClassName = isSquare ? styles.square : styles.circle;
  const shouldRenderChainIcon = Boolean(withChainIcon && !isNativeToken && !isNativeTokenStaking && chain);
  const iconFullClassName = buildClassName(
    styles.icon,
    size && styles[size],
    shapeClassName,
    shouldRenderChainIcon && styles.withChainIcon,
    iconClassName,
  );

  // An image replaced by another one still finishes loading and reports it, so the url comes from the image itself.
  // `Image` and `WalletAvatar` show an image from `preloadedImageUrls` at once, so only a decoded one goes there,
  // as in `preloadImage`. An image that fails to decode still shows here. A replaced image can finish decoding
  // after the new one shows, so only the image still on the page marks the icon as loaded.
  const handleImageLoad = useLastCallback(async (e: React.SyntheticEvent<HTMLImageElement>) => {
    const img = e.currentTarget;
    const url = img.getAttribute('src')!;
    try {
      await img.decode();
      preloadedImageUrls.add(url);
    } catch {
      // Not decoded, so the url stays out of the set
    }
    if (img.isConnected) setLoadedImage(url);
  });

  const handleImageError = useLastCallback((e: React.SyntheticEvent<HTMLImageElement>) => {
    setFailedImage(e.currentTarget.getAttribute('src')!);
  });

  // An image can fail while the device is offline. Once the browser is back online, the icon tries it again,
  // also when the token shows another image by then and returns to the failed one later.
  useEffect(() => {
    if (!failedImage) return undefined;

    const retry = () => setFailedImage(undefined);
    window.addEventListener('online', retry);

    return () => window.removeEventListener('online', retry);
  }, [failedImage]);

  function renderImage() {
    // An image seen before shows at once, a new one fades in when it loads, and both keep the icon's place
    const img = (
      <img
        key={image}
        src={image}
        data-account-crossfade-image
        alt={symbol}
        className={buildClassName(
          isSquare ? styles.squareImage : iconFullClassName,
          styles.image,
          loadedImage !== image && !preloadedImageUrls.has(image) && styles.loading,
        )}
        draggable={false}
        onLoad={handleImageLoad}
        onError={handleImageError}
      />
    );

    // The image of a stock goes on black, and the icon clips the image with its black at once
    return isSquare ? <div className={iconFullClassName}>{img}</div> : img;
  }

  function renderDefaultIcon() {
    return (
      <div className={buildClassName(iconFullClassName, styles.fallbackIcon)}>
        {symbol.slice(0, 1)}
      </div>
    );
  }

  return (
    <div
      className={buildClassName(
        styles.wrapper,
        size && styles[size],
        className,
      )}
    >
      {shouldRenderImage ? renderImage() : renderDefaultIcon()}
      {shouldRenderChainIcon && (
        <img
          src={getChainNetworkIcon(chain)}
          data-account-crossfade-image
          alt=""
          className={buildClassName(styles.blockchainIcon, ATTACHMENT_CLASS)}
          draggable={false}
          data-testid={chainIconTestId}
          data-chain={chainIconTestId ? chain : undefined}
        />
      )}
      {children}
    </div>
  );
}

export default memo(TokenIcon);
