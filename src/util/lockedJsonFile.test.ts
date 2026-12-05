import { spawn, spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';

import { createLockedJsonFileStore } from './lockedJsonFile';

const describeOnPosix = process.platform === 'win32' ? describe.skip : describe;

const WORKER_SCRIPT_PATH = join(__dirname, 'lockedJsonFile.concurrent-worker.js');

describe('locked JSON file store', () => {
  let dir: string;
  let filePath: string;
  let lockPath: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'locked-json-'));
    filePath = join(dir, 'nested', 'data.json');
    lockPath = `${filePath}.lock`;
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('should take over at once a lock whose owner process on this host is gone', async () => {
    await placeLock({ token: 'dead', pid: getDeadPid(), hostname: hostname() });

    const startedAt = Date.now();
    await increment(createLockedJsonFileStore({ filePath }));

    expect(Date.now() - startedAt).toBeLessThan(1_000);
    expect(await readCount()).toBe(1);
  });

  it('should not take over a fresh lock of a process on another host', async () => {
    jest.useFakeTimers({ doNotFake: ['setImmediate', 'nextTick'] });
    try {
      await placeLock({ token: 'remote', pid: getDeadPid(), hostname: 'another-host' });

      const pending = increment(createLockedJsonFileStore({ filePath })).catch((err: Error) => err);
      await jest.advanceTimersByTimeAsync(20_000);

      expect(await stat(lockPath)).toBeTruthy();
      expect(JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf8')).token).toBe('remote');

      await rm(lockPath, { recursive: true, force: true });
      await jest.advanceTimersByTimeAsync(1_000);
      await expect(pending).resolves.toBeUndefined();
    } finally {
      jest.useRealTimers();
    }
  });

  it('should take over a lock that has not been refreshed for the stale time', async () => {
    await placeLock({ token: 'stopped', pid: process.pid, hostname: hostname() });
    const staleTime = new Date(Date.now() - 31_000);
    await utimes(lockPath, staleTime, staleTime);

    await increment(createLockedJsonFileStore({ filePath }));

    expect(await readCount()).toBe(1);
  });

  it('should fail instead of writing when its lock was taken over, and leave the new lock alone', async () => {
    const store = createLockedJsonFileStore<{ count?: number }>({ filePath });

    const pending = store.mutate(async (data) => {
      data.count = 99;
      // Another process takes over while this holder is stopped
      await writeFile(join(lockPath, 'owner.json'), JSON.stringify({ token: 'successor', pid: 1, hostname: 'h' }));
    });

    await expect(pending).rejects.toThrow('Lost the node-file storage lock');
    expect(await readCount()).toBeUndefined();
    expect(JSON.parse(await readFile(join(lockPath, 'owner.json'), 'utf8')).token).toBe('successor');
  });

  it('should keep every update when processes race to take over a dead owner\'s lock', async () => {
    const workerCount = 6;
    const incrementsPerWorker = 5;
    const startPath = join(dir, 'start');

    await placeLock({ token: 'dead', pid: getDeadPid(), hostname: hostname() });

    const workers = Array.from(
      { length: workerCount },
      () => runWorker([filePath, startPath, `${incrementsPerWorker}`]),
    );
    await writeFile(startPath, 'go');
    await Promise.all(workers);

    expect(await readCount()).toBe(workerCount * incrementsPerWorker);
  }, 60_000);

  async function placeLock(owner: Record<string, unknown>) {
    await mkdir(lockPath, { recursive: true });
    await writeFile(join(lockPath, 'owner.json'), JSON.stringify(owner));
  }

  async function readCount() {
    try {
      return (JSON.parse(await readFile(filePath, 'utf8')) as { count?: number }).count;
    } catch {
      return undefined;
    }
  }
});

describeOnPosix('locked JSON file permissions', () => {
  let rootDir: string;
  let previousUmask: number;

  beforeEach(async () => {
    previousUmask = process.umask(0o022);
    rootDir = await mkdtemp(join(tmpdir(), 'mywallet-locked-json-'));
  });

  afterEach(async () => {
    process.umask(previousUmask);
    await rm(rootDir, { recursive: true, force: true });
  });

  it('should create the store, its directories and its lock accessible only to the owner', async () => {
    const filePath = join(rootDir, 'profile', 'nested', 'storage.json');
    const lockDirPath = `${filePath}.lock`;
    const store = createLockedJsonFileStore({ filePath });

    const lockModes = await store.mutate(async (data) => {
      data.accounts = { mnemonicEncrypted: 'ciphertext' };

      return [await modeOf(lockDirPath), await modeOf(join(lockDirPath, 'owner.json'))];
    });

    expect(lockModes).toEqual(['700', '600']);
    expect(await modeOf(join(rootDir, 'profile'))).toBe('700');
    expect(await modeOf(join(rootDir, 'profile', 'nested'))).toBe('700');
    expect(await modeOf(filePath)).toBe('600');
  });

  it('should restrict an existing store file on read and leave a directory it does not own alone', async () => {
    const dirPath = join(rootDir, 'shared');
    const filePath = join(dirPath, 'storage.json');

    await mkdir(dirPath, { mode: 0o755 });
    await writeFile(filePath, '{}', { mode: 0o644 });

    await createLockedJsonFileStore({ filePath }).read();

    expect(await modeOf(filePath)).toBe('600');
    expect(await modeOf(dirPath)).toBe('755');
  });

  it('should restrict an existing directory the store owns', async () => {
    const dirPath = join(rootDir, 'profile');
    const filePath = join(dirPath, 'storage.json');

    await mkdir(dirPath, { mode: 0o755 });
    await writeFile(filePath, '{}', { mode: 0o644 });

    await createLockedJsonFileStore({ filePath, ownsDirectory: true }).read();

    expect(await modeOf(dirPath)).toBe('700');
    expect(await modeOf(filePath)).toBe('600');
  });

  it('should keep reading a store that does not exist yet', async () => {
    const filePath = join(rootDir, 'missing', 'storage.json');

    await expect(createLockedJsonFileStore({ filePath, ownsDirectory: true }).read()).resolves.toEqual({});
  });
});

function increment(store: ReturnType<typeof createLockedJsonFileStore<{ count?: number }>>) {
  return store.mutate((data) => {
    data.count = (data.count ?? 0) + 1;
  });
}

function getDeadPid() {
  return spawnSync(process.execPath, ['-e', '0']).pid;
}

function runWorker(args: string[]) {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(process.execPath, [WORKER_SCRIPT_PATH, ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';

    child.stderr.on('data', (chunk) => {
      stderr += String(chunk);
    });
    child.on('error', reject);
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(stderr || `Worker exited with ${code}`))));
  });
}

async function modeOf(path: string) {
  return ((await stat(path)).mode & 0o777).toString(8);
}
