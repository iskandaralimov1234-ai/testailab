// Сцена: Солнце, планеты, кольца, орбиты, пояс астероидов, комета, звёзды.
import * as THREE from 'three';
import { BODIES } from './data.js';
import { TINY } from './tiny.js';
import { EPOCH } from './moons-data.js';
import { TAU, RAD, helio, orbitPoints, toScene, axis, moonAngles, squeeze } from './astro.js';

const RELIEF = new Set(['mercury', 'moon', 'mars', 'io', 'europa', 'ganymede', 'callisto', 'pluto', 'halley']);
const FIRST = ['earth', 'sky', 'moon'], KEEP = 3; // на телефоне остальные карты грузятся, когда к планете летят, и в памяти их не больше трёх
const STRIP = 2 ** 19; // пикселей в одной полоске карты
const USED = new Set(['earth-day', 'moon', 'mars', 'venus', 'mercury', 'jupiter', 'saturn', 'uranus', 'neptune', 'pluto', 'io', 'europa', 'ganymede', 'callisto', 'titan']); // нужны ещё для урока и плаката
// Умеет ли браузер распаковывать картинку сразу перевёрнутой: старые Safari и Firefox это пропускают
async function flipWorks() {
  try {
    const c = document.createElement('canvas'); c.width = 1; c.height = 2; const x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#f00'; x.fillRect(0, 0, 1, 1); x.fillStyle = '#00f'; x.fillRect(0, 1, 1, 1);
    const b = await createImageBitmap(await new Promise((r) => c.toBlob(r)), { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
    x.drawImage(b, 0, 0); return x.getImageData(0, 0, 1, 1).data[2] > 200;
  } catch { return false; }
}
const BIG = new Set(['mars.webp', 'moon.webp', 'jupiter.webp', 'earth-day.webp', 'clouds.webp', 'sky.webp']); // для телефонов есть уменьшенные карты
const plain = (hex) => { const c = new THREE.Color(hex).getHex(), t = new THREE.DataTexture(new Uint8Array([c >> 16, (c >> 8) & 255, c & 255, 255]), 1, 1); t.needsUpdate = true; return t; };
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);

const NOISE = /* glsl */ `
vec3 hash33(vec3 p){
  p = fract(p * vec3(.1031,.1030,.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}
float gnoise(vec3 x){
  vec3 i = floor(x), f = fract(x);
  vec3 u = f*f*f*(f*(f*6.-15.)+10.);
  #define G(o) dot(hash33(i+o+200.)*2.-1., f-o)
  return mix(mix(mix(G(vec3(0,0,0)),G(vec3(1,0,0)),u.x), mix(G(vec3(0,1,0)),G(vec3(1,1,0)),u.x),u.y),
             mix(mix(G(vec3(0,0,1)),G(vec3(1,0,1)),u.x), mix(G(vec3(0,1,1)),G(vec3(1,1,1)),u.x),u.y),u.z);
}
float fbm(vec3 p, int oct){
  float a=.5, s=0.;
  for(int i=0;i<8;i++){ if(i>=oct) break; s+=a*gnoise(p); p=p*2.03+17.1; a*=.5; }
  return s;
}
`;

const RING = /* glsl */ `
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float n11(float x){ float i=floor(x), f=fract(x); return mix(h11(i),h11(i+1.),f*f*(3.-2.*f)); }
float band(float r,float a,float b,float s){ return smoothstep(a-s,a+s,r)*(1.-smoothstep(b-s,b+s,r)); }
float ringA(float r){
#ifdef URANUS
  return band(r,1.985,2.005,.004)*.55 + band(r,1.86,1.866,.003)*.22 + band(r,1.78,1.786,.003)*.2 + band(r,1.68,1.686,.003)*.16;
#else
  float g = n11(r*90.)*.5 + n11(r*230.)*.3 + n11(r*31.)*.4;
  float a = band(r,1.239,1.527,.012)*(.10+.16*g) + band(r,1.527,1.951,.008)*(.62+.36*g);
  a += band(r,1.951,2.027,.004)*.07 + band(r,2.027,2.269,.006)*(.50+.2*g);
  return a * (1. - .85*band(r,2.210,2.218,.002));
#endif
}
`;

const PLANET_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vN, vP;
void main(){ vUv=uv; vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }`;

export const PLANET_FRAG = /* glsl */ `
varying vec2 vUv; varying vec3 vN, vP;
uniform sampler2D map, relief; uniform vec3 pole, center, atmo; uniform float gain, bump, haze, R, time;
#ifdef EARTH
uniform sampler2D night, clouds;
#endif
#ifdef RINGS
${RING}
#endif
vec3 lin(vec3 c){ return pow(c, vec3(2.2)); }
void main(){
  vec3 N=normalize(vN), L=normalize(-vP), Vw=N;
  #ifndef ROCK
  Vw=normalize(cameraPosition-vP); // у камня в несколько километров точности координат на это не хватает
  #endif
  vec4 t=texture2D(map,vUv);
  vec3 alb=lin(t.rgb)*gain;
  vec3 E=cross(pole,N); float cl=length(E); E/=max(cl,1e-3); vec3 No=cross(N,E);
  vec2 px=vec2(1./2048.,1./1024.);
  vec3 B=N;
  #ifdef RELIEF
  #ifdef ROCK
  #define HT(o) texture2D(map,vUv+o).a
  #else
  #define HT(o) texture2D(relief,vUv+o).r
  #endif
  float du=(HT(vec2(px.x,0.))-HT(vec2(-px.x,0.)))/max(cl,.12), dv=HT(vec2(0.,px.y))-HT(vec2(0.,-px.y));
  B=normalize(N-bump*(E*du+No*dv));
  #endif
  float g=dot(N,L), d=max(dot(B,L),0.)*smoothstep(-.02,.09,g);
  float sh=1.;
  #ifdef RINGS
    vec3 p=vP-center; float tt=-dot(p,pole)/dot(L,pole);
    if(tt>0.) sh=1.-.82*ringA(length(p+L*tt)/R);
  #endif
  vec3 col; vec3 day=vec3(1.45)*d*sh;
  #ifdef EARTH
    float water=texture2D(relief,vUv).g;
    alb=mix(alb,alb*vec3(.75,.95,1.2)+vec3(.0,.006,.02),water);
    float dr=time*.0006;
    float cloud=texture2D(clouds,vUv+vec2(dr,0.)).r;
    float cs=texture2D(clouds,vUv+vec2(dr,0.)+vec2(dot(L,E),dot(L,No))*.0035).r;
    float dayc=max(dot(N,L),0.);
    col=alb*vec3(1.45)*d*(1.-.6*cs*(1.-cloud));
    vec3 H=normalize(L+Vw);
    col+=water*(1.-cloud)*vec3(1.,.82,.6)*(pow(max(dot(N,H),0.),260.)*.55+pow(max(dot(N,H),0.),28.)*.07)*smoothstep(0.,.15,g);
    col=mix(col,vec3(1.14,1.17,1.2)*dayc+vec3(.55,.25,.1)*band0(g),cloud*.94);
    vec3 nt=texture2D(night,vUv).rgb; nt=lin(nt)*smoothstep(-.12,-.02,nt.r-nt.b)*1.4; // только тёплые огни, без голубого льда
    col+=nt*vec3(1.5,1.12,.7)*2.3*smoothstep(.06,-.14,g)*(1.-cloud*.75);
  #else
    col=alb*day;
  #endif
  float rim=pow(clamp(1.-dot(N,Vw),0.,1.),3.2); // без clamp округление даёт отрицательное число и чёрные точки
  col+=atmo*haze*(rim*1.25+.05)*smoothstep(-.22,.42,g);
  col+=alb*.012;
  gl_FragColor=vec4(col,1.);
}`.replace('vec3 lin(', 'float band0(float g){ return smoothstep(-.06,.04,g)*(1.-smoothstep(.04,.24,g)); }\nvec3 lin(');

const HALO_FRAG = /* glsl */ `
varying vec3 vP; uniform vec3 center, atmo; uniform float R, haze;
void main(){
  vec3 rd=normalize(vP-cameraPosition), oc=center-cameraPosition;
  vec3 c=cameraPosition+rd*max(dot(oc,rd),0.)-center; float b=length(c)/R;
  float sun=dot(normalize(c),normalize(-center));
  float a=exp(-max(b-1.,0.)*34.)*(1.-smoothstep(1.06,1.14,b));
  vec3 col=mix(atmo,vec3(1.,.5,.22),.55*smoothstep(.25,-.12,sun))*smoothstep(-.3,.35,sun);
  gl_FragColor=vec4(col*a*haze*1.15,1.);
}`;

const SUN_FRAG = /* glsl */ `
varying vec3 vN,vP,vO; uniform float time;
${NOISE}
void main(){
  vec3 p=normalize(vO); float t=time*.05;
  vec3 w=vec3(fbm(p*3.+t,3-LITE),fbm(p*3.+4.-t,3-LITE),fbm(p*3.+8.,3-LITE));
  float n=fbm(p*7.+w*2.+t,5-LITE*2), g=1.-abs(gnoise(p*26.+w*5.+vec3(0.,time*.18,0.)));
  float spots=smoothstep(.30,.46,fbm(p*2.6+vec3(3.,t*.3,1.),4-LITE*2));
  float mu=max(dot(normalize(vN),normalize(cameraPosition-vP)),0.);
  float b=(.62+n*1.1+g*g*.42)*(1.-spots*.7)*(.42+.62*sqrt(mu));
  vec3 col=mix(vec3(.75,.10,.01),vec3(1.9,.92,.28),clamp(b,0.,1.)); col+=vec3(1.,.8,.5)*pow(max(b-.85,0.),2.)*1.2;
  gl_FragColor=vec4(col*.78,1.);
}`;

const CORONA_FRAG = /* glsl */ `
varying vec2 vUv; uniform float time;
${NOISE}
void main(){
  vec2 q=(vUv-.5)*2.; float r=length(q)*5.; if(r>5.||r<.9) discard;
  vec2 a=q/length(q);
  float ray=.6+.9*fbm(vec3(a*2.6,time*.03),4-LITE*2)+.5*fbm(vec3(a*8.,time*.05+r*.15),3-LITE);
  float f=exp(-(r-1.)*2.3)*.95*ray+.06*exp(-(r-1.)*.8);
  f*=smoothstep(5.,3.,r)*smoothstep(.9,1.,r);
  gl_FragColor=vec4(mix(vec3(1.,.42,.12),vec3(1.,.78,.5),exp(-(r-1.)*2.))*max(f,0.)*.8,1.);
}`;

function makeStars() {
  const n = 7000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), size = new Float32Array(n);
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const tint = ['#9fbfff', '#cfdcff', '#ffffff', '#fff1d8', '#ffd9a8', '#ffbd8a'].map((c) => new THREE.Color(c));
  for (let i = 0; i < n; i++) {
    const z = rnd() * 2 - 1, a = rnd() * TAU, q = Math.sqrt(1 - z * z);
    pos.set([q * Math.cos(a) * 1500, z * 1500, q * Math.sin(a) * 1500], i * 3);
    const m = Math.pow(rnd(), 9), c = tint[Math.floor(rnd() * 6)], b = 0.22 + rnd() * 0.45 + m * 3;
    col.set([c.r * b, c.g * b, c.b * b], i * 3);
    size[i] = 1.1 + rnd() * 0.7 + m * 2.4;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('size', new THREE.BufferAttribute(size, 1));
  const m = new THREE.ShaderMaterial({
    uniforms: { dpr: { value: 1 } }, depthWrite: false, depthTest: false, // непрозрачная очередь: рисуются до планет
     blending: THREE.AdditiveBlending,
    vertexShader: 'attribute vec3 color; attribute float size; varying vec3 c; uniform float dpr; void main(){ c=color; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); gl_PointSize=size*dpr*1.5; }',
    fragmentShader: 'varying vec3 c; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(c*exp(-d*d*4.),1.); }',
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false; p.renderOrder = -9;
  return p;
}

// Астероиды меньше любой планеты, поэтому это светлые точки, а не камни размером с Луну
function makeBelt() {
  const n = 9000, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  for (let i = 0; i < n; i++) {
    const au = 2.15 + 1.15 * Math.pow(Math.random(), 0.9), a = Math.random() * TAU, r = squeeze(au);
    pos.set([Math.cos(a) * r, (Math.random() + Math.random() - 1) * 60, Math.sin(a) * r], i * 3);
    c.setHSL(0.07 + Math.random() * 0.03, 0.15 + Math.random() * 0.15, 0.5).multiplyScalar(0.25 + Math.pow(Math.random(), 6) * 1.2); col.set([c.r, c.g, c.b], i * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('tint', new THREE.BufferAttribute(col, 3));
  const p = new THREE.Points(g, dotMaterial('attribute vec3 tint;', 'tint', 'clamp(260./-mv.z,1.3,5.)'));
  p.frustumCulled = false;
  return p;
}
// Круглая точка заданного размера в пикселях
export function dotMaterial(head, color, size) {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { dpr: { value: 1 } },
    vertexShader: `${head} uniform float dpr; varying vec3 c; void main(){ vec4 mv=modelViewMatrix*vec4(position,1.); c=${color}; gl_Position=projectionMatrix*mv; gl_PointSize=${size}*dpr; }`,
    fragmentShader: 'varying vec3 c; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(c*exp(-d*d*3.)*(1.-smoothstep(.8,1.,d)),1.); }',
  });
}
// Далёкая планета в настоящем размере меньше пикселя: рисуем её светящейся точкой, как на небе
function makeDots(bodies) {
  const g = new THREE.BufferGeometry(), n = bodies.length, col = new Float32Array(n * 3);
  bodies.forEach((b, i) => new THREE.Color(b.color).toArray(col, i * 3));
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('tint', new THREE.BufferAttribute(col, 3)); g.setAttribute('glow', new THREE.BufferAttribute(new Float32Array(n), 1));
  const p = new THREE.Points(g, dotMaterial('attribute vec3 tint; attribute float glow;', 'tint*glow*1.6', '7.'));
  p.frustumCulled = false; p.bodies = bodies;
  return p;
}

function makeTail() {
  const n = 5000, seed = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) seed[i] = Math.random();
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('seed', new THREE.BufferAttribute(seed, 4));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { away: { value: new THREE.Vector3(1, 0, 0) }, lag: { value: new THREE.Vector3() }, len: { value: 0 }, time: { value: 0 }, dpr: { value: 1 } },
    vertexShader: `attribute vec4 seed; uniform vec3 away, lag; uniform float len, time, dpr; varying vec3 c;
      void main(){ float ion=step(.55,seed.w); float t=fract(seed.x+time*mix(.03,.07,ion)); float s=t*len;
        vec3 u=normalize(cross(away,vec3(.13,.97,.2))), v=cross(away,u); float a=seed.y*6.283, w=sqrt(seed.z)*mix(.08+t*len*.075,.04+t*len*.02,ion);
        vec3 p=away*s*mix(.72,1.,ion)+lag*(1.-ion)*t*t*len*.42+(u*cos(a)+v*sin(a))*w;
        vec4 mv=modelViewMatrix*vec4(p,1.); gl_Position=projectionMatrix*mv;
        float sz=dpr*(90.+t*620.)*4./-mv.z; gl_PointSize=clamp(sz,1.5*dpr,120.*dpr);
        float f=pow(1.-t,1.6)*smoothstep(0.,.02,t); c=mix(vec3(.95,.78,.52),vec3(.32,.62,1.),ion)*f*mix(.022,.034,ion)*clamp(120.*dpr/sz,.25,1.)*(1.+smoothstep(12.*dpr,3.*dpr,sz)*1.6); }`,
    fragmentShader: 'varying vec3 c; void main(){ float d=length(gl_PointCoord-.5)*2.; gl_FragColor=vec4(c*exp(-d*d*3.5),1.); }',
  });
  const p = new THREE.Points(g, m);
  p.frustumCulled = false;
  return p;
}

const glowTexture = () => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.18, 'rgba(255,255,255,.55)');
  g.addColorStop(0.5, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(c);
};

export function orbitLine(points, color) {
  const g = new THREE.BufferGeometry().setFromPoints(points);
  g.setAttribute('k', new THREE.BufferAttribute(Float32Array.from(points, (_, i) => i / (points.length - 1)), 1));
  const m = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { color: { value: new THREE.Color(color) }, cur: { value: 0 }, alpha: { value: 1 } },
    vertexShader: 'attribute float k; varying float vK; void main(){ vK=k; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
    fragmentShader: 'varying float vK; uniform float cur,alpha; uniform vec3 color; void main(){ float b=fract(cur-vK+1.); gl_FragColor=vec4(color*(.09+.75*pow(1.-b,3.))*alpha,1.); }',
  });
  const l = new THREE.Line(g, m);
  l.frustumCulled = false;
  return l;
}

const TAIL = 4; // во столько раз хвост и кома больше, чем задано в шейдере

export class World {
  constructor(scene) {
    this.scene = scene;
    this.bodies = BODIES.map((def) => ({ ...def, def, pos: new THREE.Vector3(), delta: new THREE.Vector3(), au: [0, 0, 0], spinA: null, orbA: null, long: null }));
    this.byId = Object.fromEntries(this.bodies.map((b) => [b.id, b]));
    this.time = 0;
  }

  async build(renderer, small, onStep) {
    const { scene } = this;
    let done = 0;
    const tex = (this.tex = {});
    this.small = small; this.renderer = renderer;
    this.pics = {}; this.jobs = [];
    this.fast = await flipWorks();
    // Начинаем с крошечных копий карт, они уже лежат в коде. Подробные догрузятся, пока человек летает
    const names = Object.keys(TINY);
    await Promise.all(names.map(async (n) => { tex[n] = await this.tiny(n); onStep(++done / names.length); }));
    this.sky = new THREE.Group();
    const dome = this.dome = new THREE.Mesh(new THREE.SphereGeometry(1600, 48, 32), new THREE.ShaderMaterial({
      side: THREE.BackSide, depthWrite: false, depthTest: false, uniforms: { map: { value: tex.sky } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'varying vec2 vUv; uniform sampler2D map; void main(){ gl_FragColor=vec4(pow(texture2D(map,vUv).rgb,vec3(3.6))*.95,1.); }',
    }));
    dome.frustumCulled = false; dome.renderOrder = -10;
    this.stars = makeStars();
    this.sky.add(dome, this.stars);
    scene.add(this.sky);

    const light = new THREE.PointLight('#fff2df', 3.4, 0, 0);
    const dim = new THREE.AmbientLight('#5a6a90', 0.22);
    light.layers.enable(1); dim.layers.enable(1); // светят и в проходе крупного плана
    scene.add(light, dim);
    this.belt = makeBelt();
    this.dots = makeDots(this.bodies.filter((b) => b.id !== 'sun'));
    scene.add(this.belt, this.dots);

    const sphere = small ? new THREE.SphereGeometry(1, 80, 48) : new THREE.SphereGeometry(1, 128, 80), glow = glowTexture();
    for (const b of this.bodies) {
      b.group = new THREE.Group();
      scene.add(b.group);
      if (b.pole) { const a = axis(b.pole); b.P = V(a.pole); b.N = V(a.node); }
      else if (b.parent && b.parent !== 'earth') { const p = this.byId[b.parent]; b.P = p.P; b.N = p.N; }
      else { b.P = new THREE.Vector3(0, 1, 0); b.N = new THREE.Vector3(1, 0, 0); }
      b.Q = new THREE.Vector3().crossVectors(b.P, b.N);
      b.base = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(b.N, b.P, new THREE.Vector3().crossVectors(b.N, b.P)));

      if (b.id === 'sun') this.buildSun(b, sphere);
      else this.buildPlanet(b, sphere, glow);

      if (b.el || b.comet) {
        b.line = orbitLine(orbitPoints(b.def, 9500, b.comet ? 1024 : 512).map((p) => V(toScene(p))), b.color);
        scene.add(b.line);
      } else if (b.orbit) {
        b.track?.turn(EPOCH);
        const pts = Array.from({ length: 257 }, (_, i) => (b.track ? b.track.point((i / 256) * TAU, new THREE.Vector3()) : this.moonOffset(b, (i / 256) * TAU, 0)));
        b.line = orbitLine(pts, b.color);
        this.byId[b.parent].group.add(b.line);
      }
    }
  }

  async tiny(name) {
    const img = new Image(); img.src = `data:image/webp;base64,${TINY[name]}`;
    await new Promise((ok, no) => { img.onload = ok; img.onerror = no; });
    const t = new THREE.Texture(img); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true;
    this.pics[name] ??= img; this.renderer.initTexture(t);
    return t;
  }

  // Подробная карта. Распаковывается в стороне и уходит в видеокарту полосками, по одной за кадр:
  // целиком она останавливала бы игру на полсекунды
  async fetchMap(name) {
    const file = `${name}.webp`, url = new URL(`../img/${this.small && BIG.has(file) ? `${name}-2k.webp` : file}`, import.meta.url).href;
    let t;
    if (this.fast) {
      const r = await fetch(url); if (!r.ok) throw new Error(`${r.status} ${name}`);
      const raw = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }, half = this.small && /relief|night/.test(name) ? { resizeWidth: 1024, resizeHeight: 512, resizeQuality: 'medium' } : {};
      const bm = await createImageBitmap(await r.blob(), { ...raw, ...half, imageOrientation: 'flipY' });
      const { width: w, height: h } = bm, rows = Math.max(32, Math.floor((this.small ? STRIP / 2 : STRIP) / w));
      if (USED.has(name)) this.pics[name] = await createImageBitmap(bm, { imageOrientation: 'flipY', resizeWidth: 1024, resizeHeight: 512, resizeQuality: 'medium' });
      const parts = await Promise.all(Array.from({ length: Math.ceil(h / rows) }, (_, i) => createImageBitmap(bm, 0, i * rows, w, Math.min(rows, h - i * rows), raw)));
      bm.close();
      t = new THREE.DataTexture(null, w, h); t.source.dataReady = false; // пока только место в видеопамяти
      t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
      t.wrapS = THREE.RepeatWrapping; t.anisotropy = this.small ? 2 : 8; t.needsUpdate = true;
      await new Promise((done) => this.jobs.push({ t, parts, rows, i: -1, done }));
    } else {
      t = await new THREE.TextureLoader().loadAsync(url); t.wrapS = THREE.RepeatWrapping; t.anisotropy = 8;
      this.pics[name] = t.image; this.renderer.initTexture(t);
    }
    this.tex[name] = t;
    return t;
  }
  // Одна полоска за кадр
  pump() {
    const j = this.jobs[0]; if (!j) return;
    if (j.i < 0) { this.renderer.initTexture(j.t); j.t.generateMipmaps = false; j.i = 0; return; }
    const s = new THREE.Texture(j.parts[j.i]); s.flipY = false;
    if (j.i === j.parts.length - 1) j.t.generateMipmaps = true;
    this.renderer.copyTextureToTexture(s, j.t, null, this.at2 = (this.at2 ?? new THREE.Vector2()).set(0, j.i * j.rows));
    j.parts[j.i].close();
    if (++j.i === j.parts.length) { this.jobs.shift(); j.done(); }
  }

  // Подробные карты: сначала Земля и небо, потом остальные; по три сразу, выбранная цель вне очереди
  loadRest() {
    this.queue = ['earth', 'sky', 'moon', 'mars', 'venus', 'mercury', 'jupiter', 'saturn', 'io', 'europa', 'ganymede', 'callisto', 'titan', 'uranus', 'neptune', 'pluto', 'halley'];
    const put = async (u, name, n = 0) => {
      try { const old = u.value, t = await this.fetchMap(name); u.value = t; old?.dispose(); }
      catch { if (n < 4) { await new Promise((r) => setTimeout(r, 1500 * (n + 1))); return put(u, name, n + 1); } }
    };
    const one = async (id) => {
      if (id === 'sky') return put(this.dome.material.uniforms.map, 'sky');
      const u = this.byId[id].mesh.material.uniforms;
      if (id === 'earth') return Promise.all([put(u.map, 'earth-day'), put(u.clouds, 'clouds'), put(u.relief, 'earth-relief'), put(u.night, 'earth-night')]);
      return Promise.all([put(u.map, id), RELIEF.has(id) ? put(u.relief, `${id}-relief`) : null]);
    };
    if (this.small) { this.asked = new Set(); this.recent = []; this.one = one; return (this.loaded = (async () => { for (const id of FIRST) await this.fetchOnce(id); })()); }
    const worker = async () => { while (this.queue.length) await one(this.queue.shift()); };
    return (this.loaded = Promise.all([worker(), worker(), worker()]));
  }
  // Телефон: карта планеты грузится один раз, а самая давняя из лишних уступает место крошечной копии
  async fetchOnce(id) {
    const at = this.recent.indexOf(id); if (at >= 0) this.recent.push(...this.recent.splice(at, 1));
    if (this.asked.has(id) || !this.queue.includes(id)) return;
    this.asked.add(id); await this.one(id);
    if (FIRST.includes(id)) return;
    this.recent.push(id); if (this.recent.length <= KEEP) return;
    const old = this.recent.shift(), u = this.byId[old].mesh.material.uniforms;
    for (const [slot, name] of [[u.map, old], [u.relief, `${old}-relief`]]) if (slot && TINY[name]) { const t = await this.tiny(name), was = slot.value; slot.value = t; was.dispose(); }
    this.asked.delete(old);
  }
  // Картинки планет для урока и плаката: в видеопамять они не попадают
  pictures() {
    if (!this.small) return this.loaded;
    return (this.drawn ??= Promise.all([...USED].map(async (name) => {
      try {
        const img = new Image(); img.src = new URL(`../img/${BIG.has(`${name}.webp`) ? `${name}-2k` : name}.webp`, import.meta.url).href; await img.decode(); this.pics[name] = img;
      } catch { /* останется маленькая копия */ }
    })));
  }
  want(id) {
    if (this.small) { if (this.asked) this.fetchOnce(id); return; }
    const i = this.queue?.indexOf(id) ?? -1; if (i > 0) this.queue.unshift(...this.queue.splice(i, 1));
  }

  buildSun(b, sphere) {
    b.mesh = new THREE.Mesh(sphere, new THREE.ShaderMaterial({
      uniforms: { time: { value: 0 } }, defines: { LITE: +!!this.small }, // на телефоне узор Солнца чуть проще
      vertexShader: 'varying vec3 vN,vP,vO; void main(){ vO=position; vN=normalize(mat3(modelMatrix)*normal); vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: SUN_FRAG,
    }));
    b.mesh.scale.setScalar(b.R);
    this.corona = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { time: { value: 0 } }, defines: { LITE: +!!this.small },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: CORONA_FRAG,
    }));
    this.corona.scale.setScalar(b.R * 10);
    b.group.add(b.mesh, this.corona);
  }

  buildPlanet(b, sphere, glow) {
    const u = {
      pole: { value: b.P }, center: { value: b.pos }, R: { value: b.ringR ?? b.R }, time: { value: 0 },
      gain: { value: { uranus: 0.6, europa: 0.68, io: 0.74, venus: 0.75, halley: 2.6, jupiter: 0.88, saturn: 0.72 }[b.id] ?? 1 },
      atmo: { value: new THREE.Color(b.atmo ? b.atmo[0] : '#000') }, haze: { value: b.atmo ? b.atmo[1] : 0 },
      bump: { value: { earth: 5, europa: 2.5, io: 2.5 }[b.id] ?? 4.2 },
    };
    const defines = {}, { tex } = this;
    u.map = { value: tex[b.id === 'earth' ? 'earth-day' : b.id] ?? plain(b.color) };
    if (RELIEF.has(b.id) || b.id === 'earth') { u.relief = { value: tex[`${b.id}-relief`] ?? plain('#808080') }; defines.RELIEF = 1; }
    if (b.id === 'earth') { u.night = { value: tex['earth-night'] }; u.clouds = { value: tex.clouds }; defines.EARTH = 1; }
    if (b.ring) defines.RINGS = 1;
    if (b.id === 'uranus') defines.URANUS = 1;
    b.mesh = new THREE.Mesh(sphere, new THREE.ShaderMaterial({ uniforms: u, defines, vertexShader: PLANET_VERT, fragmentShader: PLANET_FRAG }));
    b.mesh.scale.setScalar(b.R);
    if (b.id === 'halley') b.mesh.scale.multiply(new THREE.Vector3(1.5, 0.8, 0.85));
    b.group.add(b.mesh);

    if (b.atmo) {
      const halo = new THREE.Mesh(sphere, new THREE.ShaderMaterial({
        side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: { center: u.center, atmo: u.atmo, haze: u.haze, R: { value: b.R } },
        vertexShader: 'varying vec3 vP; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        fragmentShader: HALO_FRAG,
      }));
      halo.scale.setScalar(b.R * 1.16); b.halo = halo;
      b.group.add(halo);
    }
    if (b.ring) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(b.ring[0], b.ring[1], 256, 1), new THREE.ShaderMaterial({
        side: THREE.DoubleSide, transparent: true, depthWrite: false, defines: b.id === 'uranus' ? { URANUS: 1 } : {},
        uniforms: { center: u.center, R: u.R, pole: u.pole },
        vertexShader: 'varying vec3 vP; void main(){ vec4 w=modelMatrix*vec4(position,1.); vP=w.xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
        fragmentShader: `varying vec3 vP; uniform vec3 center,pole; uniform float R; ${RING}
          void main(){ vec3 p=vP-center, L=normalize(-vP), Vw=normalize(cameraPosition-vP); float r=length(p)/R, a=ringA(r);
            float t=dot(-p,L); float d=length(p+L*t)/R; float s=t>0.?smoothstep(.97,1.02,d):1.;
            float side=dot(L,pole)*dot(Vw,pole)>0.?1.:.42;
            #ifdef URANUS
            vec3 c=vec3(.42,.46,.5);
            #else
            vec3 c=mix(vec3(.50,.40,.29),vec3(.86,.74,.56),clamp(n11(r*46.)*.5+n11(r*150.)*.3+band(r,1.6,1.95,.1)*.45,0.,1.));
            #endif
            gl_FragColor=vec4(c*c*1.35*side*(.03+.97*s),a); }`,
      }));
      ring.scale.setScalar(b.ringR); b.ringMesh = ring;
      ring.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), b.P);
      b.group.add(ring);
    }
    if (b.comet) {
      b.coma = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: '#c4efe6', blending: THREE.AdditiveBlending, transparent: true, depthWrite: false }));
      b.tail = makeTail(); b.tail.scale.setScalar(TAIL);
      b.group.add(b.coma, b.tail);
    }
  }

  moonOffset(b, ang, lat) {
    const v = new THREE.Vector3().addScaledVector(b.N, Math.cos(ang)).addScaledVector(b.Q, Math.sin(ang)).multiplyScalar(Math.cos(lat));
    return v.addScaledVector(b.P, Math.sin(lat)).multiplyScalar(b.orbit.r);
  }

  // Угол плавно догоняет точное значение; на быстрой перемотке ограничен, чтобы не мельтешить
  follow(cur, exact, ratePerDay, daysPerSec, dt, max) {
    if (cur === null) return exact;
    const w = ratePerDay * daysPerSec;
    if (Math.abs(w) > max) return cur + Math.sign(w) * max * dt;
    const next = cur + w * dt;
    const err = ((((exact - next) % TAU) + TAU * 1.5) % TAU) - Math.PI;
    return next + err * Math.min(1, dt * 3);
  }

  // d — сутки от J2000, dps — сколько суток проходит за секунду, snap — скачок во времени
  update(d, dps, dt, snap) {
    this.time += dt;
    const q = new THREE.Quaternion(), Y = new THREE.Vector3(0, 1, 0);
    for (const b of this.bodies) {
      b.delta.copy(b.pos);
      if (snap) { b.spinA = null; b.orbA = null; }
      if (b.el || b.comet) {
        const h = helio(b.def, d);
        b.au = h.p; b.pos.fromArray(toScene(h.p));
        b.line.material.uniforms.cur.value = h.E / TAU;
      } else if (b.track) { // спутник из каталога: см. moons.js
        const p = this.byId[b.parent], v = (this.v ??= new THREE.Vector3());
        b.long = this.follow(snap ? null : b.long, b.track.long(d), b.track.rate, dps, dt, 2.2);
        b.line.material.uniforms.cur.value = b.track.at(b.long, d, v) / TAU;
        b.orbA = Math.atan2(v.dot(b.Q), v.dot(b.N));
        b.au = p.au; b.pos.copy(v).add(p.pos);
      } else if (b.parent) {
        const p = this.byId[b.parent], rate = TAU / b.orbit.period;
        b.orbA = this.follow(b.orbA, moonAngles(d).lon, rate, dps, dt, 2.2);
        const lat = 5.13 * RAD * Math.sin(b.orbA - (125.04 - 0.0529538 * d) * RAD);
        b.au = p.au;
        b.pos.copy(this.moonOffset(b, b.orbA, lat)).add(p.pos);
        b.line.material.uniforms.cur.value = b.orbA / TAU;
      }
      b.group.position.copy(b.pos);
      if (b.spin) {
        const rate = b.spin[1] * RAD;
        b.spinA = this.follow(b.spinA, b.spin[0] * RAD + rate * d, rate, dps, dt, 1.1);
      } else if (b.orbit) b.spinA = b.orbA + Math.PI; // повёрнут к планете одной стороной
      else b.spinA = d * 2.8 % TAU;
      if (b.comet && Math.abs(dps) > 1) b.spinA = this.time * 0.6;
      b.mesh.quaternion.copy(b.base).multiply(q.setFromAxisAngle(Y, b.spinA));
      if (b.mesh.material.uniforms.time) b.mesh.material.uniforms.time.value = this.time;
      b.delta.subVectors(b.pos, b.delta);
    }
    this.corona.material.uniforms.time.value = this.time;
    this.belt.rotation.y = -((d / 1680) * TAU) % TAU;

    const c = this.byId.halley, r = Math.hypot(...c.au), act = THREE.MathUtils.clamp((3.2 - r) / 2.2, 0, 1);
    const t = c.tail.material.uniforms;
    c.tail.visible = act > 0;
    t.len.value = 26 * act; t.time.value = this.time;
    t.away.value.copy(c.pos).normalize();
    const h1 = V(toScene(helio(c.def, d - 1).p));
    t.lag.value.subVectors(h1, c.pos).normalize();
    c.view = 9 + act * 131; // с хвостом комету лучше видно издалека
    c.coma.scale.setScalar(0.9 + act * 11);
    c.coma.material.opacity = 0.14 + act * 0.42;
  }

  // px: сколько пикселей занимает тело размером 1 на расстоянии 1
  faceCamera(cam, dpr, px) {
    const at = this.dots.geometry.attributes;
    this.dots.bodies.forEach((b, i) => {
      const r = (b.R / cam.position.distanceTo(b.pos)) * px;
      b.mesh.visible = r > 0.4; if (b.halo) b.halo.visible = b.mesh.visible; if (b.ringMesh) b.ringMesh.visible = b.mesh.visible; // меньше пикселя: хватит светящейся точки
      at.position.setXYZ(i, b.pos.x, b.pos.y, b.pos.z);
      at.glow.setX(i, (b.parent ? 0.35 : 1) * (1 - THREE.MathUtils.smoothstep(r, 0.8, 2.6)));
    });
    at.position.needsUpdate = at.glow.needsUpdate = true;
    this.belt.material.uniforms.dpr.value = this.dots.material.uniforms.dpr.value = dpr;
    this.sky.position.copy(cam.position);
    this.corona.quaternion.copy(cam.quaternion);
    this.stars.material.uniforms.dpr.value = dpr;
    this.byId.halley.tail.material.uniforms.dpr.value = dpr;
    for (const b of this.bodies) {
      if (!b.orbit) continue;
      const near = cam.position.distanceTo(this.byId[b.parent].pos), far = b.orbit.r * 7;
      b.line.visible = near < far;
      b.line.material.uniforms.alpha.value = 0.6 * THREE.MathUtils.clamp((far - near) / (far * 0.4), 0, 1);
    }
  }
}
