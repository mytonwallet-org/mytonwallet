import { fetchJson } from '../../util/fetch';
import { readPerpsLiveMid } from './hyperliquidInfo';

jest.mock('../../util/fetch', () => ({ ...jest.requireActual('../../util/fetch'), fetchJson: jest.fn() }));

test('the live mid is read from the book of the market', async () => {
  jest.mocked(fetchJson).mockResolvedValueOnce({ 'xyz:TSLA': '412.5', 'xyz:AAPL': '0' });
  expect(await readPerpsLiveMid('xyz', 'xyz:TSLA')).toBe('412.5');
  expect(JSON.parse(jest.mocked(fetchJson).mock.calls[0][2]!.body as string)).toEqual({ type: 'allMids', dex: 'xyz' });
});

test.each([
  ['a missing market', { BTC: '100000' }],
  ['a zero mid', { ETH: '0' }],
  ['a non-decimal mid', { ETH: 'NaN' }],
])('%s reads as absent', async (_, mids) => {
  jest.mocked(fetchJson).mockResolvedValueOnce(mids);
  expect(await readPerpsLiveMid('', 'ETH')).toBeUndefined();
});

test('a failed read is absent', async () => {
  jest.mocked(fetchJson).mockRejectedValueOnce(new Error('offline'));
  expect(await readPerpsLiveMid('', 'BTC')).toBeUndefined();
});
