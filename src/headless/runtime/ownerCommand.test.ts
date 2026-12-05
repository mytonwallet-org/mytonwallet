import { formatOwnerCommand } from './ownerCommand';

describe('formatOwnerCommand', () => {
  const { argv } = process;
  const WALLET = { home: '/Users/o/.mywallet', profile: 'default' };

  afterEach(() => {
    process.argv = argv;
  });

  function launchedAs(script: string) {
    process.argv = ['/usr/bin/node', script, 'mcp'];
  }

  it('should pin the package when an app started the server through npx', () => {
    launchedAs('/Users/a/.npm/_npx/1f2e3d/node_modules/.bin/mywallet');

    expect(formatOwnerCommand('backup', WALLET))
      .toMatch(/^MYWALLET_HOME=\/Users\/o\/\.mywallet npx -y @mywallet-io\/agents@\S+ backup --profile default$/);
  });

  it('should use the installed command, or the script it runs from', () => {
    launchedAs('/usr/local/bin/mywallet');
    expect(formatOwnerCommand('help')).toBe('mywallet help');

    launchedAs('/home/o/my wallet/dist-headless/mywallet.mjs');
    expect(formatOwnerCommand('help')).toBe('node \'/home/o/my wallet/dist-headless/mywallet.mjs\' help');
  });

  it('should always name the wallet\'s home and profile, quoted for the shell', () => {
    launchedAs('/usr/local/bin/mywallet');

    expect(formatOwnerCommand('operation approve --operation-id x', { home: '/srv/it\'s $(here)', profile: 'work' }))
      .toBe('MYWALLET_HOME=\'/srv/it\'\\\'\'s $(here)\' mywallet operation approve --operation-id x --profile work');
  });
});
