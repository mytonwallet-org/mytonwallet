import { VOICE_RIBBON_FAR_END, VoiceRibbonModel } from './voiceRibbonModel';

describe('VoiceRibbonModel', () => {
  it('gives the strands\' points for a canvas without WebGL 2, shown along the thread once it has spun out', () => {
    const model = new VoiceRibbonModel();
    model.stopCenter = 300;
    model.start();
    for (let index = 0; index < 60; index++) model.step(1 / 60, 0.5);

    const points = [];
    for (let x = VOICE_RIBBON_FAR_END; x <= model.stopCenterX; x += 2) points.push(model.getStrandPoint(x, 0));

    expect(points.every(({ y, opacity }) => Number.isFinite(y) && opacity >= 0 && opacity <= 1)).toBe(true);
    expect(points.some(({ opacity }) => opacity > 0.9)).toBe(true);
    // The thread fades out toward its far end
    expect(points[0].opacity).toBeLessThan(0.02);
  });
});
