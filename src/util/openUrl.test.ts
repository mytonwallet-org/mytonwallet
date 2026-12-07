import { isSubproject, openUrl, reserveTab } from './openUrl';

jest.mock('./windowEnvironment', () => ({
  ...jest.requireActual('./windowEnvironment'),
  IS_ELECTRON: true,
}));

describe('openUrl in Electron', () => {
  const windowOpen = jest.spyOn(window, 'open').mockImplementation();

  beforeEach(() => {
    windowOpen.mockClear();
  });

  it.each([
    'https://example.com/',
    'http://example.com/',
    'mailto:support@example.com',
  ])('opens %s externally', async (url) => {
    await openUrl(url, { isExternal: true });

    expect(windowOpen).toHaveBeenCalledWith(url, '_blank', 'noopener');
  });

  it.each([
    'javascript:alert(1)',
    'file:///C:/Windows/System32/calc.exe',
    'ms-msdt:/id PCWDiagnostic',
    'myapp://back',
  ])('does not open %s', async (url) => {
    await openUrl(url, { isExternal: true });

    expect(windowOpen).not.toHaveBeenCalled();
  });
});

describe('reserveTab', () => {
  const windowOpen = jest.spyOn(window, 'open');
  let tab: { opener: unknown; location: { href: string }; closed: boolean; close: jest.Mock };

  beforeEach(() => {
    tab = { opener: window, location: { href: '' }, closed: false, close: jest.fn() };
    windowOpen.mockReset();
    windowOpen.mockReturnValue(tab as unknown as Window);
  });

  afterAll(() => {
    windowOpen.mockRestore();
  });

  it('opens the page in the reserved tab without an opener', () => {
    const reservedTab = reserveTab()!;

    void openUrl('https://example.com/', { isExternal: true, reservedTab });
    reservedTab.release();

    expect(windowOpen).toHaveBeenCalledTimes(1);
    expect(windowOpen).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();
    expect(tab.location.href).toBe('https://example.com/');
    expect(tab.close).not.toHaveBeenCalled();
  });

  it('opens the page in a new tab when the reserved one was closed', () => {
    const reservedTab = reserveTab()!;
    tab.closed = true;

    void openUrl('https://example.com/', { isExternal: true, reservedTab });

    expect(windowOpen).toHaveBeenLastCalledWith('https://example.com/', '_blank', 'noopener');
  });

  it('closes the reserved tab released without a page', () => {
    reserveTab()!.release();

    expect(tab.close).toHaveBeenCalledTimes(1);
  });
});

describe('isSubproject', () => {
  it('accepts a subproject host', () => {
    expect(isSubproject('https://multisend.mywallet.io/')).toBe(true);
    expect(isSubproject('https://example.com/')).toBe(false);
  });

  it('accepts a subproject served from localhost outside production', async () => {
    const { isSubproject: isSubprojectInDevelopment } = await importOpenUrlFor('development');

    expect(isSubprojectInDevelopment('http://localhost:4323/')).toBe(true);
  });

  // A subproject page receives the addresses of the current account in its URL
  it('rejects localhost in a production build', async () => {
    const { isSubproject: isSubprojectInProduction } = await importOpenUrlFor('production');

    expect(isSubprojectInProduction('http://localhost:4323/')).toBe(false);
    expect(isSubprojectInProduction('https://multisend.mywallet.io/')).toBe(true);
  });
});

async function importOpenUrlFor(appEnv: string) {
  const previousAppEnv = process.env.APP_ENV;
  process.env.APP_ENV = appEnv;

  let module: typeof import('./openUrl') | undefined;
  try {
    await jest.isolateModulesAsync(async () => {
      module = await import('./openUrl');
    });
  } finally {
    if (previousAppEnv === undefined) {
      delete process.env.APP_ENV;
    } else {
      process.env.APP_ENV = previousAppEnv;
    }
  }

  return module!;
}
