import type { ApiForeignStakingPromotion, ApiInfoBannerPromotion } from '../../api/types';
import type { Account, AccountSettings, AccountState, GlobalState } from '../types';

import { TONCOIN } from '../../config';
import { RESERVE_KEY_BANNER_ID } from '../helpers/reserveKey';
import { INITIAL_STATE } from '../initialState';
import {
  selectCurrentAccountHomeBanners,
  selectCurrentAccountStakingBanners,
  selectReserveKeyAddress,
  selectReserveKeyPublication,
  selectReserveKeyWarningAddress,
} from './banners';

const ACCOUNT_ID = '0-mainnet';
const WALLET = 'wallet';

const RESTAKE = buildHomeBanner('foreign-staking:ton');
const SERVER = buildHomeBanner('server-earn');
const FOREIGN = buildStakingBanner('foreign-staking:ton:tonstakers', RESTAKE.id);

describe('selectReserveKeyWarningAddress', () => {
  it.each([
    { balance: 0n, expected: undefined },
    { balance: 9_999_999n, expected: undefined },
    { balance: 10_000_000n, expected: WALLET },
  ])('invites only a wallet that can pay for the record: $balance', ({ balance, expected }) => {
    const global = buildReserveKeyGlobal({ balances: { byTokenId: { [TONCOIN.tokenId]: balance } } });

    expect(selectReserveKeyWarningAddress(global)).toBe(expected);
  });

  it.each([
    { settings: { dismissedHomeBannerIds: [RESERVE_KEY_BANNER_ID] }, name: 'closed the invitation' },
    { settings: { reserveKeyRegistration: { address: WALLET, bodyHash: 'body', submittedAt: 1 } }, name: 'sent it' },
    { settings: { reserveKeyRegistration: { address: WALLET, bodyHash: 'body', txHash: 'tx' } }, name: 'has it' },
  ])('leaves out a wallet that $name', ({ settings }) => {
    const global = buildReserveKeyGlobal({ balances: { byTokenId: { [TONCOIN.tokenId]: 10_000_000n } } }, settings);

    expect(selectReserveKeyWarningAddress(global)).toBeUndefined();
  });

  it.each([
    { reserveKeyRecord: undefined, name: 'the record lookup has not answered' },
    { reserveKeyRecord: { address: 'other-wallet', hasRecord: false }, name: 'the answer is for another address' },
    { reserveKeyRecord: { address: WALLET, hasRecord: true }, name: 'a wallet of its key has a record' },
  ])('leaves out a wallet while $name', ({ reserveKeyRecord }) => {
    const balances = { byTokenId: { [TONCOIN.tokenId]: 10_000_000n } };
    const global = buildReserveKeyGlobal({ balances, reserveKeyRecord });

    expect(selectReserveKeyWarningAddress(global)).toBeUndefined();
  });

  it('invites a wallet whose record was prepared here but never sent', () => {
    const global = buildReserveKeyGlobal(
      { balances: { byTokenId: { [TONCOIN.tokenId]: 10_000_000n } } },
      { reserveKeyRegistration: { address: WALLET, bodyHash: 'body' } },
    );

    expect(selectReserveKeyWarningAddress(global)).toBe(WALLET);
  });
});

describe('selectReserveKeyAddress', () => {
  it('gives the settings entry to a wallet that cannot pay for the record yet', () => {
    const global = buildReserveKeyGlobal({ balances: { byTokenId: { [TONCOIN.tokenId]: 0n } } });

    expect(selectReserveKeyAddress(global)).toBe(WALLET);
    expect(selectReserveKeyWarningAddress(global)).toBeUndefined();
  });

  it.each([
    { support: undefined, expected: undefined },
    { support: { address: WALLET, isSupported: false }, expected: undefined },
    { support: { address: 'previous-version', isSupported: true }, expected: undefined },
    { support: { address: WALLET, isSupported: true }, expected: WALLET },
  ])('follows what the SDK said for this address: $support', ({ support, expected }) => {
    const global = buildReserveKeyGlobal({ reserveKeySupport: support });

    expect(selectReserveKeyAddress(global)).toBe(expected);
  });

  it.each(['inProgress', 'readyToFinish'] as const)('leaves out a wallet that cannot send while 2FA removal is %s', (
    phase,
  ) => {
    const global = buildReserveKeyGlobal({ mfaRecovery: { phase, blockedUntil: 0, isGasSufficient: true } });

    expect(selectReserveKeyAddress(global)).toBeUndefined();
  });
});

describe('selectReserveKeyPublication', () => {
  it('returns the record only for the address that can publish it', () => {
    const publication = { address: WALLET, bodyHash: 'body' };
    const foreign = { address: 'previous-version', bodyHash: 'body' };

    expect(selectReserveKeyPublication(buildReserveKeyGlobal({}, { reserveKeyRegistration: publication })))
      .toBe(publication);
    expect(selectReserveKeyPublication(buildReserveKeyGlobal({}, { reserveKeyRegistration: foreign })))
      .toBeUndefined();
  });
});

describe('selectCurrentAccountHomeBanners', () => {
  it('keeps the SDK order and leaves out the dismissed banners', () => {
    const global = buildGlobal({
      accountState: { banners: { home: [RESTAKE, SERVER], staking: [FOREIGN] } },
      settings: { dismissedHomeBannerIds: [RESTAKE.id] },
    });

    expect(selectCurrentAccountHomeBanners(global)).toEqual([SERVER]);
  });

  it('returns the same array while the inputs stay the same', () => {
    const global = buildGlobal({
      accountState: { banners: { home: [RESTAKE, SERVER], staking: [FOREIGN] } },
      settings: { dismissedHomeBannerIds: [SERVER.id] },
    });

    expect(selectCurrentAccountHomeBanners(global)).toBe(selectCurrentAccountHomeBanners(global));
  });

  it('hides the linked banner only when all its staking banners are unstaked', () => {
    const other = buildStakingBanner('foreign-staking:ton:other', RESTAKE.id);
    const banners = { home: [RESTAKE], staking: [FOREIGN, other] };

    const partly = buildGlobal({ accountState: { banners, submittedForeignStakingIds: [FOREIGN.id] } });
    const fully = buildGlobal({ accountState: { banners, submittedForeignStakingIds: [FOREIGN.id, other.id] } });

    expect(selectCurrentAccountHomeBanners(partly)).toEqual([RESTAKE]);
    expect(selectCurrentAccountHomeBanners(fully)).toBeUndefined();
  });

  it('shows nothing for a view account and on testnet', () => {
    const accountState = { banners: { home: [SERVER], staking: [] } };

    expect(selectCurrentAccountHomeBanners(buildGlobal({ accountState, accountType: 'view' }))).toBeUndefined();
    expect(selectCurrentAccountHomeBanners(buildGlobal({ accountState, isTestnet: true }))).toBeUndefined();
  });
});

describe('selectCurrentAccountStakingBanners', () => {
  it('returns the same array while the inputs stay the same', () => {
    const global = buildGlobal({ accountState: { banners: { home: [RESTAKE], staking: [FOREIGN] } } });

    expect(selectCurrentAccountStakingBanners(global)).toEqual([FOREIGN]);
    expect(selectCurrentAccountStakingBanners(global)).toBe(selectCurrentAccountStakingBanners(global));
  });

  it('leaves out the unstaked banners', () => {
    const global = buildGlobal({
      accountState: { banners: { home: [RESTAKE], staking: [FOREIGN] }, submittedForeignStakingIds: [FOREIGN.id] },
    });

    expect(selectCurrentAccountStakingBanners(global)).toEqual([]);
  });
});

function buildGlobal({
  accountState,
  settings,
  accountType = 'mnemonic',
  isTestnet,
}: {
  accountState: AccountState;
  settings?: AccountSettings;
  accountType?: Account['type'];
  isTestnet?: boolean;
}): GlobalState {
  return {
    ...INITIAL_STATE,
    currentAccountId: ACCOUNT_ID,
    accounts: { byId: { [ACCOUNT_ID]: { type: accountType, byChain: {} } as unknown as Account } },
    byAccountId: { [ACCOUNT_ID]: accountState },
    settings: {
      ...INITIAL_STATE.settings,
      isTestnet,
      byAccountId: settings ? { [ACCOUNT_ID]: settings } : {},
    },
  };
}

function buildReserveKeyGlobal(accountState: AccountState, settings?: AccountSettings) {
  const global = buildGlobal({
    accountState: {
      reserveKeySupport: { address: WALLET, isSupported: true },
      reserveKeyRecord: { address: WALLET, hasRecord: false },
      ...accountState,
    },
    settings,
  });
  global.accounts!.byId[ACCOUNT_ID].byChain.ton = { version: 'W5', address: WALLET };

  return global;
}

function buildHomeBanner(id: string): ApiInfoBannerPromotion {
  return {
    id,
    kind: 'infoBanner',
    infoBanner: {
      title: id,
      description: id,
      actionButton: { title: 'Restake Now', onClickAction: 'openEarn' },
    },
  };
}

function buildStakingBanner(id: string, linkedBannerId: string): ApiForeignStakingPromotion {
  return {
    id,
    kind: 'foreignStaking',
    foreignStaking: {
      chain: 'ton',
      providerName: 'tonstakers',
      amount: '0.099',
      symbol: 'GRAM',
      apy: 3,
      stakingApy: 4,
    },
    infoBanner: {
      title: id,
      description: id,
      actionButton: {
        title: 'Unstake',
        onClickAction: 'unstakeForeign',
        chain: 'ton',
        providerName: 'tonstakers',
      },
    },
    linkedBannerId,
  };
}
