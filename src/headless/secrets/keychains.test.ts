import { runSecretProcess } from './runSecretProcess';

jest.mock('./runSecretProcess', () => ({
  runSecretProcess: jest.fn(),
  findExecutable: jest.fn(),
}));

import { createLinuxSecretServiceStore, createMacosKeychainStore } from './keychains';

const SECRET = 'ab'.repeat(32);
const runSecretProcessMock = jest.mocked(runSecretProcess);

describe('keychain secret stores', () => {
  beforeEach(() => {
    runSecretProcessMock.mockReset();
  });

  it('should pass the secret to the macOS keychain only through standard input', async () => {
    runSecretProcessMock.mockImplementation((_file, args) => Promise.resolve(
      args[0] === 'find-generic-password' ? { code: 0, stdout: `${SECRET}\n` } : { code: 0, stdout: '' },
    ));

    await createMacosKeychainStore('default:0123').write(SECRET);

    for (const [, args] of runSecretProcessMock.mock.calls) {
      expect(args.join(' ')).not.toContain(SECRET);
    }
    const [file, args, input] = runSecretProcessMock.mock.calls[0];
    expect(file).toBe('/usr/bin/security');
    expect(args).toEqual(['-i']);
    expect(input).toContain(`-a default:0123 -w ${SECRET}`);
    // An existing item is never replaced
    expect(input).not.toContain('-U');
  });

  it('should fail a write that the macOS keychain cannot read back', async () => {
    runSecretProcessMock.mockResolvedValue({ code: 0, stdout: 'something else' });

    await expect(createMacosKeychainStore('default:0123').write(SECRET)).rejects.toThrow('could not be written');
  });

  it('should report a missing macOS keychain item as absent', async () => {
    runSecretProcessMock.mockResolvedValue({ code: 44, stdout: '' });

    await expect(createMacosKeychainStore('default:0123').read()).resolves.toBeUndefined();
  });

  it('should refuse to write a secret that could break the keychain command', async () => {
    await expect(createMacosKeychainStore('default:0123').write('abc -A')).rejects.toThrow('Unexpected');
    expect(runSecretProcessMock).not.toHaveBeenCalled();
  });

  it('should pass the secret to the Secret Service only through standard input', async () => {
    let stored: string | undefined;
    runSecretProcessMock.mockImplementation((_file, args, input) => {
      if (args[0] === 'store') stored = input;
      if (args[0] !== 'lookup') return Promise.resolve({ code: 0, stdout: '' });

      return Promise.resolve(stored ? { code: 0, stdout: stored } : { code: 1, stdout: '' });
    });

    await createLinuxSecretServiceStore('/usr/bin/secret-tool', 'default:0123').write(SECRET);

    const [, args, input] = runSecretProcessMock.mock.calls.find(([, callArgs]) => callArgs[0] === 'store')!;
    expect(args.join(' ')).not.toContain(SECRET);
    expect(input).toBe(SECRET);
  });

  it('should refuse to replace an existing Secret Service item', async () => {
    runSecretProcessMock.mockResolvedValue({ code: 0, stdout: 'cd'.repeat(32) });

    await expect(createLinuxSecretServiceStore('/usr/bin/secret-tool', 'default:0123').write(SECRET))
      .rejects.toThrow('already exists');
    expect(runSecretProcessMock.mock.calls.some(([, args]) => args[0] === 'store')).toBe(false);
  });

  it('should explain how to proceed when the Secret Service is unreachable', async () => {
    runSecretProcessMock.mockResolvedValue({ code: 1, stdout: '' });

    await expect(createLinuxSecretServiceStore('/usr/bin/secret-tool', 'default:0123').write(SECRET))
      .rejects.toThrow('MYWALLET_SECRET_BACKEND=file');
  });
});
