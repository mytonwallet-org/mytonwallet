import React from '../../../lib/teact/teact';
import TeactDOM from '../../../lib/teact/teact-dom';

import { pause } from '../../../util/schedulers';
import { startQuantumOrb } from './helpers/quantumOrbRenderer';

import QuantumOrb from './QuantumOrb';

jest.mock('../../../global', () => ({
  ...jest.requireActual('../../../global'),
  withGlobal: () => (Component: unknown) => Component,
}));
jest.mock('../../../lib/teact/heavyAnimation', () => ({
  ...jest.requireActual('../../../lib/teact/heavyAnimation'),
  onFullyIdle: (callback: NoneToVoidFunction) => callback(),
}));
// The style sheet shares its stub with the pictures: a class name reads as its key and a picture as a stub URL
jest.mock('./QuantumOrb.module.scss', () => new Proxy({}, {
  get: (_, name) => {
    if (name === '__esModule') return false;
    if (typeof name === 'symbol' || name === 'toString') return () => 'test-file-stub';
    return name;
  },
}));
jest.mock('./helpers/quantumOrbRenderer', () => ({
  startQuantumOrb: jest.fn(() => ({
    setMood: jest.fn(), setIsDark: jest.fn(), setIsPaused: jest.fn(), stop: jest.fn(),
  })),
}));

const QuantumOrbWithState = QuantumOrb as unknown as (props: Record<string, unknown>) => ReturnType<typeof QuantumOrb>;

// Enough for a render and its effects
const SETTLE_MS = 50;

describe('QuantumOrb', () => {
  let hero: HTMLDivElement;

  beforeEach(() => {
    hero = document.createElement('div');
    document.body.append(hero);
  });

  afterEach(async () => {
    TeactDOM.render(undefined, hero);
    await pause(SETTLE_MS);
    hero.remove();
  });

  it('moves the badge in the animation frame that draws the sphere', async () => {
    TeactDOM.render(<QuantumOrbWithState mood="calm" theme="light" animationLevel={2} />, hero);
    await pause(SETTLE_MS);
    const { onMove } = jest.mocked(startQuantumOrb).mock.calls[0][0];

    onMove!(3, -4);

    expect(hero.style.getPropertyValue('--orb-shift-x')).toBe('3.0px');
    expect(hero.style.getPropertyValue('--orb-shift-y')).toBe('-4.0px');
  });

  it('keeps the poster over the canvas until the orb draws its first frame', async () => {
    TeactDOM.render(<QuantumOrbWithState mood="calm" theme="light" animationLevel={2} />, hero);
    await pause(SETTLE_MS);
    const poster = hero.querySelector('img')!;
    const canvas = hero.querySelector('canvas')!;
    expect(poster.classList.contains('posterHidden')).toBe(false);
    expect(canvas.classList.contains('started')).toBe(false);

    jest.mocked(startQuantumOrb).mock.lastCall![0].onStart();
    await pause(SETTLE_MS);

    expect(poster.classList.contains('posterHidden')).toBe(true);
    expect(canvas.classList.contains('started')).toBe(true);
  });
});
