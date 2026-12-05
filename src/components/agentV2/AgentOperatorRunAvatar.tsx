import type { ElementRef } from '../../lib/teact/teact';
import React, { memo, useLayoutEffect, useRef } from '../../lib/teact/teact';

import type { AgentMessage } from '../../global/types';
import type { RunBounds } from '../agent/helpers/operatorRun';

import { requestForcedReflow } from '../../lib/fasterdom/fasterdom';
import buildClassName from '../../util/buildClassName';
import { animateShift } from '../../util/layoutChangeAnimation';
import getVisibleBounds from '../agent/helpers/getVisibleBounds';
import {
  getRunAvatarTop,
  getRunBounds,
  getRunElements,
  RUN_AVATAR_ATTRIBUTE,
  SUBPIXEL_TOLERANCE,
} from '../agent/helpers/operatorRun';
import { getAgentChatPersonGradientColors } from '../ui/helpers/getAvatarGradientColor';

import WalletAvatar from '../ui/WalletAvatar';

import styles from './AgentSupport.module.scss';

interface OwnProps {
  operator: NonNullable<AgentMessage['operator']>;
  /** The run's first message, which holds the avatar */
  messageRef: ElementRef<HTMLDivElement>;
  /** The run's first message has just come, and the avatar fades in with it */
  isAppearing?: boolean;
}

// As long as the message that moves the avatar takes to fade in
const MOVE_DURATION = 200;
// The rise of new messages under the field finds the column by its attribute, to keep the avatar above the field
const COLUMN_ATTRIBUTES = { [RUN_AVATAR_ATTRIBUTE]: true };

/**
 * An operator's avatar beside their run of messages, as Telegram's beside a member's in a group: level with the run's
 * last bubble, kept above the field while the run goes on below it, and never above the run's first bubble. Its column
 * spans the run from the first message, which holds it, so the avatar sticks within it as the list scrolls. A run that
 * goes on keeps its avatar, whose photo a new one would load again, and the avatar moves down to the new message.
 */
function AgentOperatorRunAvatar({ operator, messageRef, isAppearing = false }: OwnProps) {
  const columnRef = useRef<HTMLDivElement>();
  const isAppearingRef = useRef(isAppearing);

  useLayoutEffect(() => {
    const message = messageRef.current;
    const column = columnRef.current;
    const list = message?.parentElement;
    if (!message || !column || !list) return undefined;

    let scrollport: HTMLElement | undefined;
    let isUpdateScheduled = false;
    // An update scheduled before the cleanup does not observe the run again
    let isDisposed = false;
    // Messages that leave the run, as after a regenerate, stop being observed
    let observedElements = new Set<Element>();
    let hasRunGrown = false;
    let lastOffset: number | undefined;

    // How far down the avatar goes as the run gets longer: to the run's new end, but not under the field
    function getAvatarDrop(avatar: HTMLElement, columnBottom: number, run: RunBounds, listScrollport: HTMLElement) {
      const avatarRect = avatar.getBoundingClientRect();
      // An avatar kept above the field stays there as the run goes on under it
      if (run.bottom <= columnBottom || avatarRect.bottom < columnBottom - SUBPIXEL_TOLERANCE) return 0;

      // The avatar sticks to the list's padding edge, which keeps clear of the field
      const fieldTop = getVisibleBounds(listScrollport).bottom;
      return Math.max(0, getRunAvatarTop(run, fieldTop, avatarRect.height) - avatarRect.top);
    }

    function update() {
      isUpdateScheduled = false;
      const avatar = column!.firstElementChild;
      if (isDisposed || !message!.isConnected || !(avatar instanceof HTMLElement)) return undefined;

      const runElements = getRunElements(message!);
      const runElementSet = new Set<Element>(runElements);
      observedElements.forEach((element) => {
        if (!runElementSet.has(element)) resizeObserver.unobserve(element);
      });
      // Each `observe` notifies at once, so only the elements that joined the run are observed
      runElementSet.forEach((element) => {
        if (!observedElements.has(element)) resizeObserver.observe(element);
      });
      observedElements = runElementSet;
      const run = getRunBounds(runElements);
      const columnBottom = column!.getBoundingClientRect().bottom;
      // A list that brings new messages up from under the field moves the run's rows, and that move keeps the avatar
      // above the field. Then the avatar does not go down. The run's offset in the list shows such a move. Scrolling
      // and a rise still under way do not change the offset.
      const offset = message!.offsetTop;
      const hasMoved = lastOffset !== undefined && Math.abs(offset - lastOffset) > SUBPIXEL_TOLERANCE;
      lastOffset = offset;
      const shouldDrop = hasRunGrown && !hasMoved;
      if (shouldDrop) {
        // The list that scrolls the column, whose bottom the avatar keeps its distance from
        scrollport = scrollport?.isConnected ? scrollport : column!.closest<HTMLElement>('.custom-scroll') ?? undefined;
      }
      const drop = shouldDrop && scrollport ? getAvatarDrop(avatar, columnBottom, run, scrollport) : 0;
      hasRunGrown = false;

      return () => {
        column!.style.height = `${run.bottom - run.top}px`;
        if (drop > SUBPIXEL_TOLERANCE) animateShift(avatar, 0, -drop, MOVE_DURATION);
      };
    }

    function scheduleUpdate(canRunGrow: boolean) {
      hasRunGrown ||= canRunGrow;
      if (isUpdateScheduled) return;
      isUpdateScheduled = true;
      requestForcedReflow(update);
    }

    const resizeObserver = new ResizeObserver(() => scheduleUpdate(false));
    // A message that goes on with the run comes into the list after it
    const mutationObserver = new MutationObserver(() => scheduleUpdate(true));
    mutationObserver.observe(list, { childList: true });
    scheduleUpdate(false);

    return () => {
      isDisposed = true;
      resizeObserver.disconnect();
      mutationObserver.disconnect();
    };
  }, [messageRef]);

  return (
    <div ref={columnRef} className={styles.runAvatarColumn} {...COLUMN_ATTRIBUTES} aria-hidden>
      <WalletAvatar
        title={operator.name}
        imageUrl={operator.avatarUrl}
        gradientColors={getAgentChatPersonGradientColors(operator.name)}
        className={buildClassName(styles.runAvatar, isAppearingRef.current && styles.appearing)}
        shouldAwaitImage
      />
    </div>
  );
}

export default memo(AgentOperatorRunAvatar);
