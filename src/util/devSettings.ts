/*
To activate dev setting, enter `devSettings.simulateLongUnstaking = true;` in the browser console,
either in the main frame or in the worker (different commands for different frames).
*/

type DevSettings = {
  simulateLongUnstaking?: boolean;
};

// `globalThis` is the window or the worker in a browser, and the global object in Node
const scope = globalThis as typeof globalThis & { devSettings?: DevSettings };

export function getDevSettings() {
  return scope.devSettings ?? {};
}

scope.devSettings = {};
