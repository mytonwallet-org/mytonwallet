import { getActions } from '../global';

import { openUrl } from './openUrl';
import { openWebSearch } from './sites';

jest.mock('../global', () => ({ ...jest.requireActual('../global'), getActions: jest.fn() }));
jest.mock('./openUrl', () => ({ openUrl: jest.fn(), getIsInAppBrowserUrl: jest.fn() }));

it('searches the web for a query that looks like a site, and keeps it out of the browser history', () => {
  const addSiteToBrowserHistory = jest.fn();
  jest.mocked(getActions).mockReturnValue({ addSiteToBrowserHistory } as unknown as ReturnType<typeof getActions>);

  openWebSearch('google.com');

  expect(openUrl).toHaveBeenCalledWith('https://www.google.com/search?q=google.com', expect.anything());
  expect(addSiteToBrowserHistory).not.toHaveBeenCalled();
});
