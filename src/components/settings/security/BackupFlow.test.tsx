import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import { pause } from '../../../util/schedulers';

import BackupFlow, { BackupSlide } from './BackupFlow';

jest.mock('../backup/Backup', () => mockScreen('Back Up'));
jest.mock('../backup/BackupSafetyRules', () => mockScreen('Safety Rules'));
jest.mock('../backup/BackupSecretWords', () => mockScreen('Secret Words'));
jest.mock('../backup/BackupPrivateKey', () => mockScreen('Private Key'));

// Teact renders a change on the next frame
const RENDER_DELAY_MS = 50;

describe('BackupFlow', () => {
  let root: HTMLDivElement;

  async function renderFlow(currentSlide: BackupSlide) {
    TeactDOM.render(
      <BackupFlow
        isActive
        isSlideActive
        currentSlide={currentSlide}
        isMultichainAccount
        currentAccountId="0-mainnet"
        initialBackupType="words"
        initialHasMnemonicWallet
        onSlideChange={jest.fn()}
        onClose={jest.fn()}
        onSettingsClose={jest.fn()}
      />,
      root,
    );
    await pause(RENDER_DELAY_MS);
  }

  beforeEach(() => {
    root = document.createElement('div');
    document.body.appendChild(root);
  });

  afterEach(() => {
    TeactDOM.render(undefined, root);
    root.remove();
  });

  it('slides the safety rules in over the menu', async () => {
    await renderFlow(BackupSlide.Menu);
    await renderFlow(BackupSlide.SafetyRules);

    expect(root.querySelector('.Transition_slide-from')?.textContent).toBe('Back Up');
    expect(root.querySelector('.Transition_slide-to')?.textContent).toBe('Safety Rules');
  });

  it('slides the secret words in over the safety rules', async () => {
    await renderFlow(BackupSlide.SafetyRules);
    await renderFlow(BackupSlide.SecretWords);

    expect(root.querySelector('.Transition_slide-from')?.textContent).toBe('Safety Rules');
    expect(root.querySelector('.Transition_slide-to')?.textContent).toBe('Secret Words');
  });
});

function mockScreen(title: string) {
  const { default: Teact } = jest.requireActual('../../../lib/teact/teact');

  return {
    __esModule: true,
    default: () => Teact.createElement('div', undefined, title),
  };
}
