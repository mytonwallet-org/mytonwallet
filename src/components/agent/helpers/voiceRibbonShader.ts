import {
  VOICE_RIBBON_BEND_WAVES,
  VOICE_RIBBON_HISTORY_COUNT,
  VOICE_RIBBON_HISTORY_SPACING,
  VOICE_RIBBON_MAX_STRAND_COUNT,
  VOICE_RIBBON_SAMPLE_RATE,
  VOICE_RIBBON_SEND_SLIDE,
  VOICE_RIBBON_SHAPE,
} from './voiceRibbonModel';

// The light pooled inside the braid takes a layer below the strands' in the light theme
const LAYER_COUNT = VOICE_RIBBON_MAX_STRAND_COUNT + 1;
// The thread's shape as GLSL float literals
const SHAPE = Object.fromEntries(
  Object.entries(VOICE_RIBBON_SHAPE).map(([name, value]) => [name, formatFloat(value)]),
) as Record<keyof typeof VOICE_RIBBON_SHAPE, string>;
const BEND_WAVE = VOICE_RIBBON_BEND_WAVES.map(({ amplitude, frequency, phase }) => (
  `${formatFloat(amplitude)} * sin(${formatFloat(frequency)} * t + ${formatFloat(phase)})`
)).join(' + ');

export const VOICE_RIBBON_VERTEX_SHADER = `#version 300 es
in vec2 aPosition;
void main() { gl_Position = vec4(aPosition, 0.0, 1.0); }`;

/**
 * The voice ribbon, as on iOS: a braid of silk strands of light that the voice spins out of the Stop circle. One pass
 * over the strip. Ribbon x starts at the field's leading edge; y is in pixels from the strip's middle.
 */
export const VOICE_RIBBON_FRAGMENT_SHADER = `#version 300 es
precision highp float;
out vec4 fragColor;

uniform vec2 uResolution;            // device pixels
uniform float uScale;                // device pixels per CSS pixel
uniform float uOrigin;               // ribbon x of the view's leading edge
uniform float uIsRtl;
uniform vec4 uLayout;                // x: far end; y: end of its fade; z: Stop circle's centre; w: Stop circle's radius
uniform float uStopGap;
uniform float uHistory[${VOICE_RIBBON_HISTORY_COUNT}];          // the syllable level, newest first
uniform vec2 uHistoryTiming;         // x: how old history[1] is; y: how long a syllable takes to cross the ribbon
uniform vec4 uClocks;                // braid, silk, bend, breath
uniform vec3 uLevels;                // fast level, slow level, 1 with reduced motion
uniform vec3 uTransition;            // reveal, opacity, slide
uniform vec2 uLook;                  // desaturation, 1 for the dark theme
uniform vec3 uDeep;
uniform vec3 uCore;
uniform vec3 uGlow;
uniform vec3 uHot;
uniform int uStrandCount;
uniform vec4 uRadius;                // braid radius at rest and its growth; strand width at rest and its growth
uniform vec3 uBraid;                 // twist, irregularity, spread
uniform vec2 uBend;                  // amplitude, length
uniform vec4 uShape;                 // silk twist, height limit, breath, taper
uniform vec3 uFlare;                 // flare, curl, length
uniform vec4 uLight;                 // core brightness and width; glow width and strength
uniform vec3 uSpecular;              // glint, farthest strands' brightness, whitening

const float TAU = 6.2831853;

float getWave(float t) { return ${BEND_WAVE}; }

float readHistorySample(float age) {
  float newestAge = uHistoryTiming.x;
  float position = age >= newestAge
    ? (age - newestAge) * ${formatFloat(VOICE_RIBBON_SAMPLE_RATE)} + 1.0
    : age / max(newestAge, 1e-4);
  position = clamp(position, 0.0, ${formatFloat(VOICE_RIBBON_HISTORY_COUNT - 1.001)});
  int index = int(position);
  return mix(uHistory[index], uHistory[index + 1], position - float(index));
}

float readHistory(float age) {
  const float spacing = ${formatFloat(VOICE_RIBBON_HISTORY_SPACING)};
  return (readHistorySample(max(age - 2.0 * spacing, 0.0)) + 4.0 * readHistorySample(max(age - spacing, 0.0))
    + 6.0 * readHistorySample(age) + 4.0 * readHistorySample(age + spacing) + readHistorySample(age + 2.0 * spacing))
    / 16.0;
}

struct Section { float center; float radius; float level; float flare; float opacity; };

Section getSection(float x) {
  Section section;
  float farEnd = uLayout.x;
  float stopRim = uLayout.z - uLayout.w;
  float ribbonLength = stopRim - farEnd;
  float fromStop = stopRim - x;
  float along = clamp(fromStop / ribbonLength, 0.0, 1.0);
  bool isReducedMotion = uLevels.z > 0.5;
  // The voice travels from Stop towards the far end
  section.level = isReducedMotion ? 0.0 : readHistory(along * uHistoryTiming.y);
  float nearEnd = stopRim - uStopGap;
  float fadeLength = uLayout.y - farEnd;
  float fade = smoothstep(farEnd, uLayout.y, x) * (1.0 - smoothstep(nearEnd - fadeLength, nearEnd, x));
  // The tip of the thread being drawn out of Stop or gathered back into it
  float tip = uTransition.x * (ribbonLength + ${SHAPE.revealOvershoot}) - ${SHAPE.revealInset};
  float visibility = 1.0 - smoothstep(tip - ${SHAPE.tipFadeLength}, tip, fromStop);
  section.flare = 1.0 - smoothstep(${SHAPE.flareStart}, ${SHAPE.flareLengths} * uFlare.z, fromStop);
  float radius = isReducedMotion
    ? uRadius.x + ${SHAPE.reducedMotionGrowth} * uRadius.y
    : uRadius.x * (1.0 + uShape.z * sin(uClocks.w * ${SHAPE.breathSpeed} - along * ${SHAPE.breathSpread}))
      + uRadius.y * pow(max(section.level, 0.0), ${SHAPE.levelExponent});
  float flareRadius = uRadius.x + uFlare.x * (${SHAPE.flareRadiusAtRest} + ${SHAPE.flareRadiusGrowth} * uLevels.x);
  radius = mix(radius, flareRadius, section.flare * ${SHAPE.flareShare});
  section.radius = radius * mix(1.0, 1.0 - uShape.w, smoothstep(${SHAPE.taperStart}, 1.0, along))
    * mix(${SHAPE.fadedRadius}, 1.0, fade) * visibility * (1.0 - uTransition.z);
  section.center = uBend.x * (1.0 + ${SHAPE.bendGrowth} * uLevels.y) * getWave(x / uBend.y + uClocks.z)
    * smoothstep(0.0, ${SHAPE.bendStart}, fromStop) * fade;
  section.opacity = fade * visibility;
  return section;
}

// The strand's y from the middle and its depth, 1 nearest to the viewer and -1 farthest
vec2 getStrand(Section section, float x, int index) {
  float count = float(uStrandCount);
  float strandIndex = float(index);
  float offset = strandIndex - (count - 1.0) * 0.5;
  float wobble = ${SHAPE.wobble} * sin(x / ${SHAPE.wobbleLength}
    + strandIndex * ${SHAPE.wobbleStrandPhase} + uClocks.z * ${SHAPE.wobbleSpeed});
  float radius = section.radius * (1.0 + uBraid.z * offset + wobble);
  float phase = uBraid.x * x + uBraid.y * sin(x / ${SHAPE.irregularityLength} + uClocks.z * ${SHAPE.irregularitySpeed})
    + uFlare.y * section.flare + uClocks.x + strandIndex * TAU / count;
  float y = section.center + radius * sin(phase);
  return vec2(uShape.y * tanh(y / uShape.y), cos(phase));
}

vec3 desaturate(vec3 color) {
  return mix(color, vec3(dot(color, vec3(0.299, 0.587, 0.114))), uLook.x * 0.7);
}

void main() {
  float viewX = uIsRtl > 0.5 ? uResolution.x - gl_FragCoord.x : gl_FragCoord.x;
  vec2 point = vec2(viewX / uScale + uOrigin, (uResolution.y - gl_FragCoord.y) / uScale);
  float y = point.y - uResolution.y / uScale * 0.5;
  float antialiasing = 0.75 / uScale;
  bool isDark = uLook.y > 0.5;
  // Sent, the whole thread slides into Send
  float x = point.x - uTransition.z * ${formatFloat(VOICE_RIBBON_SEND_SLIDE)};

  vec3 emitted = vec3(0.0);
  float white = 0.0;
  vec4 layers[${LAYER_COUNT}];
  float depths[${LAYER_COUNT}];
  for (int index = 0; index < ${LAYER_COUNT}; index++) {
    layers[index] = vec4(0.0);
    depths[index] = -2.0;
  }
  float brightness = uLevels.z > 0.5 ? 0.45 + 0.75 * uLevels.x : 1.0;
  // It never reaches the glass's edge
  brightness *= 1.0 - smoothstep(17.0, 23.0, abs(y));
  brightness *= 1.0 - 0.12 * uShape.z * (0.5 + 0.5 * sin(uClocks.w * 1.3)) * (1.0 - uLevels.x);

  if (x < uLayout.z + 2.0 && x > uLayout.x - 4.0) {
    Section section = getSection(x);
    Section next = getSection(x + 0.75);
    float level = uLevels.z > 0.5 ? 0.25 : mix(section.level, uLevels.x, section.flare);
    if (abs(y) < section.radius * 1.5 + abs(section.center) + 4.0 * uLight.z + 6.0) {
      // Soft light pooled inside the braid
      float fromCenter = y - section.center;
      float coreWidth = min(0.8 + uLight.y * section.radius, 9.0);
      float core = exp(-fromCenter * fromCenter / (coreWidth * coreWidth))
        * (0.08 + uLight.x * level + 0.10 * uLevels.y) * section.opacity * brightness;
      if (isDark) {
        emitted += mix(uCore, uGlow, 0.4) * core * 1.2;
      } else {
        layers[0] = vec4(mix(uGlow, uCore, 0.3), clamp(core * 0.9, 0.0, 0.4));
        depths[0] = -1.5;
      }

      for (int index = 0; index < ${VOICE_RIBBON_MAX_STRAND_COUNT}; index++) {
        if (index >= uStrandCount) break;
        vec2 strand = getStrand(section, x, index);
        vec2 nextStrand = getStrand(next, x + 0.75, index);
        float slope = (nextStrand.x - strand.x) / 0.75;
        float distanceToStrand = (y - strand.x) / sqrt(1.0 + slope * slope);
        float depth = strand.y;
        float front = 0.5 + 0.5 * depth;
        float width = (uRadius.z + uRadius.w * level) * mix(0.55, 1.0, front);
        // The silk strand's own twist
        float twist = x * uShape.x + uClocks.y + float(index) * 2.1;
        float twistCos = cos(twist);
        float twistSin = sin(twist);
        float halfWidth = max(width * abs(twistCos), 0.3);
        float inside = 1.0 - smoothstep(halfWidth - antialiasing, halfWidth + antialiasing, abs(distanceToStrand));
        float across = clamp(distanceToStrand / halfWidth, -1.0, 1.0);
        float sheenOffset = (across - 0.7 * twistSin) / 0.45;
        float sheen = exp(-sheenOffset * sheenOffset) * abs(twistCos);
        float glintOffset = distanceToStrand / (halfWidth + 0.6);
        float glint = pow(max(depth, 0.0), 10.0) * exp(-glintOffset * glintOffset);
        // The glow's distance with the slope held back, so steep strands don't fan out
        float glowDistance = abs(y - strand.x) / sqrt(1.0 + min(slope * slope, 2.25));
        float glow = exp(-glowDistance / (uLight.z * (1.0 + 2.2 * level))) * uLight.w * (0.45 + 0.9 * level);
        float farness = mix(uSpecular.y, 1.0, front);
        float opacity = section.opacity * brightness;
        float specular = glint * uSpecular.x * (0.3 + 0.9 * level) * opacity;
        if (isDark) {
          vec3 base = index == 0 ? uCore : (index == 1 ? uGlow : mix(uCore, uDeep, 0.5));
          emitted += base * (inside * (0.35 + 0.65 * sheen) * farness + glow * farness) * opacity;
          white += specular;
        } else {
          vec3 base = index == 0 ? uCore : (index == 1 ? mix(uDeep, uCore, 0.3) : mix(uCore, uGlow, 0.35));
          // Far strands are lighter
          base = mix(base, uGlow, (1.0 - front) * 0.5);
          float alpha = clamp(inside * mix(uSpecular.y + 0.15, 0.95, front) + glow * 0.55 * farness, 0.0, 1.0)
            * opacity;
          float whiteness = clamp(specular * 0.7 + sheen * 0.25 * opacity, 0.0, 0.85) * uSpecular.z;
          vec3 color = mix(base, mix(uGlow, uHot, 0.5), whiteness);
          layers[index + 1] = vec4(color, alpha);
          depths[index + 1] = depth;
        }
      }
    }
  }

  if (isDark) {
    float peak = max(emitted.r, max(emitted.g, emitted.b));
    // A tone map that keeps the hue
    vec3 color = emitted * (1.0 - exp(-1.5 * peak)) / max(peak, 1e-4);
    vec3 highlight = mix(uGlow, uHot, uSpecular.z) * (1.0 - exp(-1.4 * white));
    color = color + highlight * (1.0 - color);
    color = desaturate(color);
    fragColor = vec4(color, clamp(max(color.r, max(color.g, color.b)), 0.0, 1.0)) * uTransition.y;
  } else {
    // The strands back to front, each over the ones behind it
    for (int pass = 1; pass < ${LAYER_COUNT}; pass++) {
      for (int index = 1; index < ${VOICE_RIBBON_MAX_STRAND_COUNT}; index++) {
        if (depths[index] > depths[index + 1]) {
          vec4 layer = layers[index];
          layers[index] = layers[index + 1];
          layers[index + 1] = layer;
          float layerDepth = depths[index];
          depths[index] = depths[index + 1];
          depths[index + 1] = layerDepth;
        }
      }
    }
    vec3 color = vec3(0.0);
    float alpha = 0.0;
    for (int index = 0; index < ${LAYER_COUNT}; index++) {
      color = layers[index].rgb * layers[index].a + color * (1.0 - layers[index].a);
      alpha = layers[index].a + alpha * (1.0 - layers[index].a);
    }
    fragColor = vec4(desaturate(color / max(alpha, 1e-4)) * alpha, alpha) * uTransition.y;
  }
}`;

// GLSL takes a float literal only with its point
function formatFloat(value: number) {
  return Number.isInteger(value) ? value.toFixed(1) : String(value);
}
