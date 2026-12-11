import { HOUR, MINUTE } from '../../util/dateFormat';
import Deferred from '../../util/Deferred';
import { pause } from '../../util/schedulers';
import { checkWithPasscodeLimit, clearPasscodeFailures } from './passcodeLimit';

const COOLDOWN = { code: 'passcode_cooldown' };

describe('checkWithPasscodeLimit', () => {
  const wrong = jest.fn(() => Promise.resolve(undefined));
  const right = jest.fn(() => Promise.resolve(true));

  beforeEach(() => {
    jest.useFakeTimers();
    clearPasscodeFailures();
    wrong.mockClear();
    right.mockClear();
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  async function failTimes(count: number) {
    for (let i = 0; i < count; i++) {
      await expect(checkWithPasscodeLimit(wrong)).resolves.toBeUndefined();
    }
  }

  function refuseLocalStorageWrites() {
    jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
  }

  it('waits longer after each further wrong passcode, up to an hour', async () => {
    await failTimes(4);

    for (const waitMs of [MINUTE, 5 * MINUTE, 15 * MINUTE, HOUR, HOUR]) {
      const cooldownEnd = Date.now() + waitMs;
      await expect(checkWithPasscodeLimit(wrong)).rejects.toMatchObject({ ...COOLDOWN, cooldownEnd });
      jest.advanceTimersByTime(waitMs);
    }

    expect(wrong).toHaveBeenCalledTimes(9);
  });

  it('neither checks nor counts a passcode during the wait', async () => {
    await failTimes(4);
    const cooldownEnd = Date.now() + MINUTE;
    await expect(checkWithPasscodeLimit(wrong)).rejects.toMatchObject(COOLDOWN);

    jest.advanceTimersByTime(MINUTE - 1);
    await expect(checkWithPasscodeLimit(right)).rejects.toMatchObject({ ...COOLDOWN, cooldownEnd });

    expect(right).not.toHaveBeenCalled();
  });

  it('starts the count over after a right passcode', async () => {
    await failTimes(4);

    await expect(checkWithPasscodeLimit(right)).resolves.toBe(true);

    await failTimes(4);
    await expect(checkWithPasscodeLimit(wrong)).rejects.toMatchObject(COOLDOWN);
  });

  // The app's own cache can fill `localStorage`, which must not lock the owner out of the wallet
  it('keeps counting in memory while localStorage refuses the record', async () => {
    refuseLocalStorageWrites();

    await failTimes(4);
    await expect(checkWithPasscodeLimit(wrong)).rejects.toMatchObject(COOLDOWN);

    jest.advanceTimersByTime(MINUTE);
    await expect(checkWithPasscodeLimit(right)).resolves.toBe(true);
  });

  it('drops the count it could not save once another tab clears the record', async () => {
    // The channel delivers messages on the real event loop
    jest.useRealTimers();
    refuseLocalStorageWrites();
    await failTimes(4);
    await expect(checkWithPasscodeLimit(wrong)).rejects.toMatchObject(COOLDOWN);

    const otherTab = new BroadcastChannel('enclave:passcodeReset');
    otherTab.postMessage(undefined);
    await pause(20);
    otherTab.close();

    await expect(checkWithPasscodeLimit(right)).resolves.toBe(true);
  });

  it('keeps the wait of another tab once localStorage takes the record again', async () => {
    let otherTab!: typeof import('./passcodeLimit');
    await jest.isolateModulesAsync(async () => {
      otherTab = await import('./passcodeLimit');
    });
    refuseLocalStorageWrites();
    await failTimes(2);

    jest.restoreAllMocks();
    for (let i = 0; i < 4; i++) {
      await expect(otherTab.checkWithPasscodeLimit(wrong)).resolves.toBeUndefined();
    }
    await expect(otherTab.checkWithPasscodeLimit(wrong)).rejects.toMatchObject(COOLDOWN);

    await expect(checkWithPasscodeLimit(right)).rejects.toMatchObject(COOLDOWN);
    expect(right).not.toHaveBeenCalled();
  });

  it('tells other tabs when it clears the count', async () => {
    jest.useRealTimers();
    const otherTab = new BroadcastChannel('enclave:passcodeReset');
    const onReset = jest.fn();
    otherTab.onmessage = onReset;

    clearPasscodeFailures();
    await pause(20);
    otherTab.close();

    expect(onReset).toHaveBeenCalled();
  });

  it('does not stretch the wait when the clock is set back', async () => {
    const now = Date.now();
    jest.setSystemTime(now + 24 * HOUR);
    await failTimes(4);
    await expect(checkWithPasscodeLimit(wrong)).rejects.toMatchObject(COOLDOWN);

    jest.setSystemTime(now);
    await expect(checkWithPasscodeLimit(right)).rejects.toMatchObject({ ...COOLDOWN, cooldownEnd: now + MINUTE });

    jest.advanceTimersByTime(MINUTE);
    await expect(checkWithPasscodeLimit(right)).resolves.toBe(true);
  });

  it('does not count a check that ends without a verdict', async () => {
    await failTimes(4);

    await expect(checkWithPasscodeLimit(() => Promise.reject(new Error('gone')))).rejects.toThrow('gone');

    await expect(checkWithPasscodeLimit(wrong)).rejects.toMatchObject(COOLDOWN);
    expect(wrong).toHaveBeenCalledTimes(5);
  });

  it('counts nothing for two overlapping checks that both end without a verdict', async () => {
    await failTimes(3);
    const first = new Deferred<true>();
    const second = new Deferred<true>();
    const firstCheck = checkWithPasscodeLimit(() => first.promise);
    const secondCheck = checkWithPasscodeLimit(() => second.promise);

    first.reject(new Error('gone'));
    await expect(firstCheck).rejects.toThrow('gone');
    second.reject(new Error('gone'));
    await expect(secondCheck).rejects.toThrow('gone');

    await expect(checkWithPasscodeLimit(wrong)).resolves.toBeUndefined();
    await expect(checkWithPasscodeLimit(wrong)).rejects.toMatchObject(COOLDOWN);
  });
});
