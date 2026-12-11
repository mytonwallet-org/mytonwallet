import { app, BrowserWindow, ipcMain, systemPreferences } from 'electron';
import windowStateKeeper from 'electron-window-state';
import path from 'path';

import type { AppLayout } from '../global/types';
import { ElectronAction } from './types';

import {
  BASE_URL, DEFAULT_LANDSCAPE_WINDOW_SIZE, DEFAULT_PORTRAIT_WINDOW_SIZE, IS_PRODUCTION, IS_STAGING,
} from '../config';
import { withTimeout } from '../util/schedulers';
import { AUTO_UPDATE_SETTING_KEY, getIsAutoUpdateEnabled, setupAutoUpdates } from './autoUpdates';
import { processDeeplink } from './deeplink';
import { validateIpcSender } from './ipcSecurity';
import { handlePermissionRequest, handleWindowOpen, preventDisallowedRedirect } from './navigationGuards';
import { collectDiskStorageSnapshot } from './storageDiagnostics';
import { captureStorage, flushStorageToDisk, restoreStorage } from './storageUtils';
import tray from './tray';
import { shouldStartUpdater } from './updateChannel';
import {
  checkIsWebContentsUrlAllowed,
  forceQuit,
  IS_FIRST_RUN,
  IS_LINUX,
  IS_MAC_OS,
  IS_PREVIEW,
  IS_WINDOWS,
  mainWindow,
  setMainWindow,
  store,
  WINDOW_STATE_FILE,
} from './utils';

const ALLOWED_DEVICE_ORIGINS = ['http://localhost:4321', 'file://', BASE_URL];
const BASE_URL_ORIGIN = new URL(BASE_URL).origin;
const FOREIGN_CODE_CLEANUP_TIMEOUT = 2000;

let windowUrlLoadId = 0;

// Picks the origin, so it is saved only once the page there has taken the wallets
let pendingAutoUpdateSetting: boolean | undefined;

function maybeSetupAutoUpdates() {
  if (shouldStartUpdater({
    isProduction: IS_PRODUCTION, isStaging: IS_STAGING, isPreview: IS_PREVIEW, isMacOs: IS_MAC_OS,
  })) {
    setupAutoUpdates(); // idempotent (isUpdateCheckStarted)
  }
}

export function createWindow() {
  const windowState = windowStateKeeper({
    file: WINDOW_STATE_FILE,
    defaultWidth: 980,
    defaultHeight: 788,
  });

  const window = new BrowserWindow({
    show: false,
    x: windowState.x,
    y: windowState.y,

    minWidth: 360,
    minHeight: 690,
    width: windowState.width,
    height: windowState.height,

    titleBarStyle: 'hidden',
    title: 'My Wallet',
    frame: false,

    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      devTools: !IS_PRODUCTION,
      backgroundThrottling: false,
    },

    ...(IS_LINUX && {
      icon: path.join(__dirname, '../public/icon-256x256.png'),
    }),

    ...(IS_MAC_OS && {
      trafficLightPosition: { x: 19, y: 17 },
    }),
  });

  setMainWindow(window);

  mainWindow.on('page-title-updated', (event: Electron.Event) => {
    event.preventDefault();
  });

  windowState.manage(mainWindow);

  mainWindow.webContents.setWindowOpenHandler(handleWindowOpen);

  mainWindow.webContents.session.setPermissionRequestHandler(handlePermissionRequest);

  mainWindow.webContents.session.setDevicePermissionHandler(({ deviceType, origin }) => {
    return deviceType === 'hid' && ALLOWED_DEVICE_ORIGINS.includes(origin);
  });

  window.webContents.on('will-navigate', (event, newUrl) => {
    if (!checkIsWebContentsUrlAllowed(newUrl)) {
      event.preventDefault();
    }
  });

  window.webContents.on('will-redirect', preventDisallowedRedirect);

  if (!IS_MAC_OS) {
    setupWindowsTitleBar();
  }

  if ((IS_WINDOWS || IS_LINUX) && tray.isEnabled) {
    tray.create();
  }

  mainWindow.webContents.once('dom-ready', async () => {
    processDeeplink();

    maybeSetupAutoUpdates();

    if (!IS_FIRST_RUN && getIsAutoUpdateEnabled() === undefined && await captureStorage()) {
      switchAutoUpdateSetting(true);
    }

    mainWindow.show();
  });

  loadWindowUrl();
}

function switchAutoUpdateSetting(isAutoUpdateEnabled: boolean) {
  pendingAutoUpdateSetting = isAutoUpdateEnabled;
  loadWindowUrl(isAutoUpdateEnabled);
}

function loadWindowUrl(isAutoUpdateEnabled = getIsAutoUpdateEnabled()): void {
  windowUrlLoadId++;

  if (!app.isPackaged) {
    void mainWindow.loadURL('http://localhost:4321');
    mainWindow.webContents.openDevTools();
  } else if (isAutoUpdateEnabled) {
    void loadBaseUrl(mainWindow);
  } else if (isAutoUpdateEnabled === undefined && IS_FIRST_RUN) {
    store.set(AUTO_UPDATE_SETTING_KEY, true);
    void loadBaseUrl(mainWindow);
  } else {
    void mainWindow.loadURL(`file://${__dirname}/index.html`);
  }
}

async function loadBaseUrl(window: BrowserWindow) {
  const loadId = windowUrlLoadId;

  await clearForeignCode(window.webContents.session);

  // The auto-update toggle can pick another page while the cleanup runs, and the latest choice must win
  if (loadId === windowUrlLoadId && !window.isDestroyed()) {
    void window.loadURL(BASE_URL);
  }
}

// Anyone who can write to userData can plant a service worker or a compiled code cache entry that would run in
// the wallet origin. The app registers no service worker of its own. `storages` must stay limited to service
// workers: without it the call also wipes IndexedDB and localStorage, which hold the encrypted keys.
// A cleanup that fails or hangs still lets the window open, so a broken profile cannot lock the user out.
function clearForeignCode(session: Electron.Session) {
  return withTimeout<unknown>(
    Promise.all([
      session.clearStorageData({ origin: BASE_URL_ORIGIN, storages: ['serviceworkers'] }),
      session.clearCodeCaches({}),
    ]),
    FOREIGN_CODE_CLEANUP_TIMEOUT,
    undefined,
  );
}

export function setupElectronActionHandlers() {
  ipcMain.handle(ElectronAction.REQUEST_MICROPHONE_ACCESS, async (event) => {
    validateIpcSender(event);

    if (IS_MAC_OS) {
      const status = systemPreferences.getMediaAccessStatus('microphone');
      if (status === 'not-determined') {
        return systemPreferences.askForMediaAccess('microphone');
      }

      return status === 'granted';
    }

    if (IS_WINDOWS) {
      return systemPreferences.getMediaAccessStatus('microphone') === 'granted';
    }

    return true;
  });

  ipcMain.handle(ElectronAction.HANDLE_DOUBLE_CLICK, (event) => {
    validateIpcSender(event);

    const doubleClickAction = systemPreferences.getUserDefault('AppleActionOnDoubleClick', 'string');

    if (doubleClickAction === 'Minimize') {
      mainWindow.minimize();
    } else if (doubleClickAction === 'Maximize') {
      if (!mainWindow.isMaximized()) {
        mainWindow.maximize();
      } else {
        mainWindow.unmaximize();
      }
    }
  });

  ipcMain.handle(ElectronAction.SET_IS_TRAY_ICON_ENABLED, (event, isTrayIconEnabled: boolean) => {
    validateIpcSender(event);

    if (isTrayIconEnabled) {
      tray.enable();
    } else {
      tray.disable();
    }
  });

  ipcMain.handle(ElectronAction.GET_IS_TRAY_ICON_ENABLED, (event) => {
    validateIpcSender(event);

    return tray.isEnabled;
  });

  ipcMain.handle(ElectronAction.SET_IS_AUTO_UPDATE_ENABLED, async (event, isAutoUpdateEnabled: boolean) => {
    validateIpcSender(event);

    if (IS_PREVIEW) {
      return false;
    }

    if (!await captureStorage()) {
      return false;
    }

    switchAutoUpdateSetting(isAutoUpdateEnabled);

    return true;
  });

  ipcMain.handle(ElectronAction.GET_IS_AUTO_UPDATE_ENABLED, (event) => {
    validateIpcSender(event);

    return store.get(AUTO_UPDATE_SETTING_KEY, true);
  });

  ipcMain.handle(ElectronAction.CHANGE_APP_LAYOUT, (event, layout: AppLayout) => {
    validateIpcSender(event);

    mainWindow.setBounds(layout === 'portrait' ? DEFAULT_PORTRAIT_WINDOW_SIZE : DEFAULT_LANDSCAPE_WINDOW_SIZE);
  });

  ipcMain.handle(ElectronAction.RESTORE_STORAGE, async (event) => {
    validateIpcSender(event);

    if (await restoreStorage() && pendingAutoUpdateSetting !== undefined) {
      store.set(AUTO_UPDATE_SETTING_KEY, pendingAutoUpdateSetting);
      pendingAutoUpdateSetting = undefined;
    }
  });

  // The page asks for it right after marking which engine opens its storage, and waits before it opens IndexedDB
  ipcMain.handle(ElectronAction.FLUSH_STORAGE, async (event) => {
    validateIpcSender(event);

    await flushStorageToDisk(event.sender);
  });

  ipcMain.handle(ElectronAction.GET_DISK_STORAGE_SNAPSHOT, (event) => {
    validateIpcSender(event);

    return collectDiskStorageSnapshot(app.getPath('userData'));
  });
}

export function setupCloseHandlers() {
  mainWindow.on('close', (event: Electron.Event) => {
    if (forceQuit.isEnabled) {
      app.exit(0);
      return;
    }

    if (mainWindow.isFullScreen()) {
      event.preventDefault();
      mainWindow.once('leave-full-screen', () => {
        mainWindow.close();
      });
      mainWindow.setFullScreen(false);
    } else if (IS_MAC_OS || (IS_WINDOWS && tray.isEnabled)) {
      event.preventDefault();
      mainWindow.hide();
    }
  });

  app.on('window-all-closed', () => {
    if (!IS_MAC_OS) {
      app.quit();
    }
  });

  app.on('before-quit', (event: Electron.Event) => {
    if (IS_MAC_OS && !forceQuit.isEnabled) {
      event.preventDefault();
      forceQuit.enable();
      app.quit();
    }
  });

  app.on('activate', () => {
    const hasActiveWindow = BrowserWindow.getAllWindows().length > 0;

    if (!hasActiveWindow) {
      createWindow();
    }

    if (IS_MAC_OS && hasActiveWindow) {
      forceQuit.disable();
      mainWindow.show();
    }
  });
}

function setupWindowsTitleBar() {
  mainWindow.removeMenu();

  ipcMain.handle(ElectronAction.CLOSE, (event) => {
    validateIpcSender(event);

    return mainWindow.close();
  });
  ipcMain.handle(ElectronAction.MINIMIZE, (event) => {
    validateIpcSender(event);

    return mainWindow.minimize();
  });
  ipcMain.handle(ElectronAction.MAXIMIZE, (event) => {
    validateIpcSender(event);

    return mainWindow.maximize();
  });
  ipcMain.handle(ElectronAction.UNMAXIMIZE, (event) => {
    validateIpcSender(event);

    return mainWindow.unmaximize();
  });
  ipcMain.handle(ElectronAction.GET_IS_MAXIMIZED, (event) => {
    validateIpcSender(event);

    return mainWindow.isMaximized();
  });
}
