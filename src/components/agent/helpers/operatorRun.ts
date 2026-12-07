// Marks the column of the avatar beside an operator's run, which the rise of new messages keeps above the field
export const RUN_AVATAR_ATTRIBUTE = 'data-agent-run-avatar';
// Marks an operator's message that the next message of their run follows
export const RUN_CONTINUED_ATTRIBUTE = 'data-agent-run-continued';
// A position that differs by less than half a pixel is the same place, rounded by layout
export const SUBPIXEL_TOLERANCE = 0.5;

/** Where a run stands, from its first message's top to its last message's bottom */
export interface RunBounds {
  top: number;
  bottom: number;
}

/** The run's messages, from `firstMessage` to its last, which stand next to each other in the list */
export function getRunElements(firstMessage: HTMLElement) {
  const elements = [firstMessage];
  for (let last = firstMessage; last.hasAttribute(RUN_CONTINUED_ATTRIBUTE);) {
    const next = last.nextElementSibling;
    if (!(next instanceof HTMLElement)) break;
    elements.push(next);
    last = next;
  }

  return elements;
}

export function getRunBounds(runElements: HTMLElement[]): RunBounds {
  return {
    top: runElements[0].getBoundingClientRect().top,
    bottom: runElements[runElements.length - 1].getBoundingClientRect().bottom,
  };
}

/**
 * Where the avatar of a run that stands at `run` rests as it sticks within the run's column: level with the run's end,
 * kept above `fieldTop`, the list's padding edge over the field, and never above the run's first message
 */
export function getRunAvatarTop(run: RunBounds, fieldTop: number, avatarHeight: number) {
  return Math.max(run.top, Math.min(run.bottom, fieldTop) - avatarHeight);
}
