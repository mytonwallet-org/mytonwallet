import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';

import { pause } from '../../util/schedulers';

import CreatePasswordForm from './CreatePasswordForm';

jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));

jest.mock('../../hooks/useFocusAfterAnimation', () => ({
  __esModule: true,
  default: () => undefined,
}));

jest.mock('../../util/windowEnvironment', () => ({
  ...jest.requireActual('../../util/windowEnvironment'),
  IS_ANDROID: false,
  IS_IOS: false,
}));

// Keep the warning presentation observable without mounting a portal.
jest.mock('./Modal', () => ({
  __esModule: true,
  default: ({ isOpen, title }: { isOpen: boolean; title: string }) => {
    const teact = jest.requireActual('../../lib/teact/teact');
    return isOpen ? teact.createElement('div', { className: 'test-warning' }, title) : undefined;
  },
}));

describe('CreatePasswordForm validation', () => {
  let root: HTMLDivElement;
  let onSubmit: jest.Mock;

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
    onSubmit = jest.fn();
    renderForm(true);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  function renderForm(isActive: boolean) {
    TeactDOM.render(
      <CreatePasswordForm isActive={isActive} formId="test-password-form" onCancel={jest.fn()} onSubmit={onSubmit} />,
      root,
    );
  }

  async function enter(id: string, value: string) {
    const input = root.querySelector<HTMLInputElement>(`#${id}`)!;
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await pause(25);
  }

  async function submit() {
    root.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  }

  async function waitFor(condition: () => boolean) {
    for (let attempt = 0; attempt < 80 && !condition(); attempt++) {
      await pause(25);
    }
    expect(condition()).toBe(true);
  }

  function canContinue() {
    const button = root.querySelector<HTMLButtonElement>('form button[type="submit"]');
    return Boolean(button && !button.disabled);
  }

  it('accepts a matching artificial password under the existing policy', async () => {
    const sample = 'Artificial1!';
    await enter('first-password', sample);
    await enter('second-password', sample);
    await waitFor(canContinue);
    await submit();
    await waitFor(() => onSubmit.mock.calls.length === 1);
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(root.querySelector('.test-warning')).toBeNull();
  });

  it('does not submit mismatching artificial inputs', async () => {
    await enter('first-password', 'Artificial1!');
    await enter('second-password', 'Different1!');
    await waitFor(() => !canContinue() || root.textContent!.includes('Passwords must be equal.'));
    await submit();
    await pause(25);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('applies the existing weak-password warning to the current artificial input', async () => {
    await enter('first-password', 'Artificial1!');
    await enter('second-password', 'Artificial1!');
    await enter('first-password', 'sample');
    await enter('second-password', 'sample');
    await waitFor(canContinue);
    await submit();
    await waitFor(() => Boolean(root.querySelector('.test-warning')));
    expect(onSubmit).not.toHaveBeenCalled();
    expect(root.querySelector('.test-warning')?.textContent).toBe('Insecure Password');
  });

  it('clears artificial input on deactivation and keeps the reopened form empty', async () => {
    await enter('first-password', 'Artificial1!');
    await enter('second-password', 'Artificial1!');
    await waitFor(canContinue);
    renderForm(false);
    await waitFor(() => [...root.querySelectorAll<HTMLInputElement>('input[type="password"]')]
      .every((input) => input.value === '' && input.disabled));
    await submit();
    expect(onSubmit).not.toHaveBeenCalled();

    renderForm(true);
    await waitFor(() => !canContinue());
    expect(root.querySelector<HTMLInputElement>('#first-password')?.value).toBe('');
    expect(root.querySelector<HTMLInputElement>('#second-password')?.value).toBe('');
    expect(root.querySelector<HTMLInputElement>('#first-password')?.disabled).toBe(false);
    expect(root.querySelector<HTMLInputElement>('#second-password')?.disabled).toBe(false);
    expect(root.querySelector('.test-warning')).toBeNull();
  });

  it('closes the existing warning when the form becomes inactive', async () => {
    await enter('first-password', 'sample');
    await enter('second-password', 'sample');
    await waitFor(canContinue);
    await submit();
    await waitFor(() => Boolean(root.querySelector('.test-warning')));
    renderForm(false);
    await waitFor(() => !root.querySelector('.test-warning'));
    renderForm(true);
    await waitFor(() => !canContinue());
    expect(onSubmit).not.toHaveBeenCalled();
  });
});
