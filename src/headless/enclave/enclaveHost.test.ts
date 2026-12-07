import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { initEnclaveHost, provisionEnclave, withEnclaveToken } from './enclaveHost';

// Only the headless build lets the window side be answered in process
jest.mock('../../util/windowProvider/connector', () => ({ setDirectWindowMethods: jest.fn() }));

describe('enclave host', () => {
  let dir: string;
  let enclaveFile: string;

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'enclave-'));
    enclaveFile = join(dir, 'enclave.json');
    await initEnclaveHost(enclaveFile);
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  function useToken(secret: string) {
    return withEnclaveToken(secret, 1, () => Promise.resolve('used'));
  }

  it('should tell a missing wallet file apart from a wrong secret', async () => {
    await expect(useToken('secret')).rejects.toMatchObject({ code: 'profile_incomplete' });

    await provisionEnclave('secret');

    await expect(useToken('wrong')).rejects.toMatchObject({ code: 'secret_unavailable' });
    await expect(useToken('secret')).resolves.toBe('used');
  });

  it('should report a damaged wallet file as unreadable, not as a wrong secret', async () => {
    await writeFile(enclaveFile, '{"truncated');

    await expect(useToken('secret')).rejects.toMatchObject({ code: 'profile_incomplete' });
  });
});
