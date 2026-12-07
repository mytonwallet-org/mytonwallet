import Deferred from '../../util/Deferred';
import { handleError } from '../../util/handleError';
import { pause } from '../../util/schedulers';
import {
  addUntypedActionHandler, execAfterActions, getUntypedActions, getUntypedGlobal, setUntypedGlobal,
} from './teactn';

jest.mock('../../util/handleError', () => ({ handleError: jest.fn() }));

const actions = getUntypedActions();

beforeEach(() => {
  setUntypedGlobal({});
  jest.mocked(handleError).mockClear();
});

describe('dispatching an action', () => {
  it('rejects with the error a handler throws', async () => {
    const error = new Error('No address');
    addUntypedActionHandler('throwAtOnce', () => {
      throw error;
    });

    await expect(actions.throwAtOnce()).rejects.toBe(error);
  });

  it('rejects with the error an async handler rejects with', async () => {
    const error = new Error('Offline');
    addUntypedActionHandler('rejectLater', async () => {
      await Promise.resolve();
      throw error;
    });

    await expect(actions.rejectLater()).rejects.toBe(error);
  });

  it('settles once every handler of the action is done', async () => {
    const slowHandler = new Deferred<void>();
    const order: string[] = [];
    addUntypedActionHandler('runTwoHandlers', () => {
      order.push('first');
    });
    addUntypedActionHandler('runTwoHandlers', async () => {
      await slowHandler.promise;
      order.push('second');
    });

    const dispatch = actions.runTwoHandlers().then(() => order.push('settled'));
    await Promise.resolve();
    slowHandler.resolve();
    await dispatch;

    expect(order).toEqual(['first', 'second', 'settled']);
  });

  it('rejects only once the other handlers of a failing action are done', async () => {
    const slowHandler = new Deferred<void>();
    const order: string[] = [];
    addUntypedActionHandler('failBesideSlowHandler', () => {
      throw new Error('Failed');
    });
    addUntypedActionHandler('failBesideSlowHandler', async () => {
      await slowHandler.promise;
      order.push('slow handler');
    });

    const dispatch = actions.failBesideSlowHandler().catch(() => order.push('rejected'));
    await pause(0);
    slowHandler.resolve();
    await dispatch;

    expect(order).toEqual(['slow handler', 'rejected']);
  });

  it('rejects with the failure of the handler added first and reports the others', async () => {
    const slowHandler = new Deferred<void>();
    const firstError = new Error('First handler');
    const laterError = new Error('Later handler');
    addUntypedActionHandler('failInTwoHandlers', async () => {
      await slowHandler.promise;
      throw firstError;
    });
    addUntypedActionHandler('failInTwoHandlers', () => {
      throw laterError;
    });

    const dispatch = actions.failInTwoHandlers();
    await pause(0);
    slowHandler.resolve();

    await expect(dispatch).rejects.toBe(firstError);
    expect(handleError).toHaveBeenCalledWith(laterError);
  });

  it('runs the actions queued behind one that throws', async () => {
    const order: string[] = [];
    addUntypedActionHandler('throwBeforeNext', (global, nestedActions) => {
      void nestedActions.recordAfterThrow().catch(() => undefined);
      throw new Error('Failed');
    });
    addUntypedActionHandler('recordAfterThrow', () => {
      order.push('next');
    });

    await expect(actions.throwBeforeNext()).rejects.toThrow('Failed');
    await Promise.resolve();

    expect(order).toEqual(['next']);
  });
});

describe('ordering actions', () => {
  it.each([false, true])('runs a nested action after its parent and keeps both updates (after await: %s)', async (
    shouldAwait,
  ) => {
    const order: string[] = [];
    const parentName = `updateParent${shouldAwait}`;
    const childName = `updateChild${shouldAwait}`;
    addUntypedActionHandler(childName, (global) => {
      order.push('child');
      return { ...global, hasChildUpdate: true };
    });
    addUntypedActionHandler(parentName, async (global, nestedActions) => {
      if (shouldAwait) await Promise.resolve();

      global = getUntypedGlobal();
      order.push('before');
      void nestedActions[childName]();
      order.push('after');
      setUntypedGlobal({ ...global, hasParentUpdate: true });
    });

    await actions[parentName]();

    expect(order).toEqual(['before', 'after', 'child']);
    expect(getUntypedGlobal()).toMatchObject({ hasParentUpdate: true, hasChildUpdate: true });
  });

  it.each([false, true])('runs after-action callbacks after the nested actions (after await: %s)', async (
    shouldAwait,
  ) => {
    const order: string[] = [];
    const parentName = `runParentWithCallback${shouldAwait}`;
    const childName = `runChildWithCallback${shouldAwait}`;
    const grandchildName = `runGrandchildWithCallback${shouldAwait}`;
    const callbackActionName = `runCallbackAction${shouldAwait}`;
    const callbackActionDone = new Deferred();
    addUntypedActionHandler(grandchildName, () => {
      order.push('grandchild');
    });
    addUntypedActionHandler(callbackActionName, () => {
      order.push('callback action');
    });
    addUntypedActionHandler(childName, (global, nestedActions) => {
      void nestedActions[grandchildName]();
      order.push('child');
    });
    addUntypedActionHandler(parentName, async (global, nestedActions) => {
      if (shouldAwait) await Promise.resolve();

      execAfterActions(() => {
        order.push('callback');
        void nestedActions[callbackActionName]().then(callbackActionDone.resolve);
      });
      void nestedActions[childName]();
      order.push('parent');
    });

    await actions[parentName]();
    await callbackActionDone.promise;

    expect(order).toEqual(['parent', 'child', 'grandchild', 'callback', 'callback action']);
  });

  it('runs the pending actions in order before a forced sync action', () => {
    const order: string[] = [];
    addUntypedActionHandler('runPendingParent', (global, nestedActions) => {
      void nestedActions.runPendingChild();
      order.push('pending parent');
    });
    addUntypedActionHandler('runPendingChild', () => {
      order.push('pending child');
    });
    addUntypedActionHandler('runForcedAction', () => {
      order.push('forced');
    });

    void actions.runPendingParent();
    void actions.runForcedAction(undefined, { forceSyncOnIOs: true });

    expect(order).toEqual(['pending parent', 'pending child', 'forced']);
  });

  it('lets other actions run while an awaited nested action is pending', async () => {
    const order: string[] = [];
    const startChild = new Deferred();
    const finishChild = new Deferred();
    addUntypedActionHandler('runAwaitedChild', async () => {
      order.push('child');
      startChild.resolve();
      await finishChild.promise;
      order.push('child finished');
    });
    addUntypedActionHandler('runIndependentAction', () => {
      order.push('independent');
    });
    addUntypedActionHandler('runAwaitingParent', async (global, nestedActions) => {
      await Promise.resolve();
      const childPromise = nestedActions.runAwaitedChild();
      order.push('parent');
      await childPromise;
      order.push('parent finished');
    });

    const parentPromise = actions.runAwaitingParent();
    await startChild.promise;
    await actions.runIndependentAction();
    expect(order).toEqual(['parent', 'child', 'independent']);

    finishChild.resolve();
    await parentPromise;

    expect(order).toEqual(['parent', 'child', 'independent', 'child finished', 'parent finished']);
  });
});
