import type { Stats } from 'fs';
import fs from 'fs/promises';
import path from 'path';

import type { DiskStorageSnapshot, LogExcerpt, StorageDirSnapshot } from './types';

import { compact } from '../util/iteratees';
import { withTimeout } from '../util/schedulers';

interface Scan {
  userDataPath: string;
  deadline: number;
}

const INDEXED_DB_DIR = 'IndexedDB';
const LOCAL_STORAGE_DIR = path.join('Local Storage', 'leveldb');
const LOG_FILE = 'LOG';
const PREVIOUS_LOG_FILE = 'LOG.old';
const USER_DATA_PLACEHOLDER = '<userData>';
const KEY_PLACEHOLDER = '<key>';
const UNKNOWN_ERROR_CODE = 'UNKNOWN';
const NOT_DIR_ERROR_CODE = 'ENOTDIR';
const TIMEOUT_ERROR = 'timeout';

const SCAN_BUDGET = 2000;
const SCAN_TIMEOUT = 2500;
const MAX_DIRS = 20;
const MAX_SCANNED_ENTRIES = 500;
const MAX_FILES = 40;
const LOG_WINDOW_BYTES = 8192;
const LOG_EXCERPT_LINES = 10;
const MAX_RAW_LOG_LINE_LENGTH = 1000;
const MAX_LOG_LINE_LENGTH = 300;

// An absolute path up to the storage folder, whoever the system user was and whichever separators it has
const STORAGE_DIR_BOUNDARY = '[\\\\/](?:IndexedDB|Local Storage)[\\\\/]';
const PROFILE_PATH_REGEX = new RegExp(
  `(?<=^|\\s)(?:[a-z]:)?[\\\\/](?:(?!${STORAGE_DIR_BOUNDARY}).)*(?=${STORAGE_DIR_BOUNDARY})`,
  'gi',
);
// LevelDB quotes the database keys it prints, and a key can hold a quote itself
const QUOTED_KEYS_REGEX = /'.*'/;
// Opening a pipe to read waits for its writer, and the flag is absent where a folder cannot hold a pipe
const LOG_OPEN_FLAGS = fs.constants.O_RDONLY | ((fs.constants.O_NONBLOCK as number | undefined) ?? 0);

let activeScan: Promise<DiskStorageSnapshot | { error: string }> | undefined;

// A scan runs its file operations one at a time, and one scan runs at a time. A disk that stops answering
// therefore holds one I/O thread of the shell, however often the export is requested.
export function collectDiskStorageSnapshot(userDataPath: string, budget = SCAN_BUDGET) {
  activeScan ??= scanStorage({ userDataPath, deadline: performance.now() + budget })
    .catch((err) => ({ error: getErrorCode(err) }))
    .finally(() => {
      activeScan = undefined;
    });

  return withTimeout(activeScan, SCAN_TIMEOUT, { error: TIMEOUT_ERROR });
}

// The page lists only the databases of its own origin. The disk also keeps the folder of the origin the window
// left, and the journal LevelDB writes on every open.
async function scanStorage(scan: Scan): Promise<DiskStorageSnapshot> {
  const indexedDb = await settle(describeOriginDirs(path.join(scan.userDataPath, INDEXED_DB_DIR), scan));
  const localStorage = await settle(describeDir(path.join(scan.userDataPath, LOCAL_STORAGE_DIR), scan));

  return {
    isTruncated: indexedDb.value?.isTruncated || checkIsOverBudget(scan) || undefined,
    indexedDb: indexedDb.value?.dirs ?? [],
    indexedDbDirCount: indexedDb.value?.dirCount ?? 0,
    indexedDbError: indexedDb.errorCode,
    localStorage: localStorage.value,
    localStorageError: localStorage.errorCode,
  };
}

async function describeOriginDirs(dirPath: string, scan: Scan) {
  const dirs: StorageDirSnapshot[] = [];
  let dirCount = 0;

  if (checkIsOverBudget(scan)) {
    return { dirs, dirCount, isTruncated: true };
  }

  const { names, isTruncated } = await listNames(dirPath);

  for (const name of names) {
    if (checkIsOverBudget(scan)) {
      break;
    }

    const entryPath = path.join(dirPath, name);
    const { value: entryStat } = await settle(fs.lstat(entryPath));

    if (!entryStat?.isDirectory()) {
      continue;
    }

    dirCount += 1;

    if (dirs.length < MAX_DIRS) {
      const { value, errorCode } = await settle(describeDirContents(entryPath, entryStat, scan));

      dirs.push(value ?? { name, error: errorCode, fileCount: 0, bytes: 0, files: [] });
    }
  }

  return { dirs, dirCount, isTruncated };
}

async function describeDir(dirPath: string, scan: Scan) {
  if (checkIsOverBudget(scan)) {
    return undefined;
  }

  const dirStat = await fs.lstat(dirPath);

  if (!dirStat.isDirectory()) {
    throw Object.assign(new Error(NOT_DIR_ERROR_CODE), { code: NOT_DIR_ERROR_CODE });
  }

  return describeDirContents(dirPath, dirStat, scan);
}

async function describeDirContents(dirPath: string, dirStat: Stats, scan: Scan): Promise<StorageDirSnapshot> {
  const { names, isTruncated } = await listNames(dirPath);
  const files: StorageDirSnapshot['files'] = [];

  for (const name of names) {
    if (checkIsOverBudget(scan)) {
      break;
    }

    const file = await describeFile(dirPath, name);

    if (file) {
      files.push(file);
    }
  }

  files.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));

  // A journal is read only where the folder holds it as a regular file, so a link in its place is never opened
  const [log, previousLog] = [
    files.some(({ name }) => name === LOG_FILE) ? await readLogExcerpt(path.join(dirPath, LOG_FILE), scan) : undefined,
    files.some(({ name }) => name === PREVIOUS_LOG_FILE)
      ? await readLogExcerpt(path.join(dirPath, PREVIOUS_LOG_FILE), scan)
      : undefined,
  ];

  return {
    name: path.basename(dirPath),
    isTruncated: isTruncated || checkIsOverBudget(scan) || undefined,
    // Zero where the file system keeps no creation time
    createdAt: dirStat.birthtimeMs ? dirStat.birthtime.toISOString() : undefined,
    fileCount: files.length,
    bytes: files.reduce((sum, { bytes }) => sum + bytes, 0),
    files: files.slice(0, MAX_FILES),
    log,
    previousLog,
  };
}

// Asks for names alone. Where the file system does not tell the type of an entry, Node finds it out with a
// synchronous call on the thread that serves the window, so the type is taken from `lstat` instead.
async function listNames(dirPath: string) {
  const names = await fs.readdir(dirPath);

  return { names: names.slice(0, MAX_SCANNED_ENTRIES).sort(), isTruncated: names.length > MAX_SCANNED_ENTRIES };
}

// LevelDB compacts while the app runs, so a listed file can be gone a moment later
async function describeFile(dirPath: string, name: string) {
  try {
    const fileStat = await fs.lstat(path.join(dirPath, name));

    return fileStat.isFile() ? { name, bytes: fileStat.size, modifiedAt: fileStat.mtime.toISOString() } : undefined;
  } catch {
    return undefined;
  }
}

// LevelDB says how it opened the database in the first lines of a journal, and what it met later in the last ones
async function readLogExcerpt(filePath: string, scan: Scan): Promise<LogExcerpt | undefined> {
  if (checkIsOverBudget(scan)) {
    return undefined;
  }

  let handle: fs.FileHandle | undefined;

  try {
    handle = await fs.open(filePath, LOG_OPEN_FLAGS);

    const logStat = await handle.stat();

    if (!logStat.isFile()) {
      return undefined;
    }

    const { size } = logStat;
    const clean = (line: string) => cleanLine(line, scan.userDataPath);

    if (size <= 2 * LOG_WINDOW_BYTES) {
      const lines = compact(await readLines(handle, 0, size));

      return {
        head: lines.slice(0, LOG_EXCERPT_LINES).map(clean),
        tail: lines.slice(LOG_EXCERPT_LINES).slice(-LOG_EXCERPT_LINES).map(clean),
      };
    }

    const headLines = await readLines(handle, 0, LOG_WINDOW_BYTES);
    const tailLines = await readLines(handle, size - LOG_WINDOW_BYTES, LOG_WINDOW_BYTES);

    return {
      head: compact(headLines.slice(0, -1)).slice(0, LOG_EXCERPT_LINES).map(clean),
      tail: compact(tailLines.slice(1)).slice(-LOG_EXCERPT_LINES).map(clean),
    };
  } catch {
    return undefined;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function readLines(handle: fs.FileHandle, position: number, length: number) {
  const { buffer, bytesRead } = await handle.read(Buffer.alloc(length), 0, length, position);

  return buffer.toString('utf8', 0, bytesRead).split(/\r?\n/);
}

// The patterns run on the thread that serves the window, and their work grows with the square of a line
function cleanLine(line: string, userDataPath: string) {
  if (line.length > MAX_RAW_LOG_LINE_LENGTH) {
    return `<${line.length} characters>`;
  }

  const cleanedLine = line
    .replace(PROFILE_PATH_REGEX, USER_DATA_PLACEHOLDER)
    .split(userDataPath).join(USER_DATA_PLACEHOLDER)
    .replace(QUOTED_KEYS_REGEX, `'${KEY_PLACEHOLDER}'`);

  // The path carries the name of the system user, so a line is cut only after the whole path is out of it
  return cleanedLine.length > MAX_LOG_LINE_LENGTH ? `${cleanedLine.slice(0, MAX_LOG_LINE_LENGTH)}…` : cleanedLine;
}

function checkIsOverBudget({ deadline }: Scan) {
  return performance.now() > deadline;
}

async function settle<T>(promise: Promise<T>) {
  try {
    return { value: await promise };
  } catch (err) {
    return { errorCode: getErrorCode(err) };
  }
}

function getErrorCode(err: unknown) {
  return (err as NodeJS.ErrnoException | undefined)?.code ?? UNKNOWN_ERROR_CODE;
}
