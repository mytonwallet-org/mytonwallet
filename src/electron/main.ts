import { app, dialog, nativeImage } from 'electron';
import contextMenu from 'electron-context-menu';
import path from 'path';

import { APP_NAME, IS_PRODUCTION } from '../config';
import { setupApplicationMenu } from './appMenu';
import { initDeeplink } from './deeplink';
import { describeArguments, findUnexpectedArguments } from './launchArguments';
import { setupSecrets } from './secrets';
import { IS_LINUX, IS_MAC_OS, MTW_GTK_VERSION } from './utils';
import { setupWalletConnectPayCollectHandlers } from './walletConnectPayCollect';
import { createWindow, setupCloseHandlers, setupElectronActionHandlers } from './window';

// Chromium switches that no fuse covers, checked on the parsed command line as well as in `argv`. Each lets
// whoever launches the app run their own code in the wallet page, through DevTools or a substitute bundle.
const FORBIDDEN_SWITCHES = [
  'remote-debugging-port',
  'remote-debugging-pipe',
  'remote-debugging-io-pipes',
  'ignore-certificate-errors',
  'ignore-certificate-errors-spki-list',
  'host-resolver-rules',
  'host-rules',
  'renderer-cmd-prefix',
  'utility-cmd-prefix',
  'gpu-launcher',
  'browser-subprocess-path',
];

// Runs before Chromium starts the DevTools server and before any window or request
if (app.isPackaged) {
  const unexpectedArguments = findUnexpectedArguments(process.argv.slice(1));
  const rejectedArguments = unexpectedArguments.length
    ? unexpectedArguments
    : FORBIDDEN_SWITCHES.filter((name) => app.commandLine.hasSwitch(name)).map((name) => `--${name}`);

  if (rejectedArguments.length) {
    dialog.showErrorBox(
      `${APP_NAME} cannot start`,
      `The app does not accept these launch arguments:\n\n${describeArguments(rejectedArguments)}`,
    );
    process.exit(1);
  }
}

// The HTTP cache lives in userData, where anyone running as the user can store a response that the wallet
// would then run as its own bundle. Hashed chunks are served `immutable`, so Chromium would not even ask the
// server about them.
if (app.isPackaged) {
  app.commandLine.appendSwitch('disable-http-cache');
}

// Must be set before app is ready
if (IS_LINUX) {
  app.commandLine.appendSwitch('gtk-version', MTW_GTK_VERSION);
  if (process.env.XDG_SESSION_TYPE === 'wayland' || process.env.WAYLAND_DISPLAY) {
    app.commandLine.appendSwitch('enable-features', 'UseOzonePlatform');
    app.commandLine.appendSwitch('ozone-platform', 'wayland');
  }
}

initDeeplink();

contextMenu({
  showLearnSpelling: false,
  showLookUpSelection: false,
  showSearchWithGoogle: false,
  showCopyImage: false,
  showSelectAll: true,
  showInspectElement: !IS_PRODUCTION,
  // Given the frame, macOS adds items of its own to the menu, and Writing Tools among them hands the
  // text of a field, the secret words included, to a system service
  shouldShowMenu: (event, params) => {
    // eslint-disable-next-line no-null/no-null
    params.frame = null;

    return true;
  },
});

app.on('ready', () => {
  if (IS_MAC_OS) {
    app.dock!.setIcon(nativeImage.createFromPath(path.resolve(__dirname, '../public/icon-electron-macos.png')));
  }

  setupApplicationMenu();
  createWindow();
  setupElectronActionHandlers();
  setupWalletConnectPayCollectHandlers();
  setupCloseHandlers();
  setupSecrets();
});
