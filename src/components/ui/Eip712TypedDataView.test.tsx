import type { TypedDataField } from 'ethers';
import { TypedDataEncoder } from 'ethers';
import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import type { Eip712TypedDataViewProps } from './Eip712TypedDataView';

import Eip712TypedDataView, { formatEip712HintTime } from './Eip712TypedDataView';

jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));

const USDC_ADDRESS = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const SALT = `0x${'5a'.repeat(32)}`;

const PERMIT_TYPES = {
  Permit: [
    { name: 'owner', type: 'address' },
    { name: 'spender', type: 'address' },
    { name: 'value', type: 'uint256' },
    { name: 'nonce', type: 'uint256' },
    { name: 'deadline', type: 'uint256' },
  ],
};

const PERMIT_MESSAGE = {
  owner: `0x${'11'.repeat(20)}`,
  spender: `0x${'22'.repeat(20)}`,
  value: '1000000',
  nonce: '0',
  deadline: '1893456000',
};

const DECLARES_NAME_VERSION_CHAIN_ID = [
  { name: 'name', type: 'string' },
  { name: 'version', type: 'string' },
  { name: 'chainId', type: 'uint256' },
];

describe('Eip712TypedDataView', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('shows a verifyingContract and salt that types.EIP712Domain does not declare', () => {
    renderPermit({
      domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: USDC_ADDRESS, salt: SALT },
      types: { EIP712Domain: DECLARES_NAME_VERSION_CHAIN_ID, ...PERMIT_TYPES },
    });

    expect(getDomainRows(root)).toEqual([
      ['name', 'USD Coin'],
      ['version', '2'],
      ['chainId', '1'],
      ['verifyingContract', USDC_ADDRESS],
      ['salt', SALT],
    ]);
  });

  it.each([
    {
      title: 'undeclared verifyingContract',
      domain: { name: 'USD Coin', version: '2', chainId: 1, verifyingContract: USDC_ADDRESS },
      declared: DECLARES_NAME_VERSION_CHAIN_ID,
    },
    {
      title: 'undeclared salt',
      domain: { name: 'USD Coin', salt: SALT },
      declared: [{ name: 'name', type: 'string' }],
    },
    {
      title: 'declared fields missing from domain',
      domain: { name: 'USD Coin' },
      declared: [...DECLARES_NAME_VERSION_CHAIN_ID, { name: 'verifyingContract', type: 'address' }],
    },
    {
      title: 'null and undefined domain fields',
      // eslint-disable-next-line no-null/no-null -- dApps send JSON nulls
      domain: { name: 'USD Coin', version: null, chainId: undefined, verifyingContract: USDC_ADDRESS },
      declared: DECLARES_NAME_VERSION_CHAIN_ID,
    },
    {
      title: 'domain keys out of EIP-712 order and no EIP712Domain type',
      domain: { salt: SALT, verifyingContract: USDC_ADDRESS, chainId: '0x1', name: 'USD Coin' },
      declared: undefined,
    },
  ])('shows exactly the domain fields ethers signs: $title', ({ domain, declared }) => {
    renderPermit({
      domain,
      types: declared ? { EIP712Domain: declared, ...PERMIT_TYPES } : PERMIT_TYPES,
    });

    const signedDomainFields: TypedDataField[] = TypedDataEncoder
      .getPayload(domain, PERMIT_TYPES, PERMIT_MESSAGE).types.EIP712Domain;

    expect(getDomainRows(root).map(([name]) => name)).toEqual(signedDomainFields.map(({ name }) => name));
  });

  describe('readable hints', () => {
    const PERMIT2_ADDRESS = '0x000000000022d473030f116ddee9f6b43ac78ba3';
    const SIGNER_ADDRESS = `0x${'ab'.repeat(20)}`;
    const PERMIT2_REQUEST = {
      domain: { name: 'Permit2', chainId: '1', verifyingContract: PERMIT2_ADDRESS },
      types: {
        PermitTransferFrom: [
          { name: 'permitted', type: 'TokenPermissions' },
          { name: 'spender', type: 'address' },
          { name: 'nonce', type: 'uint256' },
          { name: 'deadline', type: 'uint256' },
        ],
        TokenPermissions: [{ name: 'token', type: 'address' }, { name: 'amount', type: 'uint256' }],
      },
      primaryType: 'PermitTransferFrom',
      message: {
        permitted: { token: USDC_ADDRESS.toLowerCase(), amount: '100000000' },
        spender: SIGNER_ADDRESS,
        nonce: '0',
        deadline: '4102444800',
      },
    };
    const USDC_TOKEN = {
      tokenId: `ethereum:${USDC_ADDRESS}`,
      chain: 'ethereum' as const,
      tokenAddress: USDC_ADDRESS,
      symbol: 'USDC',
      name: 'USD Coin',
      decimals: 6,
      isFromBackend: true,
    };
    const UINT160_MAX = (2n ** 160n - 1n).toString();
    const UINT48_MAX = (2n ** 48n - 1n).toString();
    const HINT_CONTEXT = {
      tokensByTokenId: { [USDC_TOKEN.tokenId]: USDC_TOKEN },
      currentAccountId: 'current',
      accounts: { current: { type: 'mnemonic' as const, byChain: { ethereum: { address: SIGNER_ADDRESS } } } },
    };

    it('shows the amount in token units and the deadline as a date beside the raw values', () => {
      TeactDOM.render(<Eip712TypedDataView {...PERMIT2_REQUEST} hintContext={HINT_CONTEXT} />, root);

      expect(getHintsByValue(root)).toEqual({
        1: 'Ethereum',
        [PERMIT2_ADDRESS]: 'Uniswap Permit2',
        [USDC_ADDRESS.toLowerCase()]: 'USDC',
        100000000: '100 USDC',
        [SIGNER_ADDRESS]: 'Your address',
        4102444800: expect.stringMatching(/\b2100\b|\b2099\b/),
      });
    });

    it('reads the value and its hint as two words', () => {
      TeactDOM.render(<Eip712TypedDataView {...PERMIT2_REQUEST} hintContext={HINT_CONTEXT} />, root);

      expect(root.textContent).toContain('100000000 100 USDC');
    });

    it('keeps every raw value on screen', () => {
      TeactDOM.render(<Eip712TypedDataView {...PERMIT2_REQUEST} hintContext={HINT_CONTEXT} />, root);

      for (const raw of [PERMIT2_ADDRESS, USDC_ADDRESS.toLowerCase(), '100000000', SIGNER_ADDRESS, '4102444800']) {
        expect(root.textContent).toContain(raw);
      }
    });

    it('adds nothing for a token outside the list and for a value that is no time', () => {
      const message = {
        ...PERMIT2_REQUEST.message,
        permitted: { token: `0x${'cd'.repeat(20)}`, amount: '100000000' },
        spender: `0x${'ef'.repeat(20)}`,
        deadline: '21480000',
      };
      TeactDOM.render(<Eip712TypedDataView {...PERMIT2_REQUEST} message={message} hintContext={HINT_CONTEXT} />, root);

      expect(getHintsByValue(root)).toEqual({ 1: 'Ethereum', [PERMIT2_ADDRESS]: 'Uniswap Permit2' });
    });

    it('shows an unlimited allowance and its missing expiry in words', () => {
      const request = {
        ...PERMIT2_REQUEST,
        types: {
          PermitSingle: [{ name: 'details', type: 'PermitDetails' }, { name: 'sigDeadline', type: 'uint256' }],
          PermitDetails: [
            { name: 'token', type: 'address' },
            { name: 'amount', type: 'uint160' },
            { name: 'expiration', type: 'uint48' },
            { name: 'nonce', type: 'uint48' },
          ],
        },
        primaryType: 'PermitSingle',
        message: {
          details: { token: USDC_ADDRESS, amount: UINT160_MAX, expiration: UINT48_MAX, nonce: '0' },
          sigDeadline: '21480000',
        },
      };
      TeactDOM.render(<Eip712TypedDataView {...request} hintContext={HINT_CONTEXT} />, root);

      expect(getHintsByValue(root)).toMatchObject({ [UINT160_MAX]: 'Unlimited', [UINT48_MAX]: 'No expiry' });
      expect(getHintsByValue(root)).not.toHaveProperty('21480000');
    });

    it('marks a testnet in the name of the network', () => {
      const domain = { ...PERMIT2_REQUEST.domain, chainId: '84532' };
      TeactDOM.render(<Eip712TypedDataView {...PERMIT2_REQUEST} domain={domain} hintContext={HINT_CONTEXT} />, root);

      const hints = getHintsByValue(root);
      expect(hints).toMatchObject({ 84532: 'Base Testnet' });
      expect(Object.values(hints)).not.toContain('USDC');
      expect(Object.values(hints)).not.toContain('100 USDC');
    });

    it('adds a hint to each item of a list', () => {
      const request = {
        domain: { name: 'Some Vault', chainId: '1' },
        types: { Batch: [{ name: 'to', type: 'address[]' }, { name: 'deadline', type: 'uint256[]' }] },
        primaryType: 'Batch',
        message: { to: [SIGNER_ADDRESS, `0x${'ef'.repeat(20)}`], deadline: ['4102444800', '21480000'] },
      };
      TeactDOM.render(<Eip712TypedDataView {...request} hintContext={HINT_CONTEXT} />, root);

      expect(getHintsByValue(root)).toEqual({
        1: 'Ethereum',
        [SIGNER_ADDRESS]: 'Your address',
        4102444800: expect.stringContaining('years'),
      });
    });

    it('keeps the values on screen when a hint cannot be worked out', () => {
      const request = {
        domain: { name: 'Some Vault', chainId: '1' },
        types: { Order: [{ name: 5 as unknown as string, type: 'uint256' }, { name: 'to', type: 'address' }] },
        primaryType: 'Order',
        message: { 5: '1830000000', to: SIGNER_ADDRESS },
      };
      TeactDOM.render(<Eip712TypedDataView {...request} hintContext={HINT_CONTEXT} />, root);

      expect(root.textContent).toContain('1830000000');
      expect(getHintsByValue(root)).toEqual({ 1: 'Ethereum', [SIGNER_ADDRESS]: 'Your address' });
    });

    it('adds nothing without wallet data', () => {
      TeactDOM.render(<Eip712TypedDataView {...PERMIT2_REQUEST} />, root);

      expect(getHintsByValue(root)).toEqual({});
    });
  });

  describe('formatEip712HintTime', () => {
    const NOW = Date.UTC(2026, 10, 24, 12);

    it('prints the year of a date in the current year and how far ahead it is', () => {
      const text = formatEip712HintTime('en', NOW + 5 * 24 * 3600 * 1000, NOW);

      expect(text).toContain('2026');
      expect(text).toContain('in 5 days');
    });

    it('says that a time has passed', () => {
      expect(formatEip712HintTime('en', NOW - 90 * 60 * 1000, NOW)).toMatch(/2026.*1 hour ago$/);
      expect(formatEip712HintTime('en', Date.UTC(2023, 10, 14), NOW)).toMatch(/2023.*3 years ago$/);
    });

    it('counts a time under a minute away in seconds, never as zero', () => {
      expect(formatEip712HintTime('en', NOW + 30 * 1000, NOW)).toMatch(/in 30 seconds$/);
      expect(formatEip712HintTime('en', NOW - 30 * 1000, NOW)).toMatch(/30 seconds ago$/);
      expect(formatEip712HintTime('en', NOW + 400, NOW)).toMatch(/in 1 second$/);
    });

    it('counts a far date in years', () => {
      expect(formatEip712HintTime('en', 4102444800000, NOW)).toMatch(/in 73 years$/);
    });
  });

  function renderPermit({ domain, types }: Pick<Eip712TypedDataViewProps, 'domain' | 'types'>) {
    TeactDOM.render(
      <Eip712TypedDataView domain={domain} types={types} primaryType="Permit" message={PERMIT_MESSAGE} />,
      root,
    );
  }
});

/** The hint of each value that has one, by the raw text it stands beside */
function getHintsByValue(root: HTMLElement): Record<string, string> {
  return Object.fromEntries(Array.from(root.querySelectorAll('span'))
    .filter((span) => span.previousSibling?.nodeType === Node.TEXT_NODE)
    .map((hint) => [getTextBefore(hint), hint.textContent ?? '']));
}

function getTextBefore(node: Node) {
  let text = '';
  for (let sibling = node.previousSibling; sibling?.nodeType === Node.TEXT_NODE; sibling = sibling.previousSibling) {
    text = `${sibling.textContent}${text}`;
  }

  return text.trim();
}

function getDomainRows(root: HTMLElement): Array<[string, string]> {
  const label = Array.from(root.querySelectorAll('p')).find((p) => p.textContent === 'EIP-712 domain');
  const struct = label?.nextElementSibling?.firstElementChild;

  return Array.from(struct?.children ?? []).map((row) => [
    row.children[0].textContent ?? '',
    row.children[1].textContent ?? '',
  ]);
}
