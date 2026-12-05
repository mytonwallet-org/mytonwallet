import type { FC } from '../../../lib/teact/teact';
import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import type { GlobalState } from '../../../global/types';

import { selectIsCurrentAccountReadOnly } from '../../../global/selectors/accounts';
import { pause } from '../../../util/schedulers';
import { enclave } from '../../../enclave';

import PortraitActions from '../../main/sections/Actions/PortraitActions';
import TopActions from '../../main/sections/Actions/TopActions';
import MfaRecoveryWarning from '../../main/sections/Warnings/MfaRecoveryWarning';
import SettingsSecurity from '../SettingsSecurity';
import MfaRecovery from './MfaRecovery';
import MfaRecoveryPassword from './MfaRecoveryPassword';

const mockActions: Record<string, jest.Mock> = {};
const mockAuthProps: { enclaveSessionValidUntil?: number } = {};

jest.mock('../../../global', () => {
  const { createElement } = jest.requireActual('../../../lib/teact/teact');
  const getActions = () => new Proxy(mockActions, {
    get: (actions, name: string) => (actions[name] ??= jest.fn()),
  });
  return {
    ...jest.requireActual('../../../global'),
    getActions,
    getPromiseActions: getActions,
    getGlobal: () => ({ settings: { animationLevel: 0 }, enclaveSession: { token: 'cached-token' } }),
    withGlobal: () => (Component: FC<Record<string, unknown>>) => (props: Record<string, unknown>) => (
      createElement(Component, { ...mockAuthProps, ...props })
    ),
  };
});
jest.mock('../../../api', () => ({ callApi: jest.fn() }));
jest.mock('../../../enclave', () => ({ enclave: { authorizeOrThrow: jest.fn() } }));
jest.mock('../../../hooks/useLang', () => ({
  __esModule: true,
  default: () => Object.assign((key: string) => key, { code: 'en', isRtl: false }),
}));
jest.mock('../../ui/AnimatedIconWithPreview', () => ({ __esModule: true, default: () => undefined }));
jest.mock('../../main/modals/LogOutModal', () => ({ __esModule: true, default: () => undefined }));

describe('MFA recovery UI', () => {
  let root: HTMLDivElement;
  beforeEach(() => {
    jest.clearAllMocks();
    delete mockAuthProps.enclaveSessionValidUntil;
    root = document.createElement('div');
    document.body.appendChild(root);
  });
  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it.each([false, true])('requires explicit SDK removal (had cached state: %s)', async (hadCachedState) => {
    const props = {
      isSlideActive: true, openRecoveryPassword: jest.fn(), onBackClick: jest.fn(), langCode: 'en' as const,
      recovery: { phase: 'idle' as const, blockedUntil: 0, isGasSufficient: true },
    };
    if (hadCachedState) {
      TeactDOM.render(<MfaRecovery {...props} />, root);
      await pause(20);
    }
    TeactDOM.render(<MfaRecovery {...{ ...props, recovery: undefined, hasLoadFailed: true }} />, root);
    await pause(20);
    expect(root.textContent).toContain('State Unavailable');
    expect(root.textContent).not.toContain('2FA Removed');
    const removed = { ...props, recovery: { ...props.recovery, phase: 'removed' as const } };
    TeactDOM.render(<MfaRecovery {...removed} />, root);
    await pause(20);
    expect(root.textContent).toContain('2FA Removed');
  });

  it.each(['toolbar', 'portrait'])('restricts spending without hiding Fund or recovery (%s)', async (layout) => {
    const account = { type: 'mnemonic', byChain: { ton: { address: 'synthetic-wallet' } } };
    for (const phase of ['idle', 'inProgress', 'readyToFinish', 'cooldown'] as const) {
      const blockedUntil = phase === 'inProgress' ? Date.now() / 1000 + 1_209_600 : 0;
      const recovery = { phase, blockedUntil, isGasSufficient: true, isStartedHere: true };
      const global = {
        currentAccountId: '0-mainnet', accounts: { byId: { '0-mainnet': account } },
        byAccountId: { '0-mainnet': { mfaRecovery: recovery } }, settings: { isTestnet: false },
      } as unknown as GlobalState;
      const actions = {
        isActive: true, isViewMode: selectIsCurrentAccountReadOnly(global), hasAddresses: true, theme: 'light',
      };
      const warning = { recovery, isStartedHere: true, isMnemonicAccount: true, langCode: 'en' as const };
      const portraitActions = {
        isReadOnly: selectIsCurrentAccountReadOnly(global), stakingStatus: 'inactive' as const,
        containerRef: { current: root }, onEarnClick: jest.fn(), isOffRampDisabled: true,
      };
      TeactDOM.render(
        <>
          {layout === 'portrait' ? <PortraitActions {...portraitActions} /> : <TopActions {...actions} />}
          <MfaRecoveryWarning {...warning} />
        </>, root);
      await pause(30);
      const titles = Array.from(root.querySelectorAll('button')).map((button) => button.textContent);
      const isRunning = phase === 'inProgress' || phase === 'readyToFinish';
      expect(titles.includes('Send')).toBe(!isRunning);
      expect(titles.includes('Fund')).toBe(true);
      if (layout === 'portrait') {
        expect(titles.includes('Trade')).toBe(!isRunning);
        expect(titles.includes('Earn')).toBe(!isRunning);
      }
      expect(titles.includes(phase === 'readyToFinish' ? 'Finish Removal' : 'More Info')).toBe(isRunning);
      expect(account.type).toBe('mnemonic');
    }
  });

  it.each(['inProgress', 'cooldown'] as const)('renders the Arabic recovery timer (%s)', async (phase) => {
    const props = {
      isSlideActive: true, openRecoveryPassword: jest.fn(), onBackClick: jest.fn(), langCode: 'ar' as const,
      recovery: {
        phase, blockedUntil: Date.now() / 1000 + 86400 + 5 * 3600 + 30 * 60, isGasSufficient: true,
      },
    };
    TeactDOM.render(<MfaRecovery {...props} />, root);
    await pause(30);
    expect(root.textContent).toContain(phase === 'inProgress' ? 'Removal Started' : 'Removal Stopped');
    if (phase === 'inProgress') {
      const cancel = Array.from(root.querySelectorAll('button'))
        .find((button) => button.textContent === 'Stop Removal, Keep 2FA')!;
      cancel.click();
      expect(props.openRecoveryPassword).toHaveBeenCalledWith('cancel');
    }
  });

  it('renders the Arabic Security badge with a singular or dual smaller unit', async () => {
    const props = {
      isActive: true, isAutoUpdateEnabled: false,
      hasCurrentAccountMfa: true, isMnemonicAccount: true, langCode: 'ar' as const,
      currentAccountId: '0-mainnet',
      mfaRecovery: {
        phase: 'inProgress' as const,
        blockedUntil: Date.now() / 1000 + 5 * 86400 + 2 * 3600 + 30 * 60 - 60,
        isGasSufficient: true,
      },
      onBackClick: jest.fn(), onSettingsClose: jest.fn(), onAutoUpdateEnabledToggle: jest.fn(),
    };
    TeactDOM.render(<SettingsSecurity {...props} />, root);
    await pause(30);
    expect(root.textContent).toContain('2FA with Telegram');
    expect(root.textContent).toContain('5');
  });

  it('updates the open Security badge at the recovery deadline without an account update', async () => {
    const props = {
      isActive: true, isAutoUpdateEnabled: false,
      hasCurrentAccountMfa: true, isMnemonicAccount: true, langCode: 'en' as const,
      currentAccountId: '0-mainnet',
      mfaRecovery: {
        phase: 'inProgress' as const, blockedUntil: Math.ceil(Date.now() / 1000) - 59, isGasSufficient: true,
      },
      onBackClick: jest.fn(), onSettingsClose: jest.fn(), onAutoUpdateEnabledToggle: jest.fn(),
    };
    TeactDOM.render(<SettingsSecurity {...props} />, root);
    await pause(50);
    expect(root.textContent).toContain('2FA with Telegram');
    expect(root.textContent).not.toContain('Ready');
    await pause(2200);
    expect(root.textContent).toContain('Ready');
  });

  it.each(['password', 'cached authorization'])('retries a failed operation after %s', async (auth) => {
    if (auth === 'cached authorization') mockAuthProps.enclaveSessionValidUntil = Date.now() + 60_000;
    jest.mocked(enclave.authorizeOrThrow).mockResolvedValue({ token: 'new-token', validUntil: undefined });
    const props = {
      isActive: true, isSlideActive: true, purpose: 'start' as const,
      onBackClick: jest.fn(), openMfaRecovery: jest.fn(),
    };
    const render = (isLoading = false, error?: string) => TeactDOM.render(
      <MfaRecoveryPassword {...{ ...props, isLoading, error }} />, root,
    );
    render();
    await pause(100);
    for (let attempt = 1; attempt <= 2; attempt++) {
      const input = root.querySelector('input');
      if (input) {
        input.value = 'test-password';
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await pause(20);
      }
      Array.from(root.querySelectorAll('button')).find((button) => button.textContent === 'Continue')!.click();
      await pause(20);
      expect(mockActions.startMfaRecoveryProcess).toHaveBeenCalledTimes(attempt);
      render(true);
      await pause(20);
      render(false, 'The result could not be confirmed.');
      await pause(100);
    }
    expect(props.openMfaRecovery).not.toHaveBeenCalled();
  });
});
