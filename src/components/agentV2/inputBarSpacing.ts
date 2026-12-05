import { requestForcedReflow, requestMeasure, requestMutation } from '../../lib/fasterdom/fasterdom';
import { isAnimatingScroll, restartScrollAnimation } from '../../util/animateScroll';
import { animateShift } from '../../util/layoutChangeAnimation';

/** Marks the space a pinned question keeps for its answer, laid out over the rows rather than after them */
export const AGENT_LIVE_TAIL_RESERVE_ATTRIBUTE = 'data-agent-live-tail-reserve';

const STICK_TO_BOTTOM_THRESHOLD = 16;
const GLIDE_DURATION = 200;

export function updateAgentV2InputBarSpacing(
  element: HTMLElement,
  height: number,
  shouldStickToBottom: boolean | (() => boolean),
  layoutElement = element,
  onUpdated?: NoneToVoidFunction,
  /** The rows in sight glide to where the field takes the list, rather than jump there, as when files leave the field */
  shouldGlide = false,
) {
  requestMeasure(() => {
    const wasStuckToBottom = resolveShouldStickToBottom(shouldStickToBottom);
    const scrollTopBefore = element.scrollTop;

    requestMutation(() => {
      const value = `${height}px`;
      element.style.setProperty('--agent-input-bar-height', value);
      layoutElement.style.setProperty('--agent-input-bar-height', value);
      onUpdated?.();
      requestForcedReflow(() => {
        if (
          !wasStuckToBottom
          || !resolveShouldStickToBottom(shouldStickToBottom)
        ) {
          return;
        }

        if (isAnimatingScroll(element)) {
          restartScrollAnimation();
          return;
        }

        scrollToLaidOutEnd(element);
        const shift = element.scrollTop - scrollTopBefore;
        const glidingRows = shouldGlide && shift ? getRowsInSight(element) : undefined;
        requestAnimationFrame(() => {
          requestMeasure(() => {
            if (
              !element.isConnected
              || !resolveShouldStickToBottom(shouldStickToBottom)
              || !getIsAgentV2ScrolledToBottom(element)
            ) {
              return;
            }

            scrollToLaidOutEnd(element);
          });
        });

        return glidingRows && (() => {
          glidingRows.forEach((row) => animateShift(row, 0, shift, GLIDE_DURATION));
        });
      });
    });
  });
}

/**
 * The scroll position at the end of the rows as laid out. It leaves out shifts of the rows, such as the rise of a message
 * that arrives, which moves them down past the list's end for a moment.
 */
export function getAgentV2LaidOutBottomScrollTop(container: HTMLElement) {
  const last = container.lastElementChild;
  if (!(last instanceof HTMLElement)) return container.scrollHeight - container.clientHeight;
  const end = last.offsetTop + last.offsetHeight + (parseFloat(getComputedStyle(last).marginBottom) || 0)
    + (parseFloat(getComputedStyle(container).paddingBottom) || 0);
  return end - container.clientHeight;
}

export function getIsAgentV2ScrolledToBottom(element: HTMLElement) {
  return element.scrollHeight - element.scrollTop - element.clientHeight <= STICK_TO_BOTTOM_THRESHOLD;
}

function getRowsInSight(element: HTMLElement) {
  const { top, bottom } = element.getBoundingClientRect();
  return Array.from(element.children).filter((row): row is HTMLElement => {
    const rect = row.getBoundingClientRect();
    return row instanceof HTMLElement && rect.bottom > top && rect.top < bottom;
  });
}

function resolveShouldStickToBottom(value: boolean | (() => boolean)) {
  return typeof value === 'function' ? value() : value;
}

// The end is where the rows are laid out, so a field that changes its height while a message rises in does not take the
// list into the space the rise takes for a moment, to drop back once it ends. The space a pinned question keeps for its
// answer counts, as the list reaches as far as it does and the question stays under the header.
function scrollToLaidOutEnd(element: HTMLElement) {
  const reserve = element.querySelector<HTMLElement>(`[${AGENT_LIVE_TAIL_RESERVE_ATTRIBUTE}]`);
  const reserveEnd = reserve?.offsetParent === element
    ? reserve.offsetTop + reserve.offsetHeight - element.clientHeight
    : -Infinity;
  scrollInstantly(element, Math.max(getAgentV2LaidOutBottomScrollTop(element), reserveEnd));
}

function scrollInstantly(element: HTMLElement, top: number) {
  // `.custom-scroll` is smooth by default, so assigning `scrollTop` would animate layout corrections
  element.scrollTo({ top, behavior: 'instant' });
}
