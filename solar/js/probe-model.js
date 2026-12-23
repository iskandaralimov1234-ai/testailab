// Зонды, парашют, плазма и летящие мимо частицы. Модели упрощённые, но похожи на настоящие аппараты.
import * as THREE from 'three';

const V2 = (r, y) => new THREE.Vector2(r, y);
// Цвет раскалённого тела при температуре T, К
export function glow(T, out) {
  const k = THREE.MathUtils.clamp((T - 750) / 2900, 0, 1);
  return out.setRGB(k ** 0.7 * 3.2, Math.max(0, k - 0.16) ** 1.5 * 2.6, Math.max(0, k - 0.45) ** 2 * 3);
}

export function createProbe(id, d) {
  const mat = (color, rough = 0.6, metal = 0.1, more) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...more });
  const white = mat('#e6e1d6', 0.55), dark = mat('#24262c', 0.7), gold = mat('#c79a45', 0.38, 0.35), steel = mat('#a9adb3', 0.4, 0.35), orange = mat('#e8862e', 0.6), brown = mat('#6d4a35', 0.95), blue = mat('#1c2b52', 0.35, 0.3);
  const root = new THREE.Group(), pod = new THREE.Group(), lander = new THREE.Group();
  root.add(pod, lander);
  const put = (to, geo, m, x = 0, y = 0, z = 0) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); to.add(o); return o; };
  const cyl = (a, b, h, n = 24) => new THREE.CylinderGeometry(a, b, h, n);
  const bar = (to, a, b, r, m) => { const p = new THREE.Vector3(...a), q = new THREE.Vector3(...b), o = put(to, cyl(r, r, p.distanceTo(q), 8), m); o.position.copy(p).lerp(q, 0.5); o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), q.sub(p).normalize()); return o; };

  // Капсула для входа: нос смотрит вниз
  const kind = id === 'venus' || id === 'pluto' ? 'ball' : id === 'mars' || id === 'earth' ? 'blunt' : 'cone', R = 0.95;
  const shieldM = brown.clone(), prof = kind === 'ball' ? Array.from({ length: 20 }, (_, i) => V2(Math.sin((i / 19) * 1.75) * R, -Math.cos((i / 19) * 1.75) * R))
    : kind === 'blunt' ? [[0, -0.46], [0.12, -0.45], [0.26, -0.4], [0.9, -0.06], [0.95, 0], [0.92, 0.05]].map((p) => V2(...p)) : [[0, -0.82], [0.1, -0.8], [0.2, -0.73], [0.9, -0.04], [0.95, 0.02], [0.9, 0.08]].map((p) => V2(...p));
  const shield = put(pod, new THREE.LatheGeometry(prof, 48), shieldM); shieldM.side = THREE.DoubleSide;
  const cap = put(pod, new THREE.LatheGeometry((kind === 'ball' ? Array.from({ length: 16 }, (_, i) => [Math.cos(0.18 + (i / 15) * 1.39) * 0.94, Math.sin(0.18 + (i / 15) * 1.39) * 0.94]) : kind === 'blunt' ? [[0.92, 0.05], [0.5, 0.52], [0.34, 0.6], [0, 0.6]] : [[0.9, 0.08], [0.72, 0.42], [0.4, 0.62], [0, 0.68]]).map((p) => V2(...p)), 40), id === 'earth' ? mat('#b9a27c', 0.9, 0, { side: THREE.DoubleSide }) : mat('#d8cfbd', 0.8, 0, { side: THREE.DoubleSide }));
  pod.position.y = kind === 'cone' ? 0.85 : kind === 'ball' ? 0.95 : 0.47;

  // Спускаемый аппарат: стоит на нуле
  let engine = null;
  if (id === 'venus') { // как «Венера-13»: кольцо-амортизатор, шар и тормозной диск
    put(lander, new THREE.TorusGeometry(0.62, 0.13, 14, 48), steel, 0, 0.13).rotation.x = Math.PI / 2;
    for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283; bar(lander, [Math.cos(a) * 0.62, 0.2, Math.sin(a) * 0.62], [Math.cos(a + 0.2) * 0.4, 0.62, Math.sin(a + 0.2) * 0.4], 0.018, dark); }
    put(lander, new THREE.SphereGeometry(0.47, 36, 24), white, 0, 0.88); put(lander, cyl(0.49, 0.49, 0.05, 40), gold, 0, 0.88);
    put(lander, cyl(0.98, 0.98, 0.05, 48), steel, 0, 1.42); put(lander, cyl(0.3, 0.36, 0.62, 28), white, 0, 1.74); put(lander, new THREE.TorusGeometry(0.34, 0.035, 8, 40), orange, 0, 2.05).rotation.x = Math.PI / 2;
    for (const a of [0.7, 3.8]) { const c = put(lander, cyl(0.09, 0.09, 0.2, 16), dark, Math.cos(a) * 0.46, 0.98, Math.sin(a) * 0.46); c.rotation.set(0, -a, Math.PI / 2); }
  } else if (id === 'mars' || id === 'mercury' || id === 'pluto') {
    const body = id === 'mars' ? white : gold;
    put(lander, cyl(0.72, 0.72, 0.26, 6), body, 0, 0.72); put(lander, cyl(0.6, 0.5, 0.16, 6), dark, 0, 0.52); put(lander, cyl(0.66, 0.7, 0.03, 6), id === 'mars' ? blue : white, 0, 0.87);
    for (let i = 0; i < 3; i++) {
      const a = (i / 3) * 6.283 + 0.5, c = Math.cos(a), s = Math.sin(a);
      bar(lander, [c * 0.55, 0.72, s * 0.55], [c * 1.1, 0.05, s * 1.1], 0.032, steel); bar(lander, [Math.cos(a + 0.4) * 0.6, 0.6, Math.sin(a + 0.4) * 0.6], [c * 1.02, 0.14, s * 1.02], 0.02, steel); bar(lander, [Math.cos(a - 0.4) * 0.6, 0.6, Math.sin(a - 0.4) * 0.6], [c * 1.02, 0.14, s * 1.02], 0.02, steel);
      put(lander, cyl(0.17, 0.2, 0.04, 20), dark, c * 1.12, 0.03, s * 1.12); put(lander, new THREE.SphereGeometry(0.17, 20, 14), id === 'mars' ? orange : steel, Math.cos(a + 1.05) * 0.5, 0.56, Math.sin(a + 1.05) * 0.5);
    }
    bar(lander, [0.3, 0.88, 0.1], [0.3, 1.5, 0.1], 0.025, steel); put(lander, new THREE.BoxGeometry(0.2, 0.12, 0.12), dark, 0.3, 1.52, 0.1);
    const dish = put(lander, new THREE.SphereGeometry(0.26, 24, 10, 0, 6.283, 0, 0.9), mat('#efeae0', 0.5, 0, { side: THREE.DoubleSide }), -0.3, 1.0, -0.15); dish.rotation.set(0.5, 0, 2.6);
    engine = new THREE.Mesh(new THREE.ConeGeometry(0.2, 1.5, 24, 1, true).translate(0, -0.75, 0), new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { k: { value: 0 }, c: { value: new THREE.Color(id === 'mars' ? '#ffb070' : '#a8c4ff') } }, vertexShader: 'varying float y; void main(){ y = uv.y; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }', fragmentShader: 'varying float y; uniform float k; uniform vec3 c; void main(){ gl_FragColor = vec4(c * k * y * y * 2.2, 1.); }' }));
    engine.position.y = 0.46; lander.add(engine);
  } else if (id !== 'earth') { // как спускаемый модуль «Галилео»: шар с кольцом и лопатками
    put(lander, new THREE.SphereGeometry(0.42, 36, 24), white, 0, 0.6); put(lander, cyl(0.52, 0.52, 0.09, 40), gold, 0, 0.6);
    for (let i = 0; i < 16; i++) { const a = (i / 16) * 6.283, f = put(lander, new THREE.BoxGeometry(0.13, 0.17, 0.012), steel, Math.cos(a) * 0.56, 0.6, Math.sin(a) * 0.56); f.rotation.set(0.35, -a, 0, 'YXZ'); }
    put(lander, cyl(0.24, 0.3, 0.1, 28), dark, 0, 1.02); put(lander, cyl(0.02, 0.02, 0.3, 8), steel, 0, 1.18);
    for (const a of [0.4, 2.5, 4.6]) { const c = put(lander, cyl(0.06, 0.06, 0.16, 14), dark, Math.cos(a) * 0.4, 0.42, Math.sin(a) * 0.4); c.rotation.set(0, -a, Math.PI / 2 + 0.4); }
  }
  // Плутон: вместо щита надутый шар шириной 70 м в настоящем масштабе, зонд висит внутри у нижнего края
  if (d.balloon) {
    const B = d.balloon, up = B - 1.6; shield.visible = cap.visible = false; pod.position.y = 0;
    const film = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, side: THREE.BackSide, uniforms: { hot: { value: 0 }, light: { value: 1 }, sun: { value: new THREE.Vector3(0, 1, 0) } },
      vertexShader: 'varying vec3 n, v, p; varying vec2 u; void main(){ u = uv; p = position; n = mat3(modelMatrix) * normal; vec4 w = modelMatrix * vec4(position, 1.); v = cameraPosition - w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
      fragmentShader: `uniform float hot, light; uniform vec3 sun; varying vec3 n, v, p; varying vec2 u;
        void main(){ vec3 N = normalize(n), V = normalize(v); if (dot(N, V) < 0.) N = -N; float e = 1. - dot(N, V), s = abs(fract(u.x * 24.) - .5) * 2.;
          float seam = smoothstep(.94, .99, s) * smoothstep(.0, .1, sin(u.y * 3.14159)), wrap = max(0., dot(N, sun)), spec = pow(max(0., dot(reflect(-V, N), sun)), 60.);
          vec3 c = vec3(.86, .74, .52) * (.12 + wrap * .95) * light + vec3(1., .95, .85) * spec * 1.6 * light; c *= 1. - seam * .45;
          float nose = smoothstep(-.1, -1., normalize(p).y); c += vec3(1., .2, .05) * hot * nose * (.55 + e * .8);
          gl_FragColor = vec4(c, clamp(.16 + .6 * pow(e, 2.2) + seam * .3 + spec + hot * nose * .25, 0., .95)); }` });
    const front = film.clone(); front.uniforms = film.uniforms; front.side = THREE.FrontSide; // сначала дальняя стенка, потом ближняя
    const ball = put(pod, new THREE.SphereGeometry(B, 72, 48), film, 0, up), rope = [];
    for (let i = 0; i < 24; i++) { const a = (i / 24) * 6.283; rope.push(0, 0.9, 0, Math.cos(a) * B * 0.995, up, Math.sin(a) * B * 0.995); }
    const rg = new THREE.BufferGeometry(); rg.setAttribute('position', new THREE.Float32BufferAttribute(rope, 3)); pod.add(new THREE.LineSegments(rg, new THREE.LineBasicMaterial({ color: '#cdbf9f', transparent: true, opacity: 0.4 })));
    put(pod, ball.geometry, front, 0, up); root.userData.balloon = { film: film.uniforms, up, ball };
  }

  // У Земли капсула садится целиком, у Меркурия щита нет
  if (id === 'mercury') pod.visible = false;

  // Парашют: полосатый купол и стропы
  const chute = new THREE.Group(), n = 24, A = 14, pos = [], cols = [], lines = [], stripes = { mars: ['#f0ead8', '#d86f3a'], earth: ['#f0ead8', '#e0893c'], venus: ['#f2efe4', '#cf4a38'] }[id] ?? ['#efe9dc', '#5f86c4'];
  const c1 = new THREE.Color(stripes[0]), c2 = new THREE.Color(stripes[1]), P = (i, j) => { const f = (i / A) * 1.42, a = (j / n) * 6.283, r = Math.sin(f) * 3.1 * (1 - 0.035 * Math.abs(Math.sin(j * Math.PI)) * i / A); return [Math.cos(a) * r, 8.2 + Math.cos(f) * 2.3 - (i === A ? 0.12 : 0), Math.sin(a) * r]; };
  for (let i = 1; i < A; i++) { if (id === 'mars' && i === 10) continue; for (let j = 0; j < n; j++) { const c = (id === 'mars' ? i > 10 : (j >> 1) % 2) ? c2 : c1; for (const q of [[i, j], [i + 1, j], [i, j + 1], [i + 1, j], [i + 1, j + 1], [i, j + 1]]) { pos.push(...P(...q)); cols.push(c.r, c.g, c.b); } } }
  for (let j = 0; j < n; j++) lines.push(...P(A, j), 0, 1.5, 0);
  const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); cg.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); cg.computeVertexNormals();
  const cloth = new THREE.Mesh(cg, mat('#ffffff', 0.9, 0, { vertexColors: true, side: THREE.DoubleSide, emissive: '#ffffff', emissiveIntensity: 0.05 }));
  const lg = new THREE.BufferGeometry(); lg.setAttribute('position', new THREE.Float32BufferAttribute(lines, 3));
  chute.add(cloth, new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ color: '#d8d2c4', transparent: true, opacity: 0.55 }))); chute.visible = false; root.add(chute);

  // Плазма: ударная волна у носа и след за капсулой
  const nose = kind === 'cone' ? -0.98 : kind === 'ball' ? -1.08 : -0.66, wake = [[0, nose], [0.35, nose + 0.12], [0.8, nose + 0.45], [1.12, 0.02], [1.2, 0.7], [1.02, 2.2], [0.72, 5], [0.45, 9], [0.1, 14]].map((p) => V2(...p));
  const pu = { k: { value: 0 }, t: { value: 0 }, c: { value: new THREE.Color(d.look.plasma) }, tNoise: { value: null } };
  const plasma = new THREE.Mesh(new THREE.LatheGeometry(new THREE.SplineCurve(wake).getPoints(60), 48), new THREE.ShaderMaterial({
    uniforms: pu, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'varying vec2 u; varying vec3 n, v; varying float y; void main(){ u = uv; y = position.y; vec4 p = modelViewMatrix * vec4(position, 1.); n = normalMatrix * normal; v = -p.xyz; gl_Position = projectionMatrix * p; }',
    fragmentShader: `uniform sampler2D tNoise; uniform float k, t; uniform vec3 c; varying vec2 u; varying vec3 n, v; varying float y;
      void main(){ float e = abs(dot(normalize(n), normalize(v))), z = texture2D(tNoise, vec2(u.x * 2., y * .06 - t * 1.7)).r * .6 + texture2D(tNoise, vec2(u.x * 5., y * .16 - t * 3.1)).a * .55;
        float head = exp(-max(0., y + .7) * 1.35), tail = exp(-max(0., y) * .26) * smoothstep(.35, .85, z) * .55 * smoothstep(0., .45, e);
        vec3 q = mix(c, vec3(1., .96, .9), head * .75) * (head * (.35 + (1. - e) * 1.1) * 1.25 + tail);
        gl_FragColor = vec4(q * k, 1.); }`,
  }));
  if (d.balloon) { plasma.scale.setScalar(d.balloon / 0.95); plasma.position.y = d.balloon - 1.6; }
  plasma.visible = false; pod.add(plasma);
  return { root, pod, lander, shield, cap, shieldM, chute, plasma, pu, engine, hasPod: id !== 'mercury', keep: id === 'earth', balloon: root.userData.balloon };
}

// Частицы, которые проносятся мимо: штрихи (искры, капли, пыль) или клубы облаков
export class Flow {
  constructor(n, box, tex, puff) {
    const g = new THREE.InstancedBufferGeometry().copy(new THREE.PlaneGeometry(1, 1)), a = new Float32Array(n * 4);
    for (let i = 0; i < a.length; i++) a[i] = Math.random();
    g.setAttribute('seed', new THREE.InstancedBufferAttribute(a, 4)); g.instanceCount = n;
    this.u = { box: { value: box }, off: { value: new THREE.Vector3() }, dir: { value: new THREE.Vector3(0, 1, 0) }, len: { value: 1 }, wid: { value: 0.02 }, c: { value: new THREE.Color('#fff') }, a: { value: 0 }, tNoise: { value: tex } };
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, side: THREE.DoubleSide, ...(puff ? {} : { blending: THREE.NormalBlending }),
      vertexShader: `attribute vec4 seed; uniform float box, len, wid; uniform vec3 off, dir; varying vec2 u; varying float f; varying vec2 s;
        void main(){ vec3 c = (fract(seed.xyz + off / box) - .5) * box; u = uv - .5; s = seed.zw; vec3 w; vec3 to = cameraPosition - c; float d = length(to);
        ${puff ? 'vec4 m = viewMatrix * vec4(c, 1.); m.xy += position.xy * len * (.6 + seed.w); f = smoothstep(2., 9., d) * smoothstep(box * .5, box * .3, length(c)); gl_Position = projectionMatrix * m;'
          : 'vec3 side = normalize(cross(dir, to)); w = c + dir * position.y * len * (.5 + seed.w) + side * position.x * wid; f = smoothstep(.6, 2., d) * smoothstep(box * .5, box * .25, length(c)) * (.4 + .6 * seed.w); gl_Position = projectionMatrix * viewMatrix * vec4(w, 1.);'} }`,
      fragmentShader: puff ? 'uniform vec3 c; uniform float a; uniform sampler2D tNoise; varying vec2 u, s; varying float f; void main(){ float n = texture2D(tNoise, u * .22 + s).r; float k = smoothstep(.5, .05, length(u)) * smoothstep(.32, .72, n); gl_FragColor = vec4(c * mix(.74, 1.22, s.x) * (.8 + n * .35), k * a * f); }'
        : 'uniform vec3 c; uniform float a; varying vec2 u; varying float f; void main(){ gl_FragColor = vec4(c, a * f * (1. - abs(u.x) * 2.) * smoothstep(.5, .2, abs(u.y))); }',
    }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = puff ? 3 : 4;
  }
  move(v, dt) { this.u.off.value.addScaledVector(v, dt); const o = this.u.off.value, b = this.u.box.value; for (const k of ['x', 'y', 'z']) o[k] = ((o[k] % b) + b) % b; if (v.lengthSq() > 1e-4) this.u.dir.value.copy(v).normalize(); this.mesh.visible = this.u.a.value > 0.004; }
}
