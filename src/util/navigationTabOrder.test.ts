import type { UiAddon } from '../addons';
import type { NavigationTab } from '../global/types';
import type { NavigationTabDrag } from './navigationTabOrder';

import {
  dragNavigationTab,
  getDefaultNavigationTabOrder,
  getNavigationTabShift,
  moveNavigationTab,
  resolveNavigationTabOrder,
} from './navigationTabOrder';

describe('resolveNavigationTabOrder', () => {
  it('keeps the stored order, drops unknown and repeated tabs and appends the missing ones', () => {
    const stored = ['agent', 'portfolio', 'wallet', 'agent'] as NavigationTab[];

    expect(resolveNavigationTabOrder(stored, true))
      .toEqual(['agent', 'wallet', 'market', 'news', 'futures', 'explore', 'settings']);
  });

  it('hides Futures even when a stored order puts it first', () => {
    expect(resolveNavigationTabOrder(['futures', 'wallet']))
      .toEqual(['wallet', 'market', 'news', 'agent', 'explore', 'settings']);
  });

  it('puts News right after Market in an order stored before it, and keeps it where the user moved it', () => {
    expect(resolveNavigationTabOrder(['agent', 'market', 'wallet', 'explore', 'settings']))
      .toEqual(['agent', 'market', 'news', 'wallet', 'explore', 'settings']);
    expect(resolveNavigationTabOrder(['news', 'agent', 'market', 'wallet', 'explore', 'settings']))
      .toEqual(['news', 'agent', 'market', 'wallet', 'explore', 'settings']);
  });

  it('falls back to the default order', () => {
    expect(resolveNavigationTabOrder(undefined, true, true))
      .toEqual(getDefaultNavigationTabOrder());
  });

  it('puts an addon tab after the first of its anchors, once the configuration turns it on', () => {
    const addonTab = 'extra' as NavigationTab;
    const mockAddons = (isPerpsSupported: boolean) => {
      jest.doMock('../config', () => ({ ...jest.requireActual('../config'), IS_PERPS_SUPPORTED: isPerpsSupported }));
      jest.doMock('../addons', () => {
        const addon = { id: addonTab, tab: { anchors: ['futures', 'news', 'market'] } };
        return { getUiAddon: () => addon };
      });
      return jest.requireActual<typeof import('./navigationTabOrder')>('./navigationTabOrder');
    };

    jest.isolateModules(() => {
      const withFutures = mockAddons(true);

      expect(withFutures.resolveNavigationTabOrder(
        ['settings', 'futures', 'market', 'wallet', 'explore', 'agent'], true, true,
      )).toEqual(['settings', 'futures', addonTab, 'market', 'news', 'wallet', 'explore', 'agent']);
      expect(withFutures.resolveNavigationTabOrder(
        ['settings', 'futures', 'market', 'wallet', 'explore', 'agent'], true,
      )).toEqual(['settings', 'futures', 'market', 'news', 'wallet', 'explore', 'agent']);
    });
    jest.isolateModules(() => {
      const withoutFutures = mockAddons(false);

      expect(withoutFutures.resolveNavigationTabOrder(
        ['settings', 'market', 'wallet', 'explore', 'agent'], false, true,
      )).toEqual(['settings', 'market', 'news', addonTab, 'wallet', 'explore', 'agent']);
    });
  });

  it('leaves out the tab of an addon its build leaves out, even once the configuration turns it on', () => {
    jest.dontMock('../addons');
    jest.dontMock('../config');
    jest.isolateModules(() => {
      const { setUiAddons } = jest.requireActual<typeof import('../addons')>('../addons');
      setUiAddons([{ id: 'extra', isBuilt: false, tab: { anchors: ['market'] } } as unknown as UiAddon]);
      const { resolveNavigationTabOrder: resolve, getDefaultNavigationTabOrder: getDefault } = jest
        .requireActual<typeof import('./navigationTabOrder')>('./navigationTabOrder');

      expect(getDefault()).not.toContain('extra');
      expect(resolve(['wallet', 'market', 'settings'], true, true)).not.toContain('extra');
    });
  });
});

describe('moveNavigationTab', () => {
  it('moves a tab in both directions without changing the source', () => {
    const order: NavigationTab[] = ['wallet', 'market', 'agent', 'explore', 'settings'];

    expect(moveNavigationTab(order, 0, 3)).toEqual(['market', 'agent', 'explore', 'wallet', 'settings']);
    expect(moveNavigationTab(order, 4, 1)).toEqual(['wallet', 'settings', 'market', 'agent', 'explore']);
    expect(order).toEqual(['wallet', 'market', 'agent', 'explore', 'settings']);
  });
});

describe('dragNavigationTab', () => {
  const lifted: NavigationTabDrag = { fromIndex: 1, toIndex: 1, offset: 0, step: 48 };

  it('takes the place whose middle the tab has passed', () => {
    expect(dragNavigationTab(lifted, 23, 5)).toEqual({ ...lifted, offset: 23, toIndex: 1 });
    expect(dragNavigationTab(lifted, 25, 5)).toEqual({ ...lifted, offset: 25, toIndex: 2 });
    expect(dragNavigationTab(lifted, -30, 5)).toEqual({ ...lifted, offset: -30, toIndex: 0 });
  });

  it('keeps the tab on the bar, so it reaches the first and the last place', () => {
    expect(dragNavigationTab(lifted, -500, 5)).toEqual({ ...lifted, offset: -48, toIndex: 0 });
    expect(dragNavigationTab(lifted, 500, 5)).toEqual({ ...lifted, offset: 144, toIndex: 4 });
  });

  it('follows a bar that runs right to left', () => {
    const rtl = { ...lifted, step: -80 };

    expect(dragNavigationTab(rtl, -170, 5)).toEqual({ ...rtl, offset: -170, toIndex: 3 });
    expect(dragNavigationTab(rtl, 500, 5)).toEqual({ ...rtl, offset: 80, toIndex: 0 });
  });
});

describe('getNavigationTabShift', () => {
  it('moves the dragged tab with the pointer and the passed tabs a place back', () => {
    const drag: NavigationTabDrag = { fromIndex: 1, toIndex: 3, offset: 100, step: 48 };

    expect([0, 1, 2, 3, 4].map((index) => getNavigationTabShift(index, drag))).toEqual([0, 100, -48, -48, 0]);
  });

  it('moves the passed tabs a place forward for a tab dragged back', () => {
    const drag: NavigationTabDrag = { fromIndex: 3, toIndex: 0, offset: -150, step: -80 };

    expect([0, 1, 2, 3, 4].map((index) => getNavigationTabShift(index, drag))).toEqual([-80, -80, -80, -150, 0]);
  });

  it('leaves the tabs in place without a drag', () => {
    expect(getNavigationTabShift(2)).toBe(0);
  });
});
