import { ADAPT } from './quantumOrbConfig';

// A device that failed an orb shows the next ones still, and is tried again after a while
let slowUntil = 0;
// Long frames scattered among fast first ones may come from the opening of the screen, so they hold once repeated
let suspectedUntil = 0;

export function getIsOrbTooSlow() {
  return Date.now() < slowUntil;
}

/** Picks the share of the full resolution the orb is drawn at from how long its frames take */
export function createOrbQuality() {
  let isProbing = true;
  let skippedLeft = 1;
  let longProbeFrames = 0;
  let longRun = 0;
  let shortRun = 0;
  let probeStalls = 0;
  let frames = 0;
  let seconds = 0;
  let longest = 0;
  let forgiven = 0;
  let calmWindows = 0;
  let slowWindows = 0;
  let raiseAfter: number = ADAPT.raiseAfter;
  let raisedFrom = 0;
  let meanBeforeRaises = 0;
  let steppedFrom = 0;
  let meanBeforeStep = 0;
  let canStepDown = true;
  let failedAt = 0;

  const quality = {
    // The first frames are drawn at the lowest resolution, so a weak device does not start with a full one
    value: ADAPT.minQuality as number,
    /** The device cannot animate the orb even at the lowest resolution, so the orb stays a still picture */
    isStill: getIsOrbTooSlow(),
    restart,
    /** `elapsed` is the time since the previous animated frame, in seconds, and 0 for the first one */
    onFrame(elapsed: number) {
      if (quality.isStill || elapsed <= 0) return;

      // The interval after a start or a change of resolution holds work the next frames do not repeat
      if (skippedLeft > 0) {
        skippedLeft--;
        return;
      }

      if (countLongRun(elapsed)) return;

      if (isProbing && elapsed > ADAPT.longFrame) {
        longProbeFrames++;
        if (longProbeFrames >= ADAPT.longProbeFrames) {
          giveUpOnHitches();
          return;
        }
      }

      frames++;
      seconds += elapsed;
      longest = Math.max(longest, elapsed);
      if (frames < ADAPT.windowFrames) return;

      if (isProbing) {
        judgeProbe(closeWindow());
      } else if (seconds >= (raisedFrom > 0 ? ADAPT.trial : ADAPT.window)) {
        judge(closeWindow());
      }
    },
  };

  // Long frames in a row are a stall that a whole window would take seconds to see
  function countLongRun(elapsed: number) {
    if (elapsed <= ADAPT.longFrame) {
      shortRun++;
      if (shortRun >= ADAPT.longRunBreak) longRun = 0;
      return false;
    }

    shortRun = 0;
    longRun++;
    if (quality.value > ADAPT.minQuality) {
      if (longRun < ADAPT.longRunFrames) return false;
      failedAt = quality.value;
      delayRaise();
      slowWindows = 0;
      raisedFrom = 0;
      steppedFrom = 0;
      change(ADAPT.minQuality);
      return true;
    }
    if (longRun < ADAPT.longProbeFrames) return false;
    giveUp();
    return true;
  }

  /** Measures anew after a pause: frames from before it say nothing about the ones after */
  function restart() {
    resetWindow();
    skippedLeft = Math.max(skippedLeft, 1);
    longRun = 0;
    shortRun = 0;
    meanBeforeRaises = 0;
    raisedFrom = 0;
    steppedFrom = 0;
    slowWindows = 0;
    calmWindows = 0;
  }

  // A frame often pays for the one before it, so frames are judged by their mean over a window. One long
  // frame is a hiccup or a pause and is left out; long frames that keep coming back count in full.
  function closeWindow() {
    let mean = seconds / frames;
    if (isProbing) {
      // The first frames share the device with the opening of the screen, so the longest one is left out
      mean = (seconds - longest) / (frames - 1);
    } else if (longest <= ADAPT.longFrame) {
      forgiven = Math.max(0, forgiven - ADAPT.forgivenDecay);
    } else if (forgiven < ADAPT.forgivenMax) {
      forgiven++;
      mean = (seconds - longest) / (frames - 1);
    }
    resetWindow();
    return mean;
  }

  function judgeProbe(mean: number) {
    if (mean > ADAPT.stallFrame) {
      // The first frames share the device with the opening of the screen, so they are looked at twice
      probeStalls++;
      if (probeStalls >= ADAPT.probeStalls) giveUp();
      return;
    }

    isProbing = false;
    suspectedUntil = 0;
    if (mean <= ADAPT.slowFrame) change(1);
  }

  // Smooth frames come first: a stall at the lowest resolution ends the animation, anything less can be undone
  function judge(mean: number) {
    const raised = raisedFrom;
    const stepped = steppedFrom;
    raisedFrom = 0;
    steppedFrom = 0;
    if (raised > 0) {
      // A higher resolution stays unless frames are slow at it and were faster below
      if (mean > ADAPT.slowFrame && ADAPT.gain * mean > meanBeforeRaises) {
        failedAt = quality.value;
        delayRaise();
        change(raised);
      } else {
        raiseAfter = ADAPT.raiseAfter;
        if (quality.value >= failedAt) failedAt = 0;
        if (quality.value === 1) {
          // Frames that are no faster at a lower resolution are not slow because of the resolution
          if (mean > ADAPT.slowFrame) canStepDown = false;
          meanBeforeRaises = 0;
        }
      }
      return;
    }

    if (mean > ADAPT.stallFrame) {
      calmWindows = 0;
      slowWindows = 0;
      if (quality.value > ADAPT.minQuality) {
        failedAt = quality.value;
        delayRaise();
        change(ADAPT.minQuality);
      } else {
        giveUp();
      }
      return;
    }

    if (stepped > 0 && mean > ADAPT.gain * meanBeforeStep) {
      // A step that did not make frames faster is undone and never tried again
      canStepDown = false;
      failedAt = 0;
      change(stepped);
      return;
    }

    if (mean > ADAPT.slowFrame && canStepDown && quality.value > ADAPT.minQuality && meanBeforeRaises === 0) {
      calmWindows = 0;
      slowWindows++;
      if (slowWindows >= ADAPT.slowWindows) {
        slowWindows = 0;
        delayRaise();
        steppedFrom = quality.value;
        failedAt = quality.value;
        meanBeforeStep = mean;
        // The step aims at the resolution the frames need, since a frame costs at most its share of the pixels
        change(Math.max(ADAPT.minQuality, quality.value * Math.min(ADAPT.step, Math.sqrt(ADAPT.slowFrame / mean))));
      }
      return;
    }

    slowWindows = 0;
    calmWindows++;
    if (quality.value < 1 && calmWindows >= raiseAfter) {
      calmWindows = 0;
      const next = getRaised(mean);
      if (next < 1 && next < quality.value * ADAPT.raiseMin) return;

      raisedFrom = quality.value;
      // A run of raises is held to the frames it started from, so it cannot creep up one small loss at a time
      if (meanBeforeRaises === 0) meanBeforeRaises = mean;
      change(next);
    }
  }

  // A raise stops halfway to the resolution that was too much, so the search closes in on the one that holds
  function getRaised(mean: number) {
    const next = mean <= ADAPT.slowFrame ? 1 : Math.min(1, quality.value / ADAPT.step);
    if (failedAt <= quality.value) return next;

    const halfway = Math.min(next, Math.sqrt(quality.value * failedAt));

    // Right under it, with fast frames, that resolution itself gets another try
    return halfway < quality.value * ADAPT.raiseMin && mean <= ADAPT.slowFrame ? failedAt : halfway;
  }

  function delayRaise() {
    calmWindows = 0;
    meanBeforeRaises = 0;
    raiseAfter = Math.min(raiseAfter * 2, ADAPT.raiseAfterMax);
  }

  function change(next: number) {
    longRun = 0;
    quality.value = next;
    skippedLeft = ADAPT.skippedAfterChange;
    resetWindow();
  }

  function resetWindow() {
    frames = 0;
    seconds = 0;
    longest = 0;
  }

  function giveUp() {
    stop();
    slowUntil = Date.now() + ADAPT.verdictHold;
  }

  function giveUpOnHitches() {
    if (Date.now() < suspectedUntil) {
      giveUp();
      return;
    }

    stop();
    suspectedUntil = Date.now() + ADAPT.verdictHold;
  }

  function stop() {
    quality.value = ADAPT.minQuality;
    quality.isStill = true;
  }

  return quality;
}
