uniform sampler2D uAmb;
uniform float uReady; uniform float uFail; uniform float uBusy; uniform float uDark;
uniform float uBurst; uniform float uFB; uniform float uFlash; uniform float uTapT;
uniform float uBoil; uniform float uBoom; uniform float uLife; uniform float uSeed;
uniform float uGrab; uniform float uSq; uniform float uBreath; uniform float uField; uniform float uMagOn;
uniform vec2 uMag; uniform vec2 uOff; uniform vec2 uTapP; uniform vec2 uDef; uniform vec2 uVel; uniform vec2 uBoomP;
uniform vec3 uR0; uniform vec3 uR1; uniform vec3 uR2;
uniform vec3 uC1; uniform vec3 uC2; uniform vec3 uInA; uniform vec3 uInB; uniform vec3 uRim;
uniform vec3 uPulse[3];
uniform vec2 uRO[3];
uniform vec3 uRE1[3]; uniform vec3 uRE2[3]; uniform vec3 uRN3[3];
uniform vec4 uRA[3];
uniform vec4 uRB[3];
uniform vec4 uREl[3];
uniform vec2 uTrail; uniform float uRingFade; uniform vec2 uEdge;
const float SPHERE_R = 44.0;
const float CELL = 14.0;
const vec3 LW = vec3(-0.5426, -0.6412, 0.5426);
vec4 over(vec4 s, vec4 d){ return s + d*(1.0 - s.a); }
void ring(vec2 p, vec2 sph, vec3 e1, vec3 e2, vec3 n3, vec4 ra, vec4 rb, vec4 el, inout vec4 back, inout vec4 front){
  float R = ra.x; float n = ra.y; float th = ra.z; float wsp = ra.w;
  if (uRingFade < 0.003 || dot(p, p) > (R + 50.0)*(R + 50.0)) return;
  float det = e1.x*e2.y - e1.y*e2.x;
  vec2 gs = vec2(e2.y, -e2.x)/det; vec2 gt = vec2(-e1.y, e1.x)/det;
  float s = dot(p, gs); float t = dot(p, gt);
  float r0 = length(vec2(s, t));
  float sr = SPHERE_R*(1.0 + uBreath);
  vec2 cs = vec2(s, t)/max(r0, 0.000001);
  // A wider test with the largest amplitude the orbit can have spares the angle of the pixels far from the circle
  if (r0 > 0.08*R && abs(r0 - R) < (26.5 + 1.8*(rb.x + abs(rb.y)))*max(length(cs.x*gs + cs.y*gt), 0.05)) {
    float phi = atan(t, s);
    float cp = cos(phi); float sp = sin(phi);
    float tsl = length(cp*e2.xy - sp*e1.xy);
    float amp = min(rb.x + rb.y*(0.5 + 0.25*sin(2.0*phi + rb.z) + 0.25*sin(3.0*phi + rb.w)), R*tsl*min(1.382/n, 0.6*tsl*tsl/abs(det)));
    float sens = abs(dot(n3.xy, cp*gt - sp*gs))/max(r0, 1.0);
    float bn = min(0.8*amp, 0.8/(n*sens + 0.0001));
    float dbase = abs(r0 - R)/max(length(cp*gs + sp*gt), 0.05);
    if (dbase < amp + bn + 26.0) {
      vec2 ps = p - sph;
      float zsf = sqrt(max(sr*sr - dot(ps, ps), 0.0));
      vec3 col = mix(mix(uC1, uC2, 0.5 + 0.5*sin(phi + rb.z)), uC2, 0.5*(1.0 - uDark));
      float cfade = smoothstep(0.08*R, 0.25*R, r0)*uRingFade;
      vec2 nq = vec2(dot(n3.xy, gs), dot(n3.xy, gt)); float nk = s*nq.y - t*nq.x;
      for (int k = 0; k < 3; k++) {
        float fk = float(k); float pk = fk*2.094 - wsp;
        float ph1 = phi; float lift; float s1; float t1; float r1;
        for (int j = 0; j < 2; j++) {
          lift = bn*cos(n*ph1 + pk);
          s1 = s - lift*nq.x; t1 = t - lift*nq.y; r1 = max(s1*s1 + t1*t1, 0.000001);
          float hF = atan(t1, s1) - ph1; hF -= TAU*floor(hF/TAU + 0.5);
          ph1 += hF/max(1.0 - n*bn*sin(n*ph1 + pk)*nk/r1, 0.2);
        }
        float wv = n*ph1 + pk;
        lift = bn*cos(wv);
        s1 = s - lift*nq.x; t1 = t - lift*nq.y; r1 = max(length(vec2(s1, t1)), 0.001);
        float c1 = s1/r1; float sn1 = t1/r1;
        float f = r1 - R - amp*sin(wv);
        vec2 gr = c1*gs + sn1*gt; vec2 gP = (c1*gt - sn1*gs)/max(r1, 1.0);
        float bd = -n*bn*sin(wv);
        vec2 g = gr - (bd*dot(gr, n3.xy) + amp*n*cos(wv))*gP/max(1.0 + bd*dot(gP, n3.xy), 0.2);
        float gln = max(length(g), 0.05);
        float d = max(abs(f)/gln, dbase - amp - bn);
        vec2 ns = g/gln*(f < 0.0 ? -1.0 : 1.0);
        float zk = (R + amp*sin(wv))*(c1*e1.z + sn1*e2.z) + bn*cos(wv)*n3.z;
        float dk = smoothstep(-R, R, zk);
        float lagk = mod(el.w*(th - ph1), TAU);
        float tr = max(exp(-lagk*uTrail.x*(1.0 + 0.35*fk)), smoothstep(TAU - 0.35, TAU, lagk));
        float body = (uTrail.y + (1.0 - uTrail.y)*tr)*((k == 0) ? 1.0 : 0.62);
        float w = (0.6 + 1.4*tr)*mix(0.7, 1.25, dk);
        float x = d/w;
        float fd = mix(0.4, 1.0, dk);
        float cg = exp(-x*x*1.3);
        float A = 0.0; vec3 wc = vec3(0.0);
        if (cg > 0.0) {
          float head = max(exp(-lagk*5.0), smoothstep(TAU - 0.2, TAU, lagk));
          float gapN = 1.0; float whole = clamp(uReady + 1.6*tr, 0.0, 1.0);
          if (uReady < 0.999 && whole < 1.0) gapN = mix(smoothstep(0.30, 0.55, vn(vec2(c1, sn1)*2.6 + vec2(fk*5.0 + rb.z, uT*0.5 + fk))), 1.0, whole);
          float lit = 0.85 + 0.25*max(dot(vec3(ns*min(x, 1.0), sqrt(max(1.0 - x*x, 0.0))), LW), 0.0);
          A = clamp(0.8*cg*body*gapN*fd, 0.0, 1.0);
          wc = mix(col, vec3(1.0), clamp(0.65*head + 0.22*tr, 0.0, 1.0))*lit;
        }
        float Ah = clamp(exp(-d*d/(14.0*w*w + 12.0))*0.42*body*fd, 0.0, 1.0)*(1.0 - A);
        vec4 ck = (vec4(clamp(wc, 0.0, 1.0)*A, A) + vec4(col*Ah, Ah))*cfade;
        float frk = smoothstep(zsf - 2.0, zsf + 2.0, zk);
        front = over(ck*frk, front); back = over(ck*(1.0 - frk), back);
      }
    }
  }
  float edep = smoothstep(-R, R, el.z); float er = mix(2.6, 5.2, edep);
  vec2 ed = p - el.xy;
  // Further out the glow of the electron is below a millionth
  if (dot(ed, ed) > 48.0*er*er) return;
  float de = length(ed);
  vec2 es = el.xy - sph; float ezs = sqrt(max(sr*sr - dot(es, es), 0.0));
  float efr = smoothstep(ezs - 2.0, ezs + 2.0, el.z);
  float ea = clamp(1.0 - smoothstep(er - 0.7, er + 0.7, de) + 0.5*exp(-de*de/(er*er*4.0)), 0.0, 1.0)*mix(0.55, 1.0, edep);
  vec4 ec = vec4(mix(uC2, vec3(1.0), 0.45)*ea, ea)*uRingFade;
  front = over(ec*efr, front); back = over(ec*(1.0 - efr), back);
}
void main(){
  vec2 p = scenePos();
  vec2 p0 = p;
  float lfa = smoothstep(0.08, 0.5, uLife);
  float lfh = smoothstep(0.0, 0.12, uLife);
  vec2 cc = (floor(p/CELL) + 0.5)*CELL;
  float aa = 0.75/uScale;
  float la = 0.0; float xdest = 0.0;
  // With no explosion a mark stays within reach of the center of its cell, lifted by 2.4 at most
  bool isNearMark = true;
  if (uBoom >= 3.0) {
    vec2 reach = vec2(2.2);
    if (uBusy != 0.0) reach = max(reach, vec2(2.376 + max(0.572, 0.5/uScale)));
    if (uFail != 0.0) reach = max(reach, vec2(1.4143*max(2.97, 0.6/uScale) + 0.4143*aa));
    if (uReady != 0.0) reach = max(reach, vec2(3.4225, 1.716) + max(0.836, 0.6/uScale));
    reach += aa;
    vec2 lq = p - cc;
    isNearMark = abs(lq.x) <= reach.x && lq.y >= -2.4 - reach.y && lq.y <= reach.y;
  }
  if (isNearMark) {
    float rad = length(cc);
    float bw = 0.0; float mgw = 0.0; float tpw = 0.0; float xw = 0.0;
    if (uBurst < 2.2) { float bq = (length(cc - uOff) - 150.0*uBurst)/20.0; bw = exp(-bq*bq)*(1.0 - smoothstep(1.2, 2.2, uBurst)); }
    if (uMagOn != 0.0) { vec2 md0 = cc - uMag; mgw = 0.9*uMagOn*exp(-dot(md0, md0)/6400.0); }
    if (uTapT < 1.5) { float tq = (length(cc - uTapP) - 240.0*uTapT)/18.0; tpw = 0.9*exp(-tq*tq)*(1.0 - smoothstep(0.7, 1.5, uTapT)); }
    if (uBoom < 1.7) { float xq = (length(cc - uBoomP) - 330.0*uBoom)/26.0; xw = exp(-xq*xq)*(1.0 - smoothstep(0.9, 1.7, uBoom)); }
    if (uBoil != 0.0) xw += 0.45*uBoil*exp(-dot(cc - uOff, cc - uOff)/40000.0);
    float w2 = 0.5 + 0.5*sin(dot(cc, vec2(0.050, 0.031)) + uT*0.4);
    float wave = 0.22*w2*w2*(0.5 + 0.5*sin(uT*0.13)) + bw + mgw + tpw + xw;
    for (int i = 0; i < 3; i++) { if (uPulse[i].z != 0.0) { float pq = (rad - uPulse[i].x)*uPulse[i].y; wave += uPulse[i].z*exp(-pq*pq); } }
    wave = clamp(wave, 0.0, 1.0);
    vec2 q = p - cc + vec2(0.0, 2.4*wave);
    float rr = 1.0 + 1.2*wave;
    if (uBoom < 3.0) {
      vec2 xo = cc - uBoomP; float xdc = length(xo);
      float xts = uBoom - xdc/330.0;
      float xfall = 1.0 - smoothstep(0.6, 1.0, xdc/(250.0*(0.7 + 0.6*vn(cc*0.02 + uSeed*41.0))));
      float xreg = smoothstep(0.0, 0.5, uBoom - 0.75 - xdc/300.0 - 0.3*h2(cc + 3.0));
      xdest = xfall*smoothstep(0.0, 0.12, xts)*(1.0 - xreg);
      q -= xo/max(xdc, 1.0)*5.0*smoothstep(0.0, 0.04, xts)*exp(-max(xts, 0.0)*5.0) + (vec2(h2(cc), h2(cc + 7.0)) - 0.5)*6.0*xdest;
      rr *= 1.0 - 0.7*xdest;
    }
    vec2 qx = abs(vec2(q.x + q.y, q.x - q.y)*0.7071);
    float cw = max(0.38*rr, 0.6/uScale);
    float dcr = min(max(qx.x - 1.35*rr, qx.y - cw), max(qx.x - cw, qx.y - 1.35*rr));
    vec2 qa = vec2(abs(q.x), q.y + 0.78*rr);
    float dch = length(qa - vec2(0.7071)*clamp(dot(qa, vec2(0.7071)), 0.0, 2.2*rr)) - cw;
    float dho = abs(length(q) - 1.08*rr) - max(0.26*rr, 0.5/uScale);
    la = min(1.0, (1.0 - smoothstep(-aa, aa, mix(mix(mix(length(q) - rr, dho, uBusy), dcr, uFail), dch, uReady)))*(0.20 + 0.42*wave)*(1.0 - 0.75*smoothstep(150.0, 520.0, rad))*(1.0 + 0.9*uDark));
  }
  float ocr = SPHERE_R*(1.0 + uBreath + 0.16*uBoil*uBoil)*mix(0.2, 1.0, uLife);
  float occ = 1.0 - lfa*(1.0 - smoothstep(ocr - 3.0, ocr + 3.0, length(p - uOff)));
  la *= occ*(1.0 - xdest);
  vec4 acc = vec4(uC1*la, la);
  vec4 amb = texture2D(uAmb, gl_FragCoord.xy/uRes);
  float hz = (0.07 + 0.07*uDark)*4.0*amb.r*occ;
  acc = over(vec4(uC2*hz, hz), acc);
  vec3 dcol = mix(uC1, mix(uC2, vec3(1.0), 0.5), uDark);
  float dfar = amb.g*occ;
  acc = over(vec4(dcol*dfar, dfar), acc);
  vec4 back = vec4(0.0); vec4 front = vec4(0.0);
  float rg = 0.6*exp(-dot(p - uOff, p - uOff)/14400.0);
  for (int i = 0; i < 3; i++) ring(p - mix(uRO[i], uOff, rg), (uOff - uRO[i])*(1.0 - rg), uRE1[i], uRE2[i], uRN3[i], uRA[i], uRB[i], uREl[i], back, front);
  vec2 gp = vec2(p.x - 0.6*uOff.x, (p.y - 0.6*uOff.y - 64.0)*4.5); float gd = length(gp);
  float gq = (gd - 44.0)/10.0; float gring = exp(-gq*gq);
  float gfill = 1.0 - smoothstep(18.0, 48.0, gd);
  float gn = 0.0; if (gd < 48.0 && lfa > 0.0) gn = fbm(gp*0.08 + uT*0.2);
  float ga = clamp(0.24*gfill*(0.55 + 0.6*gn) + 0.13*gring, 0.0, 1.0)*mix(0.6, 1.0, uReady)*lfa;
  acc = over(vec4(mix(uInB, uRim, gring)*ga, ga), acc);
  acc = over(back, acc);
  if (lfh > 0.0 && dot(p - uOff, p - uOff) < 28900.0) {
    float tj = floor(uT*8.0);
    vec2 jit = (vec2(h2(vec2(tj, 1.0)), h2(vec2(tj, 7.0))) - 0.5)*(1.6*(1.0 - uReady)*(1.0 - uFail) + 3.2*uGrab + 4.0*uBoil + 2.6*uSq);
    p -= uOff + jit;
    vec2 mrel = uMag - uOff;
    float mdist = length(mrel);
    vec2 mdir = mrel/max(mdist, 1.0);
    float mnear = smoothstep(20.0, 60.0, mdist);
    float ms = uMagOn*mnear*(1.0 - 0.85*uReady)/(1.0 + mdist*mdist/8000.0);
    p -= mdir*7.0*ms;
    float ol = length(uDef); vec2 od = uDef/max(ol, 1.0); float st = min(ol/500.0, 0.1);
    float pal = dot(p, od); p = od*(pal/(1.0 + st)) + (p - od*pal)*sqrt(1.0 + st);
    float rc = length(p);
    vec2 pd = p/max(rc, 1.0);
    float sth = atan(p.y, p.x)*7.0 + uT*0.25;
    float sidx = mod(floor(sth/PI + 0.5), 14.0);
    float facing = max(dot(pd, mdir), 0.0);
    float fsm = max(uField, 0.0)*mix(0.6, 0.3 + 0.7*facing, mnear) + 0.25*exp(-uTapT*5.0);
    float fjit = 0.0; if (uFail != 0.0) fjit = uFail*exp(-uFB*1.5)*(0.3 + 0.7*vn(vec2(sidx*3.7, uT*13.0)));
    float bjit = 0.0; if (uBoil != 0.0) bjit = 7.0*uBoil*(vn(pd*5.0 + vec2(uT*1.7, -uT*1.3)) - 0.5);
    float mpull = 1.5*ms*facing*facing;
    float samp = 15.0*clamp((fsm + fjit)*(0.55 + 0.45*h1(sidx + 2.0)) + mpull, 0.0, 1.5);
    float sshape = pow(abs(cos(sth)), mix(3.0, 12.0, clamp(samp/8.0, 0.0, 1.0)));
    float rs = (SPHERE_R*(1.0 + uBreath + 0.16*uBoil*uBoil) + (fbm(pd*1.3 + uT*0.3) - 0.5)*(mix(8.0, 1.0, uReady) + 4.0*uFail + 12.0*uBoil) + bjit + samp*sshape - 3.0*clamp(fsm + mpull, 0.0, 1.5))*mix(0.2, 1.0, uLife);
    float inside = 1.0 - smoothstep(rs - 1.0, rs + 1.0, rc);
    float edge = max(rc - rs, 0.0);
    float vsp = length(uVel); vec2 vd = uVel/max(vsp, 1.0);
    float al = -dot(p, vd);
    float trl = 0.0; if (vsp > 150.0 && al > 0.0) { float pe = length(p + vd*al); trl = 0.5*smoothstep(0.0, 12.0, al)*exp(-pe*pe/(rs*rs*0.5))*exp(-al/max(min(vsp*0.06, 70.0), 1.0))*smoothstep(150.0, 600.0, vsp); }
    float hl = clamp(exp(-edge/9.0)*0.35 + 0.55*exp(-uBurst*2.5)*exp(-edge/24.0) + 0.5*exp(-uFlash*5.0)*exp(-edge/18.0) + trl + 0.45*uBoil*exp(-edge/22.0) + 1.6*uLife*(1.0 - uLife)*exp(-edge/26.0), 0.0, 1.0)*(1.0 - inside*lfa)*lfh;
    acc = over(vec4(mix(uRim, uC1, 0.3)*hl, hl), acc);
    if (lfa > 0.0 && rc < rs + 1.0) {
      float nz = sqrt(max(1.0 - rc*rc/(rs*rs), 0.0));
      vec3 N = vec3(p/rs, nz);
      mat3 rm = mat3(uR0, uR1, uR2); vec3 Nr = N*rm; vec2 pr = (vec3(p, nz*rs)*rm).xy;
      float fres = pow(1.0 - nz, 2.0);
      float tw = uT*mix(0.55, 0.25, uReady);
      float f1 = fbm(pr*0.045 + vec2(tw, -tw*0.7));
      float f2 = fbm(pr*0.085 - vec2(tw*0.8, tw*0.3) + f1*1.5);
      float cr = rc*(0.75 + 0.9*(f2 - 0.5)*mix(1.0, 0.45, uReady));
      float core = clamp(exp(-cr*cr/mix(260.0, 330.0, uReady))*(1.0 - 0.35*uFail) + 0.8*exp(-uBurst*3.0)*exp(-rc*rc/900.0) + 0.5*exp(-uFlash*6.0)*exp(-rc*rc/900.0) + 0.5*uBoil*exp(-rc*rc/1600.0), 0.0, 1.0);
      float wisps = smoothstep(0.45, 0.8, f2)*exp(-rc*rc/1400.0);
      vec3 scol = mix(uInA, uInB, f1);
      scol = mix(scol, mix(vec3(0.82, 0.94, 1.0), vec3(0.84, 1.0, 0.90), uReady), clamp(wisps*0.7, 0.0, 1.0));
      scol = mix(scol, vec3(1.0), clamp(core*1.25, 0.0, 1.0));
      vec2 suv = vec2(Nr.x + 0.6*Nr.z, Nr.y - 0.4*Nr.z)*1.3 + vec2(uT*0.04, 0.0);
      float refl = smoothstep(0.5, 0.85, fbm(suv*2.2 + 3.0))*(0.35 + 0.65*(1.0 - nz));
      scol = mix(scol, vec3(0.92, 1.0, 1.0), refl*0.45);
      scol = mix(scol, uRim, clamp(fres*1.15, 0.0, 1.0));
      float spec = pow(max(dot(N, LW), 0.0), 26.0);
      float spec2 = 0.5*pow(max(dot(N, vec3(0.5014, 0.6017, 0.6218)), 0.0), 60.0);
      vec2 sc = suv*9.0; float shv = h2(floor(sc));
      float spark = step(0.86, shv)*(1.0 - smoothstep(0.08, 0.30, length(fract(sc) - 0.5)))*nz*pow(0.5 + 0.5*sin(uT*3.0 + shv*40.0), 8.0);
      scol += vec3(spec*0.9 + spec2 + spark);
      scol = mix(scol, vec3(1.0), 0.4*uBoil);
      float sa = lfa*inside*clamp(0.42 + 0.5*fres + 0.65*core + 0.3*wisps + 0.25*refl + spec + spark, 0.0, 1.0);
      acc = over(vec4(clamp(scol, 0.0, 1.0)*sa, sa), acc);
    }
  }
  acc = over(front, acc);
  acc = over(vec4(dcol*amb.b, amb.b), acc);
  if (uBoom < 2.2) {
    vec2 lobe = vec2(cos(uSeed*TAU), sin(uSeed*TAU));
    vec2 xd = p0 - uBoomP - lobe*16.0*(1.0 - exp(-uBoom*3.0));
    float xr = length(xd); vec2 xu = xd/max(xr, 1.0);
    float xe = 1.0 - exp(-uBoom*2.6);
    float an = fbm(xu*1.7 + uSeed*31.0);
    float an2 = vn(xu*4.3 + uSeed*77.0);
    float bias = 0.75 + 0.5*max(dot(xu, lobe), -0.5);
    float xf = exp(-uBoom*6.0)*exp(-xr*xr/(19600.0*(0.45 + an)));
    float fr1 = 300.0*xe*(0.65 + 0.7*an)*bias;
    float x1 = (xr - fr1)/(5.0 + 22.0*uBoom + 16.0*an2*uBoom);
    float xring = exp(-x1*x1)*exp(-uBoom*2.2)*smoothstep(0.25, 0.6, an2 + 0.35*bias);
    float x2 = (xr - 190.0*xe*(0.6 + 0.8*an2))/(3.0 + 10.0*uBoom);
    float xring2 = 0.5*exp(-x2*x2)*exp(-uBoom*3.0)*smoothstep(0.3, 0.7, an);
    float cl = fbm(xd*0.07/(0.5 + xe) + uSeed*53.0 + vec2(0.0, uBoom*0.4));
    float xcl = 0.6*smoothstep(0.45, 0.8, cl)*exp(-xr*xr/(0.4*fr1*fr1 + 400.0))*exp(-uBoom*4.5);
    float xa = atan(xd.y, xd.x + 0.0001); float xs = 0.0;
    for (int k = 0; k < 3; k++) {
      float fk = float(k); float xn = 22.0 + 16.0*fk;
      float xc = xa/TAU*xn; float xi = floor(xc) + fk*40.0 + uSeed*97.0;
      float hv = h1(xi*1.31 + 3.0);
      float alive = step(0.3, h1(xi*2.7 + 1.0));
      float xv = (60.0 + 420.0*hv*hv)*bias;
      float te = 1.0 - exp(-max(uBoom - 0.12*h1(xi + 7.0), 0.0)*(1.8 + 2.0*h1(xi*0.7 + 5.0)));
      float xdt = (fract(xc) - 0.5 - 0.5*(h1(xi + 11.0) - 0.5) - 0.25*(h1(xi*3.3 + 2.0) - 0.5)*te)*(TAU/xn)*xr;
      float xdr = xr - xv*te - 8.0;
      float xl = 3.0 + (0.05 + 0.12*hv)*xv*exp(-uBoom*2.0);
      float sz = 1.5 + 5.0*h1(xi*5.1 + 4.0)*h1(xi*5.1 + 4.0);
      xs += alive*exp(-xdr*xdr/(xl*xl) - xdt*xdt/sz)*(0.35 + 0.65*h1(xi + 9.0))*exp(-uBoom*(0.8 + 1.6*h1(xi*1.9 + 6.0)));
    }
    xs *= 1.0 - smoothstep(1.4, 2.1, uBoom);
    float xA = clamp(xf + xring + xring2 + xs + xcl, 0.0, 1.0);
    vec3 xcol = mix(mix(uC1, uC2, 0.5 + 0.5*uDark), vec3(1.0), clamp(xf*1.5 + 0.5*xs + 0.3*xring, 0.0, 1.0)*(0.3 + 0.7*uDark));
    acc = over(vec4(xcol*xA, xA), acc);
  }
  float edgeFade = smoothstep(0.0, max(uEdge.x, 1.0), uRes.y - gl_FragCoord.y)*smoothstep(0.0, max(uEdge.y, 1.0), gl_FragCoord.y);
  gl_FragColor = acc*edgeFade;
}
