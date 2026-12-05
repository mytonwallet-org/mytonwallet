import type { ElementRef } from '../../../lib/teact/teact';
import { useEffect, useRef, useState } from '../../../lib/teact/teact';
import { getActions } from '../../../global';

import type { MicrophonePress } from '../../../hooks/useMicrophonePress';

import { requestMeasure } from '../../../lib/fasterdom/fasterdom';
import { animate } from '../../../util/animation';
import { clamp } from '../../../util/math';
import { FIELD_BUTTON_INSET, FIELD_BUTTON_SIZE } from '../../agent/helpers/agentFieldMetrics';
import { getIsAgentDictationSupported } from '../../agent/helpers/dictationSupport';
import getDictationTravel from '../../agent/helpers/getDictationTravel';
import subscribeToAgentV2Consent from '../../agent/helpers/subscribeToAgentV2Consent';

import useFlag from '../../../hooks/useFlag';
import useLang from '../../../hooks/useLang';
import useLastCallback from '../../../hooks/useLastCallback';
import useMicrophonePress from '../../../hooks/useMicrophonePress';

import { SEARCH_TRANSITION_DURATION_MS } from '../SearchPanelAsync';

const IS_DICTATION_SUPPORTED = getIsAgentDictationSupported();

export interface SearchDictationHold {
  controller: AbortController;
  // Some supported browsers expose the abort event without `AbortSignal.reason`
  shouldFinish: boolean;
}

/**
 * The search field's microphone, which stays in the main chunk while the recording loads lazily with
 * `SearchDictation`: whether the microphone is shown, and whether a click on it waits for the recording to start.
 *
 * The Agent transcribes only for a user who allowed it, and only the Agent can ask for that, so the microphone is
 * shown after the consent is given there.
 *
 * A click in the closed field opens the search, and `SearchDictation` takes the request once it is mounted in the
 * open search. Closing the search drops the request, so that a later opening does not start a recording by itself.
 */
export default function useSearchDictationRequest(isSearchOpen: boolean, fieldRef?: ElementRef<HTMLDivElement>) {
  const lang = useLang();
  const { openSearch } = getActions();

  const [isConsentAccepted, setIsConsentAccepted] = useState(false);
  const [isStartRequested, markStartRequested, clearStartRequest] = useFlag();

  const dragRef = useRef(0);
  const [isOverCancel, setIsOverCancel] = useState(false);
  const getDrag = useLastCallback(() => dragRef.current);

  const [hold, setHold] = useState<SearchDictationHold>();
  const holdRef = useRef<SearchDictationHold>();
  const geometryRef = useRef<{ startRect: DOMRect; rect: DOMRect }>();

  // Read at every opening and closing of the search, as the consent can be given in the Agent meanwhile
  useEffect(() => (
    IS_DICTATION_SUPPORTED ? subscribeToAgentV2Consent(setIsConsentAccepted) : undefined
  ), [isSearchOpen]);

  const requestStart = useLastCallback((nextHold?: SearchDictationHold) => {
    setHold(nextHold);
    markStartRequested();
    if (!isSearchOpen) openSearch();
  });

  const getTravel = useLastCallback((press: MicrophonePress, x: number) => {
    const geometry = geometryRef.current;
    if (!geometry?.rect.width) return { travel: 0, zone: 'stop' as const };

    const { startRect, rect } = geometry;
    const inset = FIELD_BUTTON_INSET + FIELD_BUTTON_SIZE / 2;
    const left = rect.left + inset;
    const right = rect.right - inset;
    const cross = lang.isRtl ? right : left;
    const slot = lang.isRtl ? left : right;
    // The microphone sits at the field's end, which can move when search opens under the finger
    const slotShift = lang.isRtl ? rect.left - startRect.left : rect.right - startRect.right;
    const startX = press.startX + slotShift;
    const anchor = clamp(startX, left, right);
    const { travel, zone } = getDictationTravel(
      x - startX, cross - anchor, slot - anchor, Boolean(lang.isRtl), false,
    );
    return { travel: anchor - slot + travel, zone };
  });

  const moveCircle = useLastCallback((press: MicrophonePress, x: number) => {
    const { travel, zone } = getTravel(press, x);
    dragRef.current = travel;
    setIsOverCancel(zone === 'cancel');
  });
  const { startPress, endPress, pressRef } = useMicrophonePress({
    onTap: () => requestStart(),
    onHold: () => {
      dragRef.current = 0;
      setIsOverCancel(false);
      holdRef.current = { controller: new AbortController(), shouldFinish: false };
      requestStart(holdRef.current);
      return true;
    },
    onMove: moveCircle,
    onRelease: (press, x) => {
      const currentHold = holdRef.current!;
      currentHold.shouldFinish = getTravel(press, x).zone === 'stop';
      currentHold.controller.abort();
    },
    onCancel: () => holdRef.current?.controller.abort(),
  });

  const handleStartPress = useLastCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    const previousPress = pressRef.current;
    startPress(e);
    const press = pressRef.current;
    const field = fieldRef?.current;
    if (!field || !press || press === previousPress) return;

    geometryRef.current = undefined;
    requestMeasure(() => {
      if (pressRef.current !== press) return;

      const rect = field.getBoundingClientRect();
      geometryRef.current = { startRect: rect, rect };
    });
  });

  // A hold that ends without the finger, as when the recording reaches its limit, ends the press too, so letting go
  // does nothing more
  useEffect(() => {
    if (!hold || hold.controller.signal.aborted) return undefined;

    const { signal } = hold.controller;
    signal.addEventListener('abort', endPress);
    return () => signal.removeEventListener('abort', endPress);
  }, [hold, endPress]);

  // While the search opens the field can move without resizing, so the hold follows its position once per frame
  // until the opening ends
  useEffect(() => {
    const field = fieldRef?.current;
    if (!field || !hold || hold.controller.signal.aborted) return undefined;

    let isActive = true;
    const endAt = Date.now() + SEARCH_TRANSITION_DURATION_MS;
    animate(() => {
      const press = pressRef.current;
      if (!isActive || Date.now() > endAt || !press?.isHolding || hold.controller.signal.aborted) return false;

      const rect = field.getBoundingClientRect();
      const geometry = geometryRef.current;
      if (geometry?.rect.left !== rect.left || geometry.rect.right !== rect.right) {
        geometryRef.current = { startRect: geometry?.startRect ?? rect, rect };
        moveCircle(press, press.lastX);
      }
      return true;
    }, requestMeasure);

    return () => {
      isActive = false;
    };
  }, [fieldRef, hold, moveCircle, pressRef]);

  // A hold can last longer than the search opening, and the field can move again after it, when the keyboard
  // opens, the screen turns, or a folding device changes its size. Re-measure the field on every such change:
  // the finger keeps the point where the press started, while the edges of the drag zones follow the field.
  useEffect(() => {
    if (!hold || hold.controller.signal.aborted) return undefined;

    const handleViewportResize = () => {
      const press = pressRef.current;
      if (!press?.isHolding || hold.controller.signal.aborted) return;

      requestMeasure(() => {
        const field = fieldRef?.current;
        const geometry = geometryRef.current;
        if (!field || !geometry) return;

        geometryRef.current = { startRect: geometry.startRect, rect: field.getBoundingClientRect() };
        moveCircle(press, press.lastX);
      });
    };

    window.addEventListener('resize', handleViewportResize);
    window.visualViewport?.addEventListener('resize', handleViewportResize);
    return () => {
      window.removeEventListener('resize', handleViewportResize);
      window.visualViewport?.removeEventListener('resize', handleViewportResize);
    };
  }, [fieldRef, hold, moveCircle, pressRef]);

  useEffect(() => {
    if (isSearchOpen && isConsentAccepted) return;
    endPress();
    holdRef.current?.controller.abort();
    clearStartRequest();
  }, [isSearchOpen, isConsentAccepted, clearStartRequest, endPress]);

  return {
    startPress: handleStartPress,
    hold,
    isOverCancel,
    getDrag,
    isAvailable: IS_DICTATION_SUPPORTED && isConsentAccepted,
    isStartRequested,
    requestStart,
    clearStartRequest,
  };
}
