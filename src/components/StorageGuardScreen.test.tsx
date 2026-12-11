import React from '../lib/teact/teact';
import TeactDOM from '../lib/teact/teact-dom';
import { setGlobal } from '../global';

import type { GlobalState } from '../global/types';

import { APP_INSTALL_URL } from '../config';

import StorageGuardScreen from './StorageGuardScreen';

const SCHEDULED_WORK_MS = 50;

const mockHandleError = jest.fn();
const mockExportLogs = jest.fn((..._args: unknown[]) => Promise.resolve(true));

jest.mock('../util/handleError', () => ({
  handleError: (...args: unknown[]) => mockHandleError(...args),
}));
jest.mock('../global/helpers/logsExport', () => ({
  exportLogs: (...args: unknown[]) => mockExportLogs(...args),
}));
jest.mock('./ui/ParticlesCanvas', () => ({
  __esModule: true,
  default: () => undefined,
}));

let root: HTMLDivElement;

async function renderScreen(reason: 'newerEngine' | 'notLoaded') {
  TeactDOM.render(<StorageGuardScreen reason={reason} />, root);
  await jest.advanceTimersByTimeAsync(SCHEDULED_WORK_MS);
}

beforeEach(async () => {
  jest.useFakeTimers();
  mockHandleError.mockClear();
  mockExportLogs.mockClear();
  root = document.createElement('div');
  document.body.append(root);

  // The state as the page has it before the `init` action, which this screen never lets run
  setGlobal({} as GlobalState);
  await renderScreen('newerEngine');
});

afterEach(async () => {
  TeactDOM.render(undefined, root);
  await jest.advanceTimersByTimeAsync(SCHEDULED_WORK_MS);
  root.remove();
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function getButton(text: string) {
  return Array.from(root.querySelectorAll('button')).find((button) => button.textContent === text)!;
}

it('renders with no global state behind it', () => {
  expect(mockHandleError).not.toHaveBeenCalled();
  expect(root.querySelector('h1')!.textContent).toContain('Time to update');
});

it('marks its English text as English, left to right, inside a page in the wallet language', () => {
  expect(root.querySelector('[lang="en"][dir="ltr"] h1')).not.toBeNull();
});

it('offers to try again when the storage check did not load', async () => {
  // jsdom cannot reload a page and reports each attempt as an error of its own
  const reportError = jest.spyOn(console, 'error').mockImplementation(() => undefined);

  await renderScreen('notLoaded');
  getButton('Try Again').click();

  expect(root.querySelector('h1')!.textContent).toContain('Couldn\'t start');
  expect(reportError.mock.calls.some(([err]) => String(err).includes('navigation'))).toBe(true);
});

it('opens the install page from the main button', () => {
  const open = jest.spyOn(window, 'open').mockImplementation(() => null); // eslint-disable-line no-null/no-null

  getButton('Get the Latest Version').click();

  expect(open).toHaveBeenCalledWith(APP_INSTALL_URL, '_blank', 'noopener');
});

it('exports the logs, which need no running app', async () => {
  getButton('Export Logs').click();
  await jest.advanceTimersByTimeAsync(SCHEDULED_WORK_MS);

  expect(mockExportLogs).toHaveBeenCalledWith({});
});
