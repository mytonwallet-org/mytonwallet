import type { HomeToolbarLook } from '../../../../../hooks/useHomeToolbarLook';

import { getEdgeMotion } from './getSearchFieldMotion';

interface FieldState {
  look: HomeToolbarLook;
  isSearchOpen: boolean;
}

interface LandscapeToolbarWidths {
  contentWidth: number;
  maxRowWidth: number;
  closeButtonWidth: number;
  gap: number;
  circleInset: number;
  circleSize: number;
}

// The circle stands `circleInset` from the start of the toolbar. The circle and the open field stand as high above
// the row of the closed field, at the level of the Agent's field.
export default function getLandscapeSearchFieldMotion(
  prev: FieldState,
  next: FieldState,
  widths: LandscapeToolbarWidths,
  isRtl?: boolean,
) {
  const prevBox = getFieldBox(prev, widths);
  const nextBox = getFieldBox(next, widths);

  return {
    ...getEdgeMotion(prevBox.start - nextBox.start, nextBox.end - prevBox.end, isRtl),
    raiseShift: nextBox.raise - prevBox.raise,
  };
}

function getFieldBox({ look, isSearchOpen }: FieldState, {
  contentWidth, maxRowWidth, closeButtonWidth, gap, circleInset, circleSize,
}: LandscapeToolbarWidths) {
  if (look !== 'field') {
    return { start: circleInset, end: circleInset + circleSize, raise: circleInset };
  }

  const rowWidth = Math.min(contentWidth, maxRowWidth);
  const start = (contentWidth - rowWidth) / 2;

  return {
    start,
    end: start + rowWidth - (isSearchOpen ? closeButtonWidth + gap : 0),
    raise: isSearchOpen ? circleInset : 0,
  };
}
