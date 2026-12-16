// Imports schedule layout work, so they must share the test clock
import '../../../../../tests/initFakeTimers';

import { forceMutation } from '../../../../lib/fasterdom/fasterdom';
import { startQuantumOrb } from './quantumOrbRenderer';

jest.mock('../../../agent/helpers/linkWebGlProgram', () => ({ __esModule: true, default: () => ({}) }));

const SIZE = { width: 420, height: 394 };
const CENTER = { x: 210, y: 168 };
const FRAMES_MS = 200;
const SLOW_FRAME_MS = 50;
const SLOW_DEVICE_WATCH_MS = 10_000;
// The haze pass and the scene pass
const DRAW_CALLS_PER_FRAME = 2;

describe('startQuantumOrb', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['a moving', false],
    ['a still', true],
  ])('hands %s sphere to `onMove` in the frame it draws, where a style can be written', async (_, isStill) => {
    const drawnAt: number[] = [];
    const movedAt: number[] = [];
    const hero = document.createElement('div');

    const orb = startOrb({
      gl: createFakeGl(() => drawnAt.push(Date.now())),
      isStill,
      onMove: (x) => {
        movedAt.push(Date.now());
        forceMutation(() => hero.style.setProperty('--orb-shift-x', `${x}px`), hero);
      },
    });
    await jest.advanceTimersByTimeAsync(FRAMES_MS);
    orb!.stop();

    expect(movedAt.length).toBeGreaterThan(0);
    expect(movedAt.every((time) => drawnAt.includes(time))).toBe(true);
  });

  it.each([
    ['a moving', false],
    ['a still', true],
  ])('reports %s orb started only once its first frame is drawn', async (_, isStill) => {
    let drawCalls = 0;
    const drawCallsAtStart: number[] = [];

    const orb = startOrb({
      gl: createFakeGl(() => drawCalls++),
      isStill,
      onStart: () => drawCallsAtStart.push(drawCalls),
    });
    expect(drawCallsAtStart).toEqual([]);

    await jest.advanceTimersByTimeAsync(FRAMES_MS);
    orb!.stop();

    expect(drawCalls).toBeGreaterThan(0);
    expect(drawCallsAtStart).toEqual([DRAW_CALLS_PER_FRAME]);
  });

  it('does not report a paused orb started, since it draws nothing', async () => {
    const onStart = jest.fn();

    const orb = startOrb({
      gl: createFakeGl(), isStill: false, isPaused: true, onStart,
    });
    await jest.advanceTimersByTimeAsync(FRAMES_MS);
    orb!.stop();

    expect(onStart).not.toHaveBeenCalled();
  });

  // Last, since a device found too slow keeps the next orbs still for a while
  it('gives up animating on a device that draws a frame every 50 ms', async () => {
    jest.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => (
      window.setTimeout(() => callback(performance.now()), SLOW_FRAME_MS)
    ));
    jest.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => window.clearTimeout(id));
    const onFail = jest.fn();

    const orb = startOrb({ gl: createFakeGl(), isStill: false, onFail });
    await jest.advanceTimersByTimeAsync(SLOW_DEVICE_WATCH_MS);
    orb!.stop();

    expect(onFail).toHaveBeenCalled();
  });
});

function startOrb({
  gl, isStill, isPaused = false, onMove, onFail = jest.fn(), onStart = jest.fn(),
}: {
  gl: WebGLRenderingContext;
  isStill: boolean;
  isPaused?: boolean;
  onMove?: (x: number, y: number) => void;
  onFail?: NoneToVoidFunction;
  onStart?: NoneToVoidFunction;
}) {
  const canvas = document.createElement('canvas');
  jest.spyOn(canvas, 'getContext').mockReturnValue(gl);

  return startQuantumOrb({
    canvas,
    surface: document.createElement('div'),
    size: SIZE,
    center: CENTER,
    mood: 'calm',
    isStill,
    isDark: false,
    isPaused,
    onFail,
    onStart,
    onMove,
  });
}

function createFakeGl(onDraw?: NoneToVoidFunction) {
  return new Proxy({}, {
    get: (target, name) => {
      if (name === 'getExtension') return () => undefined;
      if (name === 'isContextLost') return () => false;
      if (name === 'drawArrays') return () => onDraw?.();

      return () => ({});
    },
  }) as WebGLRenderingContext;
}
