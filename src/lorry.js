// The lorry model, built from code. Everything is in "road" coordinates (y = 0 is the tyre
// contact patch, -z is forwards) and hung under a group whose origin is the centre of mass.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RIDE, WHEELS, WHEEL_R } from './physics.js';
import { plankTexture, crateTexture, plateTexture, chevronTexture, paintTexture, signTexture } from './textures.js';
import { damp } from './noise.js';

// Lorry pixels carry alpha 0 so the motion blur pass can leave them sharp
// `dust` is how much road dirt cakes the lower half; it fades out by roof height.
export function sharp(mat, dust = 0.42) {
  mat.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMud;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvMud = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec3 vMud;
      float mh(vec3 p){ p = fract(p*.3183099+.1); p *= 17.; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
      float mn(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
        return mix(mix(mix(mh(i),mh(i+vec3(1,0,0)),f.x),mix(mh(i+vec3(0,1,0)),mh(i+vec3(1,1,0)),f.x),f.y),mix(mix(mh(i+vec3(0,0,1)),mh(i+vec3(1,0,1)),f.x),mix(mh(i+vec3(0,1,1)),mh(i+vec3(1,1,1)),f.x),f.y),f.z); }`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
      { float m = mn(vMud*3.1)*.55 + mn(vMud*9.)*.3 + mn(vMud*31.)*.15, h = smoothstep(2.9, .35, vMud.y);
        float d = clamp(smoothstep(.72 - h*.72, 1.05 - h*.5, m + .12), 0., 1.) * ${dust.toFixed(2)};
        diffuseColor.rgb = mix(diffuseColor.rgb*(1. - .25*d), vec3(.190,.138,.096)*(.65+.5*m), d); roughnessFactor = mix(roughnessFactor, .97, d); }`)
      .replace('#include <dithering_fragment>', '#include <dithering_fragment>\ngl_FragColor.a = 0.0;');
  };
  mat.customProgramCacheKey = () => 'lorry' + dust.toFixed(2);
  return mat;
}
const std = (o, dust) => sharp(new THREE.MeshStandardMaterial(o), dust);

export function createLorry() {
  const planks = plankTexture();
  const M = {
    teal: sharp(new THREE.MeshPhysicalMaterial({ map: paintTexture('#155a63', 0.9), roughness: 0.6, clearcoat: 0.25, clearcoatRoughness: 0.45 })),
    cream: std({ map: paintTexture('#d3c6a6', 0.95), roughness: 0.65 }),
    rim: std({ map: paintTexture('#a89c84', 1), roughness: 0.75, side: THREE.DoubleSide }),
    red: std({ map: paintTexture('#6d2118', 0.9), roughness: 0.75 }),
    dark: std({ map: paintTexture('#211f1d', 0.5), roughness: 0.8, metalness: 0.15 }),
    steel: std({ map: paintTexture('#5d5955', 0.75), roughness: 0.62, metalness: 0.55 }),
    chrome: std({ color: '#cfd2d4', roughness: 0.16, metalness: 1 }),
    rubber: std({ map: paintTexture('#1b1917', 0.55), roughness: 0.97 }, 0.2),
    glass: std({ color: '#0b1216', roughness: 0.08, metalness: 0.5 }, 0.14),
    wood: std({ map: planks, color: '#e6e0d6', roughness: 0.92 }),
    crate: std({ map: crateTexture(planks), color: '#ffffff', roughness: 0.92 }, 0.12),
    plate: std({ map: plateTexture(true), color: '#d8c9a4', roughness: 0.7 }, 0.12),
    plateF: std({ map: plateTexture(false), roughness: 0.5 }),
    chevron: std({ map: chevronTexture(), color: '#b9b0a4', roughness: 0.7 }),
    sign: std({ map: signTexture(), color: '#a89c8c', roughness: 0.75 }, 0.25),
    strap: std({ color: '#a85a1c', roughness: 0.9 }),
    tail: std({ color: '#3b0503', emissive: '#ff1c08', emissiveIntensity: 3.2, roughness: 0.4 }),
    amber: std({ color: '#5a2a04', emissive: '#ff8a1a', emissiveIntensity: 3, roughness: 0.4 }),
    head: std({ color: '#fff4dc', emissive: '#ffe2ac', emissiveIntensity: 2.6, roughness: 0.3 }),
  };
  const bins = {};
  const add = (mat, geo, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0) => {
    const g = geo.index ? geo.toNonIndexed() : geo;
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1)));
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    (bins[mat] ||= []).push(g);
  };
  const box = (w, h, d, r = 0.03) => new RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2.01, h / 2.01, d / 2.01));
  const cyl = (r, l, n = 18, r2 = r) => new THREE.CylinderGeometry(r2, r, l, n);
  const both = (f) => { f(1); f(-1); };
  const HP = Math.PI / 2;

  // Chassis
  both((s) => { add('dark', box(0.14, 0.26, 7.5), s * 0.42, 0.88, 0.05); });
  for (let z = -2; z < 3.8; z += 0.95) add('dark', box(0.9, 0.14, 0.12), 0, 0.88, z);
  for (const z of [-2.85, 1.6, 2.86]) { add('dark', cyl(0.085, 2.0), 0, WHEEL_R, z, 0, 0, HP); if (z > 0) add('steel', new THREE.SphereGeometry(0.27, 16, 12), 0, WHEEL_R, z); }
  add('dark', cyl(0.06, 4.6), 0, 0.72, -0.4, HP - 0.05);
  both((s) => {                                         // fuel tank, toolbox, battery box
    add('chrome', cyl(0.31, 1.25, 26), s * 0.93, 0.8, -0.7, HP);
    for (const z of [-1.1, -0.3]) add('dark', new THREE.TorusGeometry(0.325, 0.025, 6, 26), s * 0.93, 0.8, z);
    add('dark', box(0.42, 0.42, 0.62), s * 0.9, 0.82, 0.42);
  });

  // Cab: a side profile extruded across, with a slightly raked screen
  const prof = new THREE.Shape();
  prof.moveTo(-4.06, 0.72); prof.lineTo(-4.1, 1.62); prof.quadraticCurveTo(-4.1, 1.74, -4.05, 1.86);
  prof.lineTo(-3.78, 2.82); prof.quadraticCurveTo(-3.72, 3.0, -3.5, 3.03); prof.lineTo(-2.22, 3.06); prof.quadraticCurveTo(-2.02, 3.05, -2.02, 2.86);
  prof.lineTo(-2.02, 0.72); prof.lineTo(-2.28, 0.72);
  prof.absarc(-2.85, 0.62, 0.74, 0.15, Math.PI - 0.15, false); prof.lineTo(-4.06, 0.72);
  const cab = new THREE.ExtrudeGeometry(prof, { depth: 2.2, bevelEnabled: true, bevelSize: 0.07, bevelThickness: 0.08, bevelSegments: 4, curveSegments: 18 });
  const p = cab.attributes.position, uv = cab.attributes.uv;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i); p.setXYZ(i, z - 1.1, y, x); uv.setXY(i, x * 0.4, (y - 0.7) / 2.4); }
  // extrusion maps (x,y,z)->(z,y,x), a reflection: flip the winding back
  for (const k of ['position', 'uv']) { const a = cab.attributes[k], n = a.itemSize; for (let i = 0; i < a.count; i += 3) for (let c = 0; c < n; c++) { const t = a.array[(i + 1) * n + c]; a.array[(i + 1) * n + c] = a.array[(i + 2) * n + c]; a.array[(i + 2) * n + c] = t; } }
  cab.computeVertexNormals();
  add('teal', cab);
  add('cream', box(2.2, 0.16, 1.5, 0.07), 0, 3.08, -2.86);
  both((s) => { add('cream', box(0.03, 0.2, 1.96), s * 1.19, 1.62, -3.05); add('cream', box(0.02, 0.05, 1.9), s * 1.19, 1.44, -3.05); });
  // Glass
  add('glass', box(2.02, 0.92, 0.04, 0.02), 0, 2.33, -3.955, -0.275);
  add('glass', box(1.5, 0.52, 0.04, 0.02), 0, 2.45, -1.945);
  both((s) => {
    add('dark', box(0.03, 0.8, 1.16), s * 1.185, 2.28, -3.02);
    add('glass', box(0.04, 0.68, 1.02, 0.02), s * 1.19, 2.29, -3.02);
    add('dark', box(0.02, 1.95, 0.02), s * 1.187, 1.86, -2.36); add('chrome', box(0.05, 0.05, 0.2), s * 1.2, 1.78, -2.52);
    add('dark', box(0.05, 0.05, 0.46), s * 1.33, 2.62, -3.82, 0, s * 0.9); add('dark', box(0.24, 0.5, 0.1, 0.05), s * 1.5, 2.36, -3.98);
    add('chrome', box(0.19, 0.42, 0.02), s * 1.5, 2.36, -3.925);
    add('steel', box(0.28, 0.05, 0.4), s * 1.08, 0.52, -2.05); add('steel', box(0.28, 0.05, 0.4), s * 1.08, 0.82, -2.05);
  });
  // Face
  add('cream', box(2.0, 0.62, 0.08, 0.05), 0, 1.36, -4.14);
  for (let i = 0; i < 6; i++) add('chrome', box(1.72, 0.035, 0.05), 0, 1.14 + i * 0.09, -4.2);
  add('steel', box(2.42, 0.34, 0.26, 0.08), 0, 0.62, -4.2);
  add('plateF', new THREE.PlaneGeometry(0.62, 0.155), 0, 0.62, -4.335, 0, Math.PI);
  both((s) => { add('chrome', cyl(0.2, 0.1, 24), s * 0.86, 0.98, -4.17, HP); add('head', cyl(0.165, 0.04, 24), s * 0.86, 0.98, -4.225, HP); add('amber', box(0.14, 0.08, 0.05), s * 1.05, 0.72, -4.32); });
  add('cream', box(2.24, 0.06, 0.42, 0.03), 0, 2.94, -4.0, 0.25);
  // Roof: beacon bar, five lamps, twin air horns
  add('dark', box(2.1, 0.07, 0.07), 0, 3.24, -3.42);
  for (let i = -2; i <= 2; i++) { add('chrome', cyl(0.125, 0.12, 20), i * 0.44, 3.36, -3.42, HP); add('head', cyl(0.1, 0.02, 20), i * 0.44, 3.36, -3.49, HP); }
  both((s) => { add('chrome', cyl(0.035, 0.8, 12, 0.085), s * 0.3, 3.22, -2.75, -HP); add('amber', cyl(0.09, 0.15, 16), s * 0.92, 3.23, -2.36); add('amber', box(0.1, 0.05, 0.05), s * 0.75, 3.19, -2.12); });
  add('amber', box(0.1, 0.05, 0.05), 0, 3.19, -2.12);
  // Exhaust stacks
  both((s) => {
    add('chrome', cyl(0.095, 1.5, 20), s * 1.02, 2.5, -1.86); add('steel', cyl(0.14, 0.95, 20), s * 1.02, 1.85, -1.86);
    add('dark', cyl(0.082, 0.02, 20), s * 1.02, 3.26, -1.86);
    for (let i = 0; i < 4; i++) add('dark', new THREE.TorusGeometry(0.142, 0.012, 5, 18), s * 1.02, 1.5 + i * 0.22, -1.86, HP);
  });

  // Load bed
  add('wood', box(2.42, 0.1, 5.5), 0, 1.24, 1.12);
  add('dark', box(2.46, 0.13, 5.54), 0, 1.14, 1.12);
  both((s) => {
    for (let k = 0; k < 2; k++) add('wood', box(0.055, 0.225, 5.3), s * 1.2, 1.43 + k * 0.25, 1.12);
    for (let z = -1.5; z <= 3.8; z += 1.05) add('red', box(0.08, 0.66, 0.1), s * 1.235, 1.5, z);
    for (const z of [-0.4, 1, 2.4]) add('amber', box(0.03, 0.06, 0.14), s * 1.25, 1.14, z);
  });
  for (let k = 0; k < 2; k++) add('wood', box(2.36, 0.225, 0.055), 0, 1.43 + k * 0.25, 3.84);
  for (const x of [-1.16, -0.42, 0.42, 1.16]) add('red', box(0.09, 0.66, 0.08), x, 1.5, 3.87);
  // Headboard with the firm's sign
  add('red', box(2.4, 0.09, 0.1), 0, 3.0, -1.6); both((s) => add('red', box(0.1, 1.85, 0.1), s * 1.15, 2.1, -1.6));
  add('sign', new THREE.PlaneGeometry(2.16, 0.56), 0, 2.68, -1.55); add('dark', box(2.2, 0.6, 0.05), 0, 2.68, -1.6);
  for (let i = 0; i < 5; i++) add('steel', cyl(0.022, 1.0, 8), -0.8 + i * 0.4, 1.85, -1.6);

  // Tail: chevrons, plate, lights, under-run bar, mud flaps, hitch
  add('dark', box(2.42, 0.34, 0.08), 0, 0.98, 3.84);
  both((s) => {
    for (const q of [-1, 1]) { add('tail', box(0.028, 0.27, 0.03, 0.01), s * 1.06 + q * 0.085, 1.0, 3.9); add('tail', box(0.17, 0.028, 0.03, 0.01), s * 1.06, 1.0 + q * 0.125, 3.9); } add('dark', box(0.26, 0.34, 0.05), s * 1.06, 1.0, 3.875); add('amber', box(0.05, 0.2, 0.03, 0.01), s * 0.86, 1.0, 3.9); add('tail', box(0.05, 0.2, 0.05), s * 1.2, 1.35, 3.9);
    add('rubber', box(0.62, 0.5, 0.03), s * 1.0, 0.55, 3.62); add('steel', box(0.6, 0.03, 0.05), s * 1.0, 0.82, 3.62);
    add('red', new THREE.TorusGeometry(0.7, 0.035, 6, 20, 2.0), s * 1.06, WHEEL_R, 1.6, 0, HP, 0);
  });
  for (let i = 0; i < 7; i++) add(i === 2 || i === 4 || i === 3 ? 'amber' : 'tail', box(0.13, 0.05, 0.04), -0.51 + i * 0.17, 1.2, 3.9);
  add('plate', new THREE.PlaneGeometry(0.82, 0.21), 0, 0.98, 3.89);
  add('steel', box(2.3, 0.17, 0.1), 0, 0.6, 3.86);
  add('chevron', new THREE.PlaneGeometry(2.24, 0.15), 0, 0.6, 3.915);
  add('steel', cyl(0.05, 0.3, 12), 0, 0.72, 3.98, HP); add('steel', new THREE.TorusGeometry(0.09, 0.03, 8, 18), 0, 0.72, 4.16, HP);
  // Spare tyres roped on behind the cab
  const tyre = tyreGeometry();
  both((s) => add('rubber', tyre.clone(), s * 0.58, 1.92, -1.2, 0.1, HP, 0));

  const root = new THREE.Group();
  const body = new THREE.Group(); body.position.y = -RIDE; root.add(body);
  for (const [k, list] of Object.entries(bins)) {
    const m = new THREE.Mesh(mergeGeometries(list), M[k]); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; body.add(m);
  }

  // Cargo: six crates on the deck and two on top, each one can be lost
  const crateGeo = box(0.98, 0.82, 0.98, 0.025);
  const crates = [], crateTones = ['#e8dfd2', '#cbc2b4', '#dfcaa8', '#b1a99d'].map((c) => { const m = sharp(M.crate.clone(), 0.12); m.color.set(c); return m; });
  for (const [x, y, z, a] of [[-0.55, 0, 3.05, 0.03], [0.55, 0, 3.02, -0.05], [-0.56, 0, 1.85, -0.04], [0.54, 0, 1.9, 0.02], [-0.54, 0, 0.62, 0.02], [0.55, 0, 0.66, -0.03], [-0.5, 1, 1.2, 0.09], [0.52, 1, 1.28, -0.1]]) {
    const c = new THREE.Group(), m = new THREE.Mesh(crateGeo, crateTones[crates.length % 4]); m.castShadow = m.receiveShadow = true; m.frustumCulled = false; c.add(m);
    c.position.set(x, 1.7 + y * 0.83, z); c.rotation.y = a; c.userData.home = c.position.clone(); c.userData.vy = 0; body.add(c); crates.push(c);
  }
  const straps = new THREE.Group(); body.add(straps);
  for (const z of [0.64, 1.88, 3.03]) {
    const s = new THREE.Mesh(mergeGeometries([box(2.1, 0.015, 0.07).translate(0, 2.125, z), box(0.015, 0.5, 0.07).translate(1.045, 1.9, z), box(0.015, 0.5, 0.07).translate(-1.045, 1.9, z)]), M.strap);
    s.castShadow = true; s.frustumCulled = false; straps.add(s);
  }

  // Wheels
  const rim = rimGeometry();
  const wheels = WHEELS.map((w, i) => {
    const hub = new THREE.Group(), spin = new THREE.Group(); hub.add(spin);
    const t = new THREE.Mesh(tyre, M.rubber), r = new THREE.Mesh(rim, M.rim);
    t.castShadow = true; t.receiveShadow = r.receiveShadow = true; t.frustumCulled = r.frustumCulled = false;
    if (w.x > 0) hub.scale.x = 1; else r.rotation.y = Math.PI;
    spin.add(t, r); root.add(hub); hub.userData.i = i;
    return { hub, spin };
  });

  const tail = M.tail;
  let lean = 0, dive = 0, bounce = 0, bounceV = 0;
  const lastVel = new THREE.Vector3(), a = new THREE.Vector3();
  return {
    root, body, crates, straps, materials: M, crateGeo,
    setCargo(n) { crates.forEach((c, i) => { c.visible = i < n; }); straps.children.forEach((s, i) => { s.visible = n > [5, 3, 1][i]; }); },
    kick(v) { bounceV -= v; for (const c of crates) c.userData.vy = Math.max(c.userData.vy, v * (0.25 + Math.random() * 0.3)); },
    update(phys, dt, braking) {
      root.position.copy(phys.pos); root.quaternion.copy(phys.quat);
      if (dt > 0) {
        a.copy(phys.vel).sub(lastVel).divideScalar(dt).clampLength(0, 25); lastVel.copy(phys.vel);
        lean = damp(lean, phys.contacts ? a.dot(phys.right) * 0.0085 : 0, 6, dt);
        dive = damp(dive, phys.contacts ? a.dot(phys.fwd) * 0.0055 : 0, 6, dt);
        bounceV += (-bounce * 130 - bounceV * 9) * dt; bounce = Math.max(-0.26, bounce + bounceV * dt);
        for (const c of crates) { const u = c.userData; u.vy -= 11 * dt; c.position.y += u.vy * dt; if (c.position.y < u.home.y) { c.position.y = u.home.y; u.vy = u.vy < -1 ? -u.vy * 0.25 : 0; } }
      }
      body.rotation.z = lean; body.rotation.x = dive; body.position.y = -RIDE + bounce;
      phys.wheels.forEach((w, i) => {
        const c = WHEELS[i], { hub, spin } = wheels[i];
        hub.position.set(c.x, -0.24 - w.len, c.z); hub.rotation.y = c.steer ? phys.steer * 1.6 : 0; spin.rotation.x = -w.spin;
      });
      tail.emissiveIntensity = damp(tail.emissiveIntensity, braking ? 9 : 2.6, 14, dt);
    },
  };
}

function tyreGeometry() {
  const R = WHEEL_R, W = 0.19, pts = [];
  for (const [r, x] of [[0.32, -W * 0.8], [0.36, -W * 0.98], [0.46, -W * 1.08], [R - 0.05, -W * 1.02], [R - 0.025, -W * 0.85], [R - 0.022, 0], [R - 0.025, W * 0.85], [R - 0.05, W * 1.02], [0.46, W * 1.08], [0.36, W * 0.98], [0.32, W * 0.8]]) pts.push(new THREE.Vector2(r, x));
  const lathe = new THREE.LatheGeometry(pts, 34).toNonIndexed(); lathe.rotateZ(Math.PI / 2);
  const list = [lathe];
  for (let i = 0; i < 24; i++) for (const s of [-1, 1]) {      // chunky off-road blocks
    const b = new THREE.BoxGeometry(0.17, 0.05, 0.085).toNonIndexed();
    b.rotateY(s * 0.32); b.translate(s * 0.105, R - 0.02, 0); b.rotateX(((i + (s > 0 ? 0.5 : 0)) / 24) * Math.PI * 2); list.push(b);
  }
  return mergeGeometries(list);
}

function rimGeometry() {
  const list = [], put = (g) => { list.push(g.index ? g.toNonIndexed() : g); };
  const dish = new THREE.LatheGeometry([[0.0, 0.02], [0.12, 0.03], [0.14, 0.09], [0.2, 0.08], [0.24, -0.02], [0.3, -0.03], [0.325, 0.13], [0.345, 0.155], [0.345, -0.14]].map((a) => new THREE.Vector2(a[0], a[1])), 30);
  dish.rotateZ(-Math.PI / 2); put(dish);
  for (let i = 0; i < 10; i++) { const n = new THREE.CylinderGeometry(0.018, 0.018, 0.05, 6); n.rotateZ(Math.PI / 2); n.translate(0.1, 0.165, 0); n.rotateX(i / 10 * Math.PI * 2); put(n); }
  return mergeGeometries(list);
}
