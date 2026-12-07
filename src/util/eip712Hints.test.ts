import type { ApiToken } from '../api/types';
import type { Account, SavedAddress } from '../global/types';
import type { Eip712HintContext, Eip712TypedData } from './eip712Hints';

import { createWalletEip712HintResolver } from './eip712Hints';

const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const USDC_LOWER = USDC.toLowerCase();
const BASE_USDC = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
const UNLISTED = '0x52a047ee205701895ee06a375492490ec9c597ce';
const PERMIT2 = '0x000000000022d473030f116ddee9f6b43ac78ba3';
const SPENDER = '0xbadc0debadc0debadc0debadc0debadc0debadc0';
const OWN_ADDRESS = '0x7A16fF8270133F063aAb6C9977183D9e72835428';
const OTHER_ACCOUNT_ADDRESS = '0x1111111111111111111111111111111111111111';
const SAVED_ADDRESS = '0x2222222222222222222222222222222222222222';
const ETHEREUM_ROUTER = '0x66a9893cc07d91d95644aedd05d03f95e1dba8af';
const BASE_ROUTER = '0x6ff5693b99212da76ad316178a184ab56d299b43';

const UINT256_MAX = (2n ** 256n - 1n).toString();
const UINT160_MAX = (2n ** 160n - 1n).toString();
const UINT48_MAX = (2n ** 48n - 1n).toString();

const TOKEN_PERMISSIONS = [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }];
const PERMIT_TRANSFER_FROM = [
  { name: 'permitted', type: 'TokenPermissions' },
  { name: 'spender', type: 'address' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];
const PERMIT_DETAILS = [
  { name: 'token', type: 'address' },
  { name: 'amount', type: 'uint160' },
  { name: 'expiration', type: 'uint48' },
  { name: 'nonce', type: 'uint48' },
];
const ERC2612_PERMIT = [
  { name: 'owner', type: 'address' },
  { name: 'spender', type: 'address' },
  { name: 'value', type: 'uint256' },
  { name: 'nonce', type: 'uint256' },
  { name: 'deadline', type: 'uint256' },
];

function buildToken(chain: ApiToken['chain'], tokenAddress: string, symbol: string, decimals: number): ApiToken {
  return {
    tokenId: `${chain}:${tokenAddress}`, chain, tokenAddress, symbol, decimals, name: symbol, isFromBackend: true,
  };
}

function buildTokens(...tokens: ApiToken[]) {
  return Object.fromEntries(tokens.map((token) => [token.tokenId, token]));
}

const TOKENS = buildTokens(
  buildToken('ethereum', USDC, 'USDC', 6),
  buildToken('base', BASE_USDC, 'USDC', 6),
);

const ACCOUNTS: Record<string, Account> = {
  current: {
    type: 'mnemonic', title: 'Main', byChain: { ethereum: { address: OWN_ADDRESS }, base: { address: OWN_ADDRESS } },
  },
  other: { type: 'mnemonic', title: 'Savings', byChain: { ethereum: { address: OTHER_ACCOUNT_ADDRESS } } },
} as Record<string, Account>;

const SAVED_ADDRESSES: SavedAddress[] = [{ name: 'Exchange', address: SAVED_ADDRESS, chain: 'ethereum' }];

const CONTEXT: Eip712HintContext = {
  tokensByTokenId: TOKENS,
  operationChain: 'ethereum',
  currentAccountId: 'current',
  accounts: ACCOUNTS,
  savedAddresses: SAVED_ADDRESSES,
};

const PERMIT2_DOMAIN = { name: 'Permit2', chainId: '1', verifyingContract: PERMIT2 };

function permit2Transfer(overrides: Partial<Eip712TypedData> = {}): Eip712TypedData {
  return {
    domain: PERMIT2_DOMAIN,
    types: { PermitTransferFrom: PERMIT_TRANSFER_FROM, TokenPermissions: TOKEN_PERMISSIONS },
    primaryType: 'PermitTransferFrom',
    ...overrides,
  };
}

function getField(
  typedData: Eip712TypedData,
  typeName: string,
  fieldName: string,
  struct: Record<string, unknown>,
  context = CONTEXT,
) {
  const field = typedData.types[typeName].find(({ name }) => name === fieldName)!;
  return createWalletEip712HintResolver(typedData, context).getFieldHint(typeName, field, struct[fieldName], struct);
}

describe('createWalletEip712HintResolver', () => {
  describe('Permit2 transfer of 100 USDC', () => {
    const typedData = permit2Transfer();
    const permitted = { token: USDC_LOWER, amount: '100000000' };
    const message = { permitted, spender: SPENDER, nonce: '0', deadline: '4102444800' };

    it('names the network of the domain', () => {
      expect(createWalletEip712HintResolver(typedData, CONTEXT).getDomainHint('chainId'))
        .toEqual({ kind: 'network', chain: 'ethereum', isTestnet: false });
    });

    it('names the Permit2 contract', () => {
      expect(createWalletEip712HintResolver(typedData, CONTEXT).getDomainHint('verifyingContract'))
        .toEqual({ kind: 'name', name: 'Uniswap Permit2' });
    });

    it('shows the ticker of the token and the amount in its units', () => {
      expect(getField(typedData, 'TokenPermissions', 'token', permitted)).toEqual({ kind: 'token', symbol: 'USDC' });
      expect(getField(typedData, 'TokenPermissions', 'amount', permitted))
        .toEqual({ kind: 'amount', amount: '100', symbol: 'USDC' });
    });

    it('reads an amount sent as hex, a number or a bigint', () => {
      for (const amount of ['0x5f5e100', 100000000, 100000000n]) {
        expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount }))
          .toEqual({ kind: 'amount', amount: '100', symbol: 'USDC' });
      }
    });

    it('keeps the fraction of an amount exact', () => {
      expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount: '1' }))
        .toEqual({ kind: 'amount', amount: '0.000001', symbol: 'USDC' });
    });

    it('keeps an amount exact for a token with more decimals than a division keeps', () => {
      const context = { ...CONTEXT, tokensByTokenId: buildTokens(buildToken('ethereum', USDC, 'BIG', 24)) };
      expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount: '9999' }, context))
        .toEqual({ kind: 'amount', amount: '0.000000000000000000009999', symbol: 'BIG' });
      const whole = { token: USDC_LOWER, amount: `5${'0'.repeat(24)}` };
      expect(getField(typedData, 'TokenPermissions', 'amount', whole, context))
        .toEqual({ kind: 'amount', amount: '5', symbol: 'BIG' });
    });

    it('shows the deadline as a time', () => {
      expect(getField(typedData, 'PermitTransferFrom', 'deadline', message))
        .toEqual({ kind: 'time', timestamp: 4102444800000 });
    });

    it('adds nothing to the nonce and to an unknown spender', () => {
      expect(getField(typedData, 'PermitTransferFrom', 'nonce', message)).toBeUndefined();
      expect(getField(typedData, 'PermitTransferFrom', 'spender', message)).toBeUndefined();
    });
  });

  describe('token lookup', () => {
    const typedData = permit2Transfer();

    it('adds nothing for a token outside the list', () => {
      const permitted = { token: UNLISTED, amount: '5000000000000000000' };
      expect(getField(typedData, 'TokenPermissions', 'token', permitted)).toBeUndefined();
      expect(getField(typedData, 'TokenPermissions', 'amount', permitted)).toBeUndefined();
    });

    it('ignores a token the wallet learned from its own contract', () => {
      const context = {
        ...CONTEXT,
        tokensByTokenId: buildTokens({ ...buildToken('ethereum', UNLISTED, 'USDC', 6), isFromBackend: undefined }),
      };
      const permitted = { token: UNLISTED, amount: '100000000' };
      expect(getField(typedData, 'TokenPermissions', 'token', permitted, context)).toBeUndefined();
      expect(getField(typedData, 'TokenPermissions', 'amount', permitted, context)).toBeUndefined();
    });

    it('does not take a token of another chain at the same address', () => {
      const context = { ...CONTEXT, tokensByTokenId: buildTokens(buildToken('base', USDC, 'FAKE', 18)) };
      const permitted = { token: USDC_LOWER, amount: '100000000' };
      expect(getField(typedData, 'TokenPermissions', 'token', permitted, context)).toBeUndefined();
      expect(getField(typedData, 'TokenPermissions', 'amount', permitted, context)).toBeUndefined();
    });

    it('adds nothing when the domain names no chain', () => {
      const chainless = permit2Transfer({ domain: { name: 'Permit2', verifyingContract: PERMIT2 } });
      const permitted = { token: USDC_LOWER, amount: '100000000' };
      expect(getField(chainless, 'TokenPermissions', 'token', permitted)).toBeUndefined();
      expect(getField(chainless, 'TokenPermissions', 'amount', permitted)).toBeUndefined();
    });

    it('adds nothing for a testnet domain', () => {
      const testnet = permit2Transfer({ domain: { ...PERMIT2_DOMAIN, chainId: '84532' } });
      const permitted = { token: BASE_USDC, amount: '100000000' };
      expect(createWalletEip712HintResolver(testnet, CONTEXT).getDomainHint('chainId'))
        .toEqual({ kind: 'network', chain: 'base', isTestnet: true });
      expect(getField(testnet, 'TokenPermissions', 'token', permitted)).toBeUndefined();
      expect(getField(testnet, 'TokenPermissions', 'amount', permitted)).toBeUndefined();
    });

    it('adds nothing when the list holds two tokens that differ only in the case of the address', () => {
      const context = {
        ...CONTEXT,
        tokensByTokenId: buildTokens(
          buildToken('ethereum', USDC, 'USDC', 6), buildToken('ethereum', USDC_LOWER, 'USDC', 18),
        ),
      };
      const permitted = { token: USDC_LOWER, amount: '100000000' };
      expect(getField(typedData, 'TokenPermissions', 'token', permitted, context)).toBeUndefined();
      expect(getField(typedData, 'TokenPermissions', 'amount', permitted, context)).toBeUndefined();
    });

    it('adds nothing for an unknown chain id', () => {
      const unknownChain = permit2Transfer({ domain: { ...PERMIT2_DOMAIN, chainId: '31337' } });
      expect(createWalletEip712HintResolver(unknownChain, CONTEXT).getDomainHint('chainId')).toBeUndefined();
      expect(getField(unknownChain, 'TokenPermissions', 'token', { token: USDC_LOWER, amount: '1' })).toBeUndefined();
    });
  });

  describe('amount recognition', () => {
    it('leaves the amount of an unknown struct alone and still names its token', () => {
      const typedData: Eip712TypedData = {
        domain: { name: 'Some Vault', chainId: '1', verifyingContract: OTHER_ACCOUNT_ADDRESS },
        types: { Order: [...TOKEN_PERMISSIONS, { name: 'deadline', type: 'uint256' }] },
        primaryType: 'Order',
      };
      const message = { token: USDC_LOWER, amount: '100000000', deadline: '21480000' };
      expect(getField(typedData, 'Order', 'token', message)).toEqual({ kind: 'token', symbol: 'USDC' });
      expect(getField(typedData, 'Order', 'amount', message)).toBeUndefined();
    });

    it('does not trust Permit2 struct names under another verifying contract', () => {
      const typedData = permit2Transfer({ domain: { ...PERMIT2_DOMAIN, verifyingContract: SPENDER } });
      expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount: '100000000' }))
        .toBeUndefined();
    });

    it('does not take a TokenPermissions with other fields for the Permit2 one', () => {
      const typedData = permit2Transfer({
        types: {
          PermitTransferFrom: PERMIT_TRANSFER_FROM,
          TokenPermissions: [...TOKEN_PERMISSIONS, { name: 'scale', type: 'uint256' }],
        },
      });
      expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount: '100000000', scale: '1' }))
        .toBeUndefined();
    });

    it('reads a Permit2 allowance', () => {
      const typedData = permit2Transfer({
        types: {
          PermitSingle: [
            { name: 'details', type: 'PermitDetails' },
            { name: 'spender', type: 'address' },
            { name: 'sigDeadline', type: 'uint256' },
          ],
          PermitDetails: PERMIT_DETAILS,
        },
        primaryType: 'PermitSingle',
      });
      const details = { token: USDC_LOWER, amount: '2500000', expiration: '1830000000', nonce: '0' };
      expect(getField(typedData, 'PermitDetails', 'amount', details))
        .toEqual({ kind: 'amount', amount: '2.5', symbol: 'USDC' });
      expect(getField(typedData, 'PermitDetails', 'expiration', details))
        .toEqual({ kind: 'time', timestamp: 1830000000000 });
      expect(getField(typedData, 'PermitDetails', 'nonce', details)).toBeUndefined();
      expect(getField(typedData, 'PermitSingle', 'sigDeadline', { sigDeadline: '1830000000' }))
        .toEqual({ kind: 'time', timestamp: 1830000000000 });
      expect(getField(typedData, 'PermitSingle', 'spender', { spender: ETHEREUM_ROUTER }))
        .toEqual({ kind: 'name', name: 'Uniswap Universal Router' });
    });

    it('reads an ERC-2612 permit of a listed token', () => {
      const typedData: Eip712TypedData = {
        domain: { name: 'USD Coin', version: '2', chainId: '1', verifyingContract: USDC },
        types: { Permit: ERC2612_PERMIT },
        primaryType: 'Permit',
      };
      const message = {
        owner: OWN_ADDRESS.toLowerCase(), spender: SPENDER, value: '2500000', nonce: '7', deadline: '1830000000',
      };
      const resolver = createWalletEip712HintResolver(typedData, CONTEXT);
      expect(resolver.getDomainHint('verifyingContract')).toEqual({ kind: 'token', symbol: 'USDC' });
      expect(getField(typedData, 'Permit', 'value', message))
        .toEqual({ kind: 'amount', amount: '2.5', symbol: 'USDC' });
      expect(getField(typedData, 'Permit', 'owner', message)).toEqual({ kind: 'ownAddress' });
      expect(getField(typedData, 'Permit', 'nonce', message)).toBeUndefined();
    });

    it('does not read a Permit of another shape or one that is not the primary type', () => {
      const daiPermit = [
        { name: 'holder', type: 'address' },
        { name: 'spender', type: 'address' },
        { name: 'nonce', type: 'uint256' },
        { name: 'expiry', type: 'uint256' },
        { name: 'value', type: 'uint256' },
      ];
      const domain = { name: 'USD Coin', chainId: '1', verifyingContract: USDC };
      const dai: Eip712TypedData = { domain, types: { Permit: daiPermit }, primaryType: 'Permit' };
      expect(getField(dai, 'Permit', 'value', { value: '1' })).toBeUndefined();
      const nested: Eip712TypedData = {
        domain,
        types: { Wrapper: [{ name: 'permit', type: 'Permit' }], Permit: ERC2612_PERMIT },
        primaryType: 'Wrapper',
      };
      expect(getField(nested, 'Permit', 'value', { value: '2500000' })).toBeUndefined();
    });

    it('reads the maximum as unlimited, with or without a known token', () => {
      const typedData = permit2Transfer({
        types: { TokenPermissions: TOKEN_PERMISSIONS, PermitDetails: PERMIT_DETAILS },
      });
      expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount: UINT256_MAX }))
        .toEqual({ kind: 'unlimited' });
      expect(getField(typedData, 'PermitDetails', 'amount', { token: UNLISTED, amount: UINT160_MAX }))
        .toEqual({ kind: 'unlimited' });
    });

    it('keeps a huge amount below the maximum of its type as an amount', () => {
      const typedData = permit2Transfer({
        types: { TokenPermissions: TOKEN_PERMISSIONS, PermitDetails: PERMIT_DETAILS },
      });
      const belowUint160Max = (2n ** 160n - 2n).toString();

      expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount: (2n ** 128n).toString() }))
        .toEqual({ kind: 'amount', amount: '340282366920938463463374607431768.211456', symbol: 'USDC' });
      expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount: UINT160_MAX }))
        .toMatchObject({ kind: 'amount', symbol: 'USDC' });
      expect(getField(typedData, 'PermitDetails', 'amount', { token: USDC_LOWER, amount: belowUint160Max }))
        .toMatchObject({ kind: 'amount', symbol: 'USDC' });
      expect(getField(typedData, 'PermitDetails', 'amount', { token: UNLISTED, amount: belowUint160Max }))
        .toBeUndefined();
    });

    it('adds nothing for an amount that is not a whole non-negative number', () => {
      const typedData = permit2Transfer();
      const amounts = ['', '-1', '1.5', '1e6', ' 100', '0x', {}, [], undefined, 1.5, -1, Number.NaN, '9'.repeat(200)];
      for (const amount of amounts) {
        expect(getField(typedData, 'TokenPermissions', 'amount', { token: USDC_LOWER, amount })).toBeUndefined();
      }
    });
  });

  describe('time recognition', () => {
    const typedData: Eip712TypedData = {
      domain: { name: 'Some Vault', chainId: '1' },
      types: {
        Order: [
          { name: 'deadline', type: 'uint256' },
          { name: 'validUntil', type: 'uint64' },
          { name: 'validAfter', type: 'uint256' },
          { name: 'expiration', type: 'uint48' },
          { name: 'nonce', type: 'uint256' },
          { name: 'expiry', type: 'string' },
          { name: 'Deadline', type: 'uint' },
        ],
      },
      primaryType: 'Order',
    };

    it('shows a value in the range of Unix seconds as a time', () => {
      expect(getField(typedData, 'Order', 'validUntil', { validUntil: '1830000000' }))
        .toEqual({ kind: 'time', timestamp: 1830000000000 });
      expect(getField(typedData, 'Order', 'validAfter', { validAfter: 1830000000 }))
        .toEqual({ kind: 'time', timestamp: 1830000000000 });
      expect(getField(typedData, 'Order', 'Deadline', { Deadline: '1830000000' }))
        .toEqual({ kind: 'time', timestamp: 1830000000000 });
    });

    it('adds nothing for a block number, milliseconds or zero', () => {
      for (const deadline of ['21480000', '450000000', '1830000000000', '0', String(2 ** 32)]) {
        expect(getField(typedData, 'Order', 'deadline', { deadline })).toBeUndefined();
      }
    });

    it('reads the maximum of the field type as no expiry', () => {
      expect(getField(typedData, 'Order', 'deadline', { deadline: UINT256_MAX })).toEqual({ kind: 'noExpiry' });
      expect(getField(typedData, 'Order', 'expiration', { expiration: UINT48_MAX })).toEqual({ kind: 'noExpiry' });
      expect(getField(typedData, 'Order', 'deadline', { deadline: UINT48_MAX })).toBeUndefined();
      expect(getField(typedData, 'Order', 'validAfter', { validAfter: UINT256_MAX })).toBeUndefined();
    });

    it('adds nothing to a field too narrow to hold a time', () => {
      const narrow: Eip712TypedData = {
        domain: { name: 'Some Vault', chainId: '1' },
        types: { Order: [{ name: 'expiry', type: 'uint16' }, { name: 'validTo', type: 'uint32' }] },
        primaryType: 'Order',
      };
      expect(getField(narrow, 'Order', 'expiry', { expiry: '65535' })).toBeUndefined();
      expect(getField(narrow, 'Order', 'validTo', { validTo: '1830000000' }))
        .toEqual({ kind: 'time', timestamp: 1830000000000 });
    });

    it('goes by the name and the type of the field', () => {
      expect(getField(typedData, 'Order', 'nonce', { nonce: '1830000000' })).toBeUndefined();
      expect(getField(typedData, 'Order', 'expiry', { expiry: '1830000000' })).toBeUndefined();
    });
  });

  describe('addresses', () => {
    const typedData: Eip712TypedData = {
      domain: { name: 'Some Vault', chainId: '1' },
      types: { Order: [{ name: 'to', type: 'address' }, { name: 'note', type: 'string' }] },
      primaryType: 'Order',
    };

    it('marks the address of the signing account', () => {
      expect(getField(typedData, 'Order', 'to', { to: OWN_ADDRESS })).toEqual({ kind: 'ownAddress' });
      expect(getField(typedData, 'Order', 'to', { to: OWN_ADDRESS.toLowerCase() })).toEqual({ kind: 'ownAddress' });
    });

    it('names another account of the wallet and a saved address', () => {
      expect(getField(typedData, 'Order', 'to', { to: OTHER_ACCOUNT_ADDRESS }))
        .toEqual({ kind: 'name', name: 'Savings' });
      expect(getField(typedData, 'Order', 'to', { to: SAVED_ADDRESS })).toEqual({ kind: 'name', name: 'Exchange' });
    });

    it('does not name an address after a temporary account, which a link opens under a title of its own', () => {
      const linkAddress = '0xBADC0DE000000000000000000000000000000001';
      const accounts = {
        ...ACCOUNTS,
        link: { type: 'view', isTemporary: true, title: 'Uniswap', byChain: { ethereum: { address: linkAddress } } },
      } as Record<string, Account>;

      expect(getField(typedData, 'Order', 'to', { to: linkAddress }, { ...CONTEXT, accounts })).toBeUndefined();
    });

    it('does not carry a saved address over to another chain', () => {
      const base = { ...typedData, domain: { name: 'Some Vault', chainId: '8453' } };
      expect(getField(base, 'Order', 'to', { to: SAVED_ADDRESS })).toBeUndefined();
    });

    it('names a router only on the chain where it is deployed', () => {
      expect(getField(typedData, 'Order', 'to', { to: ETHEREUM_ROUTER }))
        .toEqual({ kind: 'name', name: 'Uniswap Universal Router' });
      expect(getField(typedData, 'Order', 'to', { to: BASE_ROUTER })).toBeUndefined();
    });

    it('falls back to the chain of the request for the own address when the domain names none', () => {
      const chainless = { ...typedData, domain: { name: 'Some Vault' } };
      expect(getField(chainless, 'Order', 'to', { to: OWN_ADDRESS })).toEqual({ kind: 'ownAddress' });
      expect(getField(chainless, 'Order', 'to', { to: ETHEREUM_ROUTER })).toBeUndefined();
    });

    it('adds nothing for a value that is not an address or a field that is not one', () => {
      for (const to of ['', '0x', OWN_ADDRESS.slice(2), `${OWN_ADDRESS}00`, 'vitalik.eth', 1, {}, undefined]) {
        expect(getField(typedData, 'Order', 'to', { to })).toBeUndefined();
      }
      expect(getField(typedData, 'Order', 'note', { note: OWN_ADDRESS })).toBeUndefined();
    });
  });

  it('adds nothing to the other domain fields', () => {
    const resolver = createWalletEip712HintResolver(permit2Transfer(), CONTEXT);
    expect(resolver.getDomainHint('name')).toBeUndefined();
    expect(resolver.getDomainHint('salt')).toBeUndefined();
    const unreadable = permit2Transfer({ domain: { ...PERMIT2_DOMAIN, chainId: 'mainnet' } });
    expect(createWalletEip712HintResolver(unreadable, CONTEXT).getDomainHint('chainId')).toBeUndefined();
  });

  it('reads a chain id sent as a number or as hex', () => {
    for (const chainId of [1, '0x1', 1n]) {
      const typedData = permit2Transfer({ domain: { ...PERMIT2_DOMAIN, chainId } });
      expect(createWalletEip712HintResolver(typedData, CONTEXT).getDomainHint('chainId'))
        .toEqual({ kind: 'network', chain: 'ethereum', isTestnet: false });
    }
  });

  it('works without any wallet data', () => {
    const typedData = permit2Transfer();
    const permitted = { token: USDC_LOWER, amount: '100000000' };
    const context = { tokensByTokenId: {} };
    expect(getField(typedData, 'TokenPermissions', 'token', permitted, context)).toBeUndefined();
    expect(getField(typedData, 'TokenPermissions', 'amount', permitted, context)).toBeUndefined();
    expect(getField(typedData, 'PermitTransferFrom', 'spender', { spender: OWN_ADDRESS }, context)).toBeUndefined();
  });
});
