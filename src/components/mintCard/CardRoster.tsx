import React, {
  memo, useEffect, useRef, useState,
} from '../../lib/teact/teact';
import { getActions, withGlobal } from '../../global';

import type {
  ApiBalanceByTokenId,
  ApiCardInfo,
  ApiCardsInfo,
  ApiMwCardType,
  ApiNetwork,
  ApiTokenWithPrice,
} from '../../api/types';
import type { LangFn } from '../../hooks/useLang';

import { MW_CARDS_MINT_BASE_URL } from '../../config';
import { selectCurrentAccountState, selectCurrentNetwork, selectCurrentToncoinBalance } from '../../global/selectors';
import buildClassName from '../../util/buildClassName';
import { captureEvents, SwipeDirection } from '../../util/captureEvents';
import { buildMintCardPayment } from '../../util/mintCardPayment';
import { IS_TOUCH_ENV } from '../../util/windowEnvironment';
import { getMintStartsAt } from './helpers/mintCountdown';

import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';

import Button from '../ui/Button';
import Transition from '../ui/Transition';
import AvailabilityIndicator from './AvailabilityIndicator';
import CardPros from './CardPros';

import modalStyles from '../ui/Modal.module.scss';
import styles from './MintCardModal.module.scss';

export const MAP_CARD_TYPE_TO_NAME = {
  standard: 'Standard Card',
  silver: 'Silver Card',
  gold: 'Gold Card',
  platinum: 'Platinum Card',
  black: 'Black Card',
} as const;

interface OwnProps {
  cardsInfo?: ApiCardsInfo;
}

interface StateProps {
  network: ApiNetwork;
  tokensById: Record<string, ApiTokenWithPrice>;
  balancesById?: ApiBalanceByTokenId;
  toncoinBalance: bigint;
  isMinting?: boolean;
  isMintGaslessEnabled?: boolean;
  initialType?: ApiMwCardType;
  awaitedSwapUntil?: number;
}

enum CardSlides {
  Standard = 0,
  Silver,
  Gold,
  Platinum,
  Black,
}

const TOTAL_SLIDES = Object.values(CardSlides).length / 2;

function CardRoster({
  cardsInfo, network, tokensById, balancesById, toncoinBalance, isMinting, isMintGaslessEnabled,
  initialType, awaitedSwapUntil,
}: OwnProps & StateProps) {
  const { closeMintCardModal } = getActions();

  const lang = useLang();

  const transitionRef = useRef<HTMLDivElement>();
  const initialSlide = getInitialSlide(initialType);
  const [currentSlide, setCurrentSlide] = useState<CardSlides>(initialSlide);
  const [nextKey, setNextKey] = useState<CardSlides>((initialSlide + 1) % TOTAL_SLIDES);

  // While the gasless check of a pressed tier runs, the slides stay put. Its answer opens the confirmation of that tier,
  // which must still be the one on screen.
  const showNextSlide = useLastCallback(() => {
    if (isMinting) return;
    setCurrentSlide((current) => (current === CardSlides.Black ? CardSlides.Standard : current + 1));
    setNextKey((current) => (current === CardSlides.Black ? CardSlides.Standard : current + 1));
  });

  const showPrevSlide = useLastCallback(() => {
    if (isMinting) return;
    setCurrentSlide((current) => (current === CardSlides.Standard ? CardSlides.Black : current - 1));
    setNextKey((current) => (current === CardSlides.Standard ? CardSlides.Black : current - 1));
  });

  useEffect(() => {
    if (!IS_TOUCH_ENV) {
      return undefined;
    }

    return captureEvents(transitionRef.current!, {
      onSwipe: (e, direction) => {
        if (direction === SwipeDirection.Left) {
          showNextSlide();
          return true;
        } else if (direction === SwipeDirection.Right) {
          showPrevSlide();
          return true;
        }

        return false;
      },
      selectorToPreventScroll: '.custom-scroll',
    });
  }, []);

  function renderControls() {
    return (
      <>
        <Button
          isRound
          className={buildClassName(styles.close, modalStyles.closeButton)}
          ariaLabel={lang('Close')}
          onClick={closeMintCardModal}
        >
          <i className={buildClassName(modalStyles.closeIcon, 'icon-close')} aria-hidden />
        </Button>
        <button
          className={buildClassName(styles.navigation, styles.navigationLeft)}
          type="button"
          aria-label={lang('Previous')}
          disabled={isMinting}
          onClick={() => showPrevSlide()}
        >
          <i className={buildClassName(styles.navigationIcon, 'icon-chevron-left')} aria-hidden />
        </button>
        <button
          className={buildClassName(styles.navigation, styles.navigationRight)}
          type="button"
          disabled={isMinting}
          onClick={() => showNextSlide()}
          aria-label={lang('Next')}
        >
          <i className={buildClassName(styles.navigationIcon, 'icon-chevron-right')} aria-hidden />
        </button>
      </>
    );
  }

  function renderContent(isActive: boolean, isFrom: boolean, currentKey: CardSlides) {
    const defaultProps = {
      lang,
      network,
      tokensById,
      balancesById,
      toncoinBalance,
      isMinting,
      isMintGaslessEnabled,
      currentKey,
      isComingSoon: !cardsInfo,
      awaitedSwapUntil,
    };

    switch (currentKey) {
      case CardSlides.Standard:
        return renderMediaCard({
          ...defaultProps,
          title: MAP_CARD_TYPE_TO_NAME.standard,
          type: 'standard',
          cardInfo: cardsInfo?.standard,
        });

      case CardSlides.Silver:
        return renderMediaCard({
          ...defaultProps,
          title: MAP_CARD_TYPE_TO_NAME.silver,
          type: 'silver',
          cardInfo: cardsInfo?.silver,
        });

      case CardSlides.Gold:
        return renderMediaCard({
          ...defaultProps,
          title: MAP_CARD_TYPE_TO_NAME.gold,
          type: 'gold',
          cardInfo: cardsInfo?.gold,
        });

      case CardSlides.Platinum:
        return renderMediaCard({
          ...defaultProps,
          title: MAP_CARD_TYPE_TO_NAME.platinum,
          type: 'platinum',
          cardInfo: cardsInfo?.platinum,
        });

      case CardSlides.Black:
        return renderMediaCard({
          ...defaultProps,
          title: MAP_CARD_TYPE_TO_NAME.black,
          type: 'black',
          cardInfo: cardsInfo?.black,
        });
    }
  }

  return (
    <>
      {renderControls()}
      <Transition
        ref={transitionRef}
        name="semiFade"
        className={styles.transition}
        activeKey={currentSlide}
        nextKey={nextKey}
      >
        {renderContent}
      </Transition>
    </>
  );
}

export default memo(withGlobal<OwnProps>((global): StateProps => {
  return {
    network: selectCurrentNetwork(global),
    tokensById: global.tokenInfo.byTokenId,
    balancesById: selectCurrentAccountState(global)?.balances?.byTokenId,
    toncoinBalance: selectCurrentToncoinBalance(global),
    isMinting: global.currentMintCard?.isLoading,
    isMintGaslessEnabled: selectCurrentAccountState(global)?.config?.isMintGaslessEnabled === true,
    initialType: global.currentMintCard?.initialType,
    awaitedSwapUntil: global.currentMintCard?.awaitedSwapUntil,
  };
})(CardRoster));

const SLIDE_BY_CARD_TYPE: Record<ApiMwCardType, CardSlides> = {
  standard: CardSlides.Standard,
  silver: CardSlides.Silver,
  gold: CardSlides.Gold,
  platinum: CardSlides.Platinum,
  black: CardSlides.Black,
};

function getInitialSlide(type?: ApiMwCardType) {
  return type ? SLIDE_BY_CARD_TYPE[type] : CardSlides.Standard;
}

function renderMediaCard({
  lang,
  title,
  type,
  cardInfo,
  network,
  tokensById,
  balancesById,
  toncoinBalance,
  isMinting,
  isMintGaslessEnabled,
  currentKey,
  isComingSoon,
  awaitedSwapUntil,
}: {
  lang: LangFn;
  title: typeof MAP_CARD_TYPE_TO_NAME[ApiMwCardType];
  type: ApiMwCardType;
  cardInfo?: ApiCardInfo;
  network: ApiNetwork;
  tokensById: Record<string, ApiTokenWithPrice>;
  balancesById?: ApiBalanceByTokenId;
  toncoinBalance?: bigint;
  isMinting?: boolean;
  isMintGaslessEnabled?: boolean;
  currentKey: number;
  isComingSoon?: boolean;
  awaitedSwapUntil?: number;
}) {
  const mintStartsAt = cardInfo && getMintStartsAt(cardInfo);
  const payment = cardInfo && buildMintCardPayment(cardInfo, network, tokensById);
  const cardName = lang(title);

  return (
    (
      <div className={styles.content}>
        <div className={buildClassName(styles.slide, styles[type])}>
          <video
            autoPlay
            muted
            loop
            playsInline
            poster={`${MW_CARDS_MINT_BASE_URL}mtw_card_${type}.avif`}
            className={styles.video}
          >
            <source
              src={`${MW_CARDS_MINT_BASE_URL}mtw_card_${type}.h264.mp4`}
              type="video/mp4; codecs=avc1.4D401E,mp4a.40.2"
            />
          </video>
          <div className={styles.slideInner}>
            {renderDots(currentKey)}
            <div className={styles.cardType}>{cardName}</div>
            <AvailabilityIndicator
              cardInfo={cardInfo}
              isMintScheduled={mintStartsAt !== undefined}
            />
          </div>
        </div>
        <CardPros
          type={type}
          cardName={cardName}
          price={cardInfo?.price}
          discount={cardInfo?.discount}
          paymentToken={payment && tokensById[payment.tokenId]}
          paymentAmount={payment?.amount}
          paymentTokenBalance={payment && balancesById?.[payment.tokenId]}
          toncoinBalance={toncoinBalance}
          isMintGaslessEnabled={isMintGaslessEnabled}
          isMinting={isMinting}
          isAvailable={Boolean(cardInfo?.notMinted)}
          isComingSoon={isComingSoon}
          mintStartsAt={mintStartsAt}
          awaitedSwapUntil={awaitedSwapUntil}
        />
      </div>
    )
  );
}

function renderDots(currentKey: number) {
  return (
    <div className={styles.dots}>
      {Array.from({ length: TOTAL_SLIDES }).map((_, index) => {
        return (
          <div key={index} className={buildClassName(styles.dot, index === currentKey && styles.dotActive)} />
        );
      })}
    </div>
  );
}
