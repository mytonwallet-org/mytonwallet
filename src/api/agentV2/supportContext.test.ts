import type { Log } from '../../util/logs';

import * as logs from '../../util/logs';
import { buildAgentV2SupportContext } from './supportContext';

const NOW = Date.parse('2026-11-20T12:00:00.000Z');
const HOUR_MS = 60 * 60_000;
const TON_ADDRESS = 'UQBvW8Z5huBkMJYdnfAEM5JqTNkuWX3diqYENkWsIL0XggGG';

describe('buildAgentV2SupportContext', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('tells the network and the latest ten errors of the last day, cut to 300 characters', () => {
    const errors = Array.from({ length: 12 }, (_, index) => errorLog(
      'AgentV2 send', NOW - (12 - index) * HOUR_MS, [JSON.stringify({ code: `E${index}` })],
    ));
    // As long as a name gets before it looks like a key
    const longName = `Long${'x'.repeat(35)}`;
    jest.spyOn(logs, 'getLogs').mockReturnValue([
      errorLog('Too old', NOW - 25 * HOUR_MS, [JSON.stringify({ code: 'OLD' })]),
      { message: 'Not an error', args: [JSON.stringify({ code: 'DEBUG' })], time: NOW - HOUR_MS, level: 'debug' },
      ...errors,
      errorLog('AgentV2 send', NOW - 1000, Array.from({ length: 8 }, () => JSON.stringify({ name: longName }))),
    ]);

    const context = buildAgentV2SupportContext('0-testnet', NOW);

    expect(context.network).toBe('testnet');
    expect(context.recentErrors.map(({ message }) => message.slice(0, 7))).toEqual([
      'code=E3', 'code=E4', 'code=E5', 'code=E6', 'code=E7', 'code=E8', 'code=E9', 'code=E1', 'code=E1', 'name=Lo',
    ]);
    expect(context.recentErrors[0].at).toBe(new Date(NOW - 9 * HOUR_MS).toISOString());
    expect(context.recentErrors.at(-1)!.message).toHaveLength(300);
  });

  it('tells the name, code and status of an error, never its message, a stack or the values logged', () => {
    jest.spyOn(logs, 'getLogs').mockReturnValue([
      errorLog('AgentV2 send', NOW, [
        JSON.stringify({ name: 'TypeError', message: 'Could not resolve alice.ton', stack: 'at send (alice.ton)' }),
        JSON.stringify({ error: 'insufficientBalance', status: 400, address: TON_ADDRESS, amount: '12.5' }),
        JSON.stringify('alice.ton'),
        JSON.stringify({ code: 'alice.ton', name: 'Name with spaces' }),
        `${JSON.stringify({ name: 'Truncated' }).slice(0, 8)}…[20 chars truncated]`,
      ]),
    ]);

    const context = buildAgentV2SupportContext(undefined, NOW);

    expect(context).toEqual({
      network: 'mainnet',
      recentErrors: [{
        at: new Date(NOW).toISOString(),
        message: 'name=TypeError error=insufficientBalance status=400',
      }],
    });
  });

  it('leaves out a name or code that looks like an address, a key or a token', () => {
    const privateKey = `a${'0123456789abcdef'.repeat(4).slice(1)}`;
    jest.spyOn(logs, 'getLogs').mockReturnValue([
      errorLog('AgentV2 send', NOW, [
        JSON.stringify({ name: privateKey, code: TON_ADDRESS, error: 'ERR_HTTP_502', status: 502 }),
      ]),
    ]);

    const context = buildAgentV2SupportContext(undefined, NOW);

    expect(context.recentErrors.map(({ message }) => message)).toEqual(['error=ERR_HTTP_502 status=502']);
  });

  it('tells nothing of the text an error is logged with, and leaves out an error with nothing else', () => {
    // The worker's handler of uncaught errors logs an error's message as the text of the log
    const message = `Sending 12.5 TON to bob for invoice 7 failed with key ${TON_ADDRESS}`;
    jest.spyOn(logs, 'getLogs').mockReturnValue([
      errorLog(message, NOW - 1000, [JSON.stringify({ name: 'Error', message })]),
      errorLog(`Could not load the order of alice for 30 USDT`, NOW),
    ]);

    const context = buildAgentV2SupportContext(undefined, NOW);

    expect(context.recentErrors).toEqual([{ at: new Date(NOW - 1000).toISOString(), message: 'name=Error' }]);
  });
});

function errorLog(message: string, time: number, args: string[] = []): Log {
  return { message, args, time, level: 'debugError' };
}
