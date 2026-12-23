// Генератор поверхностей. Игра его не загружает: готовые картинки лежат в solar/img.
// RGB — цвет, A — высота рельефа.
import * as THREE from 'three';

export const NOISE = /* glsl */ `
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

const COMMON = /* glsl */ `
precision highp float;
varying vec2 vUv;
${NOISE}
float ridged(vec3 p, int oct){
  float a=.5, s=0.;
  for(int i=0;i<8;i++){ if(i>=oct) break; s+=a*(1.-abs(gnoise(p))*2.2); p=p*2.07+9.7; a*=.5; }
  return s;
}
// x — высота, y — свежесть (светлые выбросы)
vec2 craters(vec3 p, float scale, float density){
  p *= scale; vec3 id=floor(p); float h=0., fresh=0.;
  for(int x=-1;x<=1;x++) for(int y=-1;y<=1;y++) for(int z=-1;z<=1;z++){
    vec3 c=id+vec3(x,y,z); vec3 r=hash33(c+scale*3.);
    if(r.x>density) continue;
    float rad=.16+.34*r.y*r.y;
    float d=length(p-c-.2-.6*hash33(c+71.))/rad;
    if(d<2.){
      h += (d<1. ? max(d*d-1.,-.62) : 0.) * rad + .32*rad*exp(-(d-1.)*(d-1.)*22.);
      fresh += step(.8,r.z)*(1.-smoothstep(.6,2.,d));
    }
  }
  return vec2(h,fresh);
}
vec3 dirLL(float lon, float lat){ lon=radians(lon); lat=radians(lat); return vec3(cos(lat)*cos(lon), sin(lat), -cos(lat)*sin(lon)); }
float spot(vec3 d, float lon, float lat, float r){ return length(d-dirLL(lon,lat))/r; }
`;

const KINDS = {
  mercury: `
    vec2 a=craters(d,3.,.6), b=craters(d,8.,.6), c=craters(d,20.,.65), e=craters(d,46.,.6);
    float n=fbm(d*3.,6);
    h=.5+a.x*.55+b.x*.42+c.x*.3+e.x*.18+n*.18;
    col=mix(vec3(.42,.37,.33),vec3(.66,.6,.54),clamp(n*1.3+.5,0.,1.));
    col*=.8+h*.4; col+=(a.y*.09+b.y*.13+c.y*.08);`,
  moon: `
    vec3 e0=d+vec3(fbm(d*3.,5),fbm(d*3.+5.,5),fbm(d*3.+11.,5))*.34; float F=0.;
    #define MARE(lo,la,r) { float q=spot(e0,lo,la,r); F+=exp(-q*q*.9); }
    MARE(-20.,33.,.27) MARE(18.,27.,.17) MARE(31.,8.,.2) MARE(-50.,14.,.34) MARE(-35.,-4.,.2) MARE(59.,17.,.11) MARE(-17.,-20.,.17) MARE(52.,-6.,.17) MARE(-39.,-24.,.1) MARE(-30.,56.,.12) MARE(5.,57.,.12)
    float m=smoothstep(.34,.62,F+fbm(d*7.,5)*.4);
    vec2 a=craters(d,4.,.5), b=craters(d,10.,.6), c=craters(d,24.,.65), e=craters(d,52.,.6);
    float rough=1.-m*.75;
    h=.52+(a.x*.4+b.x*.4)*rough+c.x*.28*rough+e.x*.18-m*.06+fbm(d*9.,5)*.07;
    col=mix(vec3(.64,.63,.61),vec3(.33,.33,.35),m)*(.86+fbm(d*6.,6)*.5);
    col+=(b.y*.08+c.y*.08)*rough;
    float ty=spot(d,-11.,-43.,1.); vec3 td=normalize(d-dirLL(-11.,-43.));
    float ray=pow(clamp(fbm(td*5.,3)*1.6+.35,0.,1.),2.);
    col+=ray*.34*exp(-ty*2.6)*smoothstep(.02,.05,ty)+.22*(1.-smoothstep(.02,.07,ty));`,
  venus: `
    vec3 q=d*vec3(1.6,4.2,1.6); float v=abs(d.y);
    vec3 w=vec3(fbm(q+3.,4),fbm(q+9.,4),fbm(q+21.,4));
    float n=fbm(q+w*2.4+vec3(v*2.),6), n2=fbm(d*vec3(3.,14.,3.)+w*3.,5);
    col=mix(vec3(.78,.58,.33),vec3(.97,.88,.68),clamp(.55+n*1.5+n2*.5,0.,1.));
    col=mix(col,vec3(.95,.86,.7),smoothstep(.75,1.,v)*.5); h=.5+n*.1;`,
  mars: `
    float n=fbm(d*2.2+4.,7), f=fbm(d*9.,6), dark=smoothstep(-.06,.2,fbm(d*1.7+vec3(5.,1.,9.),6)-abs(d.y+.25)*.12);
    vec2 a=craters(d,5.,.45), b=craters(d,14.,.5), c=craters(d,34.,.55);
    float south=smoothstep(.25,-.2,d.y);
    h=.5+n*.42+f*.1+(a.x*.36+b.x*.3+c.x*.2)*(.3+.7*south);
    col=mix(vec3(.80,.47,.28),vec3(.70,.35,.19),clamp(f*1.6+.5,0.,1.));
    col=mix(col,vec3(.36,.21,.16),dark*.72); col=mix(col,vec3(.9,.63,.42),smoothstep(.1,.4,n)*.5);
    // Долина Маринера
    vec3 e=vec3(0.); float lon=degrees(atan(-d.z,d.x)), lat=degrees(asin(d.y));
    float cy=lat+9.+sin(lon*.09)*2.5+fbm(d*14.,4)*7.;
    float vm=(1.-smoothstep(.6,2.6,abs(cy)))*smoothstep(-94.,-84.,lon)*(1.-smoothstep(-48.,-34.,lon));
    h-=vm*.4; col=mix(col,vec3(.33,.15,.09),vm*.65);
    // Олимп и вулканы Фарсиды
    float o=spot(d,-134.,18.6,.12); h+=.36*exp(-o*o*1.6)-.14*(1.-smoothstep(.12,.2,o)); col=mix(col,vec3(.86,.58,.4),.5*(1.-smoothstep(.5,1.1,o)));
    float t=min(min(spot(d,-104.,11.,.06),spot(d,-113.,1.,.06)),spot(d,-120.,-9.,.06)); h+=.22*exp(-t*t*1.5)-.1*(1.-smoothstep(.15,.25,t));
    float cap=max(smoothstep(.955,.975,d.y+f*.05), smoothstep(.972,.985,-d.y+f*.04));
    col=mix(col,vec3(.96,.95,.94),cap); h+=cap*.04;`,
  jupiter: `
    float g0=length(vec2(d.y+.37, 0.)); vec3 s=d; float gl=degrees(atan(-d.z,d.x));
    vec2 g=vec2((gl+60.)/15.,(degrees(asin(d.y))+22.)/7.2); float gr=length(g);
    float tw=1.6*exp(-gr*gr*.55); g=mat2(cos(tw),-sin(tw),sin(tw),cos(tw))*g;
    float lat=degrees(asin(d.y));
    vec3 q=d*vec3(3.,15.,3.);
    vec3 w=vec3(fbm(q,5),fbm(q+7.,5),fbm(q+15.,5));
    float turb=fbm(d*vec3(7.,30.,7.)+w*3.4,6);
    float edge=fbm(d*vec3(9.,9.,9.)+w*2.,5);
    float L=lat+w.x*4.+turb*3.+edge*2.; L+= 5.*exp(-gr*gr*.35)*sign(lat+22.);
    float belts=0.;
    belts+=smoothstep(6.,8.,L)*(1.-smoothstep(16.,19.,L));
    belts+=.85*smoothstep(-20.,-18.,L)*(1.-smoothstep(-9.,-6.5,L));
    belts+=.5*smoothstep(25.,27.,L)*(1.-smoothstep(30.,33.,L));
    belts+=.55*smoothstep(-37.,-34.,L)*(1.-smoothstep(-31.,-28.,L));
    belts+=.4*smoothstep(38.,40.,L)*(1.-smoothstep(43.,46.,L));
    vec3 zone=mix(vec3(.93,.87,.76),vec3(.84,.74,.6),clamp(turb*1.8+.45,0.,1.));
    vec3 belt=mix(vec3(.66,.41,.26),vec3(.48,.28,.19),clamp(turb*2.2+.5,0.,1.));
    col=mix(zone,belt,clamp(belts*(.85+turb*.9),0.,1.));
    col=mix(col,vec3(.62,.56,.52)*(1.+turb*.5),smoothstep(44.,66.,abs(L))*.75);
    col+=vec3(.12)*smoothstep(.16,.32,edge)*belts;
    float oval=0.; for(int i=0;i<8;i++){ float fi=float(i); vec2 o=vec2(mod(gl-fi*45.-fi*fi*5.+540.,360.)-180.,lat+33.5)/vec2(3.6,2.1); oval+=1.-smoothstep(.6,1.1,length(o)); }
    col=mix(col,vec3(.95,.92,.86),clamp(oval,0.,1.)*.8);
    float ring=fbm(vec3(g*2.2,gr*3.),4);
    col=mix(col,vec3(.94,.88,.8),(1.-smoothstep(1.,1.55,gr+ring*.4))*.75);
    col=mix(col,mix(vec3(.72,.29,.16),vec3(.84,.46,.3),clamp(ring*1.5+gr*.6,0.,1.)),1.-smoothstep(.82,1.08,gr+ring*.2));
    h=.5;`,
  saturn: `
    float lat=degrees(asin(d.y)); vec3 w=vec3(fbm(d*vec3(2.,16.,2.),4)); float t=fbm(d*vec3(4.,34.,4.)+w*2.,5);
    float L=lat+t*2.4; float b=gnoise(vec3(L*.16,1.5,2.))*.9+gnoise(vec3(L*.42,7.5,1.))*.45;
    col=mix(vec3(.76,.61,.4),vec3(.96,.87,.67),clamp(.58+b*1.1+t*.35,0.,1.));
    col=mix(col,vec3(.68,.66,.55),smoothstep(56.,82.,abs(lat))*.6); h=.5;`,
  uranus: `
    float lat=d.y; float t=fbm(d*vec3(2.,12.,2.),5);
    col=mix(vec3(.56,.80,.84),vec3(.76,.93,.94),smoothstep(-.3,1.,lat+t*.25)); col+=t*.035; h=.5;`,
  neptune: `
    float lat=degrees(asin(d.y)), lon=degrees(atan(-d.z,d.x)); vec3 q=d*vec3(2.5,13.,2.5); float w=fbm(q,5), t=fbm(q*vec3(1.6,2.4,1.6)+w*3.,6);
    col=mix(vec3(.12,.24,.62),vec3(.32,.53,.92),clamp(.5+w*.9+t*.6,0.,1.));
    float sp=length(vec2((lon-20.)/17.,(lat+21.)/7.5)); col=mix(vec3(.07,.13,.4),col,smoothstep(.65,1.2,sp+t*.4));
    float wisps=smoothstep(.17,.42,fbm(d*vec3(5.,46.,5.)+w*3.,6))*smoothstep(62.,20.,abs(lat));
    float rim=(1.-smoothstep(.0,.35,abs(sp-1.25)))*step(lat,-24.); wisps+=rim*smoothstep(-.05,.3,t)*.9;
    col=mix(col,vec3(.93,.96,1.),clamp(wisps,0.,1.)*.75); h=.5;`,
  io: `
    float n=fbm(d*2.4,6), f=fbm(d*8.,5); vec2 a=craters(d,6.,.5), b=craters(d,14.,.4);
    col=mix(vec3(.93,.82,.36),vec3(.95,.92,.74),clamp(n*2.+.4,0.,1.)); col=mix(col,vec3(.74,.45,.17),smoothstep(.05,.3,f+n*.3)*.7);
    col=mix(col,vec3(.62,.44,.3),smoothstep(.7,.98,abs(d.y))*.65);
    float v=smoothstep(-.02,-.14,a.x)+smoothstep(-.02,-.12,b.x); col=mix(col,vec3(.13,.08,.05),clamp(v,0.,1.)*.9);
    float p=spot(d,105.,-19.,.3); col=mix(col,vec3(.78,.2,.08),exp(-(p-1.)*(p-1.)*26.)*.75); h=.5+a.x*.2+f*.12;`,
  europa: `
    float n=fbm(d*2.,5); vec3 w=vec3(fbm(d*2.,4),fbm(d*2.+5.,4),fbm(d*2.+11.,4));
    float c1=1.-smoothstep(0.,.018,abs(gnoise(d*2.6+w*1.2))), c2=1.-smoothstep(0.,.022,abs(gnoise(d*4.6+w*1.6+8.))), c3=1.-smoothstep(0.,.03,abs(gnoise(d*9.+w*2.+3.)));
    float ln=max(max(c1,c2*.8),c3*.45); col=mix(vec3(.93,.91,.86),vec3(.76,.66,.55),smoothstep(-.05,.3,n)*.75);
    col=mix(col,vec3(.52,.3,.2),ln*.75); h=.5-ln*.1+fbm(d*18.,4)*.08;`,
  ganymede: `
    float n=smoothstep(-.05,.05,fbm(d*2.1+2.,6)); vec2 a=craters(d,7.,.5), b=craters(d,18.,.5), c=craters(d,40.,.5);
    float gv=sin(dot(d,normalize(vec3(1.,.6,-.4)))*90.+fbm(d*5.,3)*16.)*.5+.5;
    col=mix(vec3(.36,.31,.26),vec3(.66,.6,.52)+gv*.05,n)+(a.y*.22+b.y*.24+c.y*.12); col=mix(col,vec3(.85),smoothstep(.8,.98,abs(d.y))*.5);
    h=.5+(a.x+b.x)*.3+c.x*.2+gv*n*.05;`,
  callisto: `
    vec2 a=craters(d,5.,.6), b=craters(d,12.,.7), c=craters(d,28.,.7), e=craters(d,60.,.7); float n=fbm(d*4.,6);
    col=vec3(.31,.26,.21)*(1.+n*.8)+vec3(.95,.9,.82)*(a.y*.16+b.y*.3+c.y*.3+e.y*.18);
    float v=spot(d,56.,14.,.42); col+=.32*exp(-v*v*7.)+.06*exp(-v*1.6)*(sin(v*34.)*.5+.5); h=.5+a.x*.3+b.x*.36+c.x*.28+e.x*.2;`,
  titan: `
    float n=fbm(d*vec3(1.5,5.,1.5),5); col=mix(vec3(.80,.50,.16),vec3(.93,.66,.28),clamp(.5+n+d.y*.25,0.,1.)); h=.5;`,
  pluto: `
    float n=fbm(d*2.3+8.,6), f=fbm(d*8.,5); vec2 a=craters(d,8.,.5), b=craters(d,22.,.5);
    col=mix(vec3(.62,.47,.35),vec3(.86,.77,.66),clamp(n*2.+.5,0.,1.)); float lat=degrees(asin(d.y)), lon=degrees(atan(-d.z,d.x));
    col=mix(col,vec3(.27,.14,.1),smoothstep(-.12,.12,n+.1)*(1.-smoothstep(9.,17.,abs(lat+6.+f*20.)))*.85);
    vec2 u=vec2((lon+3.)/30.,(lat-14.)/30.)+vec2(f,n)*.12; u.y+=.12; float ht=u.x*u.x+pow(u.y*1.15-.62*sqrt(abs(u.x)+.001),2.);
    float hr=1.-smoothstep(.62,.72,ht); col=mix(col,vec3(.97,.93,.86),hr); h=.5+((a.x+b.x)*.34+f*.14)*(1.-hr)-hr*.05;`,
  halley: `
    float n=fbm(d*3.,6); vec2 a=craters(d,4.,.6); h=.5+n*.5+a.x*.4; col=vec3(.2,.18,.16)*(1.+n);`,
  clouds: `
    vec3 p=d*2.; vec3 w=vec3(fbm(p*1.3+1.,5),fbm(p*1.3+6.,5),fbm(p*1.3+13.,5));
    float n=fbm(p*vec3(1.2,1.9,1.2)+w*2.3,8), lat=abs(d.y);
    float band=.10*cos(lat*9.4)-.02; float c=smoothstep(.0,.36,n+band);
    c*=.72+.5*fbm(d*16.+w*4.,6); c=max(c,.55*smoothstep(.16,.5,fbm(d*vec3(9.,14.,9.)+w*5.,6)));
    col=vec3(clamp(c,0.,1.)); h=1.;`,
  sky: `
    vec3 gp=normalize(vec3(-.09,.50,.86)); vec3 gc=normalize(vec3(-.06,-.10,.99)); gc=normalize(gc-gp*dot(gc,gp));
    float b=dot(d,gp), c=dot(d,gc)*.5+.5; vec3 w=vec3(fbm(d*3.,5),fbm(d*3.+4.,5),fbm(d*3.+9.,5));
    float width=.10+.13*c*c; float y=b+w.x*.10; float g=exp(-y*y/(width*width));
    float cl=clamp(.5+fbm(d*5.+w*1.8,7)*1.7,0.,1.6);
    float dust=smoothstep(-.02,.26,fbm(d*4.5+w*2.4+3.,7)+.13-abs(y)*2.2);
    float glow=g*cl*(.25+1.1*c*c*c)*(1.-dust*.85);
    col=glow*mix(vec3(.34,.42,.62),vec3(.92,.74,.55),c*c*exp(-y*y*90.));
    float neb=smoothstep(.2,.5,fbm(d*7.+30.,6))*g; col+=neb*vec3(.38,.10,.16)*.6*(1.-dust*.6);
    col=pow(col*.34+vec3(.0012,.0016,.003),vec3(1./3.6)); h=1.;`,
};

export function createBaker(renderer) {
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const scene = new THREE.Scene();
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  scene.add(quad);
  return (kind, width) => {
    const rt = new THREE.WebGLRenderTarget(width, width / 2, {
      depthBuffer: false, generateMipmaps: true,
      minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter,
      wrapS: THREE.RepeatWrapping, anisotropy: 8,
    });
    quad.material = new THREE.ShaderMaterial({
      depthTest: false, depthWrite: false, blending: THREE.NoBlending, toneMapped: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
      fragmentShader: `${COMMON}
        void main(){
          float phi=vUv.x*6.28318530718, th=(1.-vUv.y)*3.14159265359;
          vec3 d=vec3(-cos(phi)*sin(th), cos(th), sin(phi)*sin(th));
          vec3 col=vec3(0.); float h=.5;
          ${KINDS[kind]}
          gl_FragColor=vec4(clamp(col,0.,1.),clamp(h,0.,1.));
        }`,
    });
    const prev = renderer.getRenderTarget();
    renderer.setRenderTarget(rt);
    renderer.render(scene, cam);
    renderer.setRenderTarget(prev);
    quad.material.dispose();
    return rt.texture;
  };
}
