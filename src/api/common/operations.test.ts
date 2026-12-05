import type { ApiOperation } from '../types';

import { DAY, HOUR } from '../../util/dateFormat';
import {
  getAccountOperations, getUnattendedOperations, saveOperation, setOperationsUpdater, startOperationRun,
} from './operations';

let stored: Record<string, any>;
const mockStorage = {
  getItem: jest.fn((key: string) => Promise.resolve(stored[key])),
  setItem: jest.fn((key: string, value: unknown) => {
    stored[key] = value;
    return Promise.resolve();
  }),
  removeItem: jest.fn((key: string) => {
    delete stored[key];
    return Promise.resolve();
  }),
};
jest.mock('../storages', () => ({ ...jest.requireActual('../storages'), getCurrentStorage: () => mockStorage }));

beforeEach(() => {
  stored = {};
});

it('keeps both operations when two are saved at once', async () => {
  const operation = {
    kind: 'perpsOrder', accountId: '0-mainnet', state: 'running', steps: [], createdAt: 1,
  } as unknown as ApiOperation;
  await Promise.all([
    saveOperation({ ...operation, id: 'first' }, true), saveOperation({ ...operation, id: 'second' }, true),
  ]);
  expect((await getAccountOperations('0-mainnet')).map(({ id }) => id).sort()).toEqual(['first', 'second']);
});

it('leaves out an operation that finished more than a day ago', async () => {
  const finished = { id: 'old', kind: 'perpsOrder', accountId: '0-mainnet', state: 'completed', createdAt: 1,
    updatedAt: Date.now() - 2 * DAY };
  stored.operations = { old: finished, kept: { ...finished, id: 'kept', updatedAt: Date.now() - HOUR } };
  expect((await getAccountOperations('0-mainnet')).map(({ id }) => id)).toEqual(['kept']);
});

it('leaves out, and keeps stored, an operation of a kind no addon of this build handles', async () => {
  const known = { id: 'known', kind: 'perpsOrder', accountId: '0-mainnet', state: 'running', createdAt: 1 };
  const foreign = { ...known, id: 'foreign', kind: 'extraDeposit' };
  stored.operations = { known, foreign };
  expect((await getAccountOperations('0-mainnet')).map(({ id }) => id)).toEqual(['known']);
  await saveOperation({ ...known, state: 'completed' } as unknown as ApiOperation);
  expect(Object.keys(stored.operations).sort()).toEqual(['foreign', 'known']);
});

it('follows a running operation this session recorded once its run ends without settling it', async () => {
  const recorded = await saveOperation({
    id: 'own', kind: 'perpsOrder', accountId: '0-mainnet', state: 'running', steps: [], createdAt: 1,
  } as unknown as ApiOperation, true);
  stored.operations.earlier = { ...recorded, id: 'earlier' };

  expect((await getUnattendedOperations()).map(({ id }) => id)).toEqual(['earlier']);

  // A run whose last write failed ends with the stored record still running
  await startOperationRun(recorded, () => Promise.resolve(recorded), (latest) => Promise.resolve(latest));

  expect((await getUnattendedOperations()).map(({ id }) => id).sort()).toEqual(['earlier', 'own']);
});

it('stores a new operation and resolves when its update cannot be reported', async () => {
  const operation = {
    id: 'unreported', kind: 'perpsOrder', accountId: '0-mainnet', state: 'running', steps: [], createdAt: 1,
  } as unknown as ApiOperation;
  setOperationsUpdater(jest.fn());
  // The write reads the stored operations once, and the report reads them again
  mockStorage.getItem.mockImplementationOnce((key: string) => Promise.resolve(stored[key]))
    .mockImplementationOnce(() => Promise.reject(new Error('Storage is unavailable')));

  await expect(saveOperation(operation, true)).resolves.toMatchObject({ id: 'unreported' });

  expect((await getAccountOperations('0-mainnet')).map(({ id }) => id)).toEqual(['unreported']);
});
