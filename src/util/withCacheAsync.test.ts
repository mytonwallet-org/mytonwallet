import { createUrgentFetchDemand, FetchDemand } from './fetchDemand';
import withCacheAsync, { withFetchDemandCacheAsync } from './withCacheAsync';

describe('withFetchDemandCacheAsync', () => {
  it('shares one call between callers with and without a demand', async () => {
    const fn = jest.fn((_demand: FetchDemand, address: string) => Promise.resolve(address));
    const cached = withFetchDemandCacheAsync(fn, 'truthy');

    const results = await Promise.all([
      cached('address'),
      cached('address', createUrgentFetchDemand()),
    ]);

    expect(results).toEqual(['address', 'address']);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('gives the work a demand of its own as the first argument', async () => {
    const fn = jest.fn((_demand: FetchDemand, address: string) => Promise.resolve(address));
    const cached = withFetchDemandCacheAsync(fn, 'truthy');
    const callerDemand = createUrgentFetchDemand();

    await cached('address', callerDemand);

    const [workDemand, address] = fn.mock.calls[0];
    expect(workDemand).toBeInstanceOf(FetchDemand);
    expect(workDemand).not.toBe(callerDemand);
    expect(address).toBe('address');
  });

  it('lends the urgency of a caller to work that another caller started, until the work ends', async () => {
    let workDemand!: FetchDemand;
    let finishWork!: NoneToVoidFunction;
    const cached = withFetchDemandCacheAsync((demand, address: string) => {
      workDemand = demand;
      return new Promise<string>((resolve) => {
        finishWork = () => resolve(address);
      });
    }, 'truthy');

    const fromBackground = cached('address');
    expect(workDemand.isUrgent()).toBe(false);

    const fromUrgentCaller = cached('address', createUrgentFetchDemand());
    expect(workDemand.isUrgent()).toBe(true);

    finishWork();
    await Promise.all([fromBackground, fromUrgentCaller]);
    expect(workDemand.isUrgent()).toBe(false);
  });

  it('recognizes a demand created by another copy of the demand module', () => {
    let otherCopyDemand!: FetchDemand;
    jest.isolateModules(() => {
      const otherCopy = jest.requireActual<typeof import('./fetchDemand')>('./fetchDemand');
      otherCopyDemand = otherCopy.createUrgentFetchDemand();
    });
    expect(otherCopyDemand).not.toBeInstanceOf(FetchDemand);

    let workDemand!: FetchDemand;
    const fn = jest.fn((demand: FetchDemand, address: string) => {
      workDemand = demand;
      return new Promise<string>(() => {});
    });
    const cached = withFetchDemandCacheAsync(fn, 'truthy');

    void cached('address');
    void cached('address', otherCopyDemand);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(workDemand.isUrgent()).toBe(true);
  });
});

describe('withCacheAsync', () => {
  it('passes the arguments as they are and treats a trailing undefined as an omitted argument', async () => {
    const fn = jest.fn((address: string, option?: string) => Promise.resolve(`${address}${option ?? ''}`));
    const cached = withCacheAsync(fn, 'truthy');

    await cached('address');
    await cached('address', undefined);

    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('address');
  });

  it('keeps a falsy answer under `always`', async () => {
    const fn = jest.fn((_key: string) => Promise.resolve(false));
    const cached = withCacheAsync(fn, 'always');

    expect(await cached('a')).toBe(false);
    expect(await cached('a')).toBe(false);

    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('re-asks a falsy answer under `truthy` and keeps a truthy one', async () => {
    const answers = [false, false, true];
    const fn = jest.fn((_key: string) => Promise.resolve(answers.shift()));
    const cached = withCacheAsync(fn, 'truthy');

    expect(await cached('a')).toBe(false);
    expect(await cached('a')).toBe(false);
    expect(await cached('a')).toBe(true);
    expect(await cached('a')).toBe(true);

    // Three questions and one final answer: the falsy ones were re-asked, the truthy one was not.
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('keeps nothing under `never` while still joining concurrent callers', async () => {
    let release: (value: string) => void;
    const pending = new Promise<string>((resolve) => {
      release = resolve;
    });
    const fn = jest.fn((_key: string) => pending);
    const cached = withCacheAsync(fn, 'never');

    const [first, second] = [cached('a'), cached('a')];
    release!('done');
    expect(await Promise.all([first, second])).toEqual(['done', 'done']);

    // The two overlapping callers shared one execution...
    expect(fn).toHaveBeenCalledTimes(1);

    await cached('a');

    // ...but the settled answer was not kept, so a later caller asks again.
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('honours a predicate that keeps `false` but not `undefined`', async () => {
    const answers: (boolean | undefined)[] = [undefined, false];
    const fn = jest.fn((_key: string) => Promise.resolve(answers.shift()));
    const cached = withCacheAsync(fn, (value) => value !== undefined);

    expect(await cached('a')).toBeUndefined();
    expect(await cached('a')).toBe(false);
    expect(await cached('a')).toBe(false);

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('never keeps a rejection, whatever the policy', async () => {
    const fn = jest.fn((_key: string) => Promise.resolve(false as boolean))
      .mockRejectedValueOnce(new Error('network'))
      .mockResolvedValueOnce(false);
    const cached = withCacheAsync(fn, 'always');

    await expect(cached('a')).rejects.toThrow('network');
    expect(await cached('a')).toBe(false);

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('keeps the answers of two wrappers of one function apart', async () => {
    const fn = jest.fn((_key: string) => Promise.resolve('answer'));
    const kept = withCacheAsync(fn, 'always');
    const notKept = withCacheAsync(fn, 'never');

    await kept('a');
    await notKept('a');

    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('caches per argument list', async () => {
    const fn = jest.fn((key: string) => Promise.resolve(key));
    const cached = withCacheAsync(fn, 'always');

    await cached('a');
    await cached('b');
    await cached('a');

    expect(fn).toHaveBeenCalledTimes(2);
  });
});
