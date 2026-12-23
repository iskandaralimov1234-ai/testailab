// Поверхность и форма спутников. Карта рисуется один раз, когда спутник впервые показался вблизи.
import * as THREE from 'three';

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

// Вершины: у маленьких спутников форма вытянутая и неровная. +X смотрит на планету, +Y — ось вращения.
export const ROCK_VERT = /* glsl */ `
varying vec2 vUv; varying vec3 vN, vP; uniform vec3 axes, seed; uniform float lump, ridge;
${NOISE}
vec3 surf(vec3 n){
  float r=1./length(n/axes);
  r*=1.+lump*(fbm(n*1.15+seed,2)*1.5+fbm(n*2.9+seed+7.,2)*.45);
  return n*r*(1.+ridge*exp(-n.y*n.y*60.));
}
void main(){
  vec3 n=normalize(position), t=normalize(abs(n.y)<.9?cross(vec3(0.,1.,0.),n):cross(vec3(1.,0.,0.),n)), b=cross(n,t), p=surf(n);
  const float h=.02;
  vec3 g=cross(surf(normalize(n+t*h))-surf(normalize(n-t*h)), surf(normalize(n+b*h))-surf(normalize(n-b*h)));
  vUv=uv; vN=normalize(mat3(modelMatrix)*g); vP=(modelMatrix*vec4(p,1.)).xyz; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.);
}`;

const MAP_FRAG = /* glsl */ `
precision highp float; varying vec2 vUv; uniform vec3 c0, c1, seed; uniform float pits, rough; uniform int kind;
${NOISE}
// x — высота, y — свежесть (светлые выбросы)
vec2 craters(vec3 p, float scale, float density){
  p *= scale; vec3 id=floor(p); float h=0., fresh=0.;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) for(int z=-1;z<=1;z++){
    vec3 c=id+vec3(x,y,z); vec3 r=hash33(c+scale*3.);
    if(r.x>density) continue;
    float rad=.16+.34*r.y*r.y, d=length(p-c-.2-.6*hash33(c+71.))/rad;
    if(d<2.){ h += (d<1. ? max(d*d-1.,-.62) : 0.)*rad + .32*rad*exp(-(d-1.)*(d-1.)*22.); fresh += step(.8,r.z)*(1.-smoothstep(.6,2.,d)); }
  }
  return vec2(h,fresh);
}
vec3 dirLL(float lon, float lat){ lon=radians(lon); lat=radians(lat); return vec3(cos(lat)*cos(lon), sin(lat), -cos(lat)*sin(lon)); }
float spot(vec3 d, float lon, float lat, float r){ return length(d-dirLL(lon,lat))/r; }
float bowl(float q){ return (q<1.?(q*q-1.)*.8:0.)+.35*exp(-(q-1.)*(q-1.)*30.); }
void main(){
  float phi=vUv.x*6.28318530718, th=(1.-vUv.y)*3.14159265359;
  vec3 d=vec3(-cos(phi)*sin(th), cos(th), sin(phi)*sin(th)), q=d+seed;
  float lon=degrees(atan(-d.z,d.x)), lat=degrees(asin(clamp(d.y,-1.,1.)));
  float n=fbm(q*2.3,6), f=fbm(q*7.,5);
  vec2 a=craters(q,3.2,pits), b=craters(q,7.,pits), c=craters(q,14.,pits);
  float cr=a.x*.5+b.x*.42+c.x*.32, h=.5+(n*.3+f*.12)*rough+cr;
  vec3 col=mix(c0,c1,clamp(n*1.4+f*.5+.5,0.,1.)); float fresh=a.y*.1+b.y*.13+c.y*.09;
  if(kind==1){ // Япет: тёмная передняя сторона, светлая задняя, хребет по экватору
    float dark=smoothstep(.08,-.08,length(vec3(d.x,d.y*1.35,d.z-1.))-1.18+f*.35+n*.2);
    col=mix(vec3(.86,.83,.77),vec3(.17,.12,.09),dark)*(.9+f*.4); fresh*=1.-dark;
    h+=.5*exp(-lat*lat*.5)*dark;
  } else if(kind==2){ // Мимас: кратер Гершель с горкой в центре
    float k=spot(d,-112.,1.,.35); float s=smoothstep(.9,1.3,k); h=mix(.5+f*.08,h,s)+bowl(k)*.62+.3*exp(-k*k*60.);
  } else if(kind==3){ // Энцелад: гладкий юг с голубыми трещинами, старый кратерный север
    float s=smoothstep(10.,-35.,lat+n*40.); h=mix(h,.5+f*.16,s); fresh*=1.-s;
    float l=0.; for(int i=0;i<4;i++) l=max(l,1.-smoothstep(0.,.012,abs(d.x*.8+d.z*.6+(float(i)-1.5)*.13+f*.05)));
    l*=smoothstep(-62.,-72.,lat); float web=(1.-smoothstep(0.,.02,abs(gnoise(q*4.+n))))*s;
    col=mix(col,vec3(.42,.66,.78),clamp(l*.95+web*.3,0.,1.)); h-=l*.22+web*.1;
  } else if(kind==4){ // Тефия: кратер Одиссей и каньон Итака
    float k=spot(d,-129.,33.,.42); h=mix(.5+f*.1,h,smoothstep(.7,1.2,k))+bowl(k)*.42;
    float g=abs(dot(d,normalize(dirLL(-129.,33.)))+f*.05)-.02; float v=(1.-smoothstep(.0,.05,g))*step(.0,d.x+.35); h-=v*.3; col*=1.-v*.12;
  } else if(kind==5){ // Диона и Рея: светлые ледяные обрывы на задней стороне
    float t=smoothstep(.15,.8,-d.z)*smoothstep(-.12,.16,fbm(q*1.7+3.,3)), w=0.; vec3 o=q*vec3(1.6,3.4,1.6)+vec3(fbm(q*2.6,4),fbm(q*2.6+5.,4),fbm(q*2.6+9.,4))*.9;
    w=max(1.-smoothstep(0.,.05,abs(gnoise(o*1.3))),(1.-smoothstep(0.,.05,abs(gnoise(o*2.3+3.))))*.6);
    col=mix(col*(1.-smoothstep(.1,.8,-d.z)*.22),vec3(.95),w*w*t*rough*.6); h-=w*t*.06;
  } else if(kind==6){ // Тритон: розоватая южная шапка, «дынная корка», тёмные следы гейзеров
    float cap=smoothstep(8.,-6.,lat+f*36.); float mel=1.-abs(gnoise(q*11.+n*2.))*2.6;
    col=mix(vec3(.66,.60,.53)*(.88+mel*.16),vec3(.93,.80,.74)+f*.08,cap); h=.5+mel*.1*(1.-cap)+f*.1;
    float st=smoothstep(.2,.42,fbm(vec3(q.x*16.,q.y*16.,q.z*5.),4))*cap; col=mix(col,vec3(.42,.34,.31),st*.6); fresh=0.;
  } else if(kind==7){ // Харон: красная северная шапка и пояс каньонов
    col=mix(col,vec3(.47,.28,.20),smoothstep(48.,72.,lat+f*24.)*.85);
    float v=(1.-smoothstep(1.,7.,abs(lat-6.+n*34.)))*smoothstep(-.3,.2,f+n+.15); h-=v*.4; col*=1.-v*.2; h=mix(.5+f*.1,h,smoothstep(-14.,4.,lat+n*20.));
  } else if(kind==8){ // Миранда: лоскутная поверхность из гребней и обрывов
    float w=0.; vec3 dq=d+vec3(fbm(q*3.,4),fbm(q*3.+7.,4),fbm(q*3.+13.,4))*.16;
    for(int i=0;i<3;i++){
      float fi=float(i); vec3 m=dirLL(-150.+fi*118.,-28.-fi*21.), r=abs(dq-m); float k=mix(length(r),max(max(r.x,r.y),r.z)*1.2,.55), in1=1.-smoothstep(.36,.42,k), s=sin(k*74.+fbm(q*9.,3)*5.);
      w=max(w,in1); h=mix(h,.44+.1*s+f*.25,in1); col=mix(col,mix(c0*.86,c1,smoothstep(-.7,.9,s+f*2.)),in1*.7);
    }
    fresh*=1.-w; float cl=1.-smoothstep(0.,.03,abs(d.x*.5+d.y*.86+.42+n*.1)); h-=cl*.35;
  } else if(kind==9){ // Ариэль и Титания: разломы и долины
    float g=min(abs(gnoise(q*2.1+n)),abs(gnoise(q*3.4+4.+n))*1.4); float v=1.-smoothstep(.0,.045,g); h-=v*.42; col=mix(col,col*1.12,v);
  } else if(kind==10){ // Умбриэль: яркое кольцо на дне кратера Вунда
    float k=spot(d,86.,-8.,.11); col=mix(col,vec3(.82),(1.-smoothstep(.25,.4,abs(k-.72)))*.9); h+=bowl(k)*.3;
  } else if(kind==11){ // Фобос: кратер Стикни и борозды
    float k=spot(d,-49.,1.,.42); h+=bowl(k)*.55; float g=1.-smoothstep(.0,.35,abs(sin((d.y*.9+d.z*.35+n*.08)*46.))); h-=g*.12*smoothstep(1.,1.3,k); col*=1.-g*.08;
  } else if(kind==12){ // Гиперион: губка
    vec2 s=craters(q,5.,.98), u=craters(q,10.,.98), v=craters(q,17.,.95); cr=s.x+u.x*.95+v.x*.7; h=.55+cr*.95+n*.2; col=mix(vec3(.22,.14,.09),vec3(.80,.68,.54),smoothstep(-.42,-.02,cr)); fresh=0.;
  }
  col*=.82+clamp(h,0.,1.)*.36; col+=fresh*(.4+c1);
  gl_FragColor=vec4(clamp(col,0.,1.),clamp(h,0.,1.));
}`;

const ICE = { c0: [0.7, 0.69, 0.66], c1: [0.93, 0.92, 0.89] };
const GREY = { c0: [0.44, 0.43, 0.42], c1: [0.66, 0.65, 0.63] };
// Известные по снимкам: цвет, приметы, форма (оси к планете, полярная, вдоль орбиты)
const LOOK = {
  phobos: { c0: [0.34, 0.29, 0.25], c1: [0.5, 0.44, 0.38], kind: 11, axes: [1.17, 0.82, 1.03], lump: 0.16 },
  deimos: { c0: [0.46, 0.4, 0.33], c1: [0.62, 0.55, 0.46], axes: [1.26, 0.82, 0.97], lump: 0.2, pits: 0.3 },
  amalthea: { c0: [0.46, 0.22, 0.15], c1: [0.66, 0.38, 0.26], axes: [1.5, 0.77, 0.87], lump: 0.2 },
  thebe: { c0: [0.42, 0.24, 0.18], c1: [0.56, 0.36, 0.28] }, metis: { c0: [0.42, 0.26, 0.2], c1: [0.56, 0.38, 0.3] }, adrastea: { c0: [0.42, 0.26, 0.2], c1: [0.56, 0.38, 0.3] },
  mimas: { ...ICE, kind: 2, axes: [1.05, 0.96, 0.99], lump: 0 }, enceladus: { c0: [0.72, 0.75, 0.77], c1: [0.88, 0.9, 0.91], kind: 3 }, tethys: { ...ICE, kind: 4 },
  dione: { c0: [0.62, 0.61, 0.59], c1: [0.86, 0.85, 0.82], kind: 5 }, rhea: { c0: [0.6, 0.58, 0.55], c1: [0.84, 0.82, 0.78], kind: 5, rough: 0.6 },
  hyperion: { kind: 12, axes: [1.33, 0.76, 0.98], lump: 0.14 }, iapetus: { ...ICE, kind: 1 }, phoebe: { c0: [0.3, 0.28, 0.26], c1: [0.5, 0.47, 0.44], axes: [1.03, 0.96, 1.02], lump: 0.14 },
  janus: { ...ICE, axes: [1.14, 0.85, 1.04] }, epimetheus: { ...ICE, axes: [1.11, 0.91, 0.98] }, prometheus: { ...ICE, axes: [1.58, 0.7, 0.93] }, pandora: { ...ICE, axes: [1.28, 0.77, 0.98] },
  atlas: { ...ICE, axes: [1.15, 0.72, 1], ridge: 0.42, lump: 0.05, pits: 0.12 }, pan: { ...ICE, axes: [1.1, 0.82, 1], ridge: 0.34, lump: 0.07, pits: 0.15 }, daphnis: { ...ICE, axes: [1.2, 0.8, 1], ridge: 0.2, pits: 0.15 },
  methone: { ...ICE, axes: [1.28, 0.86, 0.9], lump: 0, pits: 0, rough: 0.1 },
  miranda: { c0: [0.54, 0.54, 0.54], c1: [0.8, 0.8, 0.8], kind: 8 }, ariel: { c0: [0.62, 0.62, 0.61], c1: [0.86, 0.85, 0.83], kind: 9 }, umbriel: { c0: [0.31, 0.31, 0.32], c1: [0.43, 0.43, 0.44], kind: 10 },
  titania: { c0: [0.5, 0.47, 0.44], c1: [0.72, 0.68, 0.64], kind: 9 }, oberon: { c0: [0.44, 0.39, 0.36], c1: [0.64, 0.57, 0.52] },
  triton: { ...ICE, kind: 6, pits: 0.04 }, proteus: { c0: [0.28, 0.27, 0.26], c1: [0.42, 0.41, 0.39], axes: [1.04, 0.97, 1], lump: 0.1 }, nereid: { c0: [0.42, 0.42, 0.43], c1: [0.58, 0.58, 0.58], lump: 0.1 },
  charon: { c0: [0.5, 0.49, 0.48], c1: [0.7, 0.68, 0.66], kind: 7 },
};
const FAR = { jupiter: [[0.27, 0.24, 0.21], [0.42, 0.37, 0.32]], saturn: [[0.28, 0.25, 0.23], [0.44, 0.4, 0.36]], uranus: [[0.32, 0.26, 0.23], [0.46, 0.38, 0.33]], neptune: [[0.32, 0.3, 0.3], [0.46, 0.44, 0.43]] };

export function look(b, seed) {
  const own = LOOK[b.id] ?? {}, base = b.regular ? (b.parent === 'saturn' || b.parent === 'pluto' ? ICE : { c0: [0.3, 0.29, 0.29], c1: [0.45, 0.44, 0.43] }) : { c0: FAR[b.parent]?.[0] ?? GREY.c0, c1: FAR[b.parent]?.[1] ?? GREY.c1 };
  const small = b.km < 200; // крупнее собственная тяжесть уже делает шар
  return { kind: 0, pits: 0.55, rough: 1, ridge: 0, lump: small ? 0.24 : 0, axes: small ? [1.12 + seed * 0.28, 0.84, 0.98] : [1, 1, 1], ...base, ...own };
}

// Печёт карту: RGB — цвет, A — высота
export function createBaker(renderer, width) {
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), scene = new THREE.Scene();
  const mat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    uniforms: { c0: { value: new THREE.Vector3() }, c1: { value: new THREE.Vector3() }, seed: { value: new THREE.Vector3() }, pits: { value: 0.5 }, rough: { value: 1 }, kind: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }', fragmentShader: MAP_FRAG,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat); quad.frustumCulled = false; scene.add(quad);
  return (o, seed) => {
    const rt = new THREE.WebGLRenderTarget(width, width / 2, { depthBuffer: false, type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, wrapS: THREE.RepeatWrapping, anisotropy: 8 });
    const u = mat.uniforms;
    u.c0.value.fromArray(o.c0); u.c1.value.fromArray(o.c1); u.seed.value.copy(seed); u.pits.value = o.pits; u.rough.value = o.rough; u.kind.value = o.kind;
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt); renderer.render(scene, cam); renderer.setRenderTarget(prev);
    return rt;
  };
}
