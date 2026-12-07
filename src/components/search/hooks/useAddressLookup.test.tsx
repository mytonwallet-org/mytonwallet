import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { ApiAddressInfo, ApiChain } from '../../../api/types';
import type { Account } from '../../../global/types';

import Deferred from '../../../util/Deferred';
import { callApi } from '../../../api';
import useAddressLookup from './useAddressLookup';

jest.mock('../../../api', () => ({ callApi: jest.fn() }));
const mockLoadTokenByAddress = jest.fn();
jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  getPromiseActions: () => ({ loadTokenByAddress: mockLoadTokenByAddress }),
}));

// Teact renders a state change on the next frame
const RENDER_DELAY_MS = 50;
const LOOKUP_DELAY_MS = 200;

const TON_ADDRESS = `UQ${'A'.repeat(46)}`;
const OTHER_TON_ADDRESS = `UQ${'B'.repeat(46)}`;
const EVM_ADDRESS = `0x${'a'.repeat(40)}`;
const ACCOUNT_CHAINS: Account['byChain'] = { ton: { address: `UQ${'C'.repeat(46)}` } };

const callApiMock = jest.mocked(callApi);

let lookup: ReturnType<typeof useAddressLookup>;

function Harness({ address }: { address: string }) {
  lookup = useAddressLookup('mainnet', address, ACCOUNT_CHAINS);
  return undefined;
}

describe('useAddressLookup', () => {
  let root: HTMLDivElement;

  async function render(address: string) {
    TeactDOM.render(<Harness address={address} />, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
  }

  beforeEach(() => {
    jest.useFakeTimers();
    root = document.createElement('div');
    document.body.append(root);
    callApiMock.mockReset();
    callApiMock.mockImplementation(((_name: string, _chain: ApiChain, _network: string, address: string) => (
      Promise.resolve({ resolvedAddress: address })
    )) as never);
    mockLoadTokenByAddress.mockReset();
    mockLoadTokenByAddress.mockResolvedValue(undefined);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    root.remove();
    jest.useRealTimers();
  });

  it('looks the address up as a wallet and as a token once it stays the same for 200 ms', async () => {
    await render(TON_ADDRESS);
    expect(lookup.isLoading).toBe(true);

    await jest.advanceTimersByTimeAsync(LOOKUP_DELAY_MS - 2 * RENDER_DELAY_MS);
    expect(callApiMock).not.toHaveBeenCalled();
    expect(mockLoadTokenByAddress).not.toHaveBeenCalled();

    await jest.advanceTimersByTimeAsync(2 * RENDER_DELAY_MS);
    expect(callApiMock.mock.calls).toEqual([['getAddressInfo', 'ton', 'mainnet', TON_ADDRESS]]);
    expect(mockLoadTokenByAddress).toHaveBeenCalledWith({ chain: 'ton', address: TON_ADDRESS });
    expect(lookup).toEqual({
      isLoading: false,
      isSlow: false,
      externalWallet: {
        kind: 'externalWallet', chain: 'ton', address: TON_ADDRESS, addressName: undefined, domain: undefined,
      },
    });
  });

  it('cancels the lookup when the address changes before the delay ends', async () => {
    await render(TON_ADDRESS);
    await jest.advanceTimersByTimeAsync(LOOKUP_DELAY_MS / 2);
    await render(OTHER_TON_ADDRESS);
    await jest.advanceTimersByTimeAsync(2 * LOOKUP_DELAY_MS);

    expect(callApiMock.mock.calls).toEqual([['getAddressInfo', 'ton', 'mainnet', OTHER_TON_ADDRESS]]);
    expect(mockLoadTokenByAddress.mock.calls).toEqual([[{ chain: 'ton', address: OTHER_TON_ADDRESS }]]);
    expect(lookup.externalWallet).toMatchObject({ address: OTHER_TON_ADDRESS });
  });

  it('drops the answer for an address that has changed while it was looked up', async () => {
    const firstAnswer = new Deferred<ApiAddressInfo>();
    callApiMock.mockImplementationOnce(() => firstAnswer.promise);

    await render(TON_ADDRESS);
    await jest.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);
    await render(OTHER_TON_ADDRESS);
    await jest.advanceTimersByTimeAsync(LOOKUP_DELAY_MS);

    const expectedLookup = {
      isLoading: false,
      isSlow: false,
      externalWallet: expect.objectContaining({ address: OTHER_TON_ADDRESS }),
    };
    expect(lookup).toEqual(expectedLookup);

    firstAnswer.resolve({ resolvedAddress: TON_ADDRESS });
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(lookup).toEqual(expectedLookup);
  });

  it('takes the first network in the address order that resolves an address valid in several networks', async () => {
    callApiMock.mockImplementation(((_name: string, chain: ApiChain) => Promise.resolve(
      chain === 'ethereum' ? { error: 'InvalidAddress' } : { resolvedAddress: EVM_ADDRESS, addressName: 'Vitalik' },
    )) as never);

    await render(EVM_ADDRESS);
    await jest.advanceTimersByTimeAsync(LOOKUP_DELAY_MS + RENDER_DELAY_MS);

    expect(callApiMock.mock.calls.length).toBeGreaterThan(2);
    expect(mockLoadTokenByAddress).not.toHaveBeenCalled();
    expect(lookup.externalWallet).toEqual({
      kind: 'externalWallet', chain: 'base', address: EVM_ADDRESS, addressName: 'Vitalik', domain: undefined,
    });
  });

  it('waits before showing the loading skeleton again when returning to a slow address', async () => {
    const firstAnswer = new Deferred<ApiAddressInfo>();
    const nextAnswer = new Deferred<ApiAddressInfo>();
    callApiMock.mockImplementationOnce(() => firstAnswer.promise)
      .mockResolvedValueOnce({ resolvedAddress: OTHER_TON_ADDRESS })
      .mockImplementationOnce(() => nextAnswer.promise);

    await render(TON_ADDRESS);
    await jest.advanceTimersByTimeAsync(400 + RENDER_DELAY_MS);
    expect(lookup.isSlow).toBe(true);
    firstAnswer.resolve({ resolvedAddress: TON_ADDRESS });
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);

    await render(OTHER_TON_ADDRESS);
    await jest.advanceTimersByTimeAsync(LOOKUP_DELAY_MS + RENDER_DELAY_MS);
    expect(lookup.externalWallet?.address).toBe(OTHER_TON_ADDRESS);

    await render(TON_ADDRESS);
    expect(lookup).toMatchObject({ isLoading: true, isSlow: false });
    await jest.advanceTimersByTimeAsync(400 + RENDER_DELAY_MS);
    expect(lookup.isSlow).toBe(true);
    nextAnswer.resolve({ resolvedAddress: TON_ADDRESS });
    await jest.advanceTimersByTimeAsync(RENDER_DELAY_MS);
    expect(lookup).toMatchObject({ isLoading: false, isSlow: false });
  });

  it('shows no wallet when no network resolves the address or the request fails', async () => {
    callApiMock.mockResolvedValueOnce(undefined);

    await render(TON_ADDRESS);
    await jest.advanceTimersByTimeAsync(LOOKUP_DELAY_MS + RENDER_DELAY_MS);

    expect(lookup).toEqual({ isLoading: false, isSlow: false, externalWallet: undefined });
  });

  it('sends no request for an empty address', async () => {
    await render('');
    await jest.advanceTimersByTimeAsync(5 * LOOKUP_DELAY_MS);

    expect(lookup.isLoading).toBe(false);
    expect(callApiMock).not.toHaveBeenCalled();
    expect(mockLoadTokenByAddress).not.toHaveBeenCalled();
  });
});
