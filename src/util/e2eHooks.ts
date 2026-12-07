import { getActions } from '../global';

import { processDeeplink } from './deeplink';

declare global {
  interface Window {
    __E2E_OPEN_DEEPLINK__?: (url: string) => Promise<boolean>;
    __E2E_HANDLE_QR_CODE__?: (data: string) => void;
  }
}

// Lets Playwright start flows the browser cannot, such as opening a deeplink or a QR scan
export function initE2eHooks() {
  window.__E2E_OPEN_DEEPLINK__ = (url) => processDeeplink(url);
  window.__E2E_HANDLE_QR_CODE__ = (data) => getActions().handleQrCode({ data });
}
