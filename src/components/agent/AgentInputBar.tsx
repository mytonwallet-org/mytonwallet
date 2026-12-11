import type { TeactNode } from '../../lib/teact/teact';
import React, {
  memo, useEffect, useLayoutEffect, useRef, useState,
} from '../../lib/teact/teact';
import { setExtraStyles } from '../../lib/teact/teact-dom';

import type { MicrophonePress } from '../../hooks/useMicrophonePress';
import type { AgentDictationCircleMode } from './AgentDictationCircle';
import type { DictationHoldZone } from './helpers/getDictationTravel';
import type { VoiceRibbonEnding } from './helpers/voiceRibbonModel';
import type { AgentTranscriptReveal } from './hooks/useAgentTranscriptReveal';
import type { AgentDictation } from './hooks/useAgentV2Dictation';

import { requestForcedReflow, requestMeasure, requestMutation } from '../../lib/fasterdom/fasterdom';
import buildClassName from '../../util/buildClassName';
import captureEscKeyListener from '../../util/captureEscKeyListener';
import { animateCapsuleEdges, animateShift } from '../../util/layoutChangeAnimation';
import segmentGraphemes from '../../util/segmentGraphemes';
import { SWIPE_DISABLED_CLASS_NAME } from '../../util/swipeController';
import { IS_TOUCH_ENV } from '../../util/windowEnvironment';
import {
  DESIGN_PIXEL, DICTATION_CIRCLE_SIZE, FIELD_BUTTON_INSET, FIELD_BUTTON_SIZE, FIELD_BUTTON_STEP,
} from './helpers/agentFieldMetrics';
import { TELEGRAM_EASING } from './helpers/agentMotion';
import getCanAnimate from './helpers/getCanAnimate';
import getDictationTravel from './helpers/getDictationTravel';
import { VOICE_RIBBON_CANCEL_FADE_MS } from './helpers/voiceRibbonModel';

import useCurrentOrPrev from '../../hooks/useCurrentOrPrev';
import { useDeviceScreen } from '../../hooks/useDeviceScreen';
import useHomeToolbarLook from '../../hooks/useHomeToolbarLook';
import useLang from '../../hooks/useLang';
import useLastCallback from '../../hooks/useLastCallback';
import useLayoutEffectWithPrevDeps from '../../hooks/useLayoutEffectWithPrevDeps';
import useMicrophonePress from '../../hooks/useMicrophonePress';
import useShowTransition from '../../hooks/useShowTransition';
import { useStateRef } from '../../hooks/useStateRef';
import useToggleClass from '../../hooks/useToggleClass';

import AgentSupportIcon from '../agentV2/AgentSupportIcon';
import { SEARCH_TRANSITION_DURATION_MS } from '../search/SearchPanelAsync';
import Input, { updateTextAreaHeight } from '../ui/Input';
import Portal from '../ui/Portal';
import AgentDictationCircle from './AgentDictationCircle';
import AgentFieldGlow from './AgentFieldGlow';
import AgentIcon from './AgentIcon';
import AgentVoiceRibbon from './AgentVoiceRibbon';

import styles from './AgentInputBar.module.scss';

export type AgentInputBarDictation = Pick<AgentDictation,
  'phase' | 'level' | 'peakLevel' | 'isSending' | 'transcriptCount' | 'failureCount' | 'start' | 'finish' | 'cancel'
  | 'cancelRecognition' | 'hasSpeech'>;

export interface AgentInputBarSupport {
  isDisabled?: boolean;
  /** Gets the headset's button, which a request can grow out of */
  onClick: (button: HTMLElement) => void;
}

/** Files the user sends to support with the draft, which the paperclip before the field picks */
export interface AgentInputBarAttachments {
  /** The picked files, over the field, given whether the user records, which keeps them from opening */
  renderStrip?: (isDictating: boolean) => TeactNode;
  /** Files are picked, which go without text too */
  hasFiles: boolean;
  /** No more files can be picked, as a message takes four */
  isAttachDisabled?: boolean;
  onAttach: NoneToVoidFunction;
}

/** How the user records: holding the microphone, or hands-free after a tap */
type DictationMode = 'none' | 'holding' | 'handsFree';

const DICTATION_HIGHLIGHT_MS = 1500;
// From the field's end to the middle of the button there
const FIELD_BUTTON_CENTER = FIELD_BUTTON_INSET + FIELD_BUTTON_SIZE / 2;
// The held circle's radius and the hint's room before it
const HINT_CLEARANCE = DICTATION_CIRCLE_SIZE / 2 + 8 * DESIGN_PIXEL;
const FAILURE_DURATION_MS = 750;
const CIRCLE_CLOSE_DURATION_MS = 180;
// A recording under a draft makes the field a line taller. The draft rises by that line with the timing of Telegram's
// input panel, as on iOS.
const FIELD_GROWTH_TIMING = { duration: 400, easing: TELEGRAM_EASING };
// A field that moves less than this does not move the circle
const MIN_ANCHOR_SHIFT = 0.5;

interface OwnProps {
  inputRef?: React.RefObject<HTMLTextAreaElement | undefined>;
  inputValue: string;
  /** What the empty input asks for; "Ask anything" by default */
  placeholder?: string;
  /** Blocks sending only; the draft stays editable while an answer is running */
  isDisabled?: boolean;
  /** Dims the input while a limit keeps the Agent from answering */
  isDimmed?: boolean;
  /** Voice input in the field; absent where it is not supported */
  dictation?: AgentInputBarDictation;
  /** Pressing the microphone starts nothing and goes to `onHeldDictation`, as while the Agent asks for consent */
  isDictationHeld?: boolean;
  onHeldDictation?: NoneToVoidFunction;
  dictationNotice?: TeactNode;
  /** Read out to a screen reader, unseen */
  dictationAnnouncement?: TeactNode;
  /** The transcript the draft ends with, while its words come in */
  transcriptReveal?: AgentTranscriptReveal;
  /** An answer is being produced, which `onStop` stops: Stop stands in the send button's place in the field */
  canStop?: boolean;
  /**
   * The support button beside the field while its draft is empty, as the chat list has once it has chats; the
   * microphone stands inside the field everywhere
   */
  support?: AgentInputBarSupport;
  hasSearchCircle?: boolean;
  /** Send waits in the field, dimmed, for an empty draft too, as a chat's field keeps it on mobile */
  isSendAlwaysShown?: boolean;
  /** The paperclip before the field and the files it picked, in a chat that support has */
  attachments?: AgentInputBarAttachments;
  onInput: (value: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLInputElement | HTMLTextAreaElement>) => void;
  onSend: NoneToVoidFunction;
  /** Present where an answer can be stopped from the field */
  onStop?: NoneToVoidFunction;
  onFocus?: NoneToVoidFunction;
  onHeightChange?: (height: number) => void;
}

function AgentInputBar({
  inputRef: externalInputRef, inputValue, placeholder, isDisabled, isDimmed, canStop = false, support,
  hasSearchCircle, isSendAlwaysShown, attachments, dictation, isDictationHeld, onHeldDictation, dictationNotice,
  dictationAnnouncement, transcriptReveal, onInput, onKeyDown, onSend, onStop, onFocus, onHeightChange,
}: OwnProps) {
  const lang = useLang();
  const { isPortrait } = useDeviceScreen();
  const [isHighlighted, setIsHighlighted] = useState(false);
  const [dictationMode, setDictationMode] = useState<DictationMode>('none');
  const [holdZone, setHoldZone] = useState<DictationHoldZone>('stop');
  // The finger moves many times a frame, so its travel is kept out of the state that renders the bar
  const dragRef = useRef(0);
  const [circleAnchor, setCircleAnchor] = useState<{ x: number; y: number }>();
  const [circleFailure, setCircleFailure] = useState<{ isFailureOnly: boolean }>();
  // From the strip's start to the circle's resting place
  const [stripStopCenter, setStripStopCenter] = useState(0);
  const rowRef = useRef<HTMLDivElement>();
  const pillRef = useRef<HTMLDivElement>();
  const searchCircleSlotRef = useRef<HTMLDivElement>();
  const stripRef = useRef<HTMLDivElement>();
  const dictationPhase = dictation?.phase ?? 'idle';
  const isDictating = dictationPhase !== 'idle';
  const isRecording = dictationPhase === 'recording';
  const isRecognizing = dictationPhase === 'recognizing';
  // A recording the user does not hold, as one started by a tap or from the keyboard, runs hands-free
  const isHolding = isRecording && dictationMode === 'holding';
  const isHandsFree = isRecording && dictationMode === 'handsFree';
  const transcriptCount = dictation?.transcriptCount ?? 0;
  const failureCount = dictation?.failureCount ?? 0;
  const ownInputRef = useRef<HTMLTextAreaElement>();
  const wrapperRef = useRef<HTMLDivElement>();
  const inputRef = externalInputRef || ownInputRef;
  const savedScrollRef = useRef({ top: 0, isCaretAtEnd: true });

  // Save scroll state and caret position before re-render triggers Input's resize
  const handleInput = useLastCallback((value: string) => {
    const el = inputRef.current;
    if (el) {
      savedScrollRef.current = {
        top: el.scrollTop,
        isCaretAtEnd: el.selectionEnd === el.value.length,
      };
    }
    onInput(value);
  });

  // After Input's resize resets `scrollTop` to 0, restore scroll position
  useEffect(() => {
    const el = inputRef.current;
    if (!el || el.scrollHeight <= el.clientHeight) return;

    const { top, isCaretAtEnd } = savedScrollRef.current;
    if (isCaretAtEnd) {
      el.scrollTop = el.scrollHeight;
    } else {
      el.scrollTop = Math.min(top, el.scrollHeight - el.clientHeight);
    }
  }, [inputRef, inputValue]);

  useLayoutEffect(() => {
    const element = wrapperRef.current;
    if (!element || !onHeightChange) return undefined;

    const notifyHeightChange = () => {
      requestMeasure(() => {
        if (element.isConnected) {
          onHeightChange(element.offsetHeight);
        }
      });
    };
    const observer = new ResizeObserver(notifyHeightChange);
    observer.observe(element);
    notifyHeightChange();

    return () => observer.disconnect();
  }, [onHeightChange]);

  // While an answer is being produced, Stop stands in the send button's place in the field; a draft has its send
  // button there, which queues the question behind the answer. A recording that is under way keeps its controls until
  // it ends.
  const isStopShown = Boolean(onStop) && canStop && !isDictating;
  // With a draft, the recording's row goes under it, as on iOS: the draft stays, and the field grows by the row
  const isDictatingUnderDraft = isDictating && Boolean(inputValue);
  // The field takes its height again for the room the row needs, which the draft alone doesn't change, only as the row
  // comes or goes: the field's own sizing keeps its height otherwise. The height jumps, and the pill's top and the
  // draft play the growth out on Telegram's curve, as the text rises a line on iOS.
  // The field's height before the row comes or goes, read in the measure phase
  const fieldHeightRef = useRef<number>();
  useEffect(() => {
    fieldHeightRef.current = inputRef.current?.offsetHeight;
  }, [inputRef, inputValue, isDictatingUnderDraft]);
  useLayoutEffectWithPrevDeps(([wasDictatingUnderDraft]) => {
    if (wasDictatingUnderDraft === undefined || wasDictatingUnderDraft === isDictatingUnderDraft) return;
    const input = inputRef.current;
    const pill = pillRef.current;
    if (!(input instanceof HTMLTextAreaElement) || !pill) return;
    const fromHeight = fieldHeightRef.current;
    updateTextAreaHeight(input);
    if (fromHeight === undefined) return;
    requestForcedReflow(() => {
      const growth = input.offsetHeight - fromHeight;
      // Only growth plays out. A field that shrinks takes its new height at once: its old top would be drawn above the
      // pill's new box, and nothing draws there.
      if (!getCanAnimate() || growth < 1 || !input.animate) return undefined;
      const { borderRadius } = getComputedStyle(pill);
      return () => {
        // The bar stands on its bottom, so the field grows at its top, which the draft moves with
        input.animate([{ transform: `translateY(${growth}px)` }, { transform: 'none' }], FIELD_GROWTH_TIMING);
        // Only the top is clipped, so the pill's shadow stays at its sides and bottom
        pill.animate([
          { clipPath: `inset(${growth}px -1rem -1rem round ${borderRadius})` },
          { clipPath: `inset(0 -1rem -1rem round ${borderRadius})` },
        ], FIELD_GROWTH_TIMING);
      };
    });
  }, [isDictatingUnderDraft, inputRef]);
  // A recording puts Send at the field's end, which sends it, and the cross at its start, which cancels it. Send waits
  // in the field, dimmed, in a chat and on a phone without the microphone; elsewhere it comes with the draft.
  // Picked files are a draft too, which goes without text
  const hasDraft = Boolean(inputValue) || Boolean(attachments?.hasFiles);
  const isSendButtonOpen = isRecording || (isRecognizing
    ? Boolean(isSendAlwaysShown)
    : hasDraft || (!isStopShown && (Boolean(isSendAlwaysShown) || (!dictation && isPortrait))));
  const canSendDraft = hasDraft && !isDisabled && !isDictating;
  // While sending is blocked, as by a limit, a recording goes only into the draft
  const canSendRecording = isRecording && !isDisabled;
  const canSend = canSendRecording || canSendDraft;
  // Send is accented where it would send: with a draft, for a recording once it has heard something to recognize, and
  // for the held microphone where letting go would send
  const isSendAccented = canSendRecording
    ? (!isHandsFree && holdZone === 'send') || Boolean(dictation?.hasSpeech)
    : canSendDraft;
  const isCancelButtonOpen = isRecording;

  const isCircleOpen = Boolean(dictation) && (isRecording || Boolean(circleFailure));
  const { shouldRender: shouldRenderCircle } = useShowTransition({
    isOpen: isCircleOpen,
    withShouldRender: true,
    closeDuration: CIRCLE_CLOSE_DURATION_MS,
    className: false,
  });
  const circleMode: AgentDictationCircleMode = circleFailure ? 'failed' : isHolding ? 'holding' : 'stop';
  const renderedCircleMode = useCurrentOrPrev(isCircleOpen ? circleMode : undefined, true) ?? circleMode;
  // A recording that ends shrinks its circle away first, and the microphone comes back after it. A failure shows
  // over the microphone, which stays.
  const isCircleLeaving = shouldRenderCircle && !isCircleOpen && renderedCircleMode !== 'failed';

  // The microphone stands inside the field at its end, and steps aside for the send button or Stop, which take that
  // end. The recording circle stands in its place, and it comes back after the circle.
  const isFieldEndFree = !isDictating && !isCircleLeaving;
  const isStopButtonOpen = isStopShown && !hasDraft && isFieldEndFree;
  const isMicrophoneButtonOpen = Boolean(dictation) && isFieldEndFree;
  const isFieldEndTaken = isSendButtonOpen || isStopButtonOpen;
  // The support button stands beside the field while the draft is empty, and the field widens into its place for a
  // draft or a recording
  const isSupportButtonOpen = Boolean(support) && !hasDraft && !isDictating && !isCircleLeaving;
  // The button stays as it goes, so the field widens into its place as it does for a draft
  const renderedSupport = useCurrentOrPrev(support, true);
  const canShowSearchCircle = Boolean(hasSearchCircle) && !isPortrait;
  const isSearchCircleOpen = canShowSearchCircle && !inputValue && !isDictating && !isCircleLeaving;
  const shouldRenderSearchCircleSlot = useCurrentOrPrev(canShowSearchCircle || undefined, true);
  useHomeToolbarLook(isSearchCircleOpen ? 'circle' : undefined);

  useLayoutEffectWithPrevDeps(([wasSearchCircleOpen]) => {
    const slot = searchCircleSlotRef.current;
    if (wasSearchCircleOpen === undefined || wasSearchCircleOpen === isSearchCircleOpen || !slot) return;
    // A field that leaves the screen with its list plays out nothing
    if (!getCanAnimate() || slot.closest('[inert]')) return;

    requestForcedReflow(() => {
      const startChange = isSearchCircleOpen ? -slot.offsetWidth : slot.offsetWidth;

      return () => {
        animateCapsuleEdges(pillRef.current!, startChange, 0, SEARCH_TRANSITION_DURATION_MS);
        animateShift(inputRef.current!, lang.isRtl ? -startChange : startChange, 0, SEARCH_TRANSITION_DURATION_MS);
      };
    });
  }, [isSearchCircleOpen, lang.isRtl, inputRef]);

  // The field glows while it recognizes, and until the transcript has come in, as on iOS; never while the user records
  const isGlowing = isRecognizing || Boolean(transcriptReveal);
  const { ref: sendButtonRef } = useShowTransition<HTMLButtonElement>({
    isOpen: isSendButtonOpen,
    noMountTransition: true,
    className: false,
  });
  const { ref: microphoneButtonRef } = useShowTransition<HTMLButtonElement>({
    isOpen: isMicrophoneButtonOpen,
    noMountTransition: true,
    className: false,
  });
  const { ref: stopButtonRef } = useShowTransition<HTMLButtonElement>({
    isOpen: isStopButtonOpen,
    noMountTransition: true,
    className: false,
  });
  const { ref: supportButtonRef } = useShowTransition<HTMLButtonElement>({
    isOpen: isSupportButtonOpen,
    noMountTransition: true,
    className: false,
  });
  const { ref: cancelButtonRef } = useShowTransition<HTMLButtonElement>({
    isOpen: isCancelButtonOpen,
    noMountTransition: true,
    className: false,
  });
  // The recording's row stays as a cancelled recording's thread of light fades out in grey
  const { shouldRender: shouldRenderDictation } = useShowTransition({
    isOpen: isDictating,
    withShouldRender: true,
    closeDuration: VOICE_RIBBON_CANCEL_FADE_MS,
    className: false,
  });

  // Where the circle rests from the end and the bottom of the field's row. The field widens into the support button's
  // place in the row as a recording starts, and the row keeps its end, so the circle stays where the microphone stood,
  // as far from Send as it was, and keeps that place as the window resizes.
  const circleAnchorOffsetRef = useRef<{ fromEnd: number; fromBottom: number }>();
  // The circle's place for the press's listeners, which keep the render they were added in
  const circleAnchorRef = useRef<{ x: number; y: number }>();

  // The circle rests where the microphone stood as the recording started. A hands-free recording's circle is its stop,
  // which a tap must reach apart from Send: where the microphone stood in Send's place at the field's end, and no
  // support button leaves the field room to widen, the circle rests a button before Send, where the microphone steps
  // aside to.
  const measureCircleAnchor = useLastCallback((isForHandsFree = false) => {
    const button = microphoneButtonRef.current;
    const row = rowRef.current;
    const pill = pillRef.current;
    if (!button || !row || !pill) return;
    const rect = button.getBoundingClientRect();
    if (!rect.width) return;
    const rowRect = row.getBoundingClientRect();
    let x = rect.left + rect.width / 2;
    if (isForHandsFree && !support) {
      const pillRect = pill.getBoundingClientRect();
      x = lang.isRtl
        ? Math.max(x, pillRect.left + FIELD_BUTTON_CENTER + FIELD_BUTTON_STEP)
        : Math.min(x, pillRect.right - FIELD_BUTTON_CENTER - FIELD_BUTTON_STEP);
    }
    const y = rect.top + rect.height / 2;
    circleAnchorOffsetRef.current = {
      fromEnd: lang.isRtl ? x - rowRect.left : rowRect.right - x,
      fromBottom: rowRect.bottom - y,
    };
    circleAnchorRef.current = { x, y };
    setCircleAnchor(circleAnchorRef.current);
  });

  // The finger's travel along the field, which takes the circle from the cross to Send and no further, and what letting
  // go there would do: past halfway to the cross it cancels, and past halfway to Send it sends. The zones go by the
  // finger rather than by the circle, so Send's is there also where the microphone stood in Send's place. The field's
  // ends are measured as the finger slides, as the field may still be widening into the support button's place.
  const getPressTravel = useLastCallback((
    press: MicrophonePress, x: number,
  ): { travel: number; zone: DictationHoldZone } => {
    const anchorX = circleAnchorRef.current?.x ?? press.startX;
    const pillRect = pillRef.current?.getBoundingClientRect();
    if (!pillRect) return { travel: 0, zone: 'stop' };
    const crossX = lang.isRtl ? pillRect.right - FIELD_BUTTON_CENTER : pillRect.left + FIELD_BUTTON_CENTER;
    const sendX = lang.isRtl ? pillRect.left + FIELD_BUTTON_CENTER : pillRect.right - FIELD_BUTTON_CENTER;
    return getDictationTravel(x - press.startX, crossX - anchorX, sendX - anchorX, Boolean(lang.isRtl), !isDisabled);
  });

  const startHandsFree = useLastCallback(() => {
    if (!dictation || !isMicrophoneButtonOpen) return;
    if (isDictationHeld) {
      onHeldDictation?.();
      return;
    }
    if (!dictation.start()) return;
    measureCircleAnchor(true);
    setDictationMode('handsFree');
  });

  const { pressRef, startPress, endPress } = useMicrophonePress({
    onTap: startHandsFree,
    onHold: () => {
      if (!dictation!.start()) return false;
      measureCircleAnchor();
      setDictationMode('holding');
      setHoldZone('stop');
      dragRef.current = 0;
      return true;
    },
    onMove: (press, x) => {
      const { travel, zone } = getPressTravel(press, x);
      dragRef.current = travel;
      setHoldZone(zone);
    },
    onRelease: (press, x) => {
      const { zone } = getPressTravel(press, x);
      if (zone === 'cancel') dictation!.cancel();
      else dictation!.finish(zone === 'send');
    },
    onCancel: () => dictation!.cancel(),
  });

  // A window that resizes during a recording, or a phone's keyboard that closes as the stop takes the focus, moves the
  // field: the circle keeps its place from the row's end, under the finger, so that the cross and Send stay as far from
  // it as they were
  useEffect(() => {
    if (!isDictating) return undefined;

    const handleViewportChange = () => requestMeasure(() => {
      const row = rowRef.current;
      const offset = circleAnchorOffsetRef.current;
      if (!row || !offset) return;
      const rowRect = row.getBoundingClientRect();
      const x = lang.isRtl ? rowRect.left + offset.fromEnd : rowRect.right - offset.fromEnd;
      const y = rowRect.bottom - offset.fromBottom;
      const anchor = circleAnchorRef.current;
      if (anchor && Math.abs(anchor.x - x) < MIN_ANCHOR_SHIFT && Math.abs(anchor.y - y) < MIN_ANCHOR_SHIFT) return;
      circleAnchorRef.current = { x, y };
      setCircleAnchor(circleAnchorRef.current);
      const press = pressRef.current;
      if (anchor && press?.isHolding) {
        press.startX += x - anchor.x;
        const { travel, zone } = getPressTravel(press, press.lastX);
        dragRef.current = travel;
        setHoldZone(zone);
      }
    });

    const { visualViewport } = window;
    window.addEventListener('resize', handleViewportChange);
    visualViewport?.addEventListener('resize', handleViewportChange);
    visualViewport?.addEventListener('scroll', handleViewportChange);
    return () => {
      window.removeEventListener('resize', handleViewportChange);
      visualViewport?.removeEventListener('resize', handleViewportChange);
      visualViewport?.removeEventListener('scroll', handleViewportChange);
    };
  }, [getPressTravel, isDictating, lang.isRtl, pressRef]);

  // A recording started from outside the bar, as once the user allows the Agent, runs hands-free
  useEffect(() => {
    if (!isRecording || dictationMode !== 'none') return;
    measureCircleAnchor(true);
    setDictationMode('handsFree');
  }, [dictationMode, isRecording, measureCircleAnchor]);

  // The strip's hint keeps clear of the circle, and the thread of light comes out of the stop
  useLayoutEffect(() => {
    if (!isDictating || !circleAnchor) return;
    requestMeasure(() => {
      const strip = stripRef.current;
      if (!strip) return;
      const rect = strip.getBoundingClientRect();
      setStripStopCenter(Math.max(0, lang.isRtl ? rect.right - circleAnchor.x : circleAnchor.x - rect.left));
    });
  }, [circleAnchor, isDictating, lang.isRtl]);

  const isCircleShownRef = useStateRef(shouldRenderCircle);
  // The scroll-to-latest button gives way to the circle, as on mobile
  useToggleClass({ className: 'is-agent-dictation-circle-shown', isActive: shouldRenderCircle });

  const getCircleDrag = useLastCallback(() => (isHolding ? dragRef.current : 0));

  // A dictation that ends without text turns the circle red for a moment, popping it out of the microphone when it
  // was not up
  useEffect(() => {
    if (!failureCount) return undefined;
    if (!isCircleShownRef.current) measureCircleAnchor();
    setCircleFailure({ isFailureOnly: !isCircleShownRef.current });
    const timer = window.setTimeout(() => setCircleFailure(undefined), FAILURE_DURATION_MS);
    return () => window.clearTimeout(timer);
  }, [failureCount, isCircleShownRef, measureCircleAnchor]);

  // The transcript's words are drawn over the field's own text, which they match letter for letter, so each can
  // come in blurred and in the accent and settle
  const revealRef = useRef<HTMLDivElement>();
  const revealTextRef = useRef<HTMLDivElement>();
  useLayoutEffect(() => {
    if (!transcriptReveal) return;
    requestMeasure(() => {
      const input = inputRef.current;
      const reveal = revealRef.current;
      const text = revealTextRef.current;
      const pill = reveal?.parentElement;
      if (!input || !reveal || !text || !pill) return;

      const style = getComputedStyle(input);
      const inputRect = input.getBoundingClientRect();
      const pillRect = pill.getBoundingClientRect();
      const scrollTop = input.scrollTop;
      requestMutation(() => {
        setExtraStyles(reveal, {
          top: `${inputRect.top - pillRect.top + input.clientTop}px`,
          left: `${inputRect.left - pillRect.left + input.clientLeft}px`,
          width: `${input.clientWidth}px`,
          height: `${input.clientHeight}px`,
          paddingTop: style.paddingTop,
          paddingRight: style.paddingRight,
          paddingBottom: style.paddingBottom,
          paddingLeft: style.paddingLeft,
          fontFamily: style.fontFamily,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight,
          letterSpacing: style.letterSpacing,
          visibility: 'visible',
        });
        setExtraStyles(text, { transform: scrollTop ? `translateY(${-scrollTop}px)` : '' });
      });
    });
  }, [inputRef, inputValue, transcriptReveal]);

  // The transcript reaches the draft before the count changes, so the caret can move to its end here
  useEffect(() => {
    if (!transcriptCount) return undefined;
    const element = inputRef.current;
    if (element) {
      element.focus();
      element.setSelectionRange(element.value.length, element.value.length);
    }
    setIsHighlighted(true);
    const timer = window.setTimeout(() => setIsHighlighted(false), DICTATION_HIGHLIGHT_MS);
    return () => window.clearTimeout(timer);
  }, [inputRef, transcriptCount]);

  const handleSendClick = useLastCallback(() => {
    // Send sends the recording itself as the question
    if (isRecording) {
      dictation!.finish(true);
      return;
    }
    onSend();
  });

  const handleStopRecording = useLastCallback(() => {
    if (isRecording) dictation!.finish();
  });

  const handleDictationCancel = useLastCallback(() => {
    dictation!.cancel();
    // A touch screen keeps its keyboard down: the user cancelled the recording rather than started typing
    if (!IS_TOUCH_ENV) inputRef.current?.focus();
  });

  const handleDictationEscape = useLastCallback(() => {
    if (isRecording) handleDictationCancel();
    else dictation!.cancelRecognition();
  });

  useEffect(() => (isDictating ? captureEscKeyListener(handleDictationEscape) : undefined), [isDictating]);

  // A keyboard press on the microphone starts a hands-free recording; a pointer goes through the press below
  const handleMicrophoneClick = useLastCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    if (e.detail === 0) startHandsFree();
  });

  // A recording can end under the finger, as at its limit: the hold ends with it, so letting go does nothing more
  useLayoutEffect(() => {
    if (!isRecording) {
      setDictationMode('none');
      setHoldZone('stop');
      dragRef.current = 0;
      endPress();
    }
  }, [endPress, isRecording]);

  // Holding the microphone records, and the circle follows the finger along the field, from the cross to Send:
  // letting go near the cross cancels, near Send sends, and anywhere else puts the text in the draft. A tap records
  // hands-free.
  const handleMicrophonePointerDown = useLastCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dictation || !isMicrophoneButtonOpen || e.button !== 0 || !e.isPrimary || pressRef.current) return;
    e.preventDefault();
    if (isDictationHeld) {
      onHeldDictation?.();
      return;
    }

    startPress(e);
  });

  const handleSupportClick = useLastCallback((e: React.MouseEvent<HTMLButtonElement>) => {
    renderedSupport!.onClick(e.currentTarget);
  });

  const handleMicrophoneContextMenu = useLastCallback((e: React.MouseEvent) => {
    e.preventDefault();
  });

  function renderDictation() {
    if (!dictation || !shouldRenderDictation) return undefined;
    const ending: VoiceRibbonEnding = isRecognizing ? (dictation.isSending ? 'send' : 'stop') : 'cancel';
    const hintEnd = isHolding && stripStopCenter ? `${Math.max(0, stripStopCenter - HINT_CLEARANCE)}px` : '100%';

    return (
      <div
        ref={stripRef}
        className={buildClassName(styles.dictationRow, styles.dictation, !isDictating && styles.dictationEnded)}
        style={`--agent-dictation-hint-end: ${hintEnd}`}
      >
        <AgentVoiceRibbon
          isRecording={isHandsFree}
          ending={ending}
          level={dictation.peakLevel}
          stopCenter={stripStopCenter}
        />
        {isHolding && (
          // A held microphone tells what letting go does where the finger is
          <span className={buildClassName(styles.dictationText, styles.dictationHint)}>
            {lang(holdZone === 'cancel'
              ? '$agent_dictation_release_to_cancel'
              : holdZone === 'send' ? '$agent_dictation_release_to_send' : '$agent_dictation_release_to_stop')}
          </span>
        )}
      </div>
    );
  }

  // The draft before the transcript stays as it is. Each of the transcript's characters comes in as it reaches the
  // draft, or the whole transcript fades in where motion is reduced.
  function renderTranscriptReveal({ start, isReduced }: AgentTranscriptReveal) {
    const transcript = inputValue.slice(start);

    return (
      <div ref={revealRef} className={styles.transcriptReveal} aria-hidden>
        <div ref={revealTextRef}>
          {inputValue.slice(0, start)}
          {isReduced ? (
            <span className={styles.transcriptFade}>{transcript}</span>
          ) : segmentGraphemes(transcript).map((character, index) => (
            <span key={index} className={styles.transcriptCharacter}>{character}</span>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div ref={wrapperRef} className={styles.wrapper}>
      {dictationNotice !== undefined && (
        <div className={styles.statusSlot}>
          {dictationNotice}
        </div>
      )}
      {dictationAnnouncement}
      {attachments?.renderStrip?.(isDictating)}
      <div
        ref={rowRef}
        className={buildClassName(styles.inputRow, isDimmed && styles.inputRowDimmed)}
        data-agent-composer
      >
        {attachments && (
          <button
            type="button"
            className={buildClassName(styles.sendButton, styles.supportButton, styles.attachButton)}
            aria-label={lang('$agent_support_attach')}
            title={lang('$agent_support_attach')}
            disabled={attachments.isAttachDisabled || isDictating}
            onClick={attachments.onAttach}
          >
            <AgentIcon name="attach" className={styles.attachIcon} />
          </button>
        )}
        {shouldRenderSearchCircleSlot && (
          <div
            ref={searchCircleSlotRef}
            className={buildClassName(styles.searchCircleSlot, !isSearchCircleOpen && styles.searchCircleSlotClosed)}
            aria-hidden
          />
        )}
        <div
          ref={pillRef}
          className={buildClassName(
            styles.pill,
            isHighlighted && styles.pillHighlighted,
            shouldRenderSearchCircleSlot && styles.pillLayered,
          )}
        >
          <AgentFieldGlow isActive={isGlowing} />
          <Input
            ref={inputRef}
            isMultiline
            value={inputValue}
            placeholder={placeholder ?? lang('Ask anything')}
            className={buildClassName(
              styles.input,
              isDictating && (isDictatingUnderDraft ? styles.inputOverDictation : styles.inputUnderDictation),
              isMicrophoneButtonOpen && styles.inputWithMicrophone,
              isFieldEndTaken && styles.inputWithSend,
              isMicrophoneButtonOpen && isFieldEndTaken && styles.inputWithMicrophoneAndSend,
              transcriptReveal && styles.inputRevealing,
            )}
            wrapperClassName={styles.inputInnerWrapper}
            onInput={handleInput}
            onKeyDown={onKeyDown}
            onFocus={onFocus}
          />
          {transcriptReveal && renderTranscriptReveal(transcriptReveal)}
          {renderDictation()}
          {dictation && isRecognizing && (
            // No cross stands at the start while the recording is recognized, so the status starts where the text does
            <span className={buildClassName(styles.dictationRow, styles.dictationRecognizing)} role="status">
              <span className={buildClassName(styles.dictationText, styles.dictationRecognizingText)}>
                {lang('$agent_dictation_recognizing')}
              </span>
            </span>
          )}
          {dictation && (
            <button
              ref={cancelButtonRef}
              type="button"
              className={buildClassName(
                styles.fieldButton,
                styles.pillCancelButton,
                isHolding && holdZone === 'cancel' && styles.pillCancelButtonHighlighted,
              )}
              aria-label={lang('Cancel')}
              aria-hidden={!isCancelButtonOpen}
              disabled={!isCancelButtonOpen}
              onClick={handleDictationCancel}
            >
              <AgentIcon name="cross" className={styles.cancelIcon} />
            </button>
          )}
          {dictation && (
            <button
              ref={microphoneButtonRef}
              type="button"
              // A finger that holds the microphone records rather than swipes the chat away
              className={buildClassName(
                styles.fieldButton,
                styles.pillMicrophoneButton,
                isFieldEndTaken && styles.pillMicrophoneButtonShifted,
                SWIPE_DISABLED_CLASS_NAME,
              )}
              aria-label={lang('$agent_dictation_start')}
              aria-hidden={!isMicrophoneButtonOpen}
              // The button that is still pressed stays enabled, since some browsers do not deliver the pointer events
              // of a disabled button and the press would never end
              disabled={!isMicrophoneButtonOpen && !pressRef.current}
              onPointerDown={handleMicrophonePointerDown}
              onContextMenu={handleMicrophoneContextMenu}
              onClick={handleMicrophoneClick}
            >
              <AgentIcon name="microphone" className={styles.microphoneIcon} />
            </button>
          )}
          <button
            ref={sendButtonRef}
            type="submit"
            className={buildClassName(
              styles.fieldButton,
              styles.pillSendButton,
              isSendAccented && styles.pillSendButtonActive,
            )}
            aria-label={lang('Send')}
            aria-hidden={!isSendButtonOpen}
            disabled={!canSend || !isSendButtonOpen}
            onClick={handleSendClick}
          >
            <AgentIcon name="send" className={styles.sendIcon} />
          </button>
          {onStop && (
            <button
              ref={stopButtonRef}
              type="button"
              className={buildClassName(styles.fieldButton, styles.pillSendButton, styles.pillSendButtonActive)}
              aria-label={lang('$agent_stop_answer')}
              title={lang('$agent_stop_answer')}
              aria-hidden={!isStopButtonOpen}
              disabled={!isStopButtonOpen}
              onClick={onStop}
            >
              <span className={styles.stopIcon} aria-hidden />
            </button>
          )}
        </div>
        {renderedSupport && (
          <button
            ref={supportButtonRef}
            type="button"
            className={buildClassName(styles.sendButton, styles.supportButton)}
            aria-label={lang('$agent_support_contact')}
            title={lang('$agent_support_contact')}
            aria-hidden={!isSupportButtonOpen}
            disabled={!isSupportButtonOpen || renderedSupport.isDisabled}
            onClick={handleSupportClick}
          >
            <AgentSupportIcon className={styles.supportIcon} />
          </button>
        )}
      </div>
      {shouldRenderCircle && circleAnchor && (
        <Portal>
          <AgentDictationCircle
            anchor={circleAnchor}
            mode={renderedCircleMode}
            isFailureOnly={circleFailure?.isFailureOnly}
            isClosing={!isCircleOpen}
            level={dictation!.level}
            getDrag={getCircleDrag}
            onStop={handleStopRecording}
          />
        </Portal>
      )}
    </div>
  );
}

export default memo(AgentInputBar);
