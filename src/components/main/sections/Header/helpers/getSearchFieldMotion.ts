interface ToolbarWidths {
  /** Zero when the toolbar has no capsules before the field */
  startGroupWidth: number;
  /** Zero when the toolbar has no capsules after the field */
  endGroupWidth: number;
  closeButtonWidth: number;
  gap: number;
}

/**
 * How the search field plays out the opening or closing of the search. The open field takes the places of the
 * capsules before and after it, and its close button stands after it instead.
 *
 * `startChange` and `endChange` tell how far each edge of the field moved outwards, as `animateCapsuleWidth` takes
 * them. `startShift` and `endShift` are the horizontal distances from which the content at each edge slides into
 * its new place.
 */
export default function getSearchFieldMotion(isOpening: boolean, {
  startGroupWidth, endGroupWidth, closeButtonWidth, gap,
}: ToolbarWidths, isRtl?: boolean) {
  const closedSpace = { start: getSideSpace(startGroupWidth, gap), end: getSideSpace(endGroupWidth, gap) };
  const openSpace = { start: 0, end: getSideSpace(closeButtonWidth, gap) };
  const [prevSpace, nextSpace] = isOpening ? [closedSpace, openSpace] : [openSpace, closedSpace];

  return getEdgeMotion(prevSpace.start - nextSpace.start, prevSpace.end - nextSpace.end, isRtl);
}

export function getEdgeMotion(startChange: number, endChange: number, isRtl?: boolean) {
  return {
    startChange,
    endChange,
    startShift: isRtl ? -startChange : startChange,
    endShift: isRtl ? endChange : -endChange,
  };
}

// The space that capsules take next to the field, together with the gap between them and the field
function getSideSpace(width: number, gap: number) {
  return width ? width + gap : 0;
}
