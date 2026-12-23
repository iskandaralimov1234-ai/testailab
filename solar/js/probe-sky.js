// Небо, облака и грунт для спуска зонда. Всё рисует программа: шум один раз считается в текстуру, дальше работает видеокарта.
import * as THREE from 'three';

const SIZE = 512, OCT = 3;
// Бесшовный шум: r — высота, g и b — её наклон, a — второй шум. kind 'crater' добавляет кратеры
export function noiseMap(kind) {
  let seed = kind === 'crater' ? 7 : 3;
  const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const field = (first, count) => {
    const out = new Float32Array(SIZE * SIZE); let amp = 1, sum = 0;
    for (let o = 0, n = first; o < count; o++, n *= 2, amp *= 0.52) {
      const g = Float32Array.from({ length: n * n }, rnd), step = n / SIZE; sum += amp;
      for (let y = 0; y < SIZE; y++) {
        const fy = y * step, y0 = Math.floor(fy), ty = fy - y0, sy = ty * ty * (3 - 2 * ty), a = (y0 % n) * n, b = ((y0 + 1) % n) * n;
        for (let x = 0; x < SIZE; x++) {
          const fx = x * step, x0 = Math.floor(fx), tx = fx - x0, sx = tx * tx * (3 - 2 * tx), p = x0 % n, q = (x0 + 1) % n;
          const u = g[a + p] + (g[a + q] - g[a + p]) * sx, v = g[b + p] + (g[b + q] - g[b + p]) * sx;
          out[y * SIZE + x] += (u + (v - u) * sy) * amp;
        }
      }
    }
    for (let i = 0; i < out.length; i++) out[i] /= sum;
    return out;
  };
  const h = field(4, 6), h2 = field(8, 5);
  if (kind === 'crater') {
    for (let i = 0; i < h.length; i++) h[i] = 0.5 + (h[i] - 0.5) * 0.45;
    for (let k = 0; k < 420; k++) {
      const r = 3 + 42 * rnd() ** 5, cx = rnd() * SIZE, cy = rnd() * SIZE, e = Math.ceil(r * 1.7), deep = 0.012 * r ** 0.75;
      for (let y = -e; y <= e; y++) for (let x = -e; x <= e; x++) {
        const d = Math.hypot(x, y) / r; if (d > 1.7) continue;
        const add = d < 1 ? -deep * (1 - d * d) + deep * 0.45 * d ** 6 : deep * 0.45 * (1 - (d - 1) / 0.7) ** 2;
        h[((Math.floor(cy) + y + SIZE) % SIZE) * SIZE + ((Math.floor(cx) + x + SIZE) % SIZE)] += add;
      }
    }
  }
  const data = new Uint16Array(SIZE * SIZE * 4), f = THREE.DataUtils.toHalfFloat, w = SIZE - 1;
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = y * SIZE + x, at = (X, Y) => h[(Y & w) * SIZE + (X & w)];
    data[i * 4] = f(h[i]); data[i * 4 + 1] = f((at(x + 1, y) - at(x - 1, y)) * SIZE * 0.5);
    data[i * 4 + 2] = f((at(x, y + 1) - at(x, y - 1)) * SIZE * 0.5); data[i * 4 + 3] = f(h2[i]);
  }
  const tex = new THREE.DataTexture(data, SIZE, SIZE, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = 4; tex.generateMipmaps = true; tex.needsUpdate = true; tex.userData.h = h;
  return tex;
}

const SKY = /* glsl */`
precision highp float;
uniform sampler2D tNoise; uniform mat3 uCam; uniform vec2 uTan, uDrift; uniform float uZ, uR, uH, uFog, uFlash, uSunR, uTime, uRing, uLayers, uLight, uFloor, uBand;
uniform vec3 uTau, uZen, uHor, uDeep, uFogCol, uSun, uSunCol, uTop[3], uLow[3]; uniform vec4 uS[${OCT * 4}]; uniform int uN;
varying vec2 vP;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
vec2 turn(vec2 p){ return vec2(.8 * p.x - .6 * p.y, .6 * p.x + .8 * p.y); }
float stars(vec3 d){
  vec3 a = abs(d); vec2 uv = a.x > a.y && a.x > a.z ? d.yz / a.x : a.y > a.z ? d.xz / a.y : d.xy / a.z;
  uv *= 90.; vec2 c = floor(uv), f = fract(uv) - .5; float h = hash(c + dot(sign(d), vec3(1., 3., 7.)));
  return h > .93 ? smoothstep(.16, .0, length(f - (vec2(hash(c + 3.1), hash(c + 7.7)) - .5) * .6)) * (h - .93) * 14. : 0.;
}
vec2 n0(float w){ return vec2(w * .37, .2); }
// Слои облаков: оболочки вокруг планеты, перед лучом идут от ближней к дальней
void clouds(vec3 d, inout vec3 col, inout float left){
  float b = (uR + uZ) * d.y;
  for (int i = 0; i < ${OCT * 4}; i++) {
    if (i >= uN || left < .015) break;
    vec4 s = uS[d.y > 0. ? i : uN - 1 - i];
    if ((s.x > uZ) != (d.y > 0.)) continue;
    float c = (uZ - s.x) * (2. * uR + uZ + s.x), disc = b * b - c; if (disc < 0.) continue;
    float q = sqrt(disc), dist = c > 0. ? c / (-b + q) : -c / (b + q);
    vec2 p = d.xz * dist + uDrift, p2 = turn(p);
    // Полосы вдоль широты, крупные гряды, клубы и мелкая рябь
    vec4 band = texture2D(tNoise, p.yx / vec2(2600., 14000.) + n0(s.w)), n1 = texture2D(tNoise, p / vec2(420., 250.) + s.w * .31), n2 = texture2D(tNoise, p2 / 58. + s.w * .17), n3 = texture2D(tNoise, p / 9.5), n4 = texture2D(tNoise, p2 / 1.7);
    float near = exp(-dist / 60.), n = n1.r * .34 + n2.r * .36 + n3.r * .22 + mix(.04, n4.r * .08, near);
    float full = step(.85, s.z), th = mix(.66 - s.z * .32, .40, full) + s.y * mix(.2, .17, full);
    float body = smoothstep(th - .015, th + mix(.13, .06, near), n); if (full > .5 && s.y < .2) body = 1.;
    float a = (1. - exp(-body * 2.6 / (abs(d.y) + .25))) * smoothstep(0., .7, abs(uZ - s.x));
    vec2 slope = n1.gb * .1 + n2.gb * .13 + n3.gb * .09 + n4.gb * .025 * near;
    float lit = clamp(.2 + s.y * .3 + (n - th) * 1.7 - dot(slope, uSun.xz) * .95 + (n2.a - .5) * .9 + (n1.a - .5) * .7, 0., 1.1);
    int k = int(s.w + .5); vec3 hi = k == 0 ? uTop[0] : k == 1 ? uTop[1] : uTop[2], lo = k == 0 ? uLow[0] : k == 1 ? uLow[1] : uLow[2];
    hi = mix(hi, mix(hi, lo, .62), smoothstep(.46, .62, band.r) * uBand); lo *= mix(1., .72, smoothstep(.46, .62, band.r) * uBand);
    vec3 cc = mix(lo * .8, hi, lit) * uLight;
    if (d.y > 0.) cc = mix(cc, uHor, mix(1., .35, smoothstep(0., .22, d.y)));
    cc += uFlash * vec3(.8, .85, 1.) * exp(-abs(length(p - uDrift - vec2(30., -46.))) * .035);
    float mid = dot(uTau, vec3(.333)), haze = 1. - exp(-abs(mid * exp(clamp((uZ - s.x) / uH, -20., 20.)) - mid) / (abs(d.y) + .05) * .55 - uFog * min(dist, 16.));
    cc = mix(cc, uHor, haze);
    col += left * a * cc; left *= 1. - a;
  }
}
vec3 behind(vec3 d){
  float cap = sqrt(1.5708 * uR / uH), mu = d.y, m;
  float ht = (uR + uZ) * sqrt(max(0., 1. - mu * mu)) - uR;
  bool hit = mu < 0. && ht < uFloor;
  if (mu >= 0.) m = 1. / (mu + 1. / cap);
  else if (!hit) m = min(2. * cap * exp(min((uZ - ht) / uH, 30.)) - 1. / (-mu + 1. / cap), 1e6);
  else m = 1e6;
  if (uLayers > 0. && mu < 0. && !hit) m *= 1. + (.15 * sin(ht * .47) + .1 * sin(ht * 1.03 + 2.)) * smoothstep(1., 6., ht) * smoothstep(190., 60., ht); // тонкие слои дымки
  vec3 air = 1. - exp(-uTau * m);
  float sun = dot(d, uSun), ang = acos(clamp(sun, -1., 1.));
  vec3 sky = mix(uHor, uZen, smoothstep(.0, .62, mu));
  if (hit) sky = mix(uHor, uDeep, smoothstep(.02, .3, -mu));
  sky += uHor * (pow(max(sun, 0.), 6.) * .16 + pow(max(sun, 0.), 90.) * .3);
  vec3 space = vec3(stars(d)) * .8;
  if (uRing > 0.) { // кольца Сатурна: настоящие радиусы, взгляд с 25° широты
    vec3 n = vec3(0., .4226, .9063); float dn = dot(d, n), t = -uR * .4226 / dn;
    if (t > 0.) { vec3 q = vec3(0., uR, 0.) + d * t; float r = length(q);
      float w = step(74.5e3, r) * step(r, 136.8e3), g = texture2D(tNoise, vec2(r / 21e3, .37)).r * .7 + texture2D(tNoise, vec2(r / 3.1e3, .71)).r * .5;
      float den = r < 92e3 ? .28 : r < 117.5e3 ? 1. : r < 122.2e3 ? .07 : .72; if (abs(r - 133.6e3) < 330.) den = .05;
      space = mix(space, vec3(1., .86, .62) * (.55 + g * .75), w * den * .92); } }
  vec3 c = space * pow(1. - air, vec3(5.)) + sky * air;
  float edge = uSunR * .0174533, disk = smoothstep(edge * 1.15 + .0006, edge * .85, ang);
  if (!hit) c += uSunCol * exp(-uTau * m * .55) * (disk * 9. + .0011 / (ang * ang + .0011) * .28);
  return c;
}
void main(){
  vec3 d = normalize(uCam * vec3(vP * uTan, -1.)), col = vec3(0.); float left = 1.;
  #ifdef OVER
  if (d.y >= 0.) { gl_FragColor = vec4(0.); return; }
  clouds(d, col, left); gl_FragColor = vec4(col, 1. - left);
  #else
  clouds(d, col, left);
  col += left * behind(d);
  float n = texture2D(tNoise, d.xz * .35 / (abs(d.y) + .6) + vec2(0., uTime * .02)).r;
  col = mix(col, uFogCol * (.8 + n * .4) + uFlash * .5, 1. - exp(-uFog * 1.7));
  gl_FragColor = vec4(col, 1.);
  #endif
}`;

const GROUND_V = /* glsl */`
uniform sampler2D tNoise; uniform vec2 uShift; uniform float uR, uAlt, uH0; uniform vec2 uO[5];
varying vec3 vW; varying float vD;
void main(){
  float r = length(position.xz); vec2 p = position.xz + uShift; float h = 0.;
  for (int i = 0; i < 5; i++) h += (textureLod(tNoise, (i == 1 || i == 3 ? vec2(.8 * p.x - .6 * p.y, .6 * p.x + .8 * p.y) : p) / uO[i].x, 0.).r - .5) * uO[i].y * (1. - smoothstep(.03, .12, r * .05 / uO[i].x));
  float bend = sin(r / (2. * uR)), flat1 = r > 1. ? uR * sin(r / uR) / r : 1.; // планета круглая: дальние точки уходят вниз и к центру
  h = (h - uH0) * smoothstep(2.5, 34., r) - 2. * uR * bend * bend;
  vec3 w = vec3(position.x * flat1, h - uAlt, position.z * flat1); vW = w; vD = r;
  gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);
}`;
const GROUND_F = /* glsl */`
precision highp float;
uniform sampler2D tNoise; uniform vec2 uShift, uO[5]; uniform vec3 uA, uB, uSun, uSunCol, uAmb, uHaze, uHazeK; uniform float uAlt, uH, uSlab, uGlow;
varying vec3 vW; varying float vD;
vec2 turn(vec2 p){ return vec2(.8 * p.x - .6 * p.y, .6 * p.x + .8 * p.y); }
vec2 back(vec2 g){ return vec2(.8 * g.x + .6 * g.y, -.6 * g.x + .8 * g.y); }
void main(){
  vec2 p = vW.xz + uShift, q = turn(p);
  vec4 a = texture2D(tNoise, p / uO[0].x), b = texture2D(tNoise, q / uO[1].x), c = texture2D(tNoise, p / uO[2].x), d = texture2D(tNoise, q / uO[3].x), e = texture2D(tNoise, p / uO[4].x), f = texture2D(tNoise, q / .9);
  vec2 g = a.gb * uO[0].y / uO[0].x + back(b.gb) * uO[1].y / uO[1].x + c.gb * uO[2].y / uO[2].x + back(d.gb) * uO[3].y / uO[3].x + e.gb * uO[4].y / uO[4].x + back(f.gb) * .012;
  float crack = 0.;
  float ice = 0.;
  if (uSlab > 1.5) { // азотный лёд: ячейки по 20–30 км с канавками между ними
    ice = 1.; if (vD > 300.) { vec2 s = p / 26e3 + (b.gb * .012), cell = floor(s), fr = fract(s); float m1 = 9., m2 = 9.;
    for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) { vec2 o = vec2(x, y), k = fract(sin(vec2(dot(cell + o, vec2(127.1, 311.7)), dot(cell + o, vec2(269.5, 183.3)))) * 43758.5453); float l = length(o + k - fr); if (l < m1) { m2 = m1; m1 = l; } else m2 = min(m2, l); }
    crack = (1. - smoothstep(.0, .07, m2 - m1)) * .8 * smoothstep(300., 9000., vD); }
  } else if (uSlab > .5) { float k = abs(texture2D(tNoise, q / 26.).a - .5), k2 = abs(texture2D(tNoise, p / 9.).r - .5); crack = (1. - smoothstep(.0, .022, k)) * .8 + (1. - smoothstep(0., .014, k2)) * .5; }
  vec3 n = normalize(vec3(-g.x, 1., -g.y));
  float tone = a.a * .34 + b.a * .26 + c.a * .2 + d.r * .1 + f.a * .1;
  vec3 col = mix(uA, uB, smoothstep(.3, .7, tone)) * (.72 + e.a * .5) * (1. - crack * .55);
  col = mix(col, vec3(.2, .075, .04) * (.7 + e.a * .5), ice * smoothstep(.5, .64, texture2D(tNoise, q / 34e4).a * .72 + a.a * .28) * smoothstep(2e4, 7e4, length(p)) * .85); // бурые пятна толинов
  float far = smoothstep(1500., 40., vD), sh = 1. - .75 * far * smoothstep(1.7, .5, length((vW.xz + uSun.xz / uSun.y * uAlt) * vec2(1., 1.)) / (1. + uAlt * .02)) * exp(-uAlt * .012);
  vec3 light = uAmb + uSunCol * max(0., dot(n, uSun)) * sh;
  col *= light; col += vec3(1., .5, .2) * uGlow * exp(-dot(vW.xz, vW.xz) * .05);
  float dist = length(vW), up = max(abs(vW.y) * .001, .001), lo = max(0., uAlt * .001 - up);
  float path = dist * .001 * exp(-lo / uH) * uH * (1. - exp(-up / uH)) / up;
  vec3 t = exp(-uHazeK * path);
  gl_FragColor = vec4(col * t + uHaze * (1. - t), 1.);
}`;

export const col = (h) => new THREE.Color(h);
// Строки таблицы неба между двумя высотами
export function between(rows, z) {
  if (rows.length < 2) rows = [rows[0], [rows[0][0] + 1, ...rows[0].slice(1)]];
  let i = 1; while (i < rows.length - 1 && rows[i][0] < z) i++;
  const a = rows[i - 1], b = rows[i], k = THREE.MathUtils.clamp((z - a[0]) / (b[0] - a[0]), 0, 1);
  return { zen: col(a[1]).lerp(col(b[1]), k), hor: col(a[2]).lerp(col(b[2]), k), fog: a[3] + (b[3] - a[3]) * k, light: a[4] + (b[4] - a[4]) * k };
}

export class Sky {
  constructor(d, touch) {
    const L = (this.L = d.look); this.d = d;
    this.tex = noiseMap(L.ground?.[2]);
    const el = (L.sun[0] * Math.PI) / 180;
    this.sun = new THREE.Vector3(-0.62 * Math.cos(el), Math.sin(el), -0.78 * Math.cos(el)).normalize();
    this.sunCol = col('#fff4e2').multiplyScalar(L.sun[2]);
    const V = () => new THREE.Vector3(), u = (this.u = {
      tNoise: { value: this.tex }, uCam: { value: new THREE.Matrix3() }, uTan: { value: new THREE.Vector2() }, uDrift: { value: new THREE.Vector2() },
      uZ: { value: 0 }, uR: { value: d.R }, uH: { value: L.H }, uFog: { value: 0 }, uFlash: { value: 0 }, uSunR: { value: L.sun[1] }, uTime: { value: 0 }, uRing: { value: L.ring || 0 }, uLayers: { value: L.layers || 0 }, uLight: { value: 1 }, uBand: { value: d.p ? 1 : 0 },
      uFloor: { value: d.p ? Math.min(0, d.clouds.at(-1)[0]) : 0 }, uTau: { value: V() }, uZen: { value: col('#000') }, uHor: { value: col('#000') }, uDeep: { value: col(L.sky[0][1]) }, uFogCol: { value: col('#000') },
      uSun: { value: this.sun }, uSunCol: { value: this.sunCol }, uTop: { value: [0, 1, 2].map((i) => col(L.deck?.[i]?.[0] ?? '#fff')) }, uLow: { value: [0, 1, 2].map((i) => col(L.deck?.[i]?.[1] ?? '#888')) },
      uS: { value: Array.from({ length: OCT * 4 }, () => new THREE.Vector4()) }, uN: { value: 0 },
    });
    this.per = touch ? 5 : 8;
    const quad = new THREE.PlaneGeometry(2, 2), vertexShader = 'varying vec2 vP; void main(){ vP = position.xy; gl_Position = vec4(position.xy, .99999, 1.); }';
    this.group = new THREE.Group();
    const add = (geo, m, order) => { const o = new THREE.Mesh(geo, m); o.frustumCulled = false; o.renderOrder = order; this.group.add(o); return o; };
    // Небо и облака мягкие, поэтому рисуются в половинной чёткости, а потом растягиваются
    const pass = (defines) => {
      const rt = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false }), sc = new THREE.Scene(), o = new THREE.Mesh(quad, new THREE.ShaderMaterial({ uniforms: u, vertexShader, fragmentShader: SKY, defines, depthWrite: false, depthTest: false, blending: THREE.NoBlending }));
      o.frustumCulled = false; sc.add(o); return { rt, sc, o };
    };
    const show = (rt, order, more) => add(quad, new THREE.ShaderMaterial({ uniforms: { t: { value: rt.texture } }, vertexShader, fragmentShader: 'uniform sampler2D t; varying vec2 vP; void main(){ gl_FragColor = texture2D(t, vP * .5 + .5); }', depthWrite: false, depthTest: false, ...more }), order);
    this.eye = new THREE.Camera(); this.back = pass({}); show(this.back.rt, -10);
    if (d.z && d.clouds.length) { this.front = pass({ OVER: 1 }); this.over = show(this.front.rt, 1, { premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }); }
    if (L.ground) this.land(add, L.ground, touch);
  }

  land(add, [a, b, kind, rocks], touch) {
    const rings = touch ? 190 : 250, seg = touch ? 160 : 224, pos = [0, 0, 0], idx = [];
    for (let i = 0; i < rings; i++) { const r = 0.7 * (this.d.R * (this.L.wide ?? 380) / 0.7) ** (i / (rings - 1)); for (let j = 0; j < seg; j++) { const f = ((j + (i % 2) / 2) / seg) * Math.PI * 2; pos.push(Math.cos(f) * r, 0, Math.sin(f) * r); } }
    for (let j = 0; j < seg; j++) idx.push(0, 1 + ((j + 1) % seg), 1 + j);
    for (let i = 0; i < rings - 1; i++) for (let j = 0; j < seg; j++) { const p = 1 + i * seg + j, q = 1 + i * seg + ((j + 1) % seg), n = p + seg, m = q + seg; idx.push(p, q, n, q, m, n); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    const oct = { crater: [[74e3, 2600], [9300, 420], [900, 52], [96, 4.6], [13, 0.4]], slab: [[90e3, 1900], [11e3, 260], [900, 26], [80, 2.2], [9, 0.16]], ice: [[64e3, 5200], [12e3, 700], [1200, 34], [95, 2.4], [10, 0.2]], sand: [[80e3, 2100], [12e3, 420], [1100, 44], [90, 3], [11, 0.24]] }[kind];
    this.gu = {
      tNoise: { value: this.tex }, uShift: { value: new THREE.Vector2() }, uR: { value: this.d.R * 1000 }, uAlt: { value: 0 }, uO: { value: oct.map((o) => new THREE.Vector2(...o)) },
      uA: { value: col(a) }, uB: { value: col(b) }, uSun: { value: this.sun }, uSunCol: { value: col('#fff') }, uAmb: { value: col('#000') }, uHaze: { value: col('#000') }, uHazeK: { value: new THREE.Vector3() }, uH: { value: this.L.H }, uH0: { value: 0 }, uSlab: { value: kind === 'ice' ? 2 : +(kind === 'slab') }, uGlow: { value: 0 },
    };
    this.ground = add(g, new THREE.ShaderMaterial({ uniforms: this.gu, vertexShader: GROUND_V, fragmentShader: GROUND_F, side: THREE.DoubleSide }), 0);
    this.gu.uH0.value = this.height(0, 0, true);
    const geo = new THREE.IcosahedronGeometry(1, 2), P = geo.attributes.position, v = new THREE.Vector3();
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P, i); const n = Math.sin(v.x * 3.1 + 1) * Math.cos(v.y * 2.7) * Math.sin(v.z * 3.7 + 2); v.multiplyScalar(0.86 + n * 0.3); P.setXYZ(i, v.x, v.y * (kind === 'slab' ? 0.32 : 0.7), v.z); }
    geo.computeVertexNormals();
    this.rocks = new THREE.InstancedMesh(geo, new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true }), rocks);
    const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c1 = col(a), c2 = col(b); let s = 11; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < rocks; i++) {
      const r = 2.6 + 95 * rnd() ** 1.7, f = rnd() * 6.283, k = (0.05 + 0.5 * rnd() ** 4) * (1 + r / 55);
      this.rocks.setMatrixAt(i, m.compose(v.set(Math.cos(f) * r, this.height(Math.cos(f) * r, Math.sin(f) * r) + k * 0.08, Math.sin(f) * r), q.setFromEuler(e.set(rnd() * 0.5, rnd() * 6, rnd() * 0.5)), new THREE.Vector3(k * (0.8 + rnd() * 0.6), k, k)));
      this.rocks.setColorAt(i, c1.clone().lerp(c2, rnd() * 0.8).multiplyScalar(0.75 + rnd() * 0.4));
    }
    this.rocks.frustumCulled = false; this.group.add(this.rocks);
  }

  draw(renderer) {
    const v = renderer.getDrawingBufferSize(this.size ??= new THREE.Vector2()), k = v.y > 1100 ? 0.45 : 0.6, w = Math.ceil(v.x * k), h = Math.ceil(v.y * k);
    for (const p of [this.back, this.over?.visible && this.front]) { if (!p) continue; if (p.rt.width !== w || p.rt.height !== h) p.rt.setSize(w, h); renderer.setRenderTarget(p.rt); renderer.render(p.sc, this.eye); }
    renderer.setRenderTarget(null);
  }

  // Ближний облачный слой рисуется многими оболочками и выглядит объёмным, дальние — двумя
  slices(z) {
    const D = this.d.clouds, far = ([lo, hi]) => (z > hi ? z - hi : z < lo ? lo - z : 0); if (!D.length) return;
    let best = 0; D.forEach((c, i) => { if (far(c) < far(D[best]) * (i === this.best ? 1.15 : 1)) best = i; }); if (best === this.best) return; this.best = best;
    const s = []; D.forEach(([lo, hi], k) => { const n = k === best ? this.per : 2; for (let i = 0; i < n; i++) { const f = i / (n - 1); s.push([lo + (hi - lo) * f, f, this.L.deck[k][2], k]); } });
    s.sort((a, b) => a[0] - b[0]); this.u.uN.value = s.length; s.forEach((v, i) => this.u.uS.value[i].set(...v));
  }

  // Высота грунта в метрах, та же формула, что и в шейдере
  height(x, z, raw) {
    const at = (u, v) => { const X = ((u % 1) + 1) % 1 * SIZE - 0.5, Y = ((v % 1) + 1) % 1 * SIZE - 0.5, x0 = Math.floor(X), y0 = Math.floor(Y), w = SIZE - 1, h = this.tex.userData.h, g = (a, b) => h[(b & w) * SIZE + (a & w)], q = X - x0, e = Y - y0; return (g(x0, y0) * (1 - q) + g(x0 + 1, y0) * q) * (1 - e) + (g(x0, y0 + 1) * (1 - q) + g(x0 + 1, y0 + 1) * q) * e; };
    const r = Math.hypot(x, z); let h = 0;
    this.gu.uO.value.forEach((o, i) => { const t = i === 1 || i === 3, a = t ? 0.8 * x - 0.6 * z : x, b = t ? 0.6 * x + 0.8 * z : z; h += (at(a / o.x, b / o.x) - 0.5) * o.y * (1 - THREE.MathUtils.smoothstep((r * 0.05) / o.x, 0.03, 0.12)); });
    return (h - this.gu.uH0.value) * (raw ? 1 : THREE.MathUtils.smoothstep(r, 2.5, 34));
  }

  // st — состояние зонда, down — сколько километров осталось пролететь вбок
  update(st, camera, dt, down) {
    const u = this.u, L = this.L, z = st.z, k = between(L.sky, z), eye = Math.max(camera.position.y / 1000, -z);
    u.uZ.value = z + eye; this.slices(z); u.uTime.value += dt; u.uCam.value.setFromMatrix4(camera.matrixWorld);
    const tan = Math.tan((camera.fov * Math.PI) / 360); u.uTan.value.set(tan * camera.aspect, tan);
    const p = L.tau.map((x) => x * Math.min(6, Math.exp(-z / L.H))); if (L.mist && z < L.mist) p.forEach((x, i) => { p[i] = Math.max(x, 0.35); });
    u.uTau.value.fromArray(p); u.uFog.value = k.fog; u.uLight.value = k.light;
    u.uZen.value.copy(k.zen); u.uHor.value.copy(k.hor); u.uFogCol.value.copy(k.hor).lerp(k.zen, 0.35).multiplyScalar(0.95);
    u.uDrift.value.set((-down * 0.9) % 1e5, (down * 0.25) % 1e5);
    if (L.storm !== undefined && z < L.storm + 25) { if (Math.random() < dt * 0.55) u.uFlash.value = 1.6; } u.uFlash.value *= Math.exp(-dt * (Math.random() < 0.3 ? 2 : 9));
    this.k = k; if (this.d.p) { const e = between(L.sky, Math.min(z, this.d.clouds[0][0]) - (L.ring ? 60 : 24)); u.uDeep.value.copy(e.zen).lerp(e.hor, 0.3).multiplyScalar(0.62); }
    if (this.over) this.over.visible = z > this.d.clouds[0][0] && z < 46 + this.d.clouds[0][1] && this.d.clouds[0][2] !== 'H₂SO₄';
    if (this.gu) {
      const g = this.gu, dark = Math.exp(-(p[1] / Math.max(0.2, this.sun.y)));
      this.ground.visible = !(this.d.clouds[0]?.[2] === 'H₂SO₄' && z > 47);
      g.uAlt.value = z * 1000; g.uShift.value.set(-down * 1000, down * 260);
      g.uSunCol.value.copy(this.sunCol).multiplyScalar((L.deck?.[0][2] > 0.85 ? 0.12 : 0.55 + 0.45 * dark) * k.light);
      g.uAmb.value.copy(k.hor).multiplyScalar(L.amb ?? (L.tau[0] || L.tau[1] ? 0.55 : 0)).addScalar(0.035); if (L.deck?.[0][2] > 0.85) g.uAmb.value.multiplyScalar(1.7);
      g.uHaze.value.copy(k.hor); g.uHazeK.value.fromArray(L.tau).divideScalar(L.H).multiplyScalar(L.deck?.[0][2] > 0.85 ? 1.5 : 0.75);
      this.rocks.visible = z < 1.5; this.rocks.position.set(down * 1000, -z * 1000, -down * 260); if (down > 0.6) this.rocks.visible = false;
    }
  }

  dispose() { this.tex.dispose(); for (const p of [this.back, this.front]) if (p) { p.rt.dispose(); p.o.material.dispose(); } this.group.traverse((o) => { o.geometry?.dispose(); o.material?.dispose(); o.dispose?.(); }); }
}
