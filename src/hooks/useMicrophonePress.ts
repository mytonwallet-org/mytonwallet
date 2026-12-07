import { useEffect, useRef } from '../lib/teact/teact';

import useLastCallback from './useLastCallback';

const HOLD_DELAY_MS = 220;

export interface MicrophonePress {
  startX: number;
  lastX: number;
  isHolding: boolean;
}

/** Tracks one pointer even when the recording controls replace the pressed microphone */
export default function useMicrophonePress({
  onTap, onHold, onRelease, onCancel, onMove,
}: {
  onTap: NoneToVoidFunction;
  onHold: () => boolean;
  onRelease: (press: MicrophonePress, x: number) => void;
  onCancel: NoneToVoidFunction;
  onMove?: (press: MicrophonePress, x: number) => void;
}) {
  const pressRef = useRef<MicrophonePress>();
  const cleanupRef = useRef<NoneToVoidFunction>();

  const endPress = useLastCallback(() => {
    cleanupRef.current?.();
    cleanupRef.current = undefined;
    pressRef.current = undefined;
  });
  useEffect(() => endPress, [endPress]);

  const startPress = useLastCallback((e: React.PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 || !e.isPrimary || pressRef.current) return;
    e.preventDefault();

    const { pointerId, clientX } = e;
    const press = { startX: clientX, lastX: clientX, isHolding: false };
    pressRef.current = press;
    const timer = window.setTimeout(() => {
      press.isHolding = onHold();
      if (press.isHolding) onMove?.(press, press.lastX);
    }, HOLD_DELAY_MS);

    function move(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      press.lastX = event.clientX;
      if (press.isHolding) onMove?.(press, event.clientX);
    }

    function release(event: PointerEvent) {
      if (event.pointerId !== pointerId) return;
      endPress();
      if (press.isHolding) onRelease(press, event.clientX);
      else onTap();
    }

    function cancel(event: PointerEvent | FocusEvent) {
      if ('pointerId' in event && event.pointerId !== pointerId) return;
      endPress();
      if (press.isHolding) onCancel();
    }

    if (onMove) window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', release);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', cancel);
    cleanupRef.current = () => {
      window.clearTimeout(timer);
      if (onMove) window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('blur', cancel);
    };
  });

  return { pressRef, startPress, endPress };
}
