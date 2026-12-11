// When an older Electron shell opens a profile a newer shell has used, its first IndexedDB call erases the wallets.
// A classic script in `<head>` runs before the bundle, so no module gets to make that call.
(function guardStorageEngine() {
  var ENGINE_STORAGE_KEY = 'mtw-idb-engine';
  // Chrome versions that started writing IndexedDB in a way an older engine deletes on open as corrupted
  var FORMAT_CHANGES = [150];
  // Engines up to this one were compared with each other. A newer one counts as a format of its own.
  var LAST_COMPARED_ENGINE = 156;

  function getStorageFormat(engine) {
    var format = Math.max(0, engine - LAST_COMPARED_ENGINE);
    for (var i = 0; i < FORMAT_CHANGES.length; i++) {
      if (engine >= FORMAT_CHANGES[i]) format++;
    }

    return format;
  }

  // A shell whose preload failed has no `window.electron`, yet its engine erases the wallets all the same
  if (!window.electron && !/\bElectron\//.test(navigator.userAgent)) return;

  // Tells the bundle that this script ran. Its request can fail even when the rest of the page loads.
  document.documentElement.setAttribute('data-storage-engine-checked', '');

  var match = /Chrome\/(\d+)/.exec(navigator.userAgent);
  var engine = match ? Number(match[1]) : 0;
  if (!engine) return;

  try {
    var mark = localStorage.getItem(ENGINE_STORAGE_KEY);
    // Anything but a version number is dropped: read as a number, `Infinity` would block every engine for good
    var newestEngine = /^\d{1,4}$/.test(mark) ? Number(mark) : 0;

    if (newestEngine && getStorageFormat(engine) < getStorageFormat(newestEngine)) {
      document.documentElement.setAttribute('data-storage-from-newer-engine', '');
      Object.defineProperty(window, 'indexedDB', {
        get: function () {
          throw new Error('IndexedDB was written by a newer app version');
        },
        configurable: true,
      });

      return;
    }

    // Written before IndexedDB is opened: once this engine opens it, an older one must find the mark.
    // No other shell writes in between: a shell opens a window only while it holds the profile's single-instance lock.
    if (engine > newestEngine) {
      localStorage.setItem(ENGINE_STORAGE_KEY, String(engine));
      // Tells the bundle to have the shell put the new mark on the disk before it opens IndexedDB
      document.documentElement.setAttribute('data-storage-engine-marked', '');
    }
  } catch (err) {
    // If the mark cannot be read or written, the app starts as it would without the guard.
    // Blocking here would lock users out of intact wallets on every engine.
  }
})();
