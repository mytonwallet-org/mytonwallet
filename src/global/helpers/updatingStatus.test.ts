import '../../../tests/initGlobal';

import type { Account, GlobalState } from '../types';

import { getGlobal, setGlobal } from '../index';
import { getUpdateStartedAt, setUpdateStartedAt } from './updatingStatus';

const ACCOUNT_ID = '0-ton-mainnet';
const ACCOUNT: Account = { title: 'Main', type: 'mnemonic', byChain: {} };

function setAccounts(byId: Record<string, Account>) {
  const global = getGlobal();
  setGlobal({ ...global, accounts: { ...global.accounts, byId } } as GlobalState);
}

// Global callbacks run once the current task ends
const flushCallbacks = () => new Promise<void>((resolve) => {
  setTimeout(resolve, 0);
});

beforeEach(async () => {
  setAccounts({ [ACCOUNT_ID]: ACCOUNT });
  await flushCallbacks();
});

afterEach(() => {
  setUpdateStartedAt(ACCOUNT_ID, 'balance', undefined);
});

it('keeps the start time while the account record changes', async () => {
  setUpdateStartedAt(ACCOUNT_ID, 'balance', 1_000);

  setAccounts({ [ACCOUNT_ID]: { ...ACCOUNT, title: 'Renamed' } });
  await flushCallbacks();

  expect(getUpdateStartedAt(ACCOUNT_ID, 'balance')).toBe(1_000);
});

it('forgets the start time of a removed account, so one added with its id starts afresh', async () => {
  // The SDK stops the update together with the account, and its end is never reported
  setUpdateStartedAt(ACCOUNT_ID, 'balance', 1_000);

  setAccounts({});
  await flushCallbacks();
  setAccounts({ [ACCOUNT_ID]: { ...ACCOUNT, title: 'Added again' } });
  await flushCallbacks();

  expect(getUpdateStartedAt(ACCOUNT_ID, 'balance')).toBeUndefined();
});
