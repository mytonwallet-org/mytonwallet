uniform vec2 uOff; uniform vec2 uBoomP; uniform float uBoom; uniform float uGlowOn;
float dust(vec2 p, float S, float sd, float rad){
  vec2 u = p/S + vec2(uT*0.021, -uT*0.013)*(1.0 + sd*0.3) + sd*17.0;
  vec2 id = floor(u) + sd; vec2 f = fract(u);
  if (h2(id + 11.0) < 0.5) return 0.0;
  float h = h2(id);
  vec2 c = 0.25 + 0.5*vec2(h2(id + 3.1), h2(id + 7.3)) + 0.06*vec2(sin(uT*(0.3 + h) + h*30.0), cos(uT*(0.25 + h*0.7) + h*50.0));
  float d = length(f - c)*S; float r = rad*(0.5 + h);
  return exp(-d*d/(r*r))*(0.55 + 0.45*sin(uT*(0.6 + 2.0*h) + h*40.0));
}
void main(){
  vec2 p = scenePos();
  float dsr = length(p - uOff);
  float lit = exp(-dsr/130.0)*uGlowOn + 1.5*exp(-uBoom*3.0)*exp(-length(p - uBoomP)/200.0);
  float haze = lit*(0.5 + fbm(p*0.012 + vec2(uT*0.05, -uT*0.03)));
  float dustFar = 0.0; float dustNear = 0.0;
  if (dsr < 330.0) {
    dustFar = clamp((0.9*dust(p, 26.0, 1.0, 1.1) + 0.8*dust(p - 0.3*uOff, 41.0, 2.0, 1.7))*(0.10 + 0.9*lit), 0.0, 1.0);
    dustNear = clamp(0.5*dust(p - 0.6*uOff, 67.0, 3.0, 4.5)*(0.06 + 0.7*lit), 0.0, 1.0);
  }
  gl_FragColor = vec4(haze*0.25, dustFar, dustNear, 1.0);
}
