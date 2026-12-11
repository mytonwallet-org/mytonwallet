import './initial';

import type { GlobalState } from '../../types';

import { callApi, initApi } from '../../../api';
import { addActionHandler, getGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';

jest.mock('../../../api', () => ({ callApi: jest.fn(), initApi: jest.fn() }));
jest.mock('../../../util/installAttribution', () => ({ captureBrowserAttribution: jest.fn(() => ({})) }));
jest.mock('../../helpers/auth', () => ({ removeTemporaryAccount: jest.fn() }));
jest.mock('../../index', () => ({
  addActionHandler: jest.fn(), getGlobal: jest.fn(), setGlobal: jest.fn(),
}));

type Handler = (global: GlobalState, actions: AnyLiteral) => unknown;

beforeEach(() => {
  jest.mocked(callApi).mockReset().mockResolvedValue(undefined);
  jest.mocked(initApi).mockReset();
});

async function readInitArgs(global: GlobalState) {
  jest.mocked(getGlobal).mockReturnValue(global);
  const handler = jest.mocked(addActionHandler).mock.calls
    .find(([action]) => action === 'initApi')![1] as Handler;

  await handler(global, { apiUpdate: jest.fn() });

  return jest.mocked(initApi).mock.calls[0][1];
}

it('starts the SDK with the transport off before any backend config has come', async () => {
  const args = await readInitArgs({ ...INITIAL_STATE, isDerivationsSynced: true });

  expect(args.isTransportEnabled).toBe(false);
});

it('starts the SDK with what the backend config said last', async () => {
  const args = await readInitArgs({ ...INITIAL_STATE, isDerivationsSynced: true, isTransportEnabled: true });

  expect(args.isTransportEnabled).toBe(true);
});

it('starts the SDK with what the developer chose instead, once there is a choice', async () => {
  const args = await readInitArgs({
    ...INITIAL_STATE,
    isDerivationsSynced: true,
    isTransportEnabled: false,
    settings: { ...INITIAL_STATE.settings, developerSettingsOverrides: { isTransportEnabled: true } },
  });

  expect(args.isTransportEnabled).toBe(true);
});
