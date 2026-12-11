interface Rect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export const FALL_DURATION = 850;
export const FALL_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';
/** Uses the `scale` property, so it combines with the `transform` of the fall */
export const SWELL_KEYFRAMES: Keyframe[] = [
  { offset: 0, scale: '1', easing: 'ease-out' },
  { offset: 0.4, scale: '1.06', easing: 'ease-in-out' },
  { offset: 1, scale: '1' },
];

export default function buildFlightKeyframes(header: Rect, frame: Rect) {
  const dx = frame.left + frame.width / 2 - (header.left + header.width / 2);
  const dy = frame.top + frame.height / 2 - (header.top + header.height / 2);
  const keyframes: Keyframe[] = [
    { transform: 'translate(0, 0)', easing: FALL_EASING },
    { transform: `translate(${dx}px, ${dy}px)` },
  ];

  return { keyframes, transformOrigin: '50% 100%', fallDistance: dy };
}
