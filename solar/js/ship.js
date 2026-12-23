// Корабль: модель, выхлоп, световые штрихи на большой скорости.
import * as THREE from 'three';

export function createShip() {
  const g = new THREE.Group();
  const hull = new THREE.MeshStandardMaterial({ color: '#d9d4ca', metalness: 0.25, roughness: 0.42 });
  const dark = new THREE.MeshStandardMaterial({ color: '#2b2f38', metalness: 0.4, roughness: 0.5 });
  const trim = new THREE.MeshStandardMaterial({ color: '#e8862e', metalness: 0.1, roughness: 0.5, emissive: '#e8862e', emissiveIntensity: 0.12 });
  const glass = new THREE.MeshStandardMaterial({ color: '#0d1a2b', metalness: 0.7, roughness: 0.12, emissive: '#2b6ea8', emissiveIntensity: 0.35 });

  const trimFlat = trim.clone(); trimFlat.side = THREE.DoubleSide;

  // Корпус: профиль вращения, нос смотрит в −Z
  const prof = [[0, -1.5], [0.05, -1.42], [0.12, -1.15], [0.2, -0.7], [0.25, -0.1], [0.24, 0.45], [0.19, 0.8], [0.13, 0.86], [0, 0.86]];
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 28), hull);
  body.rotation.x = Math.PI / 2; body.scale.set(1, 1, 0.72);
  g.add(body);
  const plate = new THREE.Mesh(new THREE.SphereGeometry(0.2, 24, 12), dark);
  plate.scale.set(1.02, 0.74, 0.5); plate.position.z = 0.8;
  g.add(plate);
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.15, 24, 16), glass);
  canopy.scale.set(0.72, 0.62, 2); canopy.position.set(0, 0.12, -0.55);
  g.add(canopy);

  const slab = (pts, depth, mat) => {
    const s = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
    const geo = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.012, bevelThickness: 0.012, bevelSegments: 1 });
    geo.translate(0, 0, -depth / 2);
    return new THREE.Mesh(geo, mat);
  };
  for (const s of [1, -1]) {
    const wing = slab([[0.16, 0.35], [0.95, -0.42], [1.02, -0.72], [0.9, -0.72], [0.16, -0.55]], 0.035, hull);
    wing.rotation.x = -Math.PI / 2; wing.scale.x = s; wing.material = wing.material.clone(); wing.material.side = THREE.DoubleSide;
    wing.position.y = -0.03; wing.rotation.y = s * -0.09;
    g.add(wing);
    const strip = slab([[0.62, -0.13], [0.72, -0.23], [0.72, -0.72], [0.62, -0.7]], 0.045, trim);
    strip.rotation.copy(wing.rotation); strip.position.copy(wing.position); strip.scale.x = s;
    strip.material = trimFlat;
    g.add(strip);
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.105, 0.75, 20), dark);
    pod.rotation.x = Math.PI / 2; pod.position.set(s * 0.3, -0.04, 0.52);
    const lip = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.018, 8, 24), trim);
    lip.position.set(s * 0.3, -0.04, 0.89);
    g.add(pod, lip);
    const fin = slab([[0, 0], [0.42, 0], [0.5, 0.42], [0.3, 0.42]], 0.025, hull);
    fin.rotation.set(0, -Math.PI / 2, s * -0.35, 'ZYX'); fin.position.set(s * 0.15, 0.1, 0.38);
    g.add(fin);
  }

  const flameMat = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    uniforms: { power: { value: 0 }, time: { value: 0 } },
    vertexShader: 'varying float k; uniform float power; void main(){ k=position.z; vec3 p=position; p.z*=.25+power*1.5; gl_Position=projectionMatrix*modelViewMatrix*vec4(p,1.); }',
    fragmentShader: 'varying float k; uniform float power,time; void main(){ float q=clamp(1.-k,0.,1.), f=q*q*(.85+.15*sin(time*60.+k*30.)); gl_FragColor=vec4(mix(vec3(1.,.42,.12),vec3(.75,.88,1.3),q*q*q)*f*(.35+power*1.5),1.); }',
  });
  const cone = new THREE.ConeGeometry(0.088, 1, 20, 8, true);
  cone.translate(0, 0.5, 0); cone.rotateX(Math.PI / 2);
  for (const s of [1, -1]) {
    const f = new THREE.Mesh(cone, flameMat);
    f.position.set(s * 0.3, -0.04, 0.89);
    g.add(f);
  }

  // Детали за викторины, по порядку: антенна, огни, концевые крылья, двигатели, золотая обшивка
  const parts = [[], [], [], []];
  const extra = (n, m) => { m.visible = false; parts[n].push(m); g.add(m); };
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.014, 0.34, 10), hull); mast.position.set(0, 0.3, 0.1);
  const cup = new THREE.Mesh(new THREE.SphereGeometry(0.13, 24, 10, 0, Math.PI * 2, 0, 1), trimFlat); cup.rotation.x = Math.PI * 0.72; cup.position.set(0, 0.52, 0.08);
  extra(0, mast); extra(0, cup);
  for (const s of [1, -1]) {
    const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.03, 14, 10), new THREE.MeshBasicMaterial({ color: new THREE.Color(s > 0 ? '#38ff8a' : '#ff4a3d').multiplyScalar(1.2) }));
    lamp.position.set(s * 1.0, 0.09, 0.5); extra(1, lamp);
    const tip = slab([[0, 0], [0.36, 0], [0.46, 0.34], [0.26, 0.34]], 0.022, trimFlat);
    tip.rotation.set(0, -Math.PI / 2, s * -0.18, 'ZYX'); tip.position.set(s * 0.96, 0.07, 0.38); extra(2, tip);
    const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.07, 0.56, 18), dark); pod.rotation.x = Math.PI / 2; pod.position.set(s * 0.56, -0.02, 0.5); extra(3, pod);
    const f = new THREE.Mesh(cone, flameMat); f.scale.set(0.65, 0.65, 0.8); f.position.set(s * 0.56, -0.02, 0.78); extra(3, f);
  }
  const skins = []; g.traverse((o) => { if (o.material?.color?.getHexString() === 'd9d4ca') skins.push(o.material); });
  g.scale.setScalar(0.085);

  // Штрихи звёзд
  const n = 260, pos = new Float32Array(n * 6), seeds = [];
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, r = 0.7 + Math.random() * 5;
    seeds.push([Math.cos(a) * r, Math.sin(a) * r, -Math.random() * 24]);
  }
  const sg = new THREE.BufferGeometry();
  sg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const streaks = new THREE.LineSegments(sg, new THREE.LineBasicMaterial({ color: '#cfe0ff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
  streaks.frustumCulled = false;

  return {
    group: g, streaks,
    paint(c) { for (const m of [trim, trimFlat]) { m.color.set(c); m.emissive.set(c); } },
    equip(n) {
      parts.forEach((p, i) => p.forEach((m) => { m.visible = i < n; }));
      for (const m of skins) { m.color.set(n > 4 ? '#e2ad4c' : '#d9d4ca'); m.metalness = n > 4 ? 0.6 : 0.25; }
    },
    update(time, dt, power, warp) {
      const u = flameMat.uniforms;
      u.time.value = time; u.power.value += (power - u.power.value) * Math.min(1, dt * 6);
      const m = streaks.material;
      m.opacity += (warp * 0.5 - m.opacity) * Math.min(1, dt * 3);
      streaks.visible = m.opacity > 0.01;
      if (!streaks.visible) return;
      seeds.forEach((s, i) => {
        s[2] += dt * (6 + 60 * warp);
        if (s[2] > 1) s[2] -= 25;
        pos.set([s[0], s[1], s[2], s[0], s[1], s[2] - 0.15 - warp * 2.6], i * 6);
      });
      sg.attributes.position.needsUpdate = true;
    },
  };
}
