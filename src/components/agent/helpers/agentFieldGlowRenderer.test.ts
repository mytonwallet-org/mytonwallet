import { advanceAgentFieldRimPhases } from './agentFieldGlowRenderer';

describe('advanceAgentFieldRimPhases', () => {
  it('moves the rim\'s stretches the same px a second on a short rim and a long one', () => {
    const travelled = [700, 1400].map((rimLength) => {
      const start = advanceAgentFieldRimPhases(undefined, 10, rimLength);
      const next = advanceAgentFieldRimPhases(start, 10.1, rimLength);
      return next.phases.map((phase, index) => (phase - start.phases[index]) * rimLength);
    });

    travelled[0].forEach((pixels, index) => expect(travelled[1][index]).toBeCloseTo(pixels, 6));
  });

  it('starts the stretches over when the glow comes in again', () => {
    const shown = advanceAgentFieldRimPhases(advanceAgentFieldRimPhases(undefined, 30, 900), 31, 900);

    expect(advanceAgentFieldRimPhases(shown, 2, 900)).toEqual(advanceAgentFieldRimPhases(undefined, 2, 900));
  });
});
