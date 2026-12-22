import '../../../tests/initFakeTimers';
import '../../global/actions/api/nfts';
import '../../global/actions/ui/cards';
import '../../global/actions/ui/transfer';
import '../../global/actions/ui/misc';

import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import { getGlobal, setGlobal } from '../../global';

import type { ApiNft } from '../../api/types';
import type { Account, GlobalState } from '../../global/types';
import { TransferState } from '../../global/types';

import { MW_CARDS_COLLECTION } from '../../config';
import { INITIAL_STATE } from '../../global/initialState';

import Actions from './Actions';

const ACCOUNT_ID = '0-mainnet';
const OWNER = 'UQABAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAZAm';
const CARD: ApiNft = {
  chain: 'ton',
  index: 1,
  address: 'EQACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAsoi',
  ownerAddress: OWNER,
  isOnSale: false,
  collectionAddress: MW_CARDS_COLLECTION,
  interface: 'default',
  metadata: {},
};
const ACCOUNT: Account = { type: 'mnemonic', byChain: { ton: { address: OWNER } } };

describe('test card returns in the NFT menu', () => {
  let root: HTMLDivElement;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, root);
    await jest.advanceTimersByTimeAsync(500);
    root.remove();
  });

  async function openMenu(nft = CARD, account = ACCOUNT, nftAddresses = [CARD.address], accountId = ACCOUNT_ID) {
    setGlobal({
      ...INITIAL_STATE,
      currentAccountId: accountId,
      accounts: { byId: { [accountId]: account } },
      byAccountId: {
        [accountId]: {
          nfts: { byAddress: { [nft.address]: nft } },
          config: { testCardReturns: { ownerAddress: OWNER, nftAddresses, expiresAt: Date.now() + 2000 } },
        },
      },
      currentTransfer: { ...INITIAL_STATE.currentTransfer, comment: 'previous', binPayload: 'previous' },
    } as GlobalState);
    TeactDOM.render(<Actions mediaId={nft.address} onClose={() => {}} />, root);
    await jest.advanceTimersByTimeAsync(100);
    root.querySelector('button')!.click();
    await jest.advanceTimersByTimeAsync(300);
    expect(root.textContent).toContain('Collection');
  }

  function findReturnButton() {
    return Array.from(root.querySelectorAll('button')).find((button) => button.textContent === 'Return Test Card');
  }

  it('opens a clean NFT draft with a fixed recipient and fresh authentication', async () => {
    await openMenu();
    expect(findReturnButton()).toBeDefined();
    findReturnButton()!.click();
    await jest.advanceTimersByTimeAsync(300);
    const { currentTransfer } = getGlobal();
    expect(currentTransfer).toMatchObject({
      state: TransferState.Initial,
      nfts: [CARD],
      testCardReturnAddress: CARD.address,
      toAddress: 'EQBZ_a1Jzr-HQCXsMN1JTSzdrh0aGHJ1V5BchkSq5a9kYol2',
      tokenId: 'ton:native',
      isTransferReadonly: true,
      shouldRequireFreshAuth: true,
    });
    expect(currentTransfer.comment).toBeUndefined();
    expect(currentTransfer.binPayload).toBeUndefined();
  });

  it('rejects a stale tap and removes the option on revocation', async () => {
    await openMenu();
    const button = findReturnButton()!;
    const state = getGlobal().byAccountId[ACCOUNT_ID];
    setGlobal({ ...getGlobal(), byAccountId: { [ACCOUNT_ID]: { ...state, config: {} } } });
    button.click();
    await jest.advanceTimersByTimeAsync(300);
    expect(getGlobal().currentTransfer.state).toBe(TransferState.None);
    expect(findReturnButton()).toBeUndefined();
  });

  it('hides the action when the permission expires while the menu is open', async () => {
    await openMenu();
    expect(findReturnButton()).toBeDefined();
    await jest.advanceTimersByTimeAsync(2000);
    expect(findReturnButton()).toBeUndefined();
  });

  it.each([
    { reason: 'a listed card', nft: { ...CARD, isOnSale: true } },
    { reason: 'a different owner', nft: { ...CARD, ownerAddress: 'other' } },
    { reason: 'an unknown owner', nft: { ...CARD, ownerAddress: undefined } },
    { reason: 'another collection', nft: { ...CARD, collectionAddress: 'other' } },
    { reason: 'another chain', nft: { ...CARD, chain: 'ethereum' as const } },
    { reason: 'a view wallet', account: { ...ACCOUNT, type: 'view' as const } },
    { reason: 'a different wallet', account: { ...ACCOUNT, byChain: { ton: { address: 'other' } } } },
    { reason: 'another NFT', addresses: ['EQADAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDA8id'] },
    { reason: 'testnet', accountId: '0-testnet' },
  ])('does not offer return for $reason', async ({ nft, account, addresses, accountId }) => {
    await openMenu(nft, account, addresses, accountId);
    expect(findReturnButton()).toBeUndefined();
  });
});
