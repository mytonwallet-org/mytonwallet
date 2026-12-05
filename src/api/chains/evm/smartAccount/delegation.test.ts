import { getEvmDelegationAddress } from '../approvals';
import { ALCHEMY_7702_DELEGATEE_ADDRESSES } from './constants';
import {
  isAlchemy7702Delegated,
  resolveBatchDelegation,
} from './delegation';

jest.mock('../approvals', () => ({
  getEvmDelegationAddress: jest.fn(),
}));

const mockedGetEvmDelegationAddress = jest.mocked(getEvmDelegationAddress);

const CHAIN = 'ethereum' as const;
const NETWORK = 'testnet' as const;
const ADDRESS = '0x1111111111111111111111111111111111111111';
const FOREIGN_DELEGATE = '0x000000009B1D0aF20D8C6d0A44e162d11F9b8f00';
const ALCHEMY_DELEGATE = [...ALCHEMY_7702_DELEGATEE_ADDRESSES][0];

describe('isAlchemy7702Delegated', () => {
  it('returns true when the EOA is delegated to an Alchemy SemiModularAccount7702', async () => {
    mockedGetEvmDelegationAddress.mockResolvedValue(ALCHEMY_DELEGATE);

    await expect(isAlchemy7702Delegated(CHAIN, NETWORK, ADDRESS)).resolves.toBe(true);
  });

  it('returns false when the EOA has no delegation', async () => {
    mockedGetEvmDelegationAddress.mockResolvedValue(undefined);

    await expect(isAlchemy7702Delegated(CHAIN, NETWORK, ADDRESS)).resolves.toBe(false);
  });
});

describe('resolveBatchDelegation', () => {
  it('requests an Alchemy delegate when the EOA has none', () => {
    expect(resolveBatchDelegation(undefined)).toEqual({ shouldDelegate: true });
  });

  it('skips a new delegation when the EOA already uses Alchemy', () => {
    expect(resolveBatchDelegation(ALCHEMY_DELEGATE)).toEqual({ shouldDelegate: false });
  });

  it('replaces a foreign delegate with Alchemy', () => {
    expect(resolveBatchDelegation(FOREIGN_DELEGATE)).toEqual({ shouldDelegate: true });
  });
});
