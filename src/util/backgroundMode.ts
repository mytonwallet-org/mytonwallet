import { IS_TELEGRAM_APP } from '../config';
import { createSignal } from './signals';
import { getTelegramAppAsync } from './telegram';

const [getIsInBackgroundLocal, setIsInBackground] = createSignal(!document.hasFocus());
export const getIsInBackground = getIsInBackgroundLocal;

const [getIsPageHiddenLocal, setIsPageHidden] = createSignal(document.hidden);
/**
 * The page is out of sight: its browser tab is switched away, its window is minimized, or the Mini App is minimized
 * in Telegram. Unlike the background mode, a window that only lost focus stays visible.
 */
export const getIsPageHidden = getIsPageHiddenLocal;

// Telegram deactivates a Mini App that is minimized or moved to an inactive tab, not one that lost focus
let isMiniAppActive = true;

// Telegram Web in a browser tab that is switched away keeps the Mini App active, so the page visibility counts as well
listenToPageVisibility();

if (IS_TELEGRAM_APP) {
  void getTelegramAppAsync().then((telegramApp) => {
    // Without the Telegram script there is no WebApp to report the activity, so the window reports it instead
    if (!telegramApp) {
      listenToWindowFocus();
      return;
    }

    telegramApp.onEvent('activated', () => {
      handleFocus();
      setIsMiniAppActive(true);
    });
    telegramApp.onEvent('deactivated', () => {
      handleBlur();
      setIsMiniAppActive(false);
    });
    setIsInBackground(!telegramApp.isActive);
    setIsMiniAppActive(telegramApp.isActive);
  });
} else {
  listenToWindowFocus();
}

function listenToWindowFocus() {
  window.addEventListener('blur', handleBlur);
  window.addEventListener('focus', handleFocus);
}

function listenToPageVisibility() {
  document.addEventListener('visibilitychange', updateIsPageHidden);
}

function setIsMiniAppActive(isActive: boolean) {
  isMiniAppActive = isActive;
  updateIsPageHidden();
}

function updateIsPageHidden() {
  setIsPageHidden(document.hidden || !isMiniAppActive);
}

function handleBlur() {
  setIsInBackground(true);
}

function handleFocus() {
  setIsInBackground(false);
}
