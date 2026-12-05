import { execFileSync } from 'child_process';
import fs from 'fs/promises';
import os from 'os';
import path from 'path';

import type { DiskStorageSnapshot } from './types';

import { pause } from '../util/schedulers';
import { collectDiskStorageSnapshot } from './storageDiagnostics';

const APP_ORIGIN_DIR = 'https_mytonwallet.app_0.indexeddb.leveldb';
const FILE_ORIGIN_DIR = 'file__0.indexeddb.leveldb';

let userDataPath: string;

async function writeFile(relativePath: string, content: string, modifiedAt?: Date) {
  const filePath = path.join(userDataPath, relativePath);

  await fs.mkdir(path.dirname(filePath), { recursive: true });
  await fs.writeFile(filePath, content);

  if (modifiedAt) {
    await fs.utimes(filePath, modifiedAt, modifiedAt);
  }
}

describe('collectDiskStorageSnapshot', () => {
  beforeEach(async () => {
    userDataPath = await fs.mkdtemp(path.join(os.tmpdir(), 'mtw-storage-diagnostics-'));
  });

  afterEach(async () => {
    await fs.rm(userDataPath, { recursive: true, force: true });
  });

  it('describes the IndexedDB folder of every origin, the one the window left behind included', async () => {
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000001\n', new Date('2026-11-16T09:47:00Z'));
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/000003.log`, 'x'.repeat(100), new Date('2026-11-19T18:00:00Z'));
    await writeFile(`IndexedDB/${FILE_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000007\n', new Date('2026-09-22T19:55:00Z'));

    const { indexedDb, indexedDbError } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(indexedDbError).toBeUndefined();
    expect(indexedDb.map(({ name }) => name)).toEqual([FILE_ORIGIN_DIR, APP_ORIGIN_DIR]);
    expect(indexedDb[1]).toMatchObject({
      fileCount: 2,
      bytes: 116,
      files: [
        { name: '000003.log', bytes: 100, modifiedAt: '2026-11-19T18:00:00.000Z' },
        { name: 'CURRENT', bytes: 16, modifiedAt: '2026-11-16T09:47:00.000Z' },
      ],
    });
    expect(Date.parse(indexedDb[1].createdAt!)).not.toBeNaN();
  });

  it('carries both ends of the LevelDB journals without the path that names the system user', async () => {
    const opening = `Creating DB ${path.join(userDataPath, 'IndexedDB', APP_ORIGIN_DIR)} since it was missing.`;
    const lines = Array.from({ length: 60 }, (_, i) => `2026/11/16-14:47:${i} line ${i}`);

    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/LOG`, [opening, ...lines, ''].join('\n'));
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/LOG.old`, `${'y'.repeat(5000)}\nprevious run\n`);

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir.log!.head).toHaveLength(10);
    expect(dir.log!.head[0]).toBe(opening.replace(userDataPath, '<userData>'));
    expect(dir.log!.tail).toHaveLength(10);
    expect(dir.log!.tail[0]).toBe('2026/11/16-14:47:50 line 50');
    expect(dir.log!.tail[9]).toBe('2026/11/16-14:47:59 line 59');
    expect(JSON.stringify(dir)).not.toContain(userDataPath);
    expect(dir.previousLog).toEqual({ head: ['<5000 characters>', 'previous run'], tail: [] });
  });

  it('hides a path whoever the system user was and whatever separators it has', async () => {
    const macRoot = '/Users/old name/Library/Application Support/MyTonWallet';
    const lowerCaseRoot = 'c:/users/x/appdata/roaming/mytonwallet';
    const windowsRoot = 'C:\\Users\\Иван Петров\\AppData\\Roaming\\MyTonWallet';

    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/LOG.old`, [
      `Reusing MANIFEST ${macRoot}/IndexedDB/${APP_ORIGIN_DIR}/MANIFEST-000001`,
      `Creating DB ${windowsRoot}\\IndexedDB\\${APP_ORIGIN_DIR} since it was missing.`,
      `2026/11/16-14:47:00.000 1a2b Reusing old log ${lowerCaseRoot}/Local Storage/leveldb/000003.log`,
      `${'x'.repeat(280)} ${path.join(userDataPath, 'IndexedDB', APP_ORIGIN_DIR)}`,
      `IO error: ${path.join(userDataPath, 'lockfile')}: Permission denied`,
      '',
    ].join('\n'));

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir.previousLog!.head).toEqual([
      `Reusing MANIFEST <userData>/IndexedDB/${APP_ORIGIN_DIR}/MANIFEST-000001`,
      `Creating DB <userData>\\IndexedDB\\${APP_ORIGIN_DIR} since it was missing.`,
      '2026/11/16-14:47:00.000 1a2b Reusing old log <userData>/Local Storage/leveldb/000003.log',
      `${`${'x'.repeat(280)} <userData>/IndexedDB/${APP_ORIGIN_DIR}`.slice(0, 300)}…`,
      `IO error: ${path.join('<userData>', 'lockfile')}: Permission denied`,
    ]);
  });

  it('hides the database keys LevelDB prints for a manual compaction', async () => {
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/LOG`, [
      'Manual compaction at level-0 from \'accounts\' @ 72057594037927935 : 1 .. \'it\'s\' @ 0 : 0; will stop at (end)',
      'Delete type=2 #86610',
      '',
    ].join('\n'));

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir.log!.head).toEqual([
      'Manual compaction at level-0 from \'<key>\' @ 0 : 0; will stop at (end)',
      'Delete type=2 #86610',
    ]);
  });

  it('drops the lines the reading window cut in half', async () => {
    const lines = Array.from({ length: 100 }, (_, i) => `${i}:${'z'.repeat(1000)}`);
    const shorten = (line: string) => `<${line.length} characters>`;

    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/LOG`, `${lines.join('\n')}\n`);

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir.log!.head).toEqual(lines.slice(0, 8).map(shorten));
    expect(dir.log!.tail).toEqual(lines.slice(-8).map(shorten));
  });

  it('repeats no line of a journal that both reading windows cover', async () => {
    const lines = Array.from({ length: 15 }, (_, i) => `${i}:${'z'.repeat(600)}`);
    const shorten = (line: string) => `${line.slice(0, 300)}…`;

    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/LOG`, `${lines.join('\n')}\n`);

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir.log!.head).toEqual(lines.slice(0, 10).map(shorten));
    expect(dir.log!.tail).toEqual(lines.slice(10).map(shorten));
  });

  it('reads a journal only where it is a regular file of the folder', async () => {
    await writeFile('outside.txt', 'not a journal\n');
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000001\n');
    await fs.symlink(
      path.join(userDataPath, 'outside.txt'),
      path.join(userDataPath, 'IndexedDB', APP_ORIGIN_DIR, 'LOG'),
    );

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir.fileCount).toBe(1);
    expect(dir.log).toBeUndefined();
  });

  it('says how many origin folders there are when it describes only a part of them', async () => {
    await Promise.all(Array.from({ length: 22 }, (_, i) => (
      writeFile(`IndexedDB/https_${String(i).padStart(2, '0')}.example_0.indexeddb.leveldb/CURRENT`, 'x')
    )));

    const { indexedDb, indexedDbDirCount } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(indexedDb).toHaveLength(20);
    expect(indexedDbDirCount).toBe(22);
  });

  it('lists the newest files only, while the totals still cover the whole folder', async () => {
    const startTime = Date.parse('2026-11-01T00:00:00Z');

    await Promise.all(Array.from({ length: 45 }, (_, i) => (
      writeFile(`IndexedDB/${APP_ORIGIN_DIR}/${String(i).padStart(6, '0')}.ldb`, 'ab', new Date(startTime + i * 60000))
    )));

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir.fileCount).toBe(45);
    expect(dir.bytes).toBe(90);
    expect(dir.files).toHaveLength(40);
    expect(dir.files[0].name).toBe('000044.ldb');
    expect(dir.files.at(-1)!.name).toBe('000005.ldb');
  });

  it('describes the localStorage folder next to it', async () => {
    await writeFile('Local Storage/leveldb/000005.ldb', 'abcd');
    await writeFile('Local Storage/leveldb/LOG', 'Reusing MANIFEST\n');

    const { localStorage, localStorageError } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(localStorageError).toBeUndefined();
    expect(localStorage).toMatchObject({
      name: 'leveldb',
      fileCount: 2,
      bytes: 21,
      log: { head: ['Reusing MANIFEST'], tail: [] },
    });
  });

  it('names what is missing by its error code instead of failing the whole export', async () => {
    const snapshot = await collectDiskStorageSnapshot(userDataPath);

    expect(snapshot).toEqual({
      indexedDb: [], indexedDbDirCount: 0, indexedDbError: 'ENOENT', localStorageError: 'ENOENT',
    });
    expect(JSON.stringify(snapshot)).not.toContain(userDataPath);
  });

  it('skips what is not an origin folder', async () => {
    await writeFile('IndexedDB/stray.txt', 'x');
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000001\n');
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/nested/blob`, 'x');

    const { indexedDb } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(indexedDb).toHaveLength(1);
    expect(indexedDb[0]).toMatchObject({ name: APP_ORIGIN_DIR, fileCount: 1, bytes: 16 });
  });
  it('counts no more entries of a folder than it is ready to read, and says so', async () => {
    await Promise.all(Array.from({ length: 505 }, (_, i) => (
      writeFile(`IndexedDB/${APP_ORIGIN_DIR}/${String(i).padStart(6, '0')}.ldb`, 'ab')
    )));

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir).toMatchObject({ fileCount: 500, bytes: 1000, isTruncated: true });
  });

  it('stops reading once its time is spent, and says so', async () => {
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000001\n');
    await writeFile('Local Storage/leveldb/CURRENT', 'MANIFEST-000001\n');

    const snapshot = await collectDiskStorageSnapshot(userDataPath, -1);

    expect(snapshot).toEqual({ isTruncated: true, indexedDb: [], indexedDbDirCount: 0 });
  });

  it('describes the part of a folder it had the time to read', async () => {
    const lstat = fs.lstat.bind(fs);
    const slowStat = jest.spyOn(fs, 'lstat').mockImplementation(async (...args: Parameters<typeof fs.lstat>) => {
      await pause(5);
      return lstat(...args);
    });
    // The time a scan may take is not measured by the wall clock, which the system can set back
    const wallClock = jest.spyOn(Date, 'now').mockReturnValue(0);

    await Promise.all(Array.from({ length: 30 }, (_, i) => (
      writeFile(`IndexedDB/${APP_ORIGIN_DIR}/${String(i).padStart(6, '0')}.ldb`, 'ab')
    )));
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/LOG`, 'Reusing MANIFEST\n');

    try {
      const snapshot = await collectDiskStorageSnapshot(userDataPath, 40) as DiskStorageSnapshot;
      const [dir] = snapshot.indexedDb;

      expect(snapshot.isTruncated).toBe(true);
      expect(dir.isTruncated).toBe(true);
      expect(dir.fileCount).toBeGreaterThan(0);
      expect(dir.fileCount).toBeLessThan(31);
      expect(dir.log).toBeUndefined();
    } finally {
      slowStat.mockRestore();
      wallClock.mockRestore();
    }
  });

  it('answers with an error where the data folder is not a folder', async () => {
    await writeFile('file.txt', 'x');

    const snapshot = await collectDiskStorageSnapshot(path.join(userDataPath, 'file.txt'));

    expect(snapshot).toEqual({
      indexedDb: [], indexedDbDirCount: 0, indexedDbError: 'ENOTDIR', localStorageError: 'ENOTDIR',
    });
  });

  it('gives every request that arrives during a scan the result of that scan', async () => {
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000001\n');

    const [first, second] = await Promise.all([
      collectDiskStorageSnapshot(userDataPath),
      collectDiskStorageSnapshot(userDataPath),
    ]);

    expect(second).toBe(first);
  });

  const itOnPosix = process.platform === 'win32' ? it.skip : it;

  itOnPosix('does not wait on a pipe that stands in place of a journal', async () => {
    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000001\n');
    execFileSync('mkfifo', [path.join(userDataPath, 'IndexedDB', APP_ORIGIN_DIR, 'LOG')]);

    const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

    expect(dir).toMatchObject({ fileCount: 1 });
    expect(dir.log).toBeUndefined();
  });

  itOnPosix('does not wait on a pipe that took the place of a journal after the folder was listed', async () => {
    const lstat = fs.lstat.bind(fs);
    const staleLstat = jest.spyOn(fs, 'lstat').mockImplementation(async (...args: Parameters<typeof fs.lstat>) => {
      const stats = await lstat(...args);

      return path.basename(String(args[0])) === 'LOG'
        ? Object.assign(Object.create(stats), { isFile: () => true })
        : stats;
    });
    const pipePath = path.join(userDataPath, 'IndexedDB', APP_ORIGIN_DIR, 'LOG');

    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000001\n');
    execFileSync('mkfifo', [pipePath]);

    try {
      const { indexedDb: [dir] } = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;

      expect(dir.fileCount).toBe(2);
      expect(dir.log).toBeUndefined();
    } finally {
      staleLstat.mockRestore();
      // Releases a reader that waits on the pipe, which would keep the test process from exiting
      await fs.open(pipePath, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK).then((pipe) => pipe.close(), () => {});
    }
  }, 3000);

  it('asks a folder for names alone and takes no folder that is a link', async () => {
    const readdir = jest.spyOn(fs, 'readdir');
    const opendir = jest.spyOn(fs, 'opendir');

    await writeFile(`IndexedDB/${APP_ORIGIN_DIR}/CURRENT`, 'MANIFEST-000001\n');
    await writeFile('elsewhere/CURRENT', 'MANIFEST-000001\n');
    await fs.symlink(path.join(userDataPath, 'elsewhere'), path.join(userDataPath, 'IndexedDB', 'link.leveldb'));
    await fs.mkdir(path.join(userDataPath, 'Local Storage'));
    await fs.symlink(path.join(userDataPath, 'elsewhere'), path.join(userDataPath, 'Local Storage', 'leveldb'));

    try {
      const snapshot = await collectDiskStorageSnapshot(userDataPath) as DiskStorageSnapshot;
      const { indexedDb, indexedDbDirCount } = snapshot;

      expect(indexedDb.map(({ name }) => name)).toEqual([APP_ORIGIN_DIR]);
      expect(indexedDbDirCount).toBe(1);
      expect(snapshot).toMatchObject({ localStorage: undefined, localStorageError: 'ENOTDIR' });
      expect(opendir).not.toHaveBeenCalled();
      expect(readdir.mock.calls.every((args: unknown[]) => args.length === 1)).toBe(true);
    } finally {
      readdir.mockRestore();
      opendir.mockRestore();
    }
  });

  it('answers in time and starts no second scan while the disk does not answer', async () => {
    jest.useFakeTimers();
    const readdir = jest.spyOn(fs, 'readdir').mockReturnValue(new Promise(() => {}));

    try {
      await jest.isolateModulesAsync(async () => {
        const { collectDiskStorageSnapshot: collect } = await import('./storageDiagnostics');

        const first = collect(userDataPath);
        await jest.advanceTimersByTimeAsync(10000);
        const second = collect(userDataPath);
        await jest.advanceTimersByTimeAsync(10000);

        expect(await first).toEqual({ error: 'timeout' });
        expect(await second).toEqual({ error: 'timeout' });
        expect(readdir).toHaveBeenCalledTimes(1);
      });
    } finally {
      readdir.mockRestore();
      jest.useRealTimers();
    }
  });
});
