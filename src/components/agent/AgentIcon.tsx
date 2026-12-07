import React, { memo } from '../../lib/teact/teact';

export type AgentIconName = 'send' | 'microphone' | 'microphoneFilled' | 'cross' | 'attach' | 'file' | 'play';

// `Icons/20px/Microphone Icon`: its stand, then its capsule's outline
const MICROPHONE_STAND = 'M3.75 10.5V9.5C3.75 9.086 4.086 8.75 4.5 8.75C4.914 8.75 5.25 9.086 5.25 9.5V10.5C5.25 11.76 '
  + '5.751 12.968 6.642 13.858C7.532 14.749 8.74 15.25 10 15.25C11.26 15.25 12.468 14.749 13.358 13.858C14.249 '
  + '12.968 14.75 11.76 14.75 10.5V9.5C14.75 9.086 15.086 8.75 15.5 8.75C15.914 8.75 16.25 9.086 16.25 9.5V10.5C16.25 '
  + '12.158 15.591 13.747 14.419 14.919C13.425 15.913 12.131 16.536 10.75 16.703V17.5H12.5C12.914 17.5 13.25 17.836 '
  + '13.25 18.25C13.25 18.664 12.914 19 12.5 19H7.5C7.086 19 6.75 18.664 6.75 18.25C6.75 17.836 7.086 17.5 7.5 '
  + '17.5H9.25V16.703C7.869 16.536 6.575 15.913 5.581 14.919C4.409 13.747 3.75 12.158 3.75 10.5Z';
const MICROPHONE_CAPSULE = 'M13.75 10.25C13.75 12.321 12.071 14 10 14C7.929 14 6.25 12.321 6.25 10.25V5C6.25 2.929 '
  + '7.929 1.25 10 1.25C12.071 1.25 13.75 2.929 13.75 5V10.25Z';
const MICROPHONE_CAPSULE_HOLLOW = 'M12.25 5C12.25 3.757 11.243 2.75 10 2.75C8.757 2.75 7.75 3.757 7.75 5V10.25C7.75 '
  + `11.493 8.757 12.5 10 12.5C11.243 12.5 12.25 11.493 12.25 10.25V5Z${MICROPHONE_CAPSULE}`;

// The design's own glyphs for the icons the app's icon font draws differently, in their design boxes
const ICONS: Record<AgentIconName, { viewBox: string; paths: string[] }> = {
  // `Icons/24px/Arrow Down Icon`, turned to point up
  send: {
    viewBox: '0 0 22 22',
    paths: [
      'M11 19.525C11.658 19.525 12.192 18.992 12.192 18.333V6.544L15.657 10.009C16.123 10.475 16.877 10.475 '
      + '17.343 10.009C17.808 9.544 17.808 8.789 17.343 8.324L11.843 2.824C11.377 2.359 10.623 2.359 10.157 '
      + '2.824L4.657 8.324C4.192 8.789 4.192 9.544 4.657 10.009C5.123 10.475 5.877 10.475 6.343 10.009L9.808 '
      + '6.544V18.333C9.808 18.992 10.342 19.525 11 19.525Z',
    ],
  },
  microphone: {
    viewBox: '0 0 20 20',
    paths: [MICROPHONE_CAPSULE_HOLLOW, MICROPHONE_STAND],
  },
  // The same microphone with its capsule filled, for the recording circle
  microphoneFilled: {
    viewBox: '0 0 20 20',
    paths: [MICROPHONE_CAPSULE, MICROPHONE_STAND],
  },
  // Two strokes with nothing to fill, which the icon's class draws with `stroke`, as thick as it sets
  cross: {
    viewBox: '0 0 24 24',
    paths: ['M6.5 6.5l11 11M17.5 6.5l-11 11'],
  },
  // The paperclip, the file and the play triangle of the mobile apps' support attachments
  attach: {
    viewBox: '0 0 24 24',
    paths: [
      'M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 '
      + '1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 '
      + '3.04 2.46 5.5 5.5 5.5s5.5-2.46 5.5-5.5V6h-1.5z',
    ],
  },
  file: {
    viewBox: '0 0 24 24',
    paths: [
      'M14 2H6c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6zM16 18H8v-2h8v2zM16 '
      + '14H8v-2h8v2zM13 9V3.5L18.5 9H13z',
    ],
  },
  play: {
    viewBox: '0 0 24 24',
    paths: ['M8 5.14v13.72c0 .79.87 1.27 1.54.84l10.78-6.86c.62-.39.62-1.29 0-1.69L9.54 4.3C8.87 3.87 8 4.35 8 5.14z'],
  },
};

interface OwnProps {
  name: AgentIconName;
  className?: string;
}

/** One of the design's glyphs, painted with the current color */
function AgentIcon({ name, className }: OwnProps) {
  const { viewBox, paths } = ICONS[name];

  return (
    <svg className={className} viewBox={viewBox} fill="currentColor" aria-hidden>
      {paths.map((d) => <path key={d} d={d} />)}
    </svg>
  );
}

export default memo(AgentIcon);
