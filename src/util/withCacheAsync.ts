/**
 * @fileoverview Memoizes an async function, with the fate of a falsy result declared per call site.
 *
 * A wrapped function answers one of two kinds of question. Some answers are facts about the chain
 * that cannot change once known, such as the jetton wallet address of a pair; others are verdicts
 * about a moving world, such as "this wallet is not initialized", and those are revocable by the
 * next block. Nothing in a signature says which kind it is, so the policy is required and the
 * question reaches whoever adds the call.
 *
 * `'never'` is a real policy rather than an opt-out: the promise is still shared while it is in
 * flight, and only the settled result is dropped.
 */

import { FetchDemand, isFetchDemand } from './fetchDemand';

/**
 * - `'always'` - the answer cannot change; a falsy value is as final as a truthy one
 * - `'truthy'` - only a truthy answer is final; a falsy one is re-asked next time
 * - `'never'` - no answer is kept; the wrapper only joins concurrent callers
 * - a predicate - anything more specific, e.g. keeping `false` but not `undefined`
 */
type CachePolicy<T> = 'always' | 'truthy' | 'never' | ((value: T) => boolean);

type CacheEntry = {
  promise: Promise<any>;
  demand?: FetchDemand;
};

export default function withCacheAsync<T extends AnyAsyncFunction>(
  fn: T,
  policy: CachePolicy<Awaited<ReturnType<T>>>,
) {
  return createCachedFunction(fn, buildPredicate(policy), false) as (
    ...args: Parameters<T>
  ) => Promise<Awaited<ReturnType<T>>>;
}

/**
 * Like `withCacheAsync`, for work that makes provider requests. The work gets a `FetchDemand` of its own as the first
 * argument and makes its requests on behalf of it. A caller may pass its demand as the last argument: the demand is
 * left out of the cache key and is lent to the work while the caller waits for the result, so the requests of work that
 * someone else started move ahead while an urgent caller waits for them.
 */
export function withFetchDemandCacheAsync<Args extends any[], R>(
  fn: (demand: FetchDemand, ...args: Args) => Promise<R>,
  policy: CachePolicy<R>,
) {
  return createCachedFunction(fn, buildPredicate(policy), true) as (
    ...args: Args | [...Args, FetchDemand?]
  ) => Promise<R>;
}

function createCachedFunction(
  fn: AnyAsyncFunction,
  canBeCached: (value: any) => boolean,
  shouldPassDemand: boolean,
) {
  // One store per wrapper, so two wrappers of one function cannot answer for each other's policy
  const fnCache = new Map<string, CacheEntry>();

  return async (...args: any[]) => {
    const callerDemand = shouldPassDemand ? args.find(isFetchDemand) : undefined;
    const keyArgs = callerDemand ? args.filter((arg) => arg !== callerDemand) : args;
    const cacheKey = buildCacheKey(keyArgs);

    const cachedEntry = fnCache.get(cacheKey);
    if (cachedEntry) {
      return waitForEntry(cachedEntry, callerDemand);
    }

    const demand = shouldPassDemand ? new FetchDemand() : undefined;
    const resultPromise = demand ? fn(demand, ...keyArgs) : fn(...args);
    const entry = { promise: resultPromise, demand };
    fnCache.set(cacheKey, entry); // Putting into the cache early to prevent concurrent `fn` calls

    try {
      const result = await waitForEntry(entry, callerDemand);
      if (!canBeCached(result)) {
        fnCache.delete(cacheKey);
      }
      return result;
    } catch (err) {
      fnCache.delete(cacheKey);
      throw err;
    }
  };
}

function waitForEntry({ promise, demand }: CacheEntry, callerDemand?: FetchDemand) {
  return demand && callerDemand ? callerDemand.waitFor(demand, promise) : promise;
}

function buildPredicate<T>(policy: CachePolicy<T>): (value: T) => boolean {
  if (typeof policy === 'function') {
    return policy;
  }

  switch (policy) {
    case 'always':
      return () => true;
    case 'never':
      return () => false;
    case 'truthy':
      return (value) => !!value;
    default:
      return assertUnreachable(policy);
  }
}

function assertUnreachable(value: never): never {
  throw new Error(`Unsupported cache policy: ${String(value)}`);
}

function buildCacheKey(args: any[]) {
  // A trailing `undefined` is the same call as an omitted argument
  let length = args.length;
  while (length && args[length - 1] === undefined) {
    length--;
  }

  return args.slice(0, length).reduce((cacheKey, arg) => {
    return `${cacheKey}_${typeof arg === 'object' ? JSON.stringify(arg) : arg}`;
  }, '');
}
