import { randomUUID } from 'node:crypto';
import { chmod, mkdir, open, readFile, rename, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { hostname } from 'node:os';

const LOCK_DIR_SUFFIX = '.lock';
const LOCK_OWNER_FILE_NAME = 'owner.json';
const TAKEOVER_MARKER_SUFFIX = '.takeover';
/** A holder refreshes its lock this often, so a lock that stopped being refreshed belongs to a stopped process */
const LOCK_HEARTBEAT_MS = 5_000;
const LOCK_STALE_MS = 30_000;
/** How long a lock may lack its owner file: the owner writes it right after creating the lock */
const LOCK_OWNERLESS_GRACE_MS = 2_000;
const TAKEOVER_MARKER_STALE_MS = 5_000;
const LOCK_RETRY_DELAY_MS = 50;
// Waiters outlast the stale threshold, so a lock whose owner stopped is taken over before they give up
const LOCK_WAIT_MS = LOCK_STALE_MS + 10_000;
// The files can hold wallet data, so only the owner may read them
const PRIVATE_DIR_MODE = 0o700;
const PRIVATE_FILE_MODE = 0o600;

interface LockedJsonFileStoreOptions {
  filePath: string;
  ownsDirectory?: boolean;
  replaceValue?(this: any, key: string, value: unknown): unknown;
  reviveValue?(key: string, value: unknown): unknown;
}

export interface LockedJsonFileStore<T extends Record<string, any>> {
  read(): Promise<T>;
  mutate<TResult>(callback: (data: T) => TResult | Promise<TResult>): Promise<TResult>;
}

interface LockOwner {
  /** Unique per acquisition: a lock is only ever removed by the holder of this token or by a takeover naming it */
  token: string;
  pid: number;
  hostname: string;
}

interface HeldLock {
  /** Throws when the lock was taken over, which happens only if this process stopped for longer than the stale time */
  assertHeld(): Promise<void>;
  release(): Promise<void>;
}

/**
 * A JSON file that several processes read and update. `mutate` runs the callback under an exclusive lock: a
 * directory next to the file, created atomically, holding the owner's token. The holder refreshes the lock while it
 * works, a lock whose owner died or stopped refreshing is taken over, and a holder that lost its lock fails instead of
 * writing.
 */
export function createLockedJsonFileStore<T extends Record<string, any>>(
  options: LockedJsonFileStoreOptions,
): LockedJsonFileStore<T> {
  let operationPromise = Promise.resolve();
  let restrictPromise: Promise<void> | undefined;

  return {
    async read() {
      await restrictExistingPermissions();
      return readJsonFile<T>(options.filePath, options.reviveValue);
    },
    mutate<TResult>(callback: (data: T) => TResult | Promise<TResult>) {
      return enqueueOperation(async () => {
        await restrictExistingPermissions();
        const lock = await acquireFileLock(options.filePath);

        try {
          const data = await readJsonFile<T>(options.filePath, options.reviveValue);
          const result = await callback(data);

          await writeJsonFile(options.filePath, data, options.replaceValue, () => lock.assertHeld());

          return result;
        } finally {
          await lock.release();
        }
      });
    },
  };

  function enqueueOperation<TResult>(callback: () => Promise<TResult>) {
    const nextPromise = operationPromise.then(callback, callback);

    operationPromise = nextPromise.then(() => undefined, () => undefined);

    return nextPromise;
  }

  function restrictExistingPermissions() {
    restrictPromise ??= restrictPermissions(options);
    return restrictPromise;
  }
}

async function restrictPermissions({ filePath, ownsDirectory }: LockedJsonFileStoreOptions) {
  if (ownsDirectory) {
    await restrictMode(dirnamePath(filePath), PRIVATE_DIR_MODE);
  }

  await restrictMode(filePath, PRIVATE_FILE_MODE);
}

async function restrictMode(path: string, mode: number) {
  // Best effort: a missing path is created private later, and a foreign or read-only one must stay usable.
  await chmod(path, mode).catch(() => undefined);
}

async function acquireFileLock(filePath: string): Promise<HeldLock> {
  const lockDirPath = `${filePath}${LOCK_DIR_SUFFIX}`;
  const owner: LockOwner = { token: randomUUID(), pid: process.pid, hostname: hostname() };
  const deadline = Date.now() + LOCK_WAIT_MS;

  await createStoreDirectory(dirnamePath(filePath));

  while (true) {
    try {
      await mkdir(lockDirPath, { mode: PRIVATE_DIR_MODE });
    } catch (err: any) {
      if (err?.code !== 'EEXIST') {
        throw err;
      }

      const staleLock = await findStaleLock(lockDirPath);
      if (staleLock && await takeOverStaleLock(lockDirPath, staleLock.token)) {
        continue;
      }

      if (Date.now() >= deadline) {
        throw new Error(`Timed out acquiring node-file storage lock for ${filePath}`);
      }

      await wait(LOCK_RETRY_DELAY_MS);
      continue;
    }

    await writeFile(joinFilePath(lockDirPath, LOCK_OWNER_FILE_NAME), JSON.stringify(owner), {
      encoding: 'utf8',
      mode: PRIVATE_FILE_MODE,
    });

    return holdLock(lockDirPath, owner.token);
  }
}

function holdLock(lockDirPath: string, token: string): HeldLock {
  const heartbeat = setInterval(() => {
    const now = new Date();
    utimes(lockDirPath, now, now).catch(() => undefined);
  }, LOCK_HEARTBEAT_MS);
  heartbeat.unref?.();

  return {
    async assertHeld() {
      if ((await readLockOwner(lockDirPath))?.token !== token) {
        throw new Error(`Lost the node-file storage lock for ${lockDirPath}`);
      }
    },

    async release() {
      clearInterval(heartbeat);

      // A lock that was taken over belongs to someone else now
      if ((await readLockOwner(lockDirPath))?.token === token) {
        await rm(lockDirPath, { recursive: true, force: true });
      }
    },
  };
}

/**
 * The lock's token when the lock is stale: its owner stopped refreshing it, its owner process on this host is gone,
 * or it never got an owner file. `undefined` when the lock is live or gone.
 */
async function findStaleLock(lockDirPath: string) {
  const [age, owner] = await Promise.all([getAge(lockDirPath), readLockOwner(lockDirPath)]);

  if (age === undefined) return undefined;

  const isStale = owner
    ? age >= LOCK_STALE_MS || !isOwnerProcessAlive(owner)
    : age >= LOCK_OWNERLESS_GRACE_MS;

  return isStale ? { token: owner?.token } : undefined;
}

/**
 * Removes the lock only if it is still the one judged stale. The check and the removal run under a marker directory,
 * so two processes that both judged the lock stale cannot remove a fresh lock that one of them has just created.
 * Resolves with whether the lock is gone, so the caller can try to create its own at once.
 */
async function takeOverStaleLock(lockDirPath: string, staleToken: string | undefined) {
  const markerPath = `${lockDirPath}${TAKEOVER_MARKER_SUFFIX}`;

  try {
    await mkdir(markerPath, { mode: PRIVATE_DIR_MODE });
  } catch (err: any) {
    if (err?.code !== 'EEXIST') {
      throw err;
    }

    // Another process is taking over; a marker left by a process that died meanwhile expires
    if ((await getAge(markerPath) ?? 0) >= TAKEOVER_MARKER_STALE_MS) {
      await rm(markerPath, { recursive: true, force: true });
    }
    return false;
  }

  try {
    const [age, owner] = await Promise.all([getAge(lockDirPath), readLockOwner(lockDirPath)]);
    const isSameLock = staleToken !== undefined
      ? owner?.token === staleToken
      : !owner && age !== undefined && age >= LOCK_OWNERLESS_GRACE_MS;

    if (isSameLock) {
      await rm(lockDirPath, { recursive: true, force: true });
    }

    return isSameLock;
  } finally {
    await rm(markerPath, { recursive: true, force: true });
  }
}

async function readLockOwner(lockDirPath: string): Promise<LockOwner | undefined> {
  try {
    const owner = JSON.parse(await readFile(joinFilePath(lockDirPath, LOCK_OWNER_FILE_NAME), 'utf8'));

    return typeof owner?.token === 'string' ? owner : undefined;
  } catch {
    return undefined;
  }
}

async function getAge(path: string) {
  try {
    return Date.now() - (await stat(path)).mtimeMs;
  } catch (err: any) {
    if (err?.code === 'ENOENT') {
      return undefined;
    }

    throw err;
  }
}

/** Only a process on this host can be checked; one in another container or on another machine counts as alive */
function isOwnerProcessAlive({ pid, hostname: ownerHostname }: LockOwner) {
  if (ownerHostname !== hostname() || pid === process.pid) {
    return true;
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (err: any) {
    // `EPERM` means the process exists but belongs to another user
    return err?.code !== 'ESRCH';
  }
}

function wait(ms: number) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function readJsonFile<T extends Record<string, any>>(
  filePath: string,
  reviveValue?: (key: string, value: unknown) => unknown,
): Promise<T> {
  try {
    const content = await readFile(filePath, 'utf8');
    return JSON.parse(content, reviveValue) as T;
  } catch (err: any) {
    if (err?.code === 'ENOENT') {
      return {} as T;
    }

    throw err;
  }
}

async function writeJsonFile(
  filePath: string,
  data: Record<string, any>,
  replaceValue: ((this: any, key: string, value: unknown) => unknown) | undefined,
  beforeReplace: () => Promise<void>,
) {
  const dirPath = dirnamePath(filePath);

  await createStoreDirectory(dirPath);

  const tempFilePath = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
  const content = JSON.stringify(data, replaceValue);

  try {
    await writeSyncedFile(tempFilePath, content);
    await beforeReplace();
    await rename(tempFilePath, filePath);
  } catch (err) {
    await rm(tempFilePath, { force: true }).catch(() => undefined);
    throw err;
  }

  // Best effort: the rename has already happened, and some systems refuse to open or sync a directory.
  await syncDirectory(dirPath).catch(() => undefined);
}

async function createStoreDirectory(dirPath: string) {
  const firstCreatedPath = await mkdir(dirPath, { recursive: true, mode: PRIVATE_DIR_MODE });

  if (!firstCreatedPath) {
    return;
  }

  // A new directory survives a power loss only once the directory holding its entry is synced.
  for (let path = dirPath; path !== dirnamePath(path); path = dirnamePath(path)) {
    await syncDirectory(dirnamePath(path)).catch(() => undefined);

    if (path === firstCreatedPath) {
      break;
    }
  }
}

async function writeSyncedFile(filePath: string, content: string) {
  const handle = await open(filePath, 'wx', PRIVATE_FILE_MODE);

  try {
    await handle.writeFile(content, 'utf8');
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function syncDirectory(dirPath: string) {
  const handle = await open(dirPath, 'r');

  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

function joinFilePath(...parts: string[]) {
  const separator = parts.some((part) => part.includes('\\')) ? '\\' : '/';
  const [firstPart = '', ...restParts] = parts.filter(Boolean);

  if (!firstPart) {
    return '';
  }

  const normalizedFirstPart = firstPart === '/' || firstPart === '\\'
    ? firstPart
    : firstPart.replace(/[\\/]+$/, '');
  const normalizedRestParts = restParts
    .map((part) => part.replace(/^[\\/]+|[\\/]+$/g, ''))
    .filter(Boolean);

  if (!normalizedRestParts.length) {
    return normalizedFirstPart;
  }

  const base = normalizedFirstPart.endsWith(separator)
    ? normalizedFirstPart.slice(0, -1)
    : normalizedFirstPart;

  return `${base}${separator}${normalizedRestParts.join(separator)}`;
}

function dirnamePath(filePath: string) {
  const normalizedPath = filePath.replace(/[\\/]+$/, '');
  const lastSeparatorIndex = Math.max(normalizedPath.lastIndexOf('/'), normalizedPath.lastIndexOf('\\'));

  if (lastSeparatorIndex < 0) {
    return '.';
  }

  if (lastSeparatorIndex === 0) {
    return normalizedPath[0];
  }

  if (lastSeparatorIndex === 2 && normalizedPath[1] === ':') {
    return normalizedPath.slice(0, 3);
  }

  return normalizedPath.slice(0, lastSeparatorIndex);
}
