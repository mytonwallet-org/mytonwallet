#include <metal_stdlib>
using namespace metal;

// Matches the buffer `QuantumOrbView` fills: 42 float4, in this order. Lengths are in scene units, one per point.
struct QuantumOrbUniforms {
    float4 view;          // xy: the orb's rest centre, drawable pixels; z: pixels per scene unit; w: time, seconds
    float4 size;          // xy: drawable size, pixels; zw: ambient texture size, pixels
    float4 mood;          // how ready, how failed, how busy, how dark the theme is; each 0...1
    float4 timers;        // seconds since: becoming ready, failing, the last flash, the last tap
    float4 overload;      // x: boil, 0...1; y: seconds since the blast; z: life, 0...1; w: the blast's random seed
    float4 body;          // x: grab; y: squeeze; z: breath, a share of the radius; w: height of the spikes
    float4 magnet;        // xy: where the finger is; z: its strength; w: opacity of the orbits
    float4 blob;          // xy: the sphere's offset from rest; zw: how far its shape lags behind
    float4 motion;        // xy: the sphere's velocity; zw: where the last tap landed
    float4 blast;         // xy: the centre of the blast; z: decay of an electron's trail; w: the trail's floor
    float4 rotation[3];   // columns of the rotation the finger gave the scene
    float4 palette[5];    // orbit, orbit light, core deep, core light, rim
    float4 pulse[3];      // a ripple of the lattice: x: radius of its front; y: 1 / width; z: strength
    float4 ringOffset[3];
    float4 ringE1[3];     // the orbit's plane: two basis vectors and the normal
    float4 ringE2[3];
    float4 ringNormal[3];
    float4 ringShape[3];  // radius, waves per turn, angle of the electron, phase of the wave
    float4 ringWave[3];   // amplitude: base and span; two noise phases
    float4 ringElectron[3]; // xyz: where the electron is; w: its direction, +1 or -1
};

struct QuantumOrbVertexOut {
    float4 position [[position]];
};

#define QO_PI 3.14159265
#define QO_TAU 6.2831853
#define QO_SPHERE_R 44.0
#define QO_CELL 14.0
#define QO_LIGHT float3(-0.5426, -0.6412, 0.5426)
// The canvas ends above the screen's text, so the lattice and the effects fade out before its edges
#define QO_LATTICE_FADE_FROM 60.0
#define QO_LATTICE_FADE_TO 215.0
#define QO_EDGE_FADE 36.0

vertex QuantumOrbVertexOut quantumOrbVertex(uint vertexID [[vertex_id]]) {
    float2 positions[4] = { float2(-1, -1), float2(1, -1), float2(-1, 1), float2(1, 1) };
    QuantumOrbVertexOut out;
    out.position = float4(positions[vertexID], 0, 1);
    return out;
}

static float4 qoOver(float4 s, float4 d) { return s + d * (1.0 - s.a); }
static float qoMod(float x, float y) { return x - y * floor(x / y); }
static float qoHash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
static float qoHash2(float2 v) { return fract(sin(dot(v, float2(127.1, 311.7))) * 43758.5453); }

static float qoNoise(float2 x) {
    float2 i = floor(x);
    float2 f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(
        mix(qoHash2(i), qoHash2(i + float2(1.0, 0.0)), f.x),
        mix(qoHash2(i + float2(0.0, 1.0)), qoHash2(i + float2(1.0, 1.0)), f.x),
        f.y
    );
}

static float qoFbm(float2 x) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 4; i++) {
        v += a * qoNoise(x);
        x = x * 2.03 + float2(17.0, 9.0);
        a *= 0.5;
    }
    return v;
}

// One layer of dust: a mote per cell of size S, drifting and twinkling
static float qoDust(float2 p, float time, float S, float sd, float rad) {
    float2 u = p / S + float2(time * 0.021, -time * 0.013) * (1.0 + sd * 0.3) + sd * 17.0;
    float2 id = floor(u) + sd;
    float2 f = fract(u);
    float h = qoHash2(id);
    float2 c = 0.25 + 0.5 * float2(qoHash2(id + 3.1), qoHash2(id + 7.3))
        + 0.06 * float2(sin(time * (0.3 + h) + h * 30.0), cos(time * (0.25 + h * 0.7) + h * 50.0));
    float d = length(f - c) * S;
    float r = rad * (0.5 + h);
    return step(0.5, qoHash2(id + 11.0)) * exp(-d * d / (r * r)) * (0.55 + 0.45 * sin(time * (0.6 + 2.0 * h) + h * 40.0));
}

// The surroundings at half resolution: r is the haze, g the far dust, b the near dust
fragment float4 quantumOrbAmbientFragment(
    QuantumOrbVertexOut in [[stage_in]],
    constant QuantumOrbUniforms &u [[buffer(0)]]
) {
    float time = u.view.w;
    float boom = u.overload.y;
    float2 off = u.blob.xy;
    float2 p = (in.position.xy * u.size.xy / u.size.zw - u.view.xy) / u.view.z;
    float dsr = length(p - off);
    float lit = exp(-dsr / 130.0) * smoothstep(0.0, 0.12, u.overload.z)
        + 1.5 * exp(-boom * 3.0) * exp(-length(p - u.blast.xy) / 200.0);
    float haze = lit * (0.5 + qoFbm(p * 0.012 + float2(time * 0.05, -time * 0.03)));
    float far = 0.0;
    float near = 0.0;
    if (dsr < 330.0) {
        far = clamp(
            (0.9 * qoDust(p, time, 26.0, 1.0, 1.1) + 0.8 * qoDust(p - 0.3 * off, time, 41.0, 2.0, 1.7)) * (0.10 + 0.9 * lit),
            0.0,
            1.0
        );
        near = clamp(0.5 * qoDust(p - 0.6 * off, time, 67.0, 3.0, 4.5) * (0.06 + 0.7 * lit), 0.0, 1.0);
    }
    return float4(haze * 0.25, far, near, 1.0);
}

// An orbit: three twisted strands trailing its electron, and the electron, split by the sphere into back and front.
// `p` is relative to the orbit's centre and `sph` is the sphere in the same frame.
static void qoRing(
    constant QuantumOrbUniforms &u, int index, float2 p, float2 sph, thread float4 &back, thread float4 &front
) {
    float time = u.view.w;
    float ready = u.mood.x;
    float dark = u.mood.w;
    float ringFade = u.magnet.w;
    float3 c1 = u.palette[0].xyz;
    float3 c2 = u.palette[1].xyz;
    float3 e1 = u.ringE1[index].xyz;
    float3 e2 = u.ringE2[index].xyz;
    float3 n3 = u.ringNormal[index].xyz;
    float4 rb = u.ringWave[index];
    float4 el = u.ringElectron[index];
    float R = u.ringShape[index].x;
    float n = u.ringShape[index].y;
    float th = u.ringShape[index].z;
    float wsp = u.ringShape[index].w;
    if (ringFade < 0.003 || dot(p, p) > (R + 50.0) * (R + 50.0)) return;

    // Screen point to (s, t) in the orbit's plane, where the circle is R * (cos(phi) * e1 + sin(phi) * e2)
    float det = e1.x * e2.y - e1.y * e2.x;
    float2 gs = float2(e2.y, -e2.x) / det;
    float2 gt = float2(-e1.y, e1.x) / det;
    float s = dot(p, gs);
    float t = dot(p, gt);
    float r0 = length(float2(s, t));
    float phi = atan2(t, s);
    float cp = cos(phi);
    float sp = sin(phi);
    // The wave is capped by its length and by the curvature of the projection, or the strands zigzag at the folds
    float tsl = length(cp * e2.xy - sp * e1.xy);
    float amp = min(
        rb.x + rb.y * (0.5 + 0.25 * sin(2.0 * phi + rb.z) + 0.25 * sin(3.0 * phi + rb.w)),
        R * tsl * min(1.382 / n, 0.6 * tsl * tsl / abs(det))
    );
    // The swing out of the plane is capped by what the search for the strand below converges on
    float sens = abs(dot(n3.xy, cp * gt - sp * gs)) / max(r0, 1.0);
    float bn = min(0.8 * amp, 0.8 / (n * sens + 0.0001));
    float sr = QO_SPHERE_R * (1.0 + u.body.z);
    float2 ps = p - sph;
    float zsf = sqrt(max(sr * sr - dot(ps, ps), 0.0));
    float dbase = abs(r0 - R) / max(length(cp * gs + sp * gt), 0.05);
    if (r0 > 0.08 * R && dbase < amp + bn + 26.0) {
        float3 col = mix(mix(c1, c2, 0.5 + 0.5 * sin(phi + rb.z)), c2, 0.5 * (1.0 - dark));
        // The maths is unstable near the centre of the plane
        float cfade = smoothstep(0.08 * R, 0.25 * R, r0) * ringFade;
        for (int k = 0; k < 3; k++) {
            float fk = float(k);
            float pk = fk * 2.094 - wsp;
            // Newton's search for the angle of the strand under the pixel
            float ph1 = phi;
            float2 pp;
            float s1;
            float t1;
            float r1;
            for (int j = 0; j < 2; j++) {
                pp = p - bn * cos(n * ph1 + pk) * n3.xy;
                s1 = dot(pp, gs);
                t1 = dot(pp, gt);
                r1 = max(s1 * s1 + t1 * t1, 0.000001);
                float hF = atan2(t1, s1) - ph1;
                hF -= QO_TAU * floor(hF / QO_TAU + 0.5);
                ph1 += hF / max(1.0 - n * bn * sin(n * ph1 + pk) * dot(n3.xy, s1 * gt - t1 * gs) / r1, 0.2);
            }
            float wv = n * ph1 + pk;
            pp = p - bn * cos(wv) * n3.xy;
            s1 = dot(pp, gs);
            t1 = dot(pp, gt);
            r1 = max(length(float2(s1, t1)), 0.001);
            float cs1 = s1 / r1;
            float sn1 = t1 / r1;
            // Distance to the strand on screen: the implicit function over the length of its gradient
            float f = r1 - R - amp * sin(wv);
            float2 gr = cs1 * gs + sn1 * gt;
            float2 gP = (cs1 * gt - sn1 * gs) / max(r1, 1.0);
            float bd = -n * bn * sin(wv);
            float2 g = gr - (bd * dot(gr, n3.xy) + amp * n * cos(wv)) * gP / max(1.0 + bd * dot(gP, n3.xy), 0.2);
            float gln = max(length(g), 0.05);
            // Far from the strand the linear estimate falls short, so the plain circle bounds it from below
            float d = max(abs(f) / gln, dbase - amp - bn);
            float2 ns = g / gln * (f < 0.0 ? -1.0 : 1.0);
            float zk = (R + amp * sin(wv)) * (cs1 * e1.z + sn1 * e2.z) + bn * cos(wv) * n3.z;
            float dk = smoothstep(-R, R, zk);
            float lagk = qoMod(el.w * (th - ph1), QO_TAU);
            // The trail rises again just ahead of the electron, or its ray shows a seam
            float tr = max(exp(-lagk * u.blast.z * (1.0 + 0.35 * fk)), smoothstep(QO_TAU - 0.35, QO_TAU, lagk));
            float head = max(exp(-lagk * 5.0), smoothstep(QO_TAU - 0.2, QO_TAU, lagk));
            float body = (u.blast.w + (1.0 - u.blast.w) * tr) * ((k == 0) ? 1.0 : 0.62);
            float w = (0.6 + 1.4 * tr) * mix(0.7, 1.25, dk);
            float x = d / w;
            float gapN = 1.0;
            if (ready < 0.999) {
                gapN = mix(
                    smoothstep(0.30, 0.55, qoNoise(float2(cs1, sn1) * 2.6 + float2(fk * 5.0 + rb.z, time * 0.5 + fk))),
                    1.0,
                    clamp(ready + 1.6 * tr, 0.0, 1.0)
                );
            }
            float fd = mix(0.4, 1.0, dk);
            float lit = 0.85 + 0.25 * max(dot(float3(ns * min(x, 1.0), sqrt(max(1.0 - x * x, 0.0))), QO_LIGHT), 0.0);
            float A = clamp(0.8 * exp(-x * x * 1.3) * body * gapN * fd, 0.0, 1.0);
            float Ah = clamp(exp(-d * d / (14.0 * w * w + 12.0)) * 0.42 * body * fd, 0.0, 1.0) * (1.0 - A);
            float3 wc = mix(col, float3(1.0), clamp(0.65 * head + 0.22 * tr, 0.0, 1.0)) * lit;
            float4 ck = (float4(clamp(wc, 0.0, 1.0) * A, A) + float4(col * Ah, Ah)) * cfade;
            float frk = smoothstep(zsf - 2.0, zsf + 2.0, zk);
            front = qoOver(ck * frk, front);
            back = qoOver(ck * (1.0 - frk), back);
        }
    }

    float edep = smoothstep(-R, R, el.z);
    float er = mix(2.6, 5.2, edep);
    float de = length(p - el.xy);
    float2 es = el.xy - sph;
    float ezs = sqrt(max(sr * sr - dot(es, es), 0.0));
    float efr = smoothstep(ezs - 2.0, ezs + 2.0, el.z);
    float ea = clamp(1.0 - smoothstep(er - 0.7, er + 0.7, de) + 0.5 * exp(-de * de / (er * er * 4.0)), 0.0, 1.0)
        * mix(0.55, 1.0, edep);
    float4 ec = float4(mix(c2, float3(1.0), 0.45) * ea, ea) * ringFade;
    front = qoOver(ec * efr, front);
    back = qoOver(ec * (1.0 - efr), back);
}

fragment float4 quantumOrbFragment(
    QuantumOrbVertexOut in [[stage_in]],
    constant QuantumOrbUniforms &u [[buffer(0)]],
    texture2d<float> ambient [[texture(0)]]
) {
    constexpr sampler ambientSampler(filter::linear, address::clamp_to_edge);

    float scale = u.view.z;
    float time = u.view.w;
    float ready = u.mood.x;
    float fail = u.mood.y;
    float busy = u.mood.z;
    float dark = u.mood.w;
    float burst = u.timers.x;
    float failAge = u.timers.y;
    float flash = u.timers.z;
    float tapAge = u.timers.w;
    float boil = u.overload.x;
    float boom = u.overload.y;
    float life = u.overload.z;
    float seed = u.overload.w;
    float grab = u.body.x;
    float squeeze = u.body.y;
    float breath = u.body.z;
    float field = u.body.w;
    float2 mag = u.magnet.xy;
    float magOn = u.magnet.z;
    float2 off = u.blob.xy;
    float2 stretch = u.blob.zw;
    float2 vel = u.motion.xy;
    float2 tapP = u.motion.zw;
    float2 boomP = u.blast.xy;
    float3 c1 = u.palette[0].xyz;
    float3 c2 = u.palette[1].xyz;
    float3 inA = u.palette[2].xyz;
    float3 inB = u.palette[3].xyz;
    float3 rim = u.palette[4].xyz;

    float2 p = (in.position.xy - u.view.xy) / scale;
    float2 p0 = p;
    float lfa = smoothstep(0.08, 0.5, life);
    float lfh = smoothstep(0.0, 0.12, life);

    // The lattice: dots, hollow circles while busy, crosses once failed, chevrons once ready
    float2 cc = (floor(p / QO_CELL) + 0.5) * QO_CELL;
    float rad = length(cc);
    float bq = (length(cc - off) - 150.0 * burst) / 20.0;
    float bw = exp(-bq * bq) * (1.0 - smoothstep(1.2, 2.2, burst));
    float2 md0 = cc - mag;
    float mgw = 0.9 * magOn * exp(-dot(md0, md0) / 6400.0);
    float tq = (length(cc - tapP) - 240.0 * tapAge) / 18.0;
    float tpw = 0.9 * exp(-tq * tq) * (1.0 - smoothstep(0.7, 1.5, tapAge));
    float xq = (length(cc - boomP) - 330.0 * boom) / 26.0;
    float xw = exp(-xq * xq) * (1.0 - smoothstep(0.9, 1.7, boom)) + 0.45 * boil * exp(-dot(cc - off, cc - off) / 40000.0);
    float w2 = 0.5 + 0.5 * sin(dot(cc, float2(0.050, 0.031)) + time * 0.4);
    float wave = 0.22 * w2 * w2 * (0.5 + 0.5 * sin(time * 0.13)) + bw + mgw + tpw + xw;
    for (int i = 0; i < 3; i++) {
        float pq = (rad - u.pulse[i].x) * u.pulse[i].y;
        wave += u.pulse[i].z * exp(-pq * pq);
    }
    wave = clamp(wave, 0.0, 1.0);
    float2 q = p - cc + float2(0.0, 2.4 * wave);
    float rr = 1.0 + 1.2 * wave;
    float xdest = 0.0;
    if (boom < 3.0) {
        float2 xo = cc - boomP;
        float xdc = length(xo);
        float xts = boom - xdc / 330.0;
        float xfall = 1.0 - smoothstep(0.6, 1.0, xdc / (250.0 * (0.7 + 0.6 * qoNoise(cc * 0.02 + seed * 41.0))));
        float xreg = smoothstep(0.0, 0.5, boom - 0.75 - xdc / 300.0 - 0.3 * qoHash2(cc + 3.0));
        xdest = xfall * smoothstep(0.0, 0.12, xts) * (1.0 - xreg);
        q -= xo / max(xdc, 1.0) * 5.0 * smoothstep(0.0, 0.04, xts) * exp(-max(xts, 0.0) * 5.0)
            + (float2(qoHash2(cc), qoHash2(cc + 7.0)) - 0.5) * 6.0 * xdest;
        rr *= 1.0 - 0.7 * xdest;
    }
    float2 qx = abs(float2(q.x + q.y, q.x - q.y) * 0.7071);
    float aa = 0.75 / scale;
    float cw = max(0.38 * rr, 0.6 / scale);
    float dcr = min(max(qx.x - 1.35 * rr, qx.y - cw), max(qx.x - cw, qx.y - 1.35 * rr));
    float2 qa = float2(abs(q.x), q.y + 0.78 * rr);
    float dch = length(qa - float2(0.7071) * clamp(dot(qa, float2(0.7071)), 0.0, 2.2 * rr)) - cw;
    float dho = abs(length(q) - 1.08 * rr) - max(0.26 * rr, 0.5 / scale);
    float mark = mix(mix(mix(length(q) - rr, dho, busy), dcr, fail), dch, ready);
    float la = min(
        1.0,
        (1.0 - smoothstep(-aa, aa, mark)) * (0.20 + 0.42 * wave) * (1.0 - 0.75 * smoothstep(150.0, 520.0, rad))
            * (1.0 + 0.9 * dark)
    ) * (1.0 - smoothstep(QO_LATTICE_FADE_FROM, QO_LATTICE_FADE_TO, cc.y));
    float ocr = QO_SPHERE_R * (1.0 + breath + 0.16 * boil * boil) * mix(0.2, 1.0, life);
    float occ = 1.0 - lfa * (1.0 - smoothstep(ocr - 3.0, ocr + 3.0, length(p - off)));
    la *= occ * (1.0 - xdest);
    float4 acc = float4(c1 * la, la);

    float4 amb = ambient.sample(ambientSampler, in.position.xy / u.size.xy);
    float hz = (0.07 + 0.07 * dark) * 4.0 * amb.r * occ;
    acc = qoOver(float4(c2 * hz, hz), acc);
    float3 dcol = mix(c1, mix(c2, float3(1.0), 0.5), dark);
    float dfar = amb.g * occ;
    acc = qoOver(float4(dcol * dfar, dfar), acc);

    // The stretch of an orbit beside the sphere is pulled along with it harder
    float4 back = float4(0.0);
    float4 front = float4(0.0);
    float rg = 0.6 * exp(-dot(p - off, p - off) / 14400.0);
    for (int i = 0; i < 3; i++) {
        float2 ro = u.ringOffset[i].xy;
        qoRing(u, i, p - mix(ro, off, rg), (off - ro) * (1.0 - rg), back, front);
    }

    // The glow on the ground under the sphere
    float2 gp = float2(p.x - 0.6 * off.x, (p.y - 0.6 * off.y - 64.0) * 4.5);
    float gd = length(gp);
    float gq = (gd - 44.0) / 10.0;
    float gring = exp(-gq * gq);
    float gfill = 1.0 - smoothstep(18.0, 48.0, gd);
    float gn = 0.0;
    if (gd < 62.0) gn = qoFbm(gp * 0.08 + time * 0.2);
    float ga = clamp(0.24 * gfill * (0.55 + 0.6 * gn) + 0.13 * gring, 0.0, 1.0) * mix(0.6, 1.0, ready) * lfa;
    acc = qoOver(float4(mix(inB, rim, gring) * ga, ga), acc);
    acc = qoOver(back, acc);

    if (dot(p - off, p - off) < 28900.0) {
        // The stepped jitter of an undecided state, stronger when dragged, squeezed and about to blow
        float tj = floor(time * 8.0);
        float2 jit = (float2(qoHash2(float2(tj, 1.0)), qoHash2(float2(tj, 7.0))) - 0.5)
            * (1.6 * (1.0 - ready) * (1.0 - fail) + 3.2 * grab + 4.0 * boil + 2.6 * squeeze);
        p -= off + jit;
        float2 mrel = mag - off;
        float mdist = length(mrel);
        float2 mdir = mrel / max(mdist, 1.0);
        float mnear = smoothstep(20.0, 60.0, mdist);
        float ms = magOn * mnear * (1.0 - 0.85 * ready) / (1.0 + mdist * mdist / 8000.0);
        p -= mdir * 7.0 * ms;
        // Stretches along the motion and keeps its volume
        float ol = length(stretch);
        float2 od = stretch / max(ol, 1.0);
        float st = min(ol / 500.0, 0.1);
        float pal = dot(p, od);
        p = od * (pal / (1.0 + st)) + (p - od * pal) * sqrt(1.0 + st);
        float rc = length(p);
        float2 pd = p / max(rc, 1.0);
        // Fourteen ferrofluid spikes around the outline, taller on the magnet's side
        float sth = atan2(p.y, p.x) * 7.0 + time * 0.25;
        float sidx = qoMod(floor(sth / QO_PI + 0.5), 14.0);
        float facing = max(dot(pd, mdir), 0.0);
        float fsm = max(field, 0.0) * mix(0.6, 0.3 + 0.7 * facing, mnear) + 0.25 * exp(-tapAge * 5.0);
        float fjit = fail * exp(-failAge * 1.5) * (0.3 + 0.7 * qoNoise(float2(sidx * 3.7, time * 13.0)));
        float mpull = 1.5 * ms * facing * facing;
        float samp = 15.0 * clamp((fsm + fjit) * (0.55 + 0.45 * qoHash1(sidx + 2.0)) + mpull, 0.0, 1.5);
        float sshape = pow(abs(cos(sth)), mix(3.0, 12.0, clamp(samp / 8.0, 0.0, 1.0)));
        float rs = (
            QO_SPHERE_R * (1.0 + breath + 0.16 * boil * boil)
                + (qoFbm(pd * 1.3 + time * 0.3) - 0.5) * (mix(8.0, 1.0, ready) + 4.0 * fail + 12.0 * boil)
                + 7.0 * boil * (qoNoise(pd * 5.0 + float2(time * 1.7, -time * 1.3)) - 0.5)
                + samp * sshape - 3.0 * clamp(fsm + mpull, 0.0, 1.5)
        ) * mix(0.2, 1.0, life);
        float inside = 1.0 - smoothstep(rs - 1.0, rs + 1.0, rc);
        float edge = max(rc - rs, 0.0);
        // The wake behind a fast sphere
        float vsp = length(vel);
        float2 vd = vel / max(vsp, 1.0);
        float al = -dot(p, vd);
        float pe = length(p + vd * al);
        float trl = 0.5 * smoothstep(0.0, 12.0, al) * exp(-pe * pe / (rs * rs * 0.5))
            * exp(-al / max(min(vsp * 0.06, 70.0), 1.0)) * smoothstep(150.0, 600.0, vsp);
        float hl = clamp(
            exp(-edge / 9.0) * 0.35 + 0.55 * exp(-burst * 2.5) * exp(-edge / 24.0)
                + 0.5 * exp(-flash * 5.0) * exp(-edge / 18.0) + trl + 0.45 * boil * exp(-edge / 22.0)
                + 1.6 * life * (1.0 - life) * exp(-edge / 26.0),
            0.0,
            1.0
        ) * (1.0 - inside * lfa) * lfh;
        acc = qoOver(float4(mix(rim, c1, 0.3) * hl, hl), acc);
        if (rc < rs + 1.0) {
            float nz = sqrt(max(1.0 - rc * rc / (rs * rs), 0.0));
            float3 N = float3(p / rs, nz);
            // Highlights and the clouds inside turn with the scene
            float3 r0 = u.rotation[0].xyz;
            float3 r1 = u.rotation[1].xyz;
            float3 r2 = u.rotation[2].xyz;
            float3 Nr = float3(dot(N, r0), dot(N, r1), dot(N, r2));
            float3 body = float3(p, nz * rs);
            float2 pr = float2(dot(body, r0), dot(body, r1));
            float fres = pow(1.0 - nz, 2.0);
            float tw = time * mix(0.55, 0.25, ready);
            float f1 = qoFbm(pr * 0.045 + float2(tw, -tw * 0.7));
            float f2 = qoFbm(pr * 0.085 - float2(tw * 0.8, tw * 0.3) + f1 * 1.5);
            float cr = rc * (0.75 + 0.9 * (f2 - 0.5) * mix(1.0, 0.45, ready));
            float core = clamp(
                exp(-cr * cr / mix(260.0, 330.0, ready)) * (1.0 - 0.35 * fail)
                    + 0.8 * exp(-burst * 3.0) * exp(-rc * rc / 900.0) + 0.5 * exp(-flash * 6.0) * exp(-rc * rc / 900.0)
                    + 0.5 * boil * exp(-rc * rc / 1600.0),
                0.0,
                1.0
            );
            float wisps = smoothstep(0.45, 0.8, f2) * exp(-rc * rc / 1400.0);
            float3 scol = mix(inA, inB, f1);
            scol = mix(scol, mix(float3(0.82, 0.94, 1.0), float3(0.84, 1.0, 0.90), ready), clamp(wisps * 0.7, 0.0, 1.0));
            scol = mix(scol, float3(1.0), clamp(core * 1.25, 0.0, 1.0));
            float2 suv = float2(Nr.x + 0.6 * Nr.z, Nr.y - 0.4 * Nr.z) * 1.3 + float2(time * 0.04, 0.0);
            float refl = smoothstep(0.5, 0.85, qoFbm(suv * 2.2 + 3.0)) * (0.35 + 0.65 * (1.0 - nz));
            scol = mix(scol, float3(0.92, 1.0, 1.0), refl * 0.45);
            scol = mix(scol, rim, clamp(fres * 1.15, 0.0, 1.0));
            float spec = pow(max(dot(N, QO_LIGHT), 0.0), 26.0);
            float spec2 = 0.5 * pow(max(dot(N, float3(0.5014, 0.6017, 0.6218)), 0.0), 60.0);
            float2 sc = suv * 9.0;
            float shv = qoHash2(floor(sc));
            float spark = step(0.86, shv) * (1.0 - smoothstep(0.08, 0.30, length(fract(sc) - 0.5))) * nz
                * pow(0.5 + 0.5 * sin(time * 3.0 + shv * 40.0), 8.0);
            scol += float3(spec * 0.9 + spec2 + spark);
            scol = mix(scol, float3(1.0), 0.4 * boil);
            float sa = lfa * inside
                * clamp(0.42 + 0.5 * fres + 0.65 * core + 0.3 * wisps + 0.25 * refl + spec + spark, 0.0, 1.0);
            acc = qoOver(float4(clamp(scol, 0.0, 1.0) * sa, sa), acc);
        }
    }
    acc = qoOver(front, acc);
    acc = qoOver(float4(dcol * amb.b, amb.b), acc);

    // The blast: a flash, two ragged shock waves, a cloud and sparks
    if (boom < 2.2) {
        float2 lobe = float2(cos(seed * QO_TAU), sin(seed * QO_TAU));
        float2 xd = p0 - boomP - lobe * 16.0 * (1.0 - exp(-boom * 3.0));
        float xr = length(xd);
        float2 xu = xd / max(xr, 1.0);
        float xe = 1.0 - exp(-boom * 2.6);
        float an = qoFbm(xu * 1.7 + seed * 31.0);
        float an2 = qoNoise(xu * 4.3 + seed * 77.0);
        float bias = 0.75 + 0.5 * max(dot(xu, lobe), -0.5);
        float xf = exp(-boom * 6.0) * exp(-xr * xr / (19600.0 * (0.45 + an)));
        float fr1 = 300.0 * xe * (0.65 + 0.7 * an) * bias;
        float x1 = (xr - fr1) / (5.0 + 22.0 * boom + 16.0 * an2 * boom);
        float xring = exp(-x1 * x1) * exp(-boom * 2.2) * smoothstep(0.25, 0.6, an2 + 0.35 * bias);
        float x2 = (xr - 190.0 * xe * (0.6 + 0.8 * an2)) / (3.0 + 10.0 * boom);
        float xring2 = 0.5 * exp(-x2 * x2) * exp(-boom * 3.0) * smoothstep(0.3, 0.7, an);
        float cl = qoFbm(xd * 0.07 / (0.5 + xe) + seed * 53.0 + float2(0.0, boom * 0.4));
        float xcl = 0.6 * smoothstep(0.45, 0.8, cl) * exp(-xr * xr / (0.4 * fr1 * fr1 + 400.0)) * exp(-boom * 4.5);
        float xa = atan2(xd.y, xd.x + 0.0001);
        float xs = 0.0;
        for (int k = 0; k < 3; k++) {
            float fk = float(k);
            float xn = 22.0 + 16.0 * fk;
            float xc = xa / QO_TAU * xn;
            float xi = floor(xc) + fk * 40.0 + seed * 97.0;
            float hv = qoHash1(xi * 1.31 + 3.0);
            float alive = step(0.3, qoHash1(xi * 2.7 + 1.0));
            float xv = (60.0 + 420.0 * hv * hv) * bias;
            float te = 1.0 - exp(-max(boom - 0.12 * qoHash1(xi + 7.0), 0.0) * (1.8 + 2.0 * qoHash1(xi * 0.7 + 5.0)));
            float xdt = (fract(xc) - 0.5 - 0.5 * (qoHash1(xi + 11.0) - 0.5) - 0.25 * (qoHash1(xi * 3.3 + 2.0) - 0.5) * te)
                * (QO_TAU / xn) * xr;
            float xdr = xr - xv * te - 8.0;
            float xl = 3.0 + (0.05 + 0.12 * hv) * xv * exp(-boom * 2.0);
            float sz = 1.5 + 5.0 * qoHash1(xi * 5.1 + 4.0) * qoHash1(xi * 5.1 + 4.0);
            xs += alive * exp(-xdr * xdr / (xl * xl) - xdt * xdt / sz) * (0.35 + 0.65 * qoHash1(xi + 9.0))
                * exp(-boom * (0.8 + 1.6 * qoHash1(xi * 1.9 + 6.0)));
        }
        xs *= 1.0 - smoothstep(1.4, 2.1, boom);
        float xA = clamp(xf + xring + xring2 + xs + xcl, 0.0, 1.0);
        float3 xcol = mix(
            mix(c1, c2, 0.5 + 0.5 * dark),
            float3(1.0),
            clamp(xf * 1.5 + 0.5 * xs + 0.3 * xring, 0.0, 1.0) * (0.3 + 0.7 * dark)
        );
        acc = qoOver(float4(xcol * xA, xA), acc);
    }

    float fadePixels = QO_EDGE_FADE * scale;
    return acc * smoothstep(0.0, fadePixels, in.position.y) * smoothstep(0.0, fadePixels, u.size.y - in.position.y);
}
