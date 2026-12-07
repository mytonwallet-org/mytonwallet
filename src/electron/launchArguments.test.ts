jest.mock('electron', () => ({
  app: {
    isPackaged: true,
    getPath: jest.fn(() => '/test/userData'),
  },
  ipcMain: { handle: jest.fn() },
}));

jest.mock('electron-conf/main', () => ({
  Conf: jest.fn(),
}));

import { describeArguments, findUnexpectedArguments } from './launchArguments';

const LINK = 'mtw://transfer/UQDUkQbpTVIgt7v66-JTFR-3-eXRFz_4V66F-Ufn6vOg0GOp';

describe('findUnexpectedArguments', () => {
  it.each<[NodeJS.Platform, string[]]>([
    ['darwin', []],
    ['win32', []],
    ['win32', ['--updated']],
    ['win32', [LINK]],
    ['win32', ['tc://?v=2&id=abc']],
    ['win32', ['wc:abc@2?relay-protocol=irn']],
    ['win32', ['--updated', LINK]],
    ['linux', []],
    ['linux', ['--no-sandbox']],
    ['linux', ['--no-sandbox', LINK]],
    ['linux', ['ton://transfer/UQDUkQbpTVIgt7v66-JTFR-3-eXRFz_4V66F-Ufn6vOg0GOp']],
    ['win32', ['--disable-gpu']],
    ['win32', ['--force-device-scale-factor=1.25', LINK]],
    ['linux', ['--no-sandbox', '--disable-gpu', '--force-device-scale-factor=2']],
    ['linux', ['--force-device-scale-factor=0.8']],
    ['linux', ['--force-device-scale-factor=4']],
    ['win32', ['--force-device-scale-factor=0.5']],
    ['linux', ['--wayland-text-input-version=1']],
    ['linux', ['--enable-wayland-ime', '--wayland-text-input-version=3', LINK]],
  ])('accepts what %s starts the app with: %j', (platform, args) => {
    expect(findUnexpectedArguments(args, platform)).toEqual([]);
  });

  it.each<[NodeJS.Platform, string[], string[]]>([
    ['darwin', ['--remote-debugging-port=9222'], ['--remote-debugging-port=9222']],
    ['darwin', [LINK], [LINK]],
    ['darwin', ['--updated'], ['--updated']],
    ['darwin', ['--no-sandbox'], ['--no-sandbox']],
    ['darwin', ['-psn_0_12345'], ['-psn_0_12345']],
    ['win32', ['--no-sandbox'], ['--no-sandbox']],
    ['win32', ['/remote-debugging-port=9222'], ['/remote-debugging-port=9222']],
    ['win32', ['-remote-debugging-port=9222'], ['-remote-debugging-port=9222']],
    ['win32', ['--updated=1'], ['--updated=1']],
    ['win32', ['--UPDATED'], ['--UPDATED']],
    ['win32', [LINK, '--gpu-launcher=calc.exe'], ['--gpu-launcher=calc.exe']],
    ['win32', [LINK, 'tc://second'], ['tc://second']],
    ['win32', ['C:\\Users\\user\\file.txt'], ['C:\\Users\\user\\file.txt']],
    ['win32', ['--', LINK], ['--']],
    ['win32', [''], ['']],
    ['linux', ['--updated'], ['--updated']],
    ['linux', ['--no-sandbox', '--load-extension=/tmp/x'], ['--load-extension=/tmp/x']],
    ['linux', ['--inspect=9229'], ['--inspect=9229']],
    ['linux', ['https://example.com/'], ['https://example.com/']],
    ['darwin', ['--disable-gpu'], ['--disable-gpu']],
    ['darwin', ['--force-device-scale-factor=2'], ['--force-device-scale-factor=2']],
    ['win32', ['--enable-wayland-ime'], ['--enable-wayland-ime']],
    ['win32', ['--disable-gpu=1'], ['--disable-gpu=1']],
    ['win32', ['/disable-gpu'], ['/disable-gpu']],
    ['linux', ['--disable-gpu-sandbox'], ['--disable-gpu-sandbox']],
    ['linux', ['--force-device-scale-factor'], ['--force-device-scale-factor']],
    ['linux', ['--force-device-scale-factor=10'], ['--force-device-scale-factor=10']],
    ['linux', ['--force-device-scale-factor=2 --inspect'], ['--force-device-scale-factor=2 --inspect']],
    ['linux', ['--force-device-scale-factor=2\n--inspect'], ['--force-device-scale-factor=2\n--inspect']],
    ['linux', ['--wayland-text-input-version=2'], ['--wayland-text-input-version=2']],
    ['linux', ['--ozone-platform=x11'], ['--ozone-platform=x11']],
    ['linux', ['--gtk-version=4'], ['--gtk-version=4']],
    ['win32', ['--proxy-server=x--updated'], ['--proxy-server=x--updated']],
    ['win32', ['--updated-and-more'], ['--updated-and-more']],
    ['linux', ['--load-extension=/tmp/x--no-sandbox'], ['--load-extension=/tmp/x--no-sandbox']],
    ['linux', ['--no-sandbox-and-more'], ['--no-sandbox-and-more']],
    ['linux', ['--js-flags=--disable-gpu'], ['--js-flags=--disable-gpu']],
    ['linux', ['x--force-device-scale-factor=2'], ['x--force-device-scale-factor=2']],
    ['linux', ['--force-device-scale-factor=4.5'], ['--force-device-scale-factor=4.5']],
    ['linux', ['--force-device-scale-factor=0.4'], ['--force-device-scale-factor=0.4']],
    ['linux', ['x--enable-wayland-ime'], ['x--enable-wayland-ime']],
    ['linux', ['--enable-wayland-ime=1'], ['--enable-wayland-ime=1']],
    ['linux', ['x--wayland-text-input-version=3'], ['x--wayland-text-input-version=3']],
    ['linux', ['--wayland-text-input-version=31'], ['--wayland-text-input-version=31']],
  ])('rejects on %s what is outside the list: %j', (platform, args, unexpected) => {
    expect(findUnexpectedArguments(args, platform)).toEqual(unexpected);
  });
});

describe('describeArguments', () => {
  it('shows a few arguments and cuts a long one', () => {
    expect(describeArguments(['--a', `--b=${'x'.repeat(200)}`, '--c', '--d'])).toBe(
      `--a\n--b=${'x'.repeat(76)}…\n--c\n…`,
    );
  });
});
