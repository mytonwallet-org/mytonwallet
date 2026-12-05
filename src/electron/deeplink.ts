import { app, ipcMain } from 'electron';
import path from 'path';

import { ElectronAction, ElectronEvent } from './types';

import { validateIpcSender } from './ipcSecurity';
import {
  focusMainWindow, IS_LINUX, IS_MAC_OS, IS_WINDOWS, mainWindow,
} from './utils';

const TON_PROTOCOL = 'ton';
const TONCONNECT_PROTOCOL = 'tc';
const TONCONNECT_PROTOCOL_SELF = 'mytonwallet-tc';
const SELF_PROTOCOL = 'mw';
const SELF_PROTOCOL_LEGACY = 'mtw';
const WALLETCONNECT_SCHEME = 'wc';
const WALLETCONNECT_DEEPLINK_SCHEME = 'mywallet-wc';
const WALLETCONNECT_DEEPLINK = 'mywallet-wc://';

let deeplinkUrl: string | undefined;

export function initDeeplink() {
  if (process.defaultApp) {
    if (process.argv.length >= 2) {
      app.setAsDefaultProtocolClient(TONCONNECT_PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
      app.setAsDefaultProtocolClient(TONCONNECT_PROTOCOL_SELF, process.execPath, [path.resolve(process.argv[1])]);
      app.setAsDefaultProtocolClient(SELF_PROTOCOL_LEGACY, process.execPath, [path.resolve(process.argv[1])]);
      app.setAsDefaultProtocolClient(SELF_PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
      app.setAsDefaultProtocolClient(WALLETCONNECT_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
      app.setAsDefaultProtocolClient(WALLETCONNECT_DEEPLINK_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
    }
  } else {
    app.setAsDefaultProtocolClient(TONCONNECT_PROTOCOL);
    app.setAsDefaultProtocolClient(TONCONNECT_PROTOCOL_SELF);
    app.setAsDefaultProtocolClient(SELF_PROTOCOL_LEGACY);
    app.setAsDefaultProtocolClient(SELF_PROTOCOL);
    app.setAsDefaultProtocolClient(WALLETCONNECT_SCHEME);
    app.setAsDefaultProtocolClient(WALLETCONNECT_DEEPLINK_SCHEME);
  }

  ipcMain.handle(ElectronAction.TOGGLE_DEEPLINK_HANDLER, (event, isEnabled: boolean) => {
    validateIpcSender(event);

    if (!isEnabled) {
      app.removeAsDefaultProtocolClient(TON_PROTOCOL);
      return;
    }

    if (process.defaultApp) {
      if (process.argv.length >= 2) {
        app.setAsDefaultProtocolClient(TON_PROTOCOL, process.execPath, [path.resolve(process.argv[1])]);
      }
    } else {
      app.setAsDefaultProtocolClient(TON_PROTOCOL);
    }
  });

  const gotTheLock = app.requestSingleInstanceLock();

  if (!gotTheLock) {
    app.quit();

    return;
  }

  app.on('will-finish-launching', () => {
    app.on('open-url', (event: Electron.Event, url: string) => {
      event.preventDefault();
      deeplinkUrl = url;
      processDeeplink();
      focusMainWindow();
    });
  });

  if (IS_WINDOWS || IS_LINUX) {
    deeplinkUrl = findDeeplink(process.argv);
  }

  app.on('second-instance', (_, argv: string[]) => {
    if (IS_MAC_OS) {
      deeplinkUrl = argv[0];
    } else {
      deeplinkUrl = findDeeplink(argv);
    }

    processDeeplink();
    focusMainWindow();
  });
}

export function processDeeplink() {
  if (!mainWindow || !deeplinkUrl) {
    return;
  }

  if (getIsDeeplink(deeplinkUrl)) {
    mainWindow.webContents.send(ElectronEvent.DEEPLINK, {
      url: normalizeSelfProtocol(deeplinkUrl),
    });
  }
  deeplinkUrl = undefined;
}

function findDeeplink(args: string[]) {
  return args.find((arg) => getIsDeeplink(arg));
}

export function getIsDeeplink(url: string) {
  return url.startsWith(`${TON_PROTOCOL}://`)
    || url.startsWith(`${TONCONNECT_PROTOCOL}://`)
    || url.startsWith(`${TONCONNECT_PROTOCOL_SELF}://`)
    || url.startsWith(`${SELF_PROTOCOL_LEGACY}://`)
    || url.startsWith(`${SELF_PROTOCOL}://`)
    || url.startsWith(`${WALLETCONNECT_SCHEME}:`)
    || url.startsWith(WALLETCONNECT_DEEPLINK);
}

// The web bundle recognizes only `mtw://`, and shells and bundles are versioned separately
function normalizeSelfProtocol(url: string) {
  return url.startsWith(`${SELF_PROTOCOL}://`)
    ? `${SELF_PROTOCOL_LEGACY}://${url.slice(`${SELF_PROTOCOL}://`.length)}`
    : url;
}
