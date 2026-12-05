import './global/actions';
import './global/init';
import './util/handleError';
import './util/bigintPatch';

import React from './lib/teact/teact';
import TeactDOM from './lib/teact/teact-dom';
import { getActions, getGlobal } from './global';

import {
  DEBUG, IS_TELEGRAM_APP, SHOULD_RENDER_TEST_IDS, STRICTERDOM_ENABLED,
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
import { initTelegramApp } from './util/telegram';
import { IS_ELECTRON, IS_LEDGER_EXTENSION_TAB } from './util/windowEnvironment';

import App from './components/App';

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
