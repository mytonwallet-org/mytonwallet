import { Address } from '@ton/core';

jest.mock('../../common/backend', () => ({ callBackendGet: jest.fn() }));
jest.mock('../../../util/logs', () => ({ logDebugError: jest.fn(), logDebug: jest.fn() }));

const ADDRESS = new Address(0, Buffer.alloc(32, 7)).toString({ bounceable: false, urlSafe: true });
const KNOWN_ADDRESS_LIST = {
  knownAddresses: {
    [new Address(0, Buffer.alloc(32, 7)).toString({ bounceable: true, urlSafe: true })]: {
      name: 'Exchange', isMemoRequired: true, isScam: false,
    },
  },
  scamMarkers: [],
  trustedSites: [],
  trustedCollections: [],
  tonNftSuperCollections: [],
};

describe('TON recipient flags from the known-address list', () => {
  beforeEach(() => {
    jest.resetModules();
  });

  async function loadModules() {
    const { callBackendGet } = await import('../../common/backend');
    const { tryUpdateKnownAddresses } = await import('../../common/addresses');
    const { checkToAddress } = await import('./transfer');

    return { callBackendGet: jest.mocked(callBackendGet), tryUpdateKnownAddresses, checkToAddress };
  }

  it('should mark the scam and memo flags unknown until the list loads', async () => {
    const { checkToAddress } = await loadModules();

    const result = await checkToAddress('mainnet', ADDRESS);

    expect(result).toMatchObject({ resolvedAddress: ADDRESS, isKnownAddressListMissing: true });
    expect(result).not.toHaveProperty('isMemoRequired', true);
  });

  it('should keep the flags unknown when the list request fails', async () => {
    const { callBackendGet, tryUpdateKnownAddresses, checkToAddress } = await loadModules();
    callBackendGet.mockRejectedValue(new Error('HTTP Error 502'));

    await tryUpdateKnownAddresses();

    expect(await checkToAddress('mainnet', ADDRESS)).toMatchObject({ isKnownAddressListMissing: true });
  });

  it('should report a required memo once the list loads, and keep it after a failed refresh', async () => {
    const { callBackendGet, tryUpdateKnownAddresses, checkToAddress } = await loadModules();
    callBackendGet.mockResolvedValueOnce(KNOWN_ADDRESS_LIST);
    await tryUpdateKnownAddresses();

    const loaded = await checkToAddress('mainnet', ADDRESS);
    expect(loaded).toMatchObject({ isMemoRequired: true, isScam: false });
    expect(loaded).not.toHaveProperty('isKnownAddressListMissing', true);

    callBackendGet.mockRejectedValueOnce(new Error('HTTP Error 502'));
    await tryUpdateKnownAddresses();

    expect(await checkToAddress('mainnet', ADDRESS)).toMatchObject({ isMemoRequired: true });
  });
});
