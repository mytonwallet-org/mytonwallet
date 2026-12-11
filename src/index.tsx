import './global/actions';
import './global/init';
import './util/handleError';
import './util/bigintPatch';

import React from './lib/teact/teact';
import TeactDOM from './lib/teact/teact-dom';
import { getActions, getGlobal } from './global';

import {
  DEBUG, IS_EXPLORER, IS_TELEGRAM_APP, SHOULD_RENDER_TEST_IDS, STRICTERDOM_ENABLED, THEME_DEFAULT,
} from './config';
import { requestMutation } from './lib/fasterdom/fasterdom';
import { enableStrict } from './lib/fasterdom/stricterdom';
import { prepareTokenIdMigration } from './global/cache';
import { betterView } from './util/betterView';
import { addChunkLoadErrorListener } from './util/chunkLoading';
import { initE2eHooks } from './util/e2eHooks';
import { initElectron } from './util/electron';
import { initExtensionWindow } from './util/extensionWindow';
import { initFocusScrollController } from './util/focusScroll';
import { forceLoadFonts } from './util/fonts';
import { probeIndexedDb } from './util/indexedDbLoss';
import { logDebug, logSelfXssWarnings } from './util/logs';
import { checkStorageEngine, flushStorageEngineMark } from './util/storageEngineGuard';
import switchTheme from './util/switchTheme';
import { initTelegramApp } from './util/telegram';
import {
  IS_ELECTRON, IS_ELECTRON_ENGINE, IS_LEDGER_EXTENSION_TAB, setupDocumentEnvironment,
} from './util/windowEnvironment';

import App from './components/App';
import StorageGuardScreen from './components/StorageGuardScreen';

import './styles/index.scss';

if (process.env.IS_EXTENSION) {
  initExtensionWindow();
}

if (DEBUG) {
  // eslint-disable-next-line no-console
  console.log('>>> INIT');
}

if (STRICTERDOM_ENABLED) {
  enableStrict();
}

if (IS_ELECTRON) {
  void initElectron();
}

if (IS_TELEGRAM_APP) {
  void initTelegramApp();
}

if (SHOULD_RENDER_TEST_IDS) {
  initE2eHooks();
}

initFocusScrollController();

addChunkLoadErrorListener(() => {
  getActions().checkAppBuild();
});

void (async () => {
  // A public article needs neither a wallet nor the Agent runtime.
  if (IS_EXPLORER && window.location.pathname.startsWith('/news/')) {
    const { default: ExplorerNews } = await import('./components/ExplorerNews');
    requestMutation(() => {
      switchTheme(THEME_DEFAULT);
      setupDocumentEnvironment();
      document.documentElement.classList.add('is-rendered');
      TeactDOM.render(<ExplorerNews />, document.getElementById('root')!);
    });
    return;
  }

  const storageEngineCheck = IS_ELECTRON_ENGINE ? await checkStorageEngine() : 'passed';

  if (storageEngineCheck !== 'passed') {
    requestMutation(() => {
      switchTheme(THEME_DEFAULT);
      setupDocumentEnvironment();

      // Without `is-rendered` the fallback script takes the page for one that failed to start
      document.documentElement.classList.add('is-rendered');

      TeactDOM.render(<StorageGuardScreen reason={storageEngineCheck} />, document.getElementById('root')!);
    });

    return;
  }

  await flushStorageEngineMark();

  await probeIndexedDb(window.electron?.restoreStorage);

  await prepareTokenIdMigration();
  getActions().init();

  // Connecting to the API from remote tabs creates excessive polling in the API.
  // The remote tab doesn't need the API anyway.
  if (!IS_LEDGER_EXTENSION_TAB) {
    getActions().initApi();
  } else {
    logDebug('API was not initialized because it was connected from a detached tab');
  }

  if (DEBUG) {
    // eslint-disable-next-line no-console
    console.log('>>> START INITIAL RENDER');
  }

  requestMutation(() => {
    TeactDOM.render(
      <App />,
      document.getElementById('root')!,
    );

    forceLoadFonts();
    betterView();
  });

  if (DEBUG) {
    // eslint-disable-next-line no-console
    console.log('>>> FINISH INITIAL RENDER');
  }

  document.addEventListener('dblclick', () => {
    // eslint-disable-next-line no-console
    console.warn('GLOBAL STATE', getGlobal());
  });

  if (window.top === window) {
    logSelfXssWarnings();
  }
})();
