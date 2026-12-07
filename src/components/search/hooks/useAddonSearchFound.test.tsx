import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { UiAddon, UiAddonSearchItem } from '../../../addons';

import { setUiAddons } from '../../../addons';
import useAddonSearchFound from './useAddonSearchFound';

jest.mock('../../../util/logs', () => ({ logDebugError: jest.fn() }));

const RENDER_DELAY_MS = 50;
const FIND_DELAY_MS = 250;

const mockFind = jest.fn<Promise<UiAddonSearchItem[] | undefined>, [string]>();

let found: UiAddonSearchItem[] | undefined;

function Harness({ query }: { query: string }) {
  found = useAddonSearchFound(query, true);
  return undefined;
}

describe('useAddonSearchFound', () => {
  let root: HTMLDivElement;

  beforeAll(() => {
    setUiAddons([{
      id: 'extra',
      search: { normalizeQuery: (query: string) => query.trim(), find: mockFind },
    } as unknown as UiAddon]);
  });

  beforeEach(() => {
    jest.useFakeTimers();
    root = document.createElement('div');
    document.body.appendChild(root);
    found = undefined;
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    root.remove();
    jest.useRealTimers();
  });

  it('shows the items the addon finds once typing rests', async () => {
    mockFind.mockResolvedValue([{ key: 'a', title: 'Fed', data: undefined }]);
    TeactDOM.render(<Harness query="fed" />, root);
    await jest.advanceTimersByTimeAsync(FIND_DELAY_MS + RENDER_DELAY_MS);

    expect(found?.map(({ key }) => key)).toEqual(['a']);
  });

  it('leaves no items when the addon fails to find, as when its search code fails to load', async () => {
    const onUnhandled = jest.fn();
    process.on('unhandledRejection', onUnhandled);
    mockFind.mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    TeactDOM.render(<Harness query="fed" />, root);
    await jest.advanceTimersByTimeAsync(FIND_DELAY_MS + RENDER_DELAY_MS);
    process.off('unhandledRejection', onUnhandled);

    expect(mockFind.mock.calls.at(-1)?.[0]).toBe('fed');
    expect(found).toBeUndefined();
    expect(onUnhandled).not.toHaveBeenCalled();
  });
});
