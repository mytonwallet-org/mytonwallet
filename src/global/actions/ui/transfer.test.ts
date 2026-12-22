import './transfer';

import type { GlobalState } from '../../types';
import { TransferState } from '../../types';

import { addActionHandler, setGlobal } from '../../index';

jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
  getActions: jest.fn(() => ({})),
}));

type ActionHandler = (global: GlobalState, actions: AnyLiteral, payload?: AnyLiteral) => GlobalState;

function getHandler(name: string): ActionHandler {
  const call = (addActionHandler as jest.Mock).mock.calls.find(([actionName]) => actionName === name);
  return call![1] as ActionHandler;
}

function confirm(shouldRequireFreshAuth: boolean) {
  const actions = { submitTransfer: jest.fn() };
  const global = {
    currentTransfer: { state: TransferState.Confirm, tokenId: 'ton:native', shouldRequireFreshAuth },
    enclaveSession: { token: 'passcode:aa', validUntil: Date.now() + 60_000 },
  } as unknown as GlobalState;

  const result = getHandler('submitTransferConfirm')(global, actions);

  return { result, actions };
}

describe('submitTransferConfirm', () => {
  it('closes a revoked return before asking for the passcode', () => {
    const actions = { showError: jest.fn() };
    const global = {
      currentTransfer: {
        state: TransferState.Confirm, tokenId: 'ton:native', testCardReturnAddress: 'nft',
        nfts: [{ address: 'nft', chain: 'ton' }],
      },
      byAccountId: {},
    } as unknown as GlobalState;

    getHandler('submitTransferConfirm')(global, actions);

    expect((setGlobal as jest.Mock).mock.lastCall[0].currentTransfer.state).toBe(TransferState.None);
    expect(actions.showError).toHaveBeenCalledWith({ error: 'This action is no longer available.' });
  });

  it('sends with the Remember Passcode window', () => {
    const { result, actions } = confirm(false);

    expect(actions.submitTransfer).toHaveBeenCalledWith({ enclaveToken: 'passcode:aa' });
    expect(result.currentTransfer.state).toBe(TransferState.Confirm);
  });

  // The recipient and the amount of such a transfer were chosen outside the app
  it('asks for the passcode for a transfer opened from a deeplink, a QR code or the agent', () => {
    const { result, actions } = confirm(true);

    expect(actions.submitTransfer).not.toHaveBeenCalled();
    expect(result.currentTransfer.state).toBe(TransferState.Password);
  });
});
