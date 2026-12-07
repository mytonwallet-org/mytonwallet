import type { NavigationTab } from '../global/types';

import { IS_PERPS_SUPPORTED } from '../config';
import { getUiAddon } from '../addons';
import { clamp } from './math';

const BUILT_IN_TABS: NavigationTab[] = (
  ['wallet', 'market', 'news', 'futures', 'agent', 'explore', 'settings'] as const
).filter((tab) => tab !== 'futures' || IS_PERPS_SUPPORTED);

/** A tab added after an order was saved goes right after the first of these the order has, as on iOS */
const NEW_TAB_ANCHORS: Partial<Record<string, NavigationTab[]>> = {
  news: ['market'],
};

let availableTabs: NavigationTab[][][] | undefined;

/** The tabs shown by which of Futures and the addon the backend configuration turns on, built once for stable props */
function getAvailableTabs() {
  // Built on first use, as the addon is set after the modules importing this one load
  if (!availableTabs) {
    const addon = getUiAddon();
    let defaultOrder = BUILT_IN_TABS;
    if (addon) {
      NEW_TAB_ANCHORS[addon.id] = addon.tab.anchors;
      const anchor = addon.tab.anchors.find((place) => BUILT_IN_TABS.includes(place));
      const index = anchor ? BUILT_IN_TABS.indexOf(anchor) + 1 : BUILT_IN_TABS.length;
      defaultOrder = [...BUILT_IN_TABS.slice(0, index), addon.id, ...BUILT_IN_TABS.slice(index)];
    }
    availableTabs = [false, true].map((isFuturesEnabled) => [false, true].map((isAddonEnabled) => (
      defaultOrder.filter((tab) => (tab !== 'futures' || isFuturesEnabled) && (tab !== addon?.id || isAddonEnabled))
    )));
  }

  return availableTabs;
}

export function getDefaultNavigationTabOrder() {
  return getAvailableTabs()[1][1];
}

/**
 * Drops unknown, hidden and repeated tabs from a stored order and adds the missing ones: a newer tab at its place, the
 * others at the end in the default order
 */
export function resolveNavigationTabOrder(
  order: NavigationTab[] | undefined, isFuturesEnabled = false, isAddonEnabled = false,
): NavigationTab[] {
  const available = getAvailableTabs()[Number(isFuturesEnabled)][Number(isAddonEnabled)];
  if (!order) return available;

  const result = Array.from(new Set(order.filter((tab) => available.includes(tab))));
  available.forEach((tab) => {
    if (result.includes(tab)) return;

    const anchor = NEW_TAB_ANCHORS[tab]?.find((place) => result.includes(place));
    if (anchor) {
      result.splice(result.indexOf(anchor) + 1, 0, tab);
    } else {
      result.push(tab);
    }
  });

  return result;
}

export function moveNavigationTab(order: NavigationTab[], fromIndex: number, toIndex: number): NavigationTab[] {
  const result = order.slice();
  const [tab] = result.splice(fromIndex, 1);
  result.splice(toIndex, 0, tab);

  return result;
}

/**
 * A tab dragged along a bar. `offset` is how far the pointer took it from its place, and `step` is the distance from
 * one place to the next, both in pixels along the bar
 */
export interface NavigationTabDrag {
  fromIndex: number;
  toIndex: number;
  offset: number;
  step: number;
}

/** Takes the dragged tab `delta` pixels from its place, keeping it on the bar, and finds the place it would take */
export function dragNavigationTab(drag: NavigationTabDrag, delta: number, tabCount: number): NavigationTabDrag {
  const { fromIndex, step } = drag;
  const places = clamp(delta / step, -fromIndex, tabCount - 1 - fromIndex);

  return { ...drag, offset: places * step, toIndex: Math.round(fromIndex + places) };
}

/** How far a tab moves while another one is dragged: the dragged one follows the pointer, the ones it passes make room */
export function getNavigationTabShift(index: number, drag?: NavigationTabDrag) {
  if (!drag) return 0;

  const { fromIndex, toIndex, offset, step } = drag;
  if (index === fromIndex) return offset;
  if (fromIndex < toIndex && index > fromIndex && index <= toIndex) return -step;
  if (toIndex < fromIndex && index >= toIndex && index < fromIndex) return step;

  return 0;
}
