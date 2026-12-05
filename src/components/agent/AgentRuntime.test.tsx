import React from '../../lib/teact/teact';
import TeactDOM from '../../lib/teact/teact-dom';
import { getGlobal, setGlobal } from '../../global';

import { SettingsState } from '../../global/types';

import { SUPPORT_USERNAME } from '../../config';
import Deferred from '../../util/Deferred';
import { pause, waitFor } from '../../util/schedulers';
import { callApi } from '../../api';

import AgentV2Chats from '../agentV2/AgentV2Chats';
import Settings from '../settings/Settings';
import AgentRuntime from './AgentRuntime';

jest.mock('../../api', () => ({ callApi: jest.fn() }));
jest.mock('../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en' }),
}));
jest.mock('../agentV2/AgentV2Chats', () => ({
  __esModule: true,
  default: jest.fn(() => 'agent-v2-chats'),
}));

const AgentV2ChatsMock = jest.mocked(AgentV2Chats);

let root: HTMLDivElement;

beforeEach(() => {
  root = document.createElement('div');
  document.body.appendChild(root);
  AgentV2ChatsMock.mockClear();
});

afterEach(() => {
  TeactDOM.render(undefined, root);
  root.remove();
});

describe('Settings support', () => {
  it('asks whether to call an operator only while the settings stay active', async () => {
    const consent = new Deferred<boolean>();
    jest.mocked(callApi).mockReturnValueOnce(consent.promise as never).mockResolvedValue(true);
    const global = getGlobal();
    setGlobal({
      ...global,
      settings: { ...global.settings, state: SettingsState.Initial },
      restrictions: { ...global.restrictions, isAgentSupportEnabled: true },
    });
    const portals = document.createElement('div');
    portals.id = 'portals';
    document.body.appendChild(portals);
    try {
      TeactDOM.render(<Settings isActive />, root);
      const findSupport = () => [...root.querySelectorAll('button')]
        .find(({ textContent }) => textContent === 'Ask a Question');
      expect(await waitFor(() => Boolean(findSupport()), 10, 20)).toBe(true);
      findSupport()!.click();
      TeactDOM.render(<Settings isActive={false} />, root);
      consent.resolve(true);
      await pause(50);
      expect(portals.textContent).not.toContain('$agent_support_confirm_title');

      TeactDOM.render(<Settings isActive />, root);
      findSupport()!.click();
      expect(await waitFor(() => portals.textContent!.includes('$agent_support_confirm_title'), 10, 20)).toBe(true);
    } finally {
      TeactDOM.render(undefined, root);
      portals.remove();
      setGlobal(global);
    }
  });

  it.each([false, undefined])('links to the support bot when the backend flag is %s', async (isAgentSupportEnabled) => {
    const global = getGlobal();
    setGlobal({
      ...global,
      settings: { ...global.settings, state: SettingsState.Initial },
      restrictions: { ...global.restrictions, isAgentSupportEnabled },
    });
    try {
      TeactDOM.render(<Settings isActive />, root);
      const findSupport = () => [...root.querySelectorAll('a')]
        .find(({ textContent }) => textContent?.startsWith('Ask a Question'));
      expect(await waitFor(() => Boolean(findSupport()), 10, 20)).toBe(true);
      expect(findSupport()!.getAttribute('href')).toBe(`https://t.me/${SUPPORT_USERNAME}`);
      expect([...root.querySelectorAll('button')].some(({ textContent }) => textContent === 'Ask a Question'))
        .toBe(false);
    } finally {
      TeactDOM.render(undefined, root);
      setGlobal(global);
    }
  });
});

describe('AgentRuntime', () => {
  // The chunk loads and renders over several frames, which a busy CI runner stretches past any fixed pause
  const waitForLoadedChats = () => waitFor(() => root.textContent === 'agent-v2-chats', 10, 300);

  it('lazy-loads the Agent interface', async () => {
    TeactDOM.render(<AgentRuntime isActive />, root);
    const spinner = root.querySelector('[aria-label="Loading..."]');
    expect(spinner).not.toBeNull();
    expect(root.textContent).toBe('');

    expect(await waitForLoadedChats()).toBe(true);
    // A second render would land within a few frames of the first
    await pause(100);
    expect(AgentV2ChatsMock).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[aria-label="Loading..."]')).toBe(spinner);
    AgentV2ChatsMock.mock.calls[0][0].onReady!();
    expect(await waitFor(() => !root.contains(spinner), 10, 300)).toBe(true);
  });

  it('shows the loaded interface at once when it mounts again, as across the phone breakpoint', async () => {
    TeactDOM.render(<AgentRuntime isActive />, root);
    expect(await waitForLoadedChats()).toBe(true);
    TeactDOM.render(undefined, root);

    TeactDOM.render(<AgentRuntime isActive />, root);
    expect(root.textContent).toBe('agent-v2-chats');
  });
});
