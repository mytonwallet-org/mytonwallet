import '../../../util/bigintPatch';

import { Address, beginCell } from '@ton/core';

import type { ApiTonWalletVersion } from './types';
import { ApiCommonError, ApiHardwareError, ApiTransactionError } from '../../types';

import { DEFAULT_RETRIES } from '../../../config';
import { resetFetchStateForTests } from '../../../util/fetch';
import { callWindow } from '../../../util/windowProvider/connector';
import { getSigner } from './util/signer';
import { TonClient } from './util/TonClient';
import * as tonCore from './util/tonCore';
import { resolveMfaExtensionAddress } from './contracts/util';
import { fetchStoredChainAccount, fetchStoredWallet } from '../../common/accounts';
import { setEnvironment } from '../../environment';
import { emulateTransaction } from './emulation';
import { installMfaExtension, startOrFinishMfaRecovery } from './mfa';
import { submitNftTransfers } from './nfts';
import { sendSignedTransactions, submitGasfullTransfer, submitMultiTransferWithMfa } from './transfer';
import { getWalletInfo } from './wallet';

jest.mock('../../../util/windowProvider/connector', () => ({ callWindow: jest.fn() }));
jest.mock('../../common/accounts', () => ({ fetchStoredChainAccount: jest.fn(), fetchStoredWallet: jest.fn() }));
jest.mock('./util/signer', () => ({ ...jest.requireActual('./util/signer'), getSigner: jest.fn() }));
jest.mock('./util/sendBocRetry', () => ({
  ...jest.requireActual('./util/sendBocRetry'),
  waitUntilWalletSeqnoChanges: jest.fn().mockResolvedValue(true),
}));
jest.mock('./wallet', () => ({
  ...jest.requireActual('./wallet'),
  getWalletInfo: jest.fn(),
  getContractInfo: jest.fn(),
}));
jest.mock('./contracts/util', () => ({
  ...jest.requireActual('./contracts/util'),
  resolveMfaExtensionAddress: jest.fn(),
}));
jest.mock('./transferFees', () => ({
  ...jest.requireActual('./transferFees'),
  getKnownTransferAmount: (_network: string, _address: string, _kind: string, fallback: bigint) => (
    Promise.resolve(fallback)
  ),
}));
jest.mock('./address', () => ({ resolveAddress: (_network: string, address: string) => Promise.resolve({ address }) }));
jest.mock('./emulation', () => ({ emulateTransaction: jest.fn() }));
jest.mock('../../../util/abortSignal', () => ({
  ...jest.requireActual('../../../util/abortSignal'),
  pauseWithAbortSignal: jest.fn(() => Promise.resolve()),
}));

const ACCOUNT_ID = '0-mainnet';
const ADDRESS = new Address(0, Buffer.alloc(32, 1)).toString();
const EXTENSION_ADDRESS = new Address(0, Buffer.alloc(32, 2)).toString();
const ENDPOINT = 'https://toncenter.test/api/v2/jsonRPC';
const SIGNED_CELL = beginCell().storeUint(1, 32).endCell();
const SIGNER = {
  isMock: true,
  signTransactions: jest.fn(() => Promise.resolve([SIGNED_CELL])),
  signInstallMfaRequest: jest.fn(() => Promise.resolve(SIGNED_CELL)),
  signMfaSeedAuthRequest: jest.fn(() => Promise.resolve(SIGNED_CELL)),
};

type NodeAnswer = Response | Error;

const LOST = new TypeError('Failed to fetch');

const SEND_PATHS: [string, ApiTonWalletVersion, () => Promise<unknown>][] = [
  ['a transfer', 'v4R2', () => submitGasfullTransfer({
    accountId: ACCOUNT_ID, toAddress: ADDRESS, amount: 1_000_000n, fee: 5_000_000n, enclaveToken: 'token',
  })],
  ['a multi-transfer', 'v4R2', () => submitMultiTransferWithMfa({
    accountId: ACCOUNT_ID,
    signer: SIGNER as unknown as ReturnType<typeof getSigner>,
    messages: [{ toAddress: ADDRESS, amount: 1_000_000n }],
  })],
  ['an NFT transfer', 'v4R2', () => submitNftTransfers({
    accountId: ACCOUNT_ID,
    enclaveToken: 'token',
    toAddress: ADDRESS,
    nfts: [{
      chain: 'ton', address: EXTENSION_ADDRESS, index: 0, isOnSale: false, metadata: {}, interface: 'default',
    }],
  })],
  ['an MFA installation', 'W5', () => installMfaExtension(ACCOUNT_ID, '1', 'token')],
  ['an MFA recovery', 'v4R2', () => startOrFinishMfaRecovery(ACCOUNT_ID, 'token')],
];

let broadcastAnswers: NodeAnswer[];
let broadcastCount: number;
let fallbackAnswer: NodeAnswer;
let estimateAnswer: NodeAnswer;
let relayAnswer: NodeAnswer;
let relayCount: number;
let addressInfoQuota: number;
const originalFetch = global.fetch;

beforeAll(() => {
  setEnvironment({});
});

beforeEach(() => {
  resetFetchStateForTests();
  broadcastAnswers = [];
  broadcastCount = 0;
  fallbackAnswer = new Error('No broadcast answer is scripted');
  estimateAnswer = new Error('No estimate answer is scripted');
  relayAnswer = new Error('No relay answer is scripted');
  relayCount = 0;
  addressInfoQuota = Infinity;
  (global as unknown as { fetch: typeof routeFetch }).fetch = routeFetch;
  jest.spyOn(tonCore, 'getTonClient').mockReturnValue(new TonClient({ endpoint: ENDPOINT }));
  jest.mocked(getSigner).mockReturnValue(SIGNER as unknown as ReturnType<typeof getSigner>);
  jest.mocked(fetchStoredWallet).mockResolvedValue({
    address: ADDRESS, version: 'v4R2', publicKey: '00'.repeat(32), index: 0,
  } as Awaited<ReturnType<typeof fetchStoredWallet>>);
  jest.mocked(getWalletInfo).mockResolvedValue({
    address: ADDRESS, balance: 500_000_000n, seqno: 5, isInitialized: true,
  });
  jest.mocked(emulateTransaction).mockResolvedValue({
    networkFee: 1_000_000n,
  } as Awaited<ReturnType<typeof emulateTransaction>>);
  jest.mocked(resolveMfaExtensionAddress).mockResolvedValue(EXTENSION_ADDRESS);
});

afterEach(() => {
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

describe.each(SEND_PATHS)('the outcome of the broadcast of %s', (_, version, send) => {
  beforeEach(() => {
    jest.mocked(fetchStoredChainAccount).mockResolvedValue({
      type: 'ton',
      byChain: { ton: { address: ADDRESS, version, publicKey: '00'.repeat(32), index: 0 } },
    });
  });

  async function sendWithAnswers(...answers: NodeAnswer[]) {
    broadcastAnswers = [...answers];
    const result = await send() as { error?: unknown };
    expect(broadcastCount).toBe(answers.length);

    return result.error;
  }

  it('is a taken seqno when the first attempt meets it in an HTTP 200 JSON-RPC error', async () => {
    await expect(sendWithAnswers(jsonRpcError(walletRejection('exitcode=33'))))
      .resolves.toBe(ApiTransactionError.ConcurrentTransaction);
  });

  it.each(['exitcode=33', 'exitcode=133', 'exit code 133'])(
    'is a taken seqno when the first attempt meets "%s"',
    async (code) => {
      await expect(sendWithAnswers(httpError(500, walletRejection(code))))
        .resolves.toBe(ApiTransactionError.ConcurrentTransaction);
    },
  );

  it.each(['exitcode=35', 'exitcode=36', 'exit code 36', 'exitcode=136'])(
    'is an expired message when the first attempt meets "%s"',
    async (code) => {
      await expect(sendWithAnswers(httpError(500, walletRejection(code))))
        .resolves.toBe(ApiTransactionError.IncorrectDeviceTime);
    },
  );

  it.each([
    ['exitcode=33', httpError(500, walletRejection('exitcode=33'))],
    ['exitcode=133', httpError(500, walletRejection('exitcode=133'))],
    ['exitcode=35', httpError(500, walletRejection('exitcode=35'))],
    ['exit code 36', httpError(500, walletRejection('exit code 36'))],
    ['exitcode=136', httpError(500, walletRejection('exitcode=136'))],
    ['exitcode=33 in an HTTP 200 JSON-RPC error', jsonRpcError(walletRejection('exitcode=33'))],
  ])('is unknown when "%s" follows a lost answer', async (_code, answer) => {
    await expect(sendWithAnswers(LOST, answer)).resolves.toBe(ApiTransactionError.UnsuccesfulTransfer);
  });

  it('is unknown when every attempt meets an HTTP 503', async () => {
    const answers = Array.from({ length: DEFAULT_RETRIES }, () => httpError(503, 'Service Unavailable'));

    await expect(sendWithAnswers(...answers)).resolves.toBe(ApiTransactionError.UnsuccesfulTransfer);
  });

  it('is unknown when the node already has the message', async () => {
    await expect(sendWithAnswers(httpError(500, 'duplicate message')))
      .resolves.toBe(ApiTransactionError.UnsuccesfulTransfer);
  });

  it('is a refusal no earlier attempt can cause when exitcode=37 follows a lost answer', async () => {
    await expect(sendWithAnswers(LOST, httpError(500, walletRejection('exitcode=37'))))
      .resolves.toBe(ApiCommonError.ServerError);
  });

  it('keeps the answer of a node that refused a bad request', async () => {
    const answers = Array.from({ length: DEFAULT_RETRIES }, () => httpError(400, 'Message is too large'));

    await expect(sendWithAnswers(...answers))
      .resolves.toBe(`POST ${ENDPOINT} | attempts=${DEFAULT_RETRIES} | status=400 | Message is too large`);
  });
});

describe('the outcome of the broadcast of TON Connect transactions', () => {
  const transactions = [{
    chain: 'ton' as const, payload: { base64: SIGNED_CELL.toBoc().toString('base64'), seqno: 5 },
  }];

  it('is a taken seqno when the first attempt meets it in an HTTP 200 JSON-RPC error', async () => {
    broadcastAnswers = [jsonRpcError(walletRejection('exitcode=33'))];

    await expect(sendSignedTransactions(ACCOUNT_ID, transactions))
      .resolves.toEqual({ error: ApiTransactionError.ConcurrentTransaction });
  });

  it('is no taken seqno when a retry of a message whose answer was lost meets it', async () => {
    broadcastAnswers = [LOST, httpError(500, walletRejection('exitcode=33'))];
    fallbackAnswer = httpError(500, walletRejection('exitcode=33'));

    await expect(sendSignedTransactions(ACCOUNT_ID, transactions))
      .resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    expect(broadcastCount).toBe(3);
  });
});

describe('a failure of the fee estimate a transfer makes before its broadcast', () => {
  beforeEach(() => {
    jest.mocked(fetchStoredChainAccount).mockResolvedValue({
      type: 'ton',
      byChain: { ton: { address: ADDRESS, version: 'v4R2', publicKey: '00'.repeat(32), index: 0 } },
    });
    jest.mocked(emulateTransaction).mockRejectedValue(new Error('Emulation is unavailable'));
  });

  async function submitWithEstimateAnswer(answer: NodeAnswer) {
    estimateAnswer = answer;
    const result = await submitGasfullTransfer({
      accountId: ACCOUNT_ID, toAddress: ADDRESS, amount: 1_000_000n, enclaveToken: 'token',
    });
    expect(broadcastCount).toBe(0);

    return result;
  }

  it.each([
    ['exitcode=33', ApiTransactionError.ConcurrentTransaction],
    ['exitcode=136', ApiTransactionError.IncorrectDeviceTime],
  ])('names the cause of "%s"', async (code, error) => {
    await expect(submitWithEstimateAnswer(httpError(500, walletRejection(code)))).resolves.toEqual({ error });
  });

  it('is a server error, since nothing was sent, when the estimate keeps failing', async () => {
    await expect(submitWithEstimateAnswer(httpError(503, 'Service Unavailable')))
      .resolves.toEqual({ error: ApiCommonError.ServerError });
  });
});

describe('a broadcast the circuit breaker holds back', () => {
  const BREAKER_FAILURES = 5;

  beforeEach(() => {
    jest.mocked(fetchStoredChainAccount).mockResolvedValue({
      type: 'ton',
      byChain: { ton: { address: ADDRESS, version: 'v4R2', publicKey: '00'.repeat(32), index: 0 } },
    });
    fallbackAnswer = httpError(503, 'Service Unavailable');
  });

  function submitTransfer() {
    return submitGasfullTransfer({
      accountId: ACCOUNT_ID, toAddress: ADDRESS, amount: 1_000_000n, fee: 5_000_000n, enclaveToken: 'token',
    });
  }

  it('is a server error, since nothing was sent, once the node keeps failing', async () => {
    for (let i = 0; i < BREAKER_FAILURES; i++) {
      await expect(submitTransfer()).resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    }
    const sentBefore = broadcastCount;

    await expect(submitTransfer()).resolves.toEqual({ error: ApiCommonError.ServerError });
    expect(broadcastCount).toBe(sentBefore);
  });

  it('keeps a TON Connect message unknown when it opens after a try whose answer was lost', async () => {
    addressInfoQuota = 1;
    const transactions = [{
      chain: 'ton' as const, payload: { base64: SIGNED_CELL.toBoc().toString('base64'), seqno: 5 },
    }];

    await expect(sendSignedTransactions(ACCOUNT_ID, transactions))
      .resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    const sentBefore = broadcastCount;

    await expect(sendSignedTransactions(ACCOUNT_ID, transactions))
      .resolves.toEqual({ error: ApiCommonError.ServerError });
    expect(broadcastCount).toBe(sentBefore);
  });

  it('is a server error of a gasless transfer while the relay keeps failing', async () => {
    relayAnswer = httpError(503, 'Service Unavailable');
    for (let i = 0; i < BREAKER_FAILURES; i++) {
      await expect(submitGasless()).resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    }
    const relayedBefore = relayCount;

    await expect(submitGasless()).resolves.toEqual({ error: ApiCommonError.ServerError });
    expect(relayCount).toBe(relayedBefore);
  });
});

describe('the outcome of a gasless broadcast', () => {
  beforeEach(() => {
    jest.mocked(fetchStoredChainAccount).mockResolvedValue({
      type: 'ton',
      byChain: { ton: { address: ADDRESS, version: 'v4R2', publicKey: '00'.repeat(32), index: 0 } },
    });
  });

  it.each([
    // eslint-disable-next-line no-null/no-null
    ['null', answer(200, null)],
    ['unparseable', unparseable()],
  ])('is unknown when the relay answers with %s JSON', async (_case, relayed) => {
    relayAnswer = relayed;

    await expect(submitGasless()).resolves.toEqual({ error: ApiTransactionError.UnsuccesfulTransfer });
    expect(relayCount).toBeGreaterThan(0);
  });
});

describe('a Ledger that disconnects while it signs a transfer', () => {
  const INS_VERSION = 0x03;
  const INS_ADDRESS = 0x05;
  const INS_SETTINGS = 0x0a;
  const INS_SIGN_TX = 0x06;
  const STATUS_OK = Buffer.from([0x90, 0x00]);

  let signRequestCount: number;

  function answerAsTonApp(nativeFailure: string | undefined) {
    jest.mocked(callWindow).mockImplementation(((method: string, apduBase64: string) => {
      if (method === 'getLedgerDeviceModel') return Promise.resolve({ id: 'nanoX', productName: 'Ledger Nano X' });
      if (method !== 'exchangeWithLedger') return Promise.reject(new Error(`Unexpected ${method}`));

      const instruction = Buffer.from(apduBase64, 'base64')[1];
      const data = {
        [INS_VERSION]: Buffer.from([2, 7, 0]),
        [INS_ADDRESS]: Buffer.alloc(32),
        [INS_SETTINGS]: Buffer.from([1]),
      }[instruction];
      if (data) return Promise.resolve(Buffer.concat([data, STATUS_OK]).toString('base64'));
      if (instruction === INS_SIGN_TX) signRequestCount++;
      return Promise.resolve(nativeFailure);
    }) as typeof callWindow);
  }

  beforeEach(() => {
    signRequestCount = 0;
    const ledgerAccount = {
      type: 'ledger' as const,
      driver: 'HID' as const,
      byChain: { ton: { address: ADDRESS, version: 'v4R2' as const, publicKey: '00'.repeat(32), index: 0 } },
    };
    jest.mocked(fetchStoredChainAccount).mockResolvedValue(ledgerAccount);
    const { getSigner: getRealSigner } = jest.requireActual<typeof import('./util/signer')>('./util/signer');
    jest.mocked(getSigner).mockImplementation(() => getRealSigner(ACCOUNT_ID, ledgerAccount));
  });

  // iOS answers a failed exchange with no result and Android with an empty string
  it.each([['iOS', undefined], ['Android', '']])(
    'is a broken connection with nothing broadcast when %s gets no answer from the device',
    async (_platform, nativeFailure) => {
      answerAsTonApp(nativeFailure);

      const result = await submitGasfullTransfer({
        accountId: ACCOUNT_ID, toAddress: ADDRESS, amount: 1_000_000n, fee: 5_000_000n,
      });

      expect(signRequestCount).toBeGreaterThan(0);
      expect(result).toEqual({ error: ApiHardwareError.ConnectionBroken });
      expect(broadcastCount).toBe(0);
    },
  );
});

function submitGasless() {
  return submitMultiTransferWithMfa({
    accountId: ACCOUNT_ID,
    signer: SIGNER as unknown as ReturnType<typeof getSigner>,
    messages: [{ toAddress: ADDRESS, amount: 1_000_000n }],
    isGasless: true,
  });
}

function routeFetch(url: string | URL, init?: RequestInit) {
  if (String(url).includes('/diesel/')) {
    relayCount++;
    return relayAnswer instanceof Error ? Promise.reject(relayAnswer) : Promise.resolve(relayAnswer);
  }

  const { method, params } = JSON.parse(init!.body as string);
  switch (method) {
    case 'sendBocReturnHashNoError': {
      broadcastCount++;
      const answer = broadcastAnswers.shift() ?? fallbackAnswer;
      return answer instanceof Error ? Promise.reject(answer) : Promise.resolve(answer);
    }
    case 'estimateFee':
      return estimateAnswer instanceof Error ? Promise.reject(estimateAnswer) : Promise.resolve(estimateAnswer);
    case 'getAddressInformation':
      if (addressInfoQuota-- <= 0) return Promise.resolve(httpError(503, 'Service Unavailable'));
      return Promise.resolve(result({
        state: 'active',
        balance: '1000000000',
        code: '',
        data: '',
        last_transaction_id: { lt: '0', hash: '' },
        sync_utime: 0,
      }));
    case 'runGetMethod':
      return Promise.resolve(result({
        exit_code: 0,
        gas_used: 0,
        stack: params.method === 'get_recovery_state' ? [['num', '0x0'], ['num', '0x0']] : [['num', '0x1']],
      }));
    default:
      return Promise.reject(new Error(`Unexpected JSON-RPC method ${method}`));
  }
}

function walletRejection(code: string) {
  return 'LITE_SERVER_UNKNOWN: cannot apply external message to current state : External message was not '
    + 'accepted\nCannot run message on account: inbound external message rejected by transaction:\n'
    + `${code}, steps=27, gas_used=0`;
}

function result(value: unknown) {
  return answer(200, { ok: true, result: value });
}

function jsonRpcError(error: string) {
  return answer(200, {
    ok: false, error, code: 500, jsonrpc: '2.0', id: 1,
  });
}

function httpError(status: number, error: string) {
  return answer(status, { ok: false, error, code: status });
}

function unparseable() {
  return {
    status: 200, ok: true, json: () => Promise.reject(new SyntaxError('Unexpected end of JSON input')),
    headers: { get: () => undefined },
  } as unknown as Response;
}

function answer(status: number, body: unknown) {
  return {
    status, ok: status < 400, json: () => Promise.resolve(body), headers: { get: () => undefined },
  } as unknown as Response;
}
