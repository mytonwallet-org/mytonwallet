import './initial';

import { ApiCommonError, ApiTransactionError, EvmSmartAccountError } from '../../../api/types';

import { getActions, getGlobal, setGlobal } from '../../index';

jest.mock('../../../util/PostMessageConnector', () => ({
  createExtensionConnector: () => ({ init: jest.fn(), request: jest.fn() }),
}));
jest.mock('../../../util/windowProvider', () => ({ createWindowProviderForExtension: jest.fn() }));
jest.mock('../../../util/chunkLoading', () => ({ reportApiChunkLoadError: jest.fn() }));
jest.mock('../../../enclave', () => ({ enclave: {} }));
jest.mock('../../../util/agent/clearLegacyAgentStorage', () => ({ __esModule: true, default: jest.fn() }));
jest.mock('../../../util/notificationSound', () => ({ initializeSounds: jest.fn() }));

async function showError(error?: string) {
  await (getActions().showError({ error }) as unknown as Promise<void>);
  return getGlobal().dialogs.at(-1);
}

describe('showError', () => {
  beforeEach(() => {
    setGlobal({ ...getGlobal(), dialogs: [] });
  });

  it('asks to check the activity when the SDK cannot tell whether the transfer reached the network', async () => {
    await expect(showError(ApiTransactionError.UnsuccesfulTransfer)).resolves.toEqual({
      title: 'Check Your Activity',
      message: '$action_status_unknown_description',
    });
  });

  it('keeps the plain error for a failure whose outcome is known', async () => {
    await expect(showError(EvmSmartAccountError.UserOperationFailed)).resolves.toEqual({
      title: undefined,
      message: 'Transfer was unsuccessful. Try again later.',
    });
    await expect(showError(ApiCommonError.ServerError)).resolves.toEqual(expect.objectContaining({ title: undefined }));
  });
});
