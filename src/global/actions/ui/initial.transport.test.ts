import './initial';

import type { GlobalState } from '../../types';

import { callApiWithThrow } from '../../../api';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';
import { selectIsTransportEnabled } from '../../selectors';

jest.mock('../../../api', () => ({ callApi: jest.fn(), callApiWithThrow: jest.fn() }));
jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
  getActions: jest.fn(() => ({})),
}));
jest.mock('../../../util/notificationSound', () => ({
  initializeSounds: jest.fn(),
}));

type ActionHandler = (
  global: GlobalState, actions: AnyLiteral, payload: { isEnabled: boolean },
) => Promise<GlobalState | void> | GlobalState | void;

const toggleTransport = jest.mocked(addActionHandler).mock.calls
  .find(([action]) => action === 'toggleTransport')![1] as ActionHandler;

beforeEach(() => {
  jest.mocked(callApiWithThrow).mockReset();
  jest.mocked(setGlobal).mockReset();
});

it.each([
  ['off while the backend config has it on', true, false],
  ['on while the backend config has it off', undefined, true],
])('switches the transport %s, and keeps it so when the config comes again', async (
  _label, backendValue, isEnabled,
) => {
  const state = { ...INITIAL_STATE, isTransportEnabled: backendValue };
  jest.mocked(getGlobal).mockReturnValue(state);
  jest.mocked(callApiWithThrow).mockResolvedValue(undefined);

  await toggleTransport(state, {}, { isEnabled });

  expect(callApiWithThrow).toHaveBeenCalledWith('setIsTransportEnabled', isEnabled);
  const global = jest.mocked(setGlobal).mock.calls[0][0];
  expect(selectIsTransportEnabled(global)).toBe(isEnabled);
  expect(selectIsTransportEnabled({ ...global, isTransportEnabled: !isEnabled })).toBe(isEnabled);
});

it('keeps the transport as the backend config has it when the SDK could not switch it', async () => {
  const state = { ...INITIAL_STATE, isTransportEnabled: false };
  jest.mocked(getGlobal).mockReturnValue(state);
  jest.mocked(callApiWithThrow).mockRejectedValue(new Error('The worker is gone'));

  const result = await toggleTransport(state, {}, { isEnabled: true });

  expect(result).toBeUndefined();
  expect(setGlobal).not.toHaveBeenCalled();
});
