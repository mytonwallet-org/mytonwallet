import './tokens';

import type { ApiTokenDetails } from '../../../api/types';
import type { ActionPayloads, GlobalState, TokenDetailsState } from '../../types';
import { ApiCommonError } from '../../../api/types';

import { MINUTE, SECOND } from '../../../util/dateFormat';
import Deferred from '../../../util/Deferred';
import { callApi } from '../../../api';
import { addActionHandler, getGlobal, setGlobal } from '../../index';
import { INITIAL_STATE } from '../../initialState';

jest.mock('../../../api', () => ({ callApi: jest.fn() }));
jest.mock('../../index', () => ({
  addActionHandler: jest.fn(),
  getActions: jest.fn(() => ({})),
  getGlobal: jest.fn(),
  setGlobal: jest.fn(),
}));

type LoadTokenDetailsHandler = (
  global: GlobalState,
  actions: object,
  payload: ActionPayloads['loadTokenDetails'],
) => Promise<void>;

const loadTokenDetailsHandler = jest.mocked(addActionHandler).mock.calls
  .find(([name]) => name === 'loadTokenDetails')![1] as LoadTokenDetailsHandler;
const initApiHandler = jest.mocked(addActionHandler).mock.calls
  .find(([name]) => name === 'initApi')![1] as NoneToVoidFunction;

const NOW = 1_800_000_000_000;
const BTC_DETAILS: ApiTokenDetails = { description: 'Bitcoin' };

let store: GlobalState;

function loadTokenDetails(tokenIds: string[]) {
  return loadTokenDetailsHandler(store, {}, { tokenIds });
}

describe('loadTokenDetails', () => {
  let dateNowSpy: jest.SpyInstance;

  beforeEach(() => {
    store = { ...INITIAL_STATE, settings: { ...INITIAL_STATE.settings, langCode: 'en' } };
    jest.mocked(getGlobal).mockImplementation(() => store);
    jest.mocked(setGlobal).mockImplementation((global) => {
      store = global;
    });
    jest.mocked(callApi).mockReset();
    dateNowSpy = jest.spyOn(Date, 'now').mockReturnValue(NOW);
    // Forgets the requests that a previous test left unanswered
    initApiHandler();
  });

  afterEach(() => {
    dateNowSpy.mockRestore();
  });

  it('requests each tokenId once while its request is in flight', async () => {
    const firstResponse = new Deferred<{ detailsByTokenId: Record<string, ApiTokenDetails> }>();
    jest.mocked(callApi)
      .mockReturnValueOnce(firstResponse.promise)
      .mockResolvedValueOnce({ detailsByTokenId: {} });

    const firstRequest = loadTokenDetails(['bitcoin:native', 'tron:native']);
    await loadTokenDetails(['bitcoin:native']);
    await loadTokenDetails(['tron:native', 'solana:native']);
    firstResponse.resolve({ detailsByTokenId: {} });
    await firstRequest;

    expect(jest.mocked(callApi).mock.calls).toEqual([
      ['fetchTokenInfo', ['bitcoin:native', 'tron:native']],
      ['fetchTokenInfo', ['solana:native']],
    ]);
  });

  it('stores the details with their language and time, and an empty entry for a token without info', async () => {
    jest.mocked(callApi).mockResolvedValueOnce({ detailsByTokenId: { 'bitcoin:native': BTC_DETAILS } });

    await loadTokenDetails(['bitcoin:native', 'unknown']);

    expect(store.tokenDetails.byTokenId).toEqual({
      'bitcoin:native': { data: BTC_DETAILS, langCode: 'en', fetchedAt: NOW },
      unknown: { langCode: 'en', fetchedAt: NOW },
    });
  });

  it('drops a response in the previous language', async () => {
    const enResponse = new Deferred<{ detailsByTokenId: Record<string, ApiTokenDetails> }>();
    jest.mocked(callApi).mockReturnValueOnce(enResponse.promise);
    const enRequest = loadTokenDetails(['bitcoin:native']);

    const ruDetails: TokenDetailsState = { data: { description: 'Биткоин' }, langCode: 'ru', fetchedAt: NOW };
    store = {
      ...store,
      settings: { ...store.settings, langCode: 'ru' },
      tokenDetails: { byTokenId: { 'bitcoin:native': ruDetails } },
    };
    enResponse.resolve({ detailsByTokenId: { 'bitcoin:native': BTC_DETAILS } });
    await enRequest;

    expect(store.tokenDetails.byTokenId['bitcoin:native']).toEqual(ruDetails);
  });

  it('stops waiting for a request that never answers once it times out', async () => {
    jest.mocked(callApi)
      .mockReturnValueOnce(new Deferred<undefined>().promise)
      .mockResolvedValueOnce({ detailsByTokenId: { 'bitcoin:native': BTC_DETAILS } });

    void loadTokenDetails(['bitcoin:native']);
    dateNowSpy.mockReturnValue(NOW + 29 * SECOND);
    await loadTokenDetails(['bitcoin:native']);
    expect(callApi).toHaveBeenCalledTimes(1);

    dateNowSpy.mockReturnValue(NOW + 30 * SECOND);
    await loadTokenDetails(['bitcoin:native']);
    expect(callApi).toHaveBeenCalledTimes(2);
    expect(store.tokenDetails.byTokenId['bitcoin:native']?.data).toEqual(BTC_DETAILS);
  });

  it('leaves a tokenId to the newer request when the timed-out one answers late', async () => {
    const lateResponse = new Deferred<{ detailsByTokenId: Record<string, ApiTokenDetails> }>();
    const newerResponse = new Deferred<{ detailsByTokenId: Record<string, ApiTokenDetails> }>();
    jest.mocked(callApi)
      .mockReturnValueOnce(lateResponse.promise)
      .mockReturnValueOnce(newerResponse.promise);

    const lateRequest = loadTokenDetails(['bitcoin:native']);
    dateNowSpy.mockReturnValue(NOW + 30 * SECOND);
    const newerRequest = loadTokenDetails(['bitcoin:native']);

    lateResponse.resolve({ detailsByTokenId: { 'bitcoin:native': { description: 'Outdated' } } });
    await lateRequest;
    expect(store.tokenDetails.byTokenId['bitcoin:native']).toBeUndefined();

    await loadTokenDetails(['bitcoin:native']);
    expect(callApi).toHaveBeenCalledTimes(2);

    newerResponse.resolve({ detailsByTokenId: { 'bitcoin:native': BTC_DETAILS } });
    await newerRequest;
    expect(store.tokenDetails.byTokenId['bitcoin:native']?.data).toEqual(BTC_DETAILS);
  });

  it('requests again right after the API is initialized anew', async () => {
    jest.mocked(callApi)
      .mockReturnValueOnce(new Deferred<undefined>().promise)
      .mockResolvedValueOnce({ detailsByTokenId: { 'bitcoin:native': BTC_DETAILS } });

    void loadTokenDetails(['bitcoin:native']);
    initApiHandler();
    await loadTokenDetails(['bitcoin:native']);

    expect(callApi).toHaveBeenCalledTimes(2);
    expect(store.tokenDetails.byTokenId['bitcoin:native']?.data).toEqual(BTC_DETAILS);
  });

  it('keeps the shown details on a failure and requests them again afterwards', async () => {
    const shown: TokenDetailsState = { data: BTC_DETAILS, langCode: 'en', fetchedAt: NOW - MINUTE };
    store = { ...store, tokenDetails: { byTokenId: { 'bitcoin:native': shown } } };
    jest.mocked(callApi)
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce({ error: ApiCommonError.Unexpected });

    await loadTokenDetails(['bitcoin:native']);
    expect(store.tokenDetails.byTokenId['bitcoin:native']).toEqual({ ...shown, hasError: true });

    await loadTokenDetails(['bitcoin:native']);
    expect(callApi).toHaveBeenCalledTimes(2);
    expect(store.tokenDetails.byTokenId['bitcoin:native']).toEqual({ ...shown, hasError: true });
  });
});
