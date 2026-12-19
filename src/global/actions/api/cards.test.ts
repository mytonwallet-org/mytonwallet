import './cards';
import '../ui/cards';

import type { ApiCardInfo, ApiCardsInfo, ApiNft, ApiTransactionActivity } from '../../../api/types';
import type { AccountType, ActionPayloads, GlobalState } from '../../types';
import { MintCardState } from '../../types';

import { MW_CARDS_COLLECTION } from '../../../config';
import Deferred from '../../../util/Deferred';
import { callApi } from '../../../api';
import { addActionHandler, getActions, getGlobal, setGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';
import { switchAccountAndClearGlobal } from '../../reducers';

jest.mock('../../../util/langProvider', () => ({
  getTranslation: (key: string) => key === '$mint_card_result' ? 'Card will be **installed**' : key,
}));
jest.mock('../../../api', () => ({ callApi: jest.fn() }));
jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getActions: jest.fn(() => ({ showError: jest.fn() })),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
}));

type CheckMintStartHandler = (
  global: GlobalState,
  actions: object,
  payload: ActionPayloads['checkMintStart'],
) => GlobalState | undefined;
type StartCardMintingHandler = (
  global: GlobalState,
  actions: object,
  payload: ActionPayloads['startCardMinting'],
) => GlobalState | undefined;
type StartGaslessCardMintingHandler = (
  global: GlobalState,
  actions: GaslessActions,
  payload: ActionPayloads['startGaslessCardMinting'],
) => Promise<void>;
type GaslessActions = { showDialog: jest.Mock; showError: jest.Mock; authorizeDiesel: jest.Mock };
type CancelMintCardConfirmationHandler = (global: GlobalState) => GlobalState;
type SubmitMintCardHandler = (
  global: GlobalState,
  actions: { releaseEnclaveSession: jest.Mock; showToast: jest.Mock },
  payload: ActionPayloads['submitMintCard'],
) => Promise<void>;

function findHandler<T>(name: string) {
  return jest.mocked(addActionHandler).mock.calls.find(([handlerName]) => handlerName === name)![1] as T;
}

const checkMintStart = findHandler<CheckMintStartHandler>('checkMintStart');
const startCardMinting = findHandler<StartCardMintingHandler>('startCardMinting');
const cancelMintCardConfirmation = findHandler<CancelMintCardConfirmationHandler>('cancelMintCardConfirmation');
const submitMintCard = findHandler<SubmitMintCardHandler>('submitMintCard');
const openMintCardModal = findHandler<(global: GlobalState) => GlobalState>('openMintCardModal');
const closeMintCardModal = findHandler<(global: GlobalState) => GlobalState>('closeMintCardModal');
const startGaslessCardMinting = findHandler<StartGaslessCardMintingHandler>('startGaslessCardMinting');

const STARTS_AT = Date.UTC(2027, 0, 15, 8);
const OPEN_MODAL: GlobalState = { ...INITIAL_STATE, currentMintCard: { state: MintCardState.Initial } };

const ACCOUNT_ID = '0-mainnet';
const OTHER_ACCOUNT_ID = '1-mainnet';
const MINT_CARD_ADDRESS = 'EQBpst3ZWJ9Dqq5gE2YH-yPsFK_BqMOmgi7Z_qK6v7WbrPWv';
const MY_ADDRESS = 'EQCFVNlRb-NHHDQfv3Q9xvDXBLJlay855_xREsq5ZDX6KN-w';
const USDT_ADDRESS = 'EQCxE6mUtQJKFnGfaROTKOt1lZbDiiX1kCixRv7Nw2Id_sDs';
// The testnet USD₮ master as the backend names it, and the address the transfer sends it by
const USDT_TESTNET_ID_ADDRESS = 'EQD0GKBM8ZbryVk2aESmzfU6b9b_8era_IkvBSELujFZPnc4';
const USDT_TESTNET_ADDRESS = 'kQD0GKBM8ZbryVk2aESmzfU6b9b_8era_IkvBSELujFZPsyy';
const USDT_TIER: ApiCardInfo = { all: 100, notMinted: 10, price: 19.99, tokenAddress: USDT_ADDRESS };

const USDT_QUOTE = { type: 'gold', tokenId: `ton:${USDT_ADDRESS}`, amount: 19_990_000n } as const;

function buildGlobal(
  goldCardInfo: ApiCardInfo,
  isTestnet = false,
  accountType: AccountType = 'mnemonic',
  isMintGaslessEnabled?: boolean,
): GlobalState {
  const accountId = isTestnet ? '0-testnet' : ACCOUNT_ID;
  return {
    ...OPEN_MODAL,
    currentAccountId: accountId,
    settings: { ...INITIAL_STATE.settings, isTestnet },
    accounts: { byId: { [accountId]: { type: accountType, byChain: { ton: { address: 'EQ-account' } } } } },
    byAccountId: {
      [accountId]: { config: { cardsInfo: { gold: goldCardInfo } as ApiCardsInfo, isMintGaslessEnabled } },
    },
  };
}

describe('actions/api/cards', () => {
  it('requests a fresh quote when the mint opens with no cached tiers', () => {
    jest.mocked(callApi).mockClear();
    expect(openMintCardModal(INITIAL_STATE).currentMintCard?.state).toBe(MintCardState.Initial);
    expect(callApi).toHaveBeenCalledWith('pollAccountConfig');
    expect(callApi).toHaveBeenCalledTimes(1);
  });

  describe('checkMintStart', () => {
    beforeEach(() => {
      jest.mocked(callApi).mockClear();
    });

    it('polls the account config once per start time while the modal is open', () => {
      const checked = checkMintStart(OPEN_MODAL, {}, { startsAt: STARTS_AT })!;

      expect(checked.currentMintCard?.checkedMintStartsAt).toBe(STARTS_AT);
      expect(checkMintStart(checked, {}, { startsAt: STARTS_AT })).toBeUndefined();
      expect(callApi).toHaveBeenCalledTimes(1);
      expect(callApi).toHaveBeenCalledWith('pollAccountConfigAtMintStart');

      checkMintStart(checked, {}, { startsAt: STARTS_AT + 1000 });

      expect(callApi).toHaveBeenCalledTimes(2);
    });

    it('does nothing when the modal is closed', () => {
      expect(checkMintStart(INITIAL_STATE, {}, { startsAt: STARTS_AT })).toBeUndefined();
      expect(callApi).not.toHaveBeenCalled();
    });
  });

  describe('cancelMintCardConfirmation', () => {
    it('returns from the confirmation to the tier it was started from, with the modal open', () => {
      const confirming = startCardMinting(buildGlobal(USDT_TIER), {}, USDT_QUOTE)!;

      const returned = cancelMintCardConfirmation({
        ...confirming,
        currentMintCard: { ...confirming.currentMintCard, error: 'Wrong password' },
      });

      expect(returned.currentMintCard?.state).toBe(MintCardState.Initial);
      expect(returned.currentMintCard?.initialType).toBe('gold');
      expect(returned.currentMintCard?.error).toBeUndefined();
    });
  });

  describe('submitMintCard', () => {
    let store: GlobalState;
    const actions = { releaseEnclaveSession: jest.fn(), showToast: jest.fn() };

    beforeEach(() => {
      actions.showToast.mockClear();
      jest.mocked(callApi).mockReset();
      jest.mocked(callApi).mockResolvedValue({ activityId: 'activity' } as never);
      jest.mocked(getActions).mockReturnValue({ showError: jest.fn() } as never);
      jest.mocked(getGlobal).mockImplementation(() => store);
      jest.mocked(setGlobal).mockImplementation((next) => {
        store = next;
      });
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    async function pressAndConfirm(tokenId: string = USDT_QUOTE.tokenId) {
      store = startCardMinting(store, {}, { ...USDT_QUOTE, tokenId }) ?? store;
      await submitMintCard(store, actions, { enclaveToken: 'token' });
    }

    it('does not replace the price from the rendered button before confirmation', () => {
      store = buildGlobal({ ...USDT_TIER, price: 29.99 });
      expect(startCardMinting(store, {}, USDT_QUOTE)).toBeUndefined();
    });

    it('discards the expired quote and restores card selection without marking a mint pending', async () => {
      store = buildGlobal(USDT_TIER);
      jest.mocked(callApi).mockResolvedValueOnce({ error: 'MintCardQuoteExpired' } as never);
      await pressAndConfirm();

      expect(actions.showToast).not.toHaveBeenCalled();
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
      expect(store.currentMintCard?.payment).toBeUndefined();
      expect(store.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('refuses to switch tokens between render and tap even for the same base amount', () => {
      store = buildGlobal(USDT_TIER);
      expect(startCardMinting(store, {}, { ...USDT_QUOTE, tokenId: 'ton:native' })).toBeUndefined();
    });

    it.each(['mnemonic', 'hardware'] as const)('sends GRAM without a jetton master via %s', async (accountType) => {
      store = buildGlobal({ all: 100, notMinted: 2, price: 1.25, paymentTokenId: 'ton:native' }, false, accountType);
      store = startCardMinting(store, {}, { type: 'gold', tokenId: 'ton:native', amount: 1_250_000_000n })!;
      const isHardware = accountType === 'hardware';
      expect(store.currentMintCard?.state).toBe(isHardware ? MintCardState.ConnectHardware : MintCardState.Password);
      await submitMintCard(store, actions, isHardware ? undefined : { enclaveToken: 'token' });
      expect(jest.mocked(callApi).mock.calls[0]).toStrictEqual(['submitTransfer', 'ton', {
        accountId: ACCOUNT_ID,
        enclaveToken: isHardware ? undefined : 'token',
        mintCardType: 'gold',
        toAddress: MINT_CARD_ADDRESS,
        amount: 1_250_000_000n,
        payload: { type: 'comment', text: 'Mint card' },
      }]);
    });

    it('sends USD₮ by its master address to a tier priced in it', async () => {
      store = buildGlobal(USDT_TIER);
      jest.spyOn(Date, 'now').mockReturnValue(1_700_000_000_500);

      await pressAndConfirm();

      expect(callApi).toHaveBeenCalledTimes(1);
      expect(callApi).toHaveBeenCalledWith('submitTransfer', 'ton', {
        accountId: ACCOUNT_ID,
        enclaveToken: 'token',
        mintCardType: 'gold',
        toAddress: MINT_CARD_ADDRESS,
        amount: 19_990_000n,
        tokenAddress: USDT_ADDRESS,
        payload: { type: 'comment', text: 'Mint card' },
      });
      expect(store.currentMintCard).toBeUndefined();
      expect(actions.showToast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Card will be installed' }));
      expect(store.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBe(1_700_000_000_500);
    });

    it('does not wait for a card paid by a request the second factor may still decline', async () => {
      store = buildGlobal(USDT_TIER);
      jest.mocked(callApi).mockResolvedValueOnce({ mfaRequestHash: 'mfa-request' } as never);

      await pressAndConfirm();

      expect(actions.showToast).not.toHaveBeenCalled();
      expect(store.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
    });

    it('sends what the button showed through the Ledger of a hardware account', async () => {
      store = buildGlobal(USDT_TIER, false, 'hardware');

      store = startCardMinting(store, {}, USDT_QUOTE)!;

      expect(store.currentMintCard?.state).toBe(MintCardState.ConnectHardware);

      await submitMintCard(store, actions, undefined);

      expect(callApi).toHaveBeenCalledTimes(1);
      expect(callApi).toHaveBeenCalledWith('submitTransfer', 'ton', {
        accountId: ACCOUNT_ID,
        enclaveToken: undefined,
        mintCardType: 'gold',
        toAddress: MINT_CARD_ADDRESS,
        amount: 19_990_000n,
        tokenAddress: USDT_ADDRESS,
        payload: { type: 'comment', text: 'Mint card' },
      });
      expect(store.currentMintCard).toBeUndefined();
      expect(actions.showToast).toHaveBeenCalledWith(expect.objectContaining({ message: 'Card will be installed' }));
      expect(store.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toEqual(expect.any(Number));
    });

    it('never opens a GRAM confirmation on testnet', () => {
      store = buildGlobal({ all: 100, notMinted: 2, price: 1.25, paymentTokenId: 'ton:native' }, true);
      expect(startCardMinting(store, {}, { type: 'gold', tokenId: 'ton:native', amount: 1_250_000_000n }))
        .toBeUndefined();
    });

    it('sends testnet USD₮ on a testnet account', async () => {
      store = buildGlobal({ ...USDT_TIER, tokenAddress: USDT_TESTNET_ID_ADDRESS }, true);

      await pressAndConfirm(`ton:${USDT_TESTNET_ID_ADDRESS}`);

      expect(callApi).toHaveBeenCalledWith('submitTransfer', 'ton', expect.objectContaining({
        accountId: '0-testnet',
        amount: 19_990_000n,
        tokenAddress: USDT_TESTNET_ADDRESS,
      }));
    });

    it('sends what the button showed when a new account config arrives before the confirmation', async () => {
      store = buildGlobal(USDT_TIER);
      store = startCardMinting(store, {}, USDT_QUOTE)!;
      store = {
        ...store,
        byAccountId: {
          [ACCOUNT_ID]: { config: { cardsInfo: { gold: { ...USDT_TIER, price: 29.99 } } as ApiCardsInfo } },
        },
      };

      await submitMintCard(store, actions, { enclaveToken: 'token' });

      expect(callApi).toHaveBeenCalledWith('submitTransfer', 'ton', expect.objectContaining({
        amount: 19_990_000n,
        tokenAddress: USDT_ADDRESS,
      }));
    });

    it('sends nothing after the account switches before the confirmation', async () => {
      store = buildGlobal(USDT_TIER);
      store = startCardMinting(store, {}, USDT_QUOTE)!;
      store = switchAccountAndClearGlobal(store, OTHER_ACCOUNT_ID);

      await submitMintCard(store, actions, { enclaveToken: 'token' });

      expect(callApi).not.toHaveBeenCalled();
      expect(store.currentMintCard).toBeUndefined();
    });

    it('keeps the mint with its account when the account switches while the payment is sent', async () => {
      store = buildGlobal(USDT_TIER);
      store = startCardMinting(store, {}, USDT_QUOTE)!;
      const sent = new Deferred<{ activityId: string }>();
      jest.mocked(callApi).mockReturnValueOnce(sent.promise as never);

      const submitted = submitMintCard(store, actions, { enclaveToken: 'token' });
      store = switchAccountAndClearGlobal(store, OTHER_ACCOUNT_ID);
      sent.resolve({ activityId: 'activity' });
      await submitted;

      expect(actions.showToast).not.toHaveBeenCalled();
      expect(store.currentMintCard).toBeUndefined();
      expect(store.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toEqual(expect.any(Number));
    });

    it('ends the mint of the paying account with a card that came while the payment was sent', async () => {
      const PAID_AT = 1_700_000_000_500;
      const card = {
        chain: 'ton', interface: 'default', index: 0, address: 'EQ-minted-card', isOnSale: false,
        collectionAddress: MW_CARDS_COLLECTION, metadata: { mtwCardType: 'gold' },
      } as ApiNft;
      const delivery: ApiTransactionActivity = {
        kind: 'transaction', id: 'minted-card-hash', timestamp: PAID_AT + 1000, amount: 0n, fromAddress: 'EQ-minter',
        toAddress: 'EQ-account', normalizedAddress: 'EQ-minter', fee: 0n, tokenId: 'ton:native', isIncoming: true,
        status: 'completed', nft: card,
      };
      const installActions = { setCardBackgroundNft: jest.fn(), installAccentColorFromNft: jest.fn() };
      jest.mocked(getActions).mockReturnValue(installActions as never);
      jest.spyOn(Date, 'now').mockReturnValue(PAID_AT);
      store = buildGlobal(USDT_TIER);
      store = startCardMinting(store, {}, USDT_QUOTE)!;
      const sent = new Deferred<{ activityId: string }>();
      jest.mocked(callApi).mockReturnValueOnce(sent.promise as never);

      const submitted = submitMintCard(store, actions, { enclaveToken: 'token' });
      store = switchAccountAndClearGlobal(store, OTHER_ACCOUNT_ID);
      store = {
        ...store,
        byAccountId: {
          ...store.byAccountId,
          [ACCOUNT_ID]: {
            ...store.byAccountId[ACCOUNT_ID],
            activities: { byId: { [delivery.id]: delivery }, idsMain: [delivery.id] },
          },
        },
      };
      sent.resolve({ activityId: 'activity' });
      await submitted;

      expect(store.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toBeUndefined();
      expect(installActions.setCardBackgroundNft).toHaveBeenCalledWith({ nft: card, accountId: ACCOUNT_ID });
    });

    it('leaves the modal closed when it is closed while the payment is sent', async () => {
      store = buildGlobal(USDT_TIER);
      store = startCardMinting(store, {}, USDT_QUOTE)!;
      const sent = new Deferred<{ activityId: string }>();
      jest.mocked(callApi).mockReturnValueOnce(sent.promise as never);

      const submitted = submitMintCard(store, actions, { enclaveToken: 'token' });
      store = { ...store, currentMintCard: undefined };
      sent.resolve({ activityId: 'activity' });
      await submitted;

      expect(actions.showToast).not.toHaveBeenCalled();
      expect(store.currentMintCard).toBeUndefined();
      expect(store.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toEqual(expect.any(Number));
    });

    it('leaves a mint started again while the payment is sent at its confirmation', async () => {
      store = buildGlobal(USDT_TIER);
      store = startCardMinting(store, {}, USDT_QUOTE)!;
      const sent = new Deferred<{ activityId: string }>();
      jest.mocked(callApi).mockReturnValueOnce(sent.promise as never);

      const submitted = submitMintCard(store, actions, { enclaveToken: 'token' });
      store = startCardMinting({ ...store, currentMintCard: { state: MintCardState.Initial } }, {}, USDT_QUOTE)!;
      sent.resolve({ activityId: 'activity' });
      await submitted;

      expect(store.currentMintCard?.state).toBe(MintCardState.Password);
      expect(store.byAccountId[ACCOUNT_ID].cardMintSubmittedAt).toEqual(expect.any(Number));
    });

    it.each([
      ['no token', { all: 100, notMinted: 10, price: 100 }],
      // eslint-disable-next-line no-null/no-null -- the backend may send null for a tier that names no token
      ['a null token address', { ...USDT_TIER, tokenAddress: null as unknown as string }],
      ['MY', { ...USDT_TIER, price: 100, tokenAddress: MY_ADDRESS }],
      ['an empty token address', { ...USDT_TIER, tokenAddress: '' }],
      ['another jetton', { ...USDT_TIER, tokenAddress: 'EQAIb6KmdfdDR7CN1GBqVJuP25iCnLKCvBlJ07Evuu2dzP5f' }],
      ['a number for a token address', { ...USDT_TIER, tokenAddress: 42 as unknown as string }],
    ])('does not start minting a tier that names %s', (_, cardInfo) => {
      store = buildGlobal(cardInfo);

      expect(startCardMinting(store, {}, USDT_QUOTE)).toBeUndefined();
    });

    it.each([
      ['has sold out', { ...USDT_TIER, notMinted: 0 }],
      ['waits for its mint start', { ...USDT_TIER, notMinted: 0, startsAt: '2027-01-15T08:00:00Z' }],
    ])('does not start minting a tier that %s since the button was shown', (_, cardInfo) => {
      store = buildGlobal(cardInfo);

      expect(startCardMinting(store, {}, USDT_QUOTE)).toBeUndefined();
    });
  });

  describe('startGaslessCardMinting', () => {
    let store: GlobalState;
    const actions = { showDialog: jest.fn(), showError: jest.fn(), authorizeDiesel: jest.fn() };
    const enclaveActions = { releaseEnclaveSession: jest.fn(), showToast: jest.fn() };
    // 0.03 USD₮ for the fee, as `/diesel/estimate` quotes it for a jetton transfer
    const AVAILABLE_DIESEL = {
      status: 'available', amount: 30_000n, nativeAmount: 18_000_000n, remainingFee: 0n, realFee: 3_000_000n,
    } as const;
    const GASLESS_FEE = {
      isGasless: true,
      canTransferFullBalance: false,
      fullFee: { precision: 'lessThan', terms: { token: 30_000n }, nativeSum: 18_000_000n },
      realFee: { precision: 'approximate', terms: { token: 30_000n }, nativeSum: 3_000_000n },
    } as const;

    beforeEach(() => {
      jest.mocked(callApi).mockReset();
      Object.values(actions).forEach((action) => action.mockReset());
      jest.mocked(getActions).mockReturnValue(actions as never);
      jest.mocked(getGlobal).mockImplementation(() => store);
      jest.mocked(setGlobal).mockImplementation((next) => {
        store = next;
      });
    });

    function mockDraft(result: object | undefined) {
      jest.mocked(callApi).mockResolvedValueOnce(result as never);
    }

    it('pays the fee in USD₮ when the tier allows gasless and the SDK finds a diesel', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(callApi).toHaveBeenCalledWith('checkTransactionDraft', 'ton', {
        accountId: ACCOUNT_ID,
        toAddress: MINT_CARD_ADDRESS,
        amount: 19_990_000n,
        tokenAddress: USDT_ADDRESS,
        payload: { type: 'comment', text: 'Mint card' },
        allowGasless: true,
      });
      expect(store.currentMintCard?.state).toBe(MintCardState.Password);
      expect(store.currentMintCard?.explainedFee).toBe(GASLESS_FEE);

      jest.mocked(callApi).mockResolvedValueOnce({ activityId: 'activity' } as never);
      await submitMintCard(store, enclaveActions, { enclaveToken: 'token' });

      expect(callApi).toHaveBeenLastCalledWith('submitTransfer', 'ton', {
        mintCardType: 'gold',
        accountId: ACCOUNT_ID,
        enclaveToken: 'token',
        toAddress: MINT_CARD_ADDRESS,
        amount: 19_990_000n,
        tokenAddress: USDT_ADDRESS,
        payload: { type: 'comment', text: 'Mint card' },
        fee: 18_000_000n,
        realFee: 3_000_000n,
        isGasless: true,
        dieselAmount: 30_000n,
        isGaslessWithStars: false,
        noFeeCheck: true,
      });
    });

    it.each([
      ['sold out', { ...USDT_TIER, notMinted: 0 }],
      ['waiting for its start', { ...USDT_TIER, notMinted: 0, startsAt: new Date(STARTS_AT).toISOString() }],
    ])('checks no diesel and opens no confirmation for a tier %s', async (_, cardInfo) => {
      store = buildGlobal(cardInfo, false, 'mnemonic', true);

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(callApi).not.toHaveBeenCalled();
      expect(actions.showDialog).not.toHaveBeenCalled();
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
    });

    it('marks a fee paid in Telegram stars and takes no USD₮ for it', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({ diesel: { ...AVAILABLE_DIESEL, status: 'stars-fee', amount: 2n }, explainedFee: GASLESS_FEE });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);
      jest.mocked(callApi).mockResolvedValueOnce({ activityId: 'activity' } as never);
      await submitMintCard(store, enclaveActions, { enclaveToken: 'token' });

      expect(callApi).toHaveBeenLastCalledWith('submitTransfer', 'ton', expect.objectContaining({
        isGasless: true,
        dieselAmount: 0n,
        isGaslessWithStars: true,
      }));
    });

    it.each([
      ['the config has no switch', 'mnemonic', undefined],
      ['the switch is off', 'mnemonic', false],
      ['the account is a Ledger', 'hardware', true],
    ] as const)('asks to top up TON without checking a diesel when %s', async (_, accountType, isGasless) => {
      store = buildGlobal(USDT_TIER, false, accountType, isGasless);

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(callApi).not.toHaveBeenCalled();
      expect(actions.showDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Insufficient Fee' }));
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
    });

    it('asks to top up TON when the SDK finds no diesel and the TON short', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({ diesel: { status: 'not-available' }, error: 'InsufficientBalance' });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(actions.showDialog).toHaveBeenCalledWith(expect.objectContaining({ title: 'Insufficient Fee' }));
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
      expect(store.currentMintCard?.isLoading).toBe(false);
    });

    it('goes on with TON when the emulated transfer finds the TON enough', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({ diesel: { status: 'not-available' } });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(store.currentMintCard?.state).toBe(MintCardState.Password);
      expect(store.currentMintCard?.diesel).toBeUndefined();

      jest.mocked(callApi).mockResolvedValueOnce({ activityId: 'activity' } as never);
      await submitMintCard(store, enclaveActions, { enclaveToken: 'token' });

      expect(jest.mocked(callApi).mock.lastCall![2]).not.toHaveProperty('isGasless');
    });

    it('goes on with TON when the SDK prices the fee in TON despite an available diesel', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({
        diesel: AVAILABLE_DIESEL,
        explainedFee: {
          isGasless: false,
          canTransferFullBalance: false,
          fullFee: { precision: 'lessThan', terms: { native: 33_000_000n }, nativeSum: 33_000_000n },
        },
      });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(store.currentMintCard?.state).toBe(MintCardState.Password);
      expect(store.currentMintCard?.diesel).toBeUndefined();

      jest.mocked(callApi).mockResolvedValueOnce({ activityId: 'activity' } as never);
      await submitMintCard(store, enclaveActions, { enclaveToken: 'token' });

      expect(jest.mocked(callApi).mock.lastCall![2]).not.toHaveProperty('isGasless');
    });

    it('sends the user to authorize the fee when the diesel needs it', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({ diesel: { status: 'not-authorized' }, error: 'InsufficientBalance' });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(actions.authorizeDiesel).toHaveBeenCalledTimes(1);
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
    });

    it('waits for a previous gasless transfer instead of sending a second one', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({ diesel: { status: 'pending-previous' }, error: 'InsufficientBalance' });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(actions.showDialog).toHaveBeenCalledWith(expect.objectContaining({
        title: 'Awaiting Previous Fee',
        message: '$mint_card_awaiting_previous_fee',
      }));
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
    });

    it('names the fee when the USD₮ covers the card but not the card and its fee', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE, error: 'InsufficientBalance' });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(actions.showDialog).toHaveBeenCalledWith({
        title: 'Insufficient Balance',
        message: '$mint_card_insufficient_for_gasless_fee',
        entities: { fee: '0.03 USD₮' },
      });
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
    });

    it('drops the answer when the modal was closed and opened anew while the diesel was checked', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      jest.mocked(callApi).mockImplementationOnce(() => {
        store = { ...store, currentMintCard: { state: MintCardState.Initial } };
        return Promise.resolve({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE }) as never;
      });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
    });

    it('opens the confirmation only for the tier pressed after the modal was reopened during a check', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      store = {
        ...store,
        byAccountId: {
          [ACCOUNT_ID]: {
            config: {
              cardsInfo: { gold: USDT_TIER, silver: { ...USDT_TIER, price: 9.99 } } as ApiCardsInfo,
              isMintGaslessEnabled: true,
            },
          },
        },
      };
      const goldDraft = new Deferred<object>();
      const silverDraft = new Deferred<object>();
      jest.mocked(callApi)
        .mockReturnValueOnce(goldDraft.promise as never)
        .mockReturnValueOnce(undefined as never)
        .mockReturnValueOnce(silverDraft.promise as never);

      const goldChecked = startGaslessCardMinting(store, actions, USDT_QUOTE);
      store = openMintCardModal(closeMintCardModal(store));
      const silverChecked = startGaslessCardMinting(store, actions, {
        ...USDT_QUOTE, type: 'silver', amount: 9_990_000n,
      });
      goldDraft.resolve({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE });
      await goldChecked;

      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
      expect(store.currentMintCard?.isLoading).toBe(true);

      silverDraft.resolve({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE });
      await silverChecked;

      expect(store.currentMintCard?.state).toBe(MintCardState.Password);
      expect(store.currentMintCard?.type).toBe('silver');
      expect(store.currentMintCard?.payment?.amount).toBe(9_990_000n);
    });

    it('leaves a regular mint started after the modal was reopened during a check to its own payment', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      const gaslessDraft = new Deferred<object>();
      const transfer = new Deferred<object>();
      jest.mocked(callApi)
        .mockReturnValueOnce(gaslessDraft.promise as never)
        .mockReturnValueOnce(undefined as never)
        .mockReturnValueOnce(transfer.promise as never);

      const gaslessChecked = startGaslessCardMinting(store, actions, USDT_QUOTE);
      store = startCardMinting(openMintCardModal(closeMintCardModal(store)), actions, USDT_QUOTE)!;
      const submitted = submitMintCard(store, enclaveActions, { enclaveToken: 'token' });
      gaslessDraft.resolve({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE });
      await gaslessChecked;

      expect(store.currentMintCard?.state).toBe(MintCardState.Password);
      expect(store.currentMintCard?.isLoading).toBe(true);
      expect(store.currentMintCard?.diesel).toBeUndefined();

      transfer.resolve({ activityId: 'activity' });
      await submitted;

      expect(jest.mocked(callApi).mock.lastCall![2]).not.toHaveProperty('isGasless');
      expect(store.currentMintCard).toBeUndefined();
      expect(enclaveActions.showToast).toHaveBeenCalled();
    });

    it('stops loading without a confirmation when the account was switched while the diesel was checked', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      jest.mocked(callApi).mockImplementationOnce(() => {
        store = { ...store, currentAccountId: '1-mainnet' };
        return Promise.resolve({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE }) as never;
      });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(store.currentMintCard?.isLoading).toBe(false);
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
    });

    it.each([
      ['sold the tier out', { ...USDT_TIER, notMinted: 0 }],
      ['repriced the tier', { ...USDT_TIER, price: 24.99 }],
      ['switched to GRAM', { all: 100, notMinted: 10, price: 1.25, paymentTokenId: 'ton:native' }],
    ])('opens no confirmation when a config that %s came while the diesel was checked', async (_, cardInfo) => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      jest.mocked(callApi).mockImplementationOnce(() => {
        store = {
          ...store,
          byAccountId: {
            [ACCOUNT_ID]: { config: { cardsInfo: { gold: cardInfo } as ApiCardsInfo, isMintGaslessEnabled: true } },
          },
        };
        return Promise.resolve({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE }) as never;
      });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(store.currentMintCard?.isLoading).toBe(false);
      expect(store.currentMintCard?.state).toBe(MintCardState.Initial);
    });

    it('reports a failed check as an error, not as missing TON', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft(undefined as never);

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(actions.showError).toHaveBeenCalledTimes(1);
      expect(actions.showDialog).not.toHaveBeenCalled();
      expect(store.currentMintCard?.isLoading).toBe(false);
    });

    it('asks to top up the token, not names a zero fee, when the stars fee leaves the token short', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      mockDraft({
        diesel: { ...AVAILABLE_DIESEL, status: 'stars-fee', amount: 2n },
        explainedFee: GASLESS_FEE,
        error: 'InsufficientBalance',
      });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(actions.showDialog).toHaveBeenCalledWith({
        title: 'Insufficient Balance',
        message: 'Please top up your %token% balance.',
        entities: { token: 'USD₮' },
      });
    });

    it('drops the answer when the modal was closed while the diesel was checked', async () => {
      store = buildGlobal(USDT_TIER, false, 'mnemonic', true);
      jest.mocked(callApi).mockImplementationOnce(() => {
        store = { ...store, currentMintCard: undefined };
        return Promise.resolve({ diesel: AVAILABLE_DIESEL, explainedFee: GASLESS_FEE }) as never;
      });

      await startGaslessCardMinting(store, actions, USDT_QUOTE);

      expect(store.currentMintCard).toBeUndefined();
      expect(actions.showDialog).not.toHaveBeenCalled();
    });
  });
});
