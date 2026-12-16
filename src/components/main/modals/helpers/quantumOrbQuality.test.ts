type QualityModule = typeof import('./quantumOrbQuality');
type OrbQuality = ReturnType<QualityModule['createOrbQuality']>;

const FRAME = 0.016;
const HALF_RATE_FRAME = 0.033;
const ORB_VERDICT_HOLD = 600000;
// Three long frames with two fast ones between each, too far apart to be one stall
const SCATTERED_HITCHES = [0.4, FRAME, FRAME, 0.4, FRAME, FRAME, 0.4];

let createOrbQuality: QualityModule['createOrbQuality'];
let getIsOrbTooSlow: QualityModule['getIsOrbTooSlow'];
let now: number;

// The verdict on the device outlives an orb, so each test loads the module anew
beforeEach(async () => {
  jest.resetModules();
  ({ createOrbQuality, getIsOrbTooSlow } = await import('./quantumOrbQuality'));
  now = 1000000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function feed(quality: OrbQuality, frames: number[]) {
  frames.forEach((elapsed) => quality.onFrame(elapsed));
}

/** Feeds whole windows: each takes a second of frames, after the frames skipped for a change of resolution */
function windows(quality: OrbQuality, elapsed: number, count: number, skipped = 0) {
  feed(quality, Array(skipped).fill(elapsed));
  for (let i = 0; i < count; i++) {
    let frames = 0;
    for (let seconds = 0; frames < 4 || seconds < 1; seconds += elapsed) {
      quality.onFrame(elapsed);
      frames++;
    }
  }
}

/** The first frame and the interval after it, which holds the start of the scene */
function start() {
  const quality = createOrbQuality();
  feed(quality, [0, 0.4]);
  return quality;
}

/** An orb at the full resolution, past the frames skipped for the change to it */
function startFast() {
  const quality = start();
  feed(quality, [FRAME, FRAME, FRAME, FRAME, FRAME, FRAME]);
  return quality;
}

function giveUp() {
  feed(start(), [0.3, 0.3, 0.3]);
}

describe('orb quality', () => {
  it('draws the first frames at the lowest resolution and then the full one on a fast device', () => {
    const quality = start();
    feed(quality, [FRAME, FRAME, FRAME]);
    expect(quality.value).toBe(0.5);

    quality.onFrame(FRAME);
    expect(quality.value).toBe(1);
    expect(quality.isStill).toBe(false);
  });

  it('gives the animation up on the third of the first frames that takes over a quarter of a second', () => {
    const quality = start();
    feed(quality, [0.3, FRAME, 0.3]);
    expect(quality.isStill).toBe(false);

    quality.onFrame(0.3);
    expect(quality.isStill).toBe(true);
    expect(quality.value).toBe(0.5);
  });

  it('gives the animation up when the first frames stall at the lowest resolution', () => {
    const quality = start();
    feed(quality, Array(7).fill(0.14));
    expect(quality.isStill).toBe(false);

    quality.onFrame(0.14);
    expect(quality.isStill).toBe(true);
  });

  it('gives the animation up at twenty frames a second at the lowest resolution', () => {
    const quality = start();
    feed(quality, Array(8).fill(0.05));
    expect(quality.isStill).toBe(true);
  });

  it('takes one slow group of first frames for the opening of the screen', () => {
    const quality = start();
    feed(quality, [0.1, 0.1, 0.1, 0.1, FRAME, FRAME, FRAME, FRAME]);
    expect(quality.value).toBe(1);
  });

  it('does not count frames from before a pause after it', () => {
    const quality = startFast();
    windows(quality, 0.03, 1);
    quality.restart();
    windows(quality, 0.03, 1, 1);
    expect(quality.value).toBe(1);
  });

  it('gives the animation up after a stalled second at the lowest resolution', () => {
    const quality = start();
    feed(quality, Array(4).fill(0.03));
    expect(quality.isStill).toBe(false);

    windows(quality, 0.1, 1);
    expect(quality.isStill).toBe(true);
  });

  it('gives the animation up after two stalled seconds that follow a fast start', () => {
    const quality = startFast();
    windows(quality, 0.1, 1);
    expect(quality.isStill).toBe(false);

    windows(quality, 0.1, 1, 2);
    expect(quality.isStill).toBe(true);
  });

  it('takes two long frames among fast first ones for the opening of the screen', () => {
    const quality = start();
    feed(quality, [FRAME, 0.4, FRAME, 0.4, FRAME, FRAME, FRAME, FRAME]);
    expect(quality.isStill).toBe(false);
    expect(quality.value).toBe(1);
  });

  it('stops one orb on long frames scattered among fast first ones, and the next ones only once that repeats', () => {
    const first = start();
    feed(first, SCATTERED_HITCHES);
    expect(first.isStill).toBe(true);
    expect(getIsOrbTooSlow()).toBe(false);

    const second = start();
    feed(second, SCATTERED_HITCHES);
    expect(second.isStill).toBe(true);
    expect(getIsOrbTooSlow()).toBe(true);
  });

  it('forgets long frames scattered among the first ones once a later orb starts smoothly', () => {
    feed(start(), SCATTERED_HITCHES);
    expect(startFast().value).toBe(1);

    feed(start(), SCATTERED_HITCHES);
    expect(getIsOrbTooSlow()).toBe(false);
  });

  it('takes one long frame among the first ones for a hiccup', () => {
    const quality = start();
    feed(quality, [0.3, FRAME, FRAME, FRAME]);
    expect(quality.value).toBe(1);
  });

  it('reaches the full resolution when frames take the same time at every resolution', () => {
    const quality = start();
    feed(quality, Array(4).fill(HALF_RATE_FRAME));
    expect(quality.value).toBe(0.5);

    windows(quality, HALF_RATE_FRAME, 1);
    expect(quality.value).toBeCloseTo(0.625);

    for (let i = 0; i < 3; i++) {
      windows(quality, HALF_RATE_FRAME, 2, 2);
    }
    expect(quality.value).toBe(1);

    feed(quality, [HALF_RATE_FRAME, HALF_RATE_FRAME]);
    for (let i = 0; i < 6; i++) {
      windows(quality, HALF_RATE_FRAME, 1);
      expect(quality.value).toBe(1);
    }
  });

  it('leaves out the frames right after a change of resolution', () => {
    const quality = start();
    feed(quality, [FRAME, FRAME, FRAME, FRAME]);
    feed(quality, [0.9, 0.9, FRAME, FRAME, FRAME, FRAME]);
    windows(quality, FRAME, 1);
    expect(quality.value).toBe(1);
  });

  it('goes back from a higher resolution that is slower, and waits twice as long before the next try', () => {
    const quality = start();
    feed(quality, Array(4).fill(0.03));
    windows(quality, 0.03, 1);
    expect(quality.value).toBeCloseTo(0.625);

    feed(quality, Array(2 + 7).fill(0.04));
    expect(quality.value).toBe(0.5);

    windows(quality, 0.03, 1, 2);
    expect(quality.value).toBe(0.5);

    windows(quality, 0.03, 1);
    expect(quality.value).toBeCloseTo(0.559);
  });

  it('takes one long frame among fast ones for a pause', () => {
    const quality = startFast();
    feed(quality, [FRAME, FRAME, 0.9, ...Array(63).fill(FRAME)]);
    windows(quality, FRAME, 1);
    expect(quality.value).toBe(1);
  });

  it('drops to the lowest resolution when frames stall and returns once they are fast again', () => {
    const quality = startFast();
    windows(quality, 0.1, 1);
    expect(quality.value).toBe(0.5);

    windows(quality, FRAME, 1, 2);
    expect(quality.value).toBe(0.5);

    windows(quality, FRAME, 1);
    expect(quality.value).toBeCloseTo(0.7071);

    windows(quality, FRAME, 8);
    expect(quality.value).toBe(1);
  });

  it('settles under the resolution that stalls instead of going back to it', () => {
    const quality = startFast();
    const values: number[] = [];
    for (let i = 0; i < 4000; i++) {
      // A frame costs its share of the pixels: 60 ms at the full resolution, 15 ms at half of it
      quality.onFrame(0.06 * quality.value ** 2);
      values.push(quality.value);
    }
    const afterDrop = values.slice(values.indexOf(0.5));
    expect(quality.isStill).toBe(false);
    expect(Math.max(...afterDrop)).toBeLessThan(0.75);
    expect(quality.value).toBeGreaterThan(0.55);
    expect(quality.value).toBeLessThan(0.66);
  });

  it('gives the animation up when a second-long frame keeps coming back among fast ones', () => {
    const quality = startFast();
    for (let i = 0; i < 12; i++) {
      windows(quality, HALF_RATE_FRAME, 1);
      feed(quality, [FRAME, FRAME, FRAME, 1.2]);
    }
    expect(quality.isStill).toBe(true);
  });

  it('keeps the full resolution through one slow second', () => {
    const quality = startFast();
    windows(quality, 0.03, 1);
    windows(quality, FRAME, 1);
    windows(quality, 0.03, 1);
    expect(quality.value).toBe(1);
  });

  it('lowers the resolution to what the frames need after two slow seconds, and again while each step helps', () => {
    const quality = startFast();
    windows(quality, 0.045, 2);
    expect(quality.value).toBeCloseTo(0.7303);

    windows(quality, 0.035, 2, 2);
    expect(quality.value).toBeCloseTo(0.5842);
  });

  it('undoes a step that did not make frames faster and takes no other', () => {
    const quality = startFast();
    windows(quality, HALF_RATE_FRAME, 2);
    expect(quality.value).toBeCloseTo(0.8);

    windows(quality, HALF_RATE_FRAME, 1, 2);
    expect(quality.value).toBe(1);

    windows(quality, HALF_RATE_FRAME, 2, 2);
    expect(quality.value).toBe(1);
  });

  it('drops to the lowest resolution on the second long frame after a fast start, and gives up on three more', () => {
    const quality = startFast();
    quality.onFrame(0.5);
    expect(quality.value).toBe(1);

    quality.onFrame(0.5);
    expect(quality.value).toBe(0.5);

    feed(quality, [0.5, 0.5, 0.5, 0.5]);
    expect(quality.isStill).toBe(false);

    quality.onFrame(0.5);
    expect(quality.isStill).toBe(true);
  });

  it('counts long frames that come with a short one between them as one stall', () => {
    const quality = startFast();
    feed(quality, [0.9, 0.1, 0.9]);
    expect(quality.value).toBe(0.5);
  });

  it('lowers the resolution after a pause that came during a raise', () => {
    const quality = start();
    feed(quality, Array(4).fill(HALF_RATE_FRAME));
    windows(quality, FRAME, 1);
    expect(quality.value).toBe(1);

    quality.restart();
    windows(quality, HALF_RATE_FRAME, 2, 2);
    expect(quality.value).toBeLessThan(1);
  });

  it('takes one slow frame in each group of fast first ones for the opening of the screen', () => {
    const quality = start();
    feed(quality, [0.15, FRAME, FRAME, FRAME, 0.15, FRAME, FRAME, FRAME]);
    expect(quality.isStill).toBe(false);
    expect(quality.value).toBe(1);
  });

  it('shows the next orbs still for ten minutes after one was given up', () => {
    giveUp();
    expect(getIsOrbTooSlow()).toBe(true);
    expect(createOrbQuality().isStill).toBe(true);

    now += ORB_VERDICT_HOLD;
    expect(getIsOrbTooSlow()).toBe(false);
    expect(createOrbQuality().isStill).toBe(false);
  });
});
