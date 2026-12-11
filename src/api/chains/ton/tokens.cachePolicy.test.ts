import { fetchJettonMetadata } from './util/metadata';
import { updateTokens } from '../../common/tokens';
import { fetchMetadata } from './toncenter/other';
import { importUnknownTokens } from './tokens';

// Factories without `requireActual`: these modules sit in an import cycle with `tokens`, and
// pulling the real one in from inside the factory hands `tokens` a half-initialized copy.
jest.mock('./util/metadata', () => ({
  fetchJettonMetadata: jest.fn(),
  fixBase64ImageData: jest.fn(),
  parsePayloadBase64: jest.fn(),
}));

jest.mock('./toncenter/other', () => ({
  fetchMetadata: jest.fn(),
  callToncenterV3: jest.fn(),
}));

jest.mock('../../common/tokens', () => ({
  buildTokenSlug: jest.fn((chain: string, address: string) => `${chain}-${address}`),
  getTokenByAddress: jest.fn(),
  updateTokens: jest.fn(),
}));

jest.mock('./priceless', () => ({
  updateTokenHashes: jest.fn(),
}));

const mockedFetchJettonMetadata = jest.mocked(fetchJettonMetadata);
const mockedFetchMetadata = jest.mocked(fetchMetadata);
const mockedUpdateTokens = jest.mocked(updateTokens);

const TOKEN_CONCURRENT = 'EQA6uJSiYt0aYIta0Wlm71w0va04kpre7XSTCKM3bKCwvkL2';
const TOKEN_SEQUENTIAL = 'EQA9rS9sWBSGCbvXLummsfADZ6ZR5MLVE6cc0g3Kk8ZdvObE';

describe('importUnknownTokens cache policy', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedFetchJettonMetadata.mockResolvedValue({ name: 'Token', symbol: 'TKN', decimals: 9 } as never);
    mockedFetchMetadata.mockResolvedValue({} as never);
  });

  // `importToken` returns nothing and its whole effect is the token update it dispatches, so only
  // the in-flight promise is worth sharing: the fan-out sees the same address once per holder.
  it('imports an address once when the fan-out asks for it twice at the same time', async () => {
    await importUnknownTokens('mainnet', [TOKEN_CONCURRENT, TOKEN_CONCURRENT], jest.fn());

    expect(mockedUpdateTokens).toHaveBeenCalledTimes(1);
  });

  it('imports again on a later call, since nothing about the answer is kept', async () => {
    const sendUpdateTokens = jest.fn();
    await importUnknownTokens('mainnet', [TOKEN_SEQUENTIAL], sendUpdateTokens);
    await importUnknownTokens('mainnet', [TOKEN_SEQUENTIAL], sendUpdateTokens);

    expect(mockedUpdateTokens).toHaveBeenCalledTimes(2);
  });
});
