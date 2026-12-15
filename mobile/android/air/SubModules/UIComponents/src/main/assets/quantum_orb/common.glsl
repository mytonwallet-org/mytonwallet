#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes; uniform vec2 uCenter; uniform float uScale; uniform float uT;
const float PI = 3.14159265; const float TAU = 6.2831853;
vec2 scenePos(){ return (vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) - uCenter)/uScale; }
float h1(float n){ return fract(sin(n*127.1)*43758.5453); }
float h2(vec2 v){ return fract(sin(dot(v, vec2(127.1, 311.7)))*43758.5453); }
float vn(vec2 x){ vec2 i = floor(x); vec2 f = fract(x); f = f*f*(3.0 - 2.0*f);
  return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
float fbm(vec2 x){ float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a*vn(x); x = x*2.03 + vec2(17.0, 9.0); a *= 0.5; } return v; }
