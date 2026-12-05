import { getIsDeeplink } from './deeplink';

// What people pass by hand to get a window on a broken GPU driver, a readable size and text input on Wayland
const DISABLE_GPU = /^--disable-gpu$/;
const SCALE_FACTOR = /^--force-device-scale-factor=(0\.[5-9]\d?|[1-3](\.\d{1,2})?|4(\.0{1,2})?)$/;
const WAYLAND_TEXT_INPUT = [/^--enable-wayland-ime$/, /^--wayland-text-input-version=[13]$/];

// The NSIS installer starts the app with `--updated` after an update. The AppImage desktop entry and
// its `AppRun` script pass `--no-sandbox`.
const ALLOWED_SWITCHES: Partial<Record<NodeJS.Platform, RegExp[]>> = {
  win32: [/^--updated$/, DISABLE_GPU, SCALE_FACTOR],
  linux: [/^--no-sandbox$/, DISABLE_GPU, SCALE_FACTOR, ...WAYLAND_TEXT_INPUT],
};

// macOS delivers a link with the `open-url` event, Windows and Linux as an argument
const PLATFORMS_WITH_LINK_ARGUMENT: NodeJS.Platform[] = ['win32', 'linux'];

const MAX_SHOWN_ARGUMENTS = 3;
const MAX_SHOWN_ARGUMENT_LENGTH = 80;

// An argument is matched whole, so every other spelling Chromium accepts for a switch (`-name`, `/name` on
// Windows, another value) falls outside the list along with every switch the list does not name.
export function findUnexpectedArguments(args: string[], platform: NodeJS.Platform = process.platform) {
  const allowedSwitches = ALLOWED_SWITCHES[platform] ?? [];
  let canTakeLink = PLATFORMS_WITH_LINK_ARGUMENT.includes(platform);

  return args.filter((arg) => {
    if (allowedSwitches.some((pattern) => pattern.test(arg))) {
      return false;
    }

    if (canTakeLink && getIsDeeplink(arg)) {
      canTakeLink = false;
      return false;
    }

    return true;
  });
}

export function describeArguments(args: string[]) {
  const shown = args.slice(0, MAX_SHOWN_ARGUMENTS).map((arg) => (
    arg.length > MAX_SHOWN_ARGUMENT_LENGTH ? `${arg.slice(0, MAX_SHOWN_ARGUMENT_LENGTH)}…` : arg
  ));

  return args.length > MAX_SHOWN_ARGUMENTS ? [...shown, '…'].join('\n') : shown.join('\n');
}
