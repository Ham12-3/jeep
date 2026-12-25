// Streams the world in around the lorry: ridge chunks, forest, boulders, giants and far scenery.
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng, clamp, lerp, smooth, noise2, fbm, ridged, LITE } from './noise.js';
import { getHaul, haulAt, roadX, roadY, ridgeHeight, beastHeight, beastSection, beastStart, superCos, CLOUD_Y } from './track.js';
import { eyeMaterial } from './materials.js';

const CH = 64, AHEAD = 23, BEHIND = 4;
const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), ps = new THREE.Vector3(), col = new THREE.Color();
const set = (mesh, i, x, y, z, rx, ry, rz, sx, sy, sz) => mesh.setMatrixAt(i, m4.compose(ps.set(x, y, z), q.setFromEuler(e.set(rx, ry, rz)), sc.set(sx, sy, sz)));

const fill = (g, name, v) => { g.setAttribute(name, new THREE.BufferAttribute(new Float32Array(g.attributes.position.count).fill(v), 1)); return g; };
const plain = (g) => fill(fill(g, 'aLat', 99), 'aTop', 0);

// --- Shared shapes -----------------------------------------------------------------------
function conifer(whorls, perWhorl, seg, seed, full = 1) {
  const r = rng(seed), P = [], N = [], U = [], I = [], C = [];
  for (let w = 0; w < whorls; w++) {
    const t = w / (whorls - 1), y = lerp(0.09, 0.975, Math.pow(t, 0.9));
    const len = (0.158 * Math.pow(1 - t, 0.86) + 0.012) * (0.86 + r() * 0.26) * (t < 0.12 ? 0.85 : 1);
    const n = Math.max(4, Math.round(perWhorl * (1 - t * 0.4)));
    for (let b = 0; b < n; b++) {
      const a = (b + r() * 0.55 + w * 0.5) / n * Math.PI * 2, L = len * (0.66 + r() * 0.52), wd = (L * 0.46 + 0.011) * full;
      const yj = (r() - 0.5) * 0.105 * (1 - t * 0.7), ca = Math.cos(a), sa = Math.sin(a), roll = (r() - 0.5) * 1.3, base = P.length / 3;
      for (let k = 0; k <= seg; k++) {
        const f = k / seg, d = L * f, dy = -L * (0.30 * f + 0.34 * f * f) + L * 0.12 * f * f * f + t * L * 0.5 * f;
        for (const s of [-1, 1]) {
          P.push(ca * d - sa * wd * s * Math.cos(roll), y + yj + dy + Math.sin(roll) * wd * s - Math.abs(s) * wd * 0.12, sa * d + ca * wd * s * Math.cos(roll));
          const nx = ca * 0.9, nz = sa * 0.9, ny = 0.62, nl = Math.hypot(nx, ny, nz); N.push(nx / nl, ny / nl, nz / nl);
          U.push(f, s * 0.5 + 0.5); { const v = lerp(0.24, 1.95, f * f) * lerp(0.62, 1.12, t); C.push(v * lerp(0.95, 1.2, f), v, v * lerp(1.05, 0.72, f)); }
        }
        if (k < seg) { const o = base + k * 2; I.push(o, o + 1, o + 2, o + 1, o + 3, o + 2); }
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I);
  // trunk plus a dark core; mapped onto the solid stem of the branch texture
  const trunk = new THREE.CylinderGeometry(0.004, 0.016, 1.06, whorls > 20 ? 6 : 3, 1, true); trunk.translate(0, 0.47, 0);
  const tu = trunk.attributes.uv; for (let i = 0; i < tu.count; i++) tu.setXY(i, 0.2 + tu.getY(i) * 0.1, 0.5); trunk.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(tu.count * 3).fill(0.8), 3));
  // opaque heart of the tree, so no sky shows through the middle
  const core = new THREE.ConeGeometry(0.058, 0.78, whorls > 20 ? 7 : 4, whorls > 20 ? 5 : 1, true); core.translate(0, 0.51, 0); { const cp = core.attributes.position, cu = core.attributes.uv; for (let i = 0; i < cp.count; i++) { const j = 0.6 + r() * 0.8; cp.setX(i, cp.getX(i) * j); cp.setZ(i, cp.getZ(i) * j); cu.setXY(i, 0.2 + r() * 0.1, 0.5); } }
  core.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(core.attributes.position.count * 3).map((_, i) => [0.16, 0.24, 0.16][i % 3]), 3));
  return mergeGeometries([g, trunk, core]);
}

function rockShape(seed, flat = 0.72, detail = 5) {
  let g = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('uv'); g.deleteAttribute('normal'); g = mergeVertices(g);
  const p = g.attributes.position, v = new THREE.Vector3(), r = rng(seed), cuts = [];
  for (let i = 0; i < 5; i++) cuts.push([new THREE.Vector3(r() - 0.5, r() - 0.3, r() - 0.5).normalize(), 0.74 + r() * 0.16]);
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).normalize();
    let d = 1; for (const [n, c] of cuts) { const k = v.dot(n); if (k > c) d = Math.min(d, lerp(1, c / k, 0.72)); }
    d *= 1 + 0.16 * noise2(v.x * 1.7 + seed, v.y * 1.7 + v.z * 1.4) + 0.05 * noise2(v.x * 5 + v.z * 4, v.y * 5 + seed) + 0.03 * noise2(seed, v.y * 9 + v.x);
    p.setXYZ(i, v.x * d, v.y * d * flat, v.z * d * 0.9);
  }
  g.computeVertexNormals(); return plain(g);
}

function spireShape(seed) {
  const g = new THREE.CylinderGeometry(0.09, 1, 1, 30, 44, false); g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i); const a = Math.atan2(z, x);
    const k = (1.12 + 0.6 * smooth(0.3, 0, y) + 0.26 * Math.sin(Math.min(1, y * 1.5) * Math.PI)) * (1 + 0.34 * noise2(Math.cos(a) * 1.7 + seed, y * 4 + Math.sin(a) * 1.7) + 0.10 * noise2(Math.cos(a) * 3 + seed, y * 9 + Math.sin(a) * 3) + 0.05 * noise2(seed, y * 34 + Math.sin(a)));
    x *= k; z *= k; x += y * y * 0.85 + 0.3 * noise2(y * 2.4, seed); z += 0.3 * noise2(y * 2.6, seed + 9);
    p.setXYZ(i, x, y, z);
  }
  g.computeVertexNormals(); plain(g); g.attributes.aTop.array.fill(1); return g;
}

function grassClump(seed) {
  const r = rng(seed), P = [], N = [], C = [];
  for (let i = 0; i < (LITE ? 11 : 20); i++) {
    const a = r() * 6.28, d = r() * 0.26, x = Math.cos(a) * d, z = Math.sin(a) * d, h = 0.5 + r() * 0.75, b = r() * 6.28, w = (0.018 + r() * 0.02) * (LITE ? 1.6 : 1), lx = Math.cos(a) * h * (0.06 + r() * 0.34), lz = Math.sin(a) * h * (0.06 + r() * 0.34);
    P.push(x - Math.cos(b) * w, 0, z - Math.sin(b) * w, x + Math.cos(b) * w, 0, z + Math.sin(b) * w, x + lx, h, z + lz);
    for (let k = 0; k < 3; k++) N.push(lx * 0.7, 0.85, lz * 0.7);
    const g = r(); C.push(0.105, 0.098, 0.030, 0.105, 0.098, 0.030, lerp(0.26, 0.52, g), lerp(0.21, 0.36, g), lerp(0.05, 0.11, g));
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(C, 3));
  return g;
}

// Tapered tube along a curve
function horn(points, r0, r1, seg = 26, rad = 9) {
  const c = new THREE.CatmullRomCurve3(points), g = new THREE.TubeGeometry(c, seg, 1, rad, false), p = g.attributes.position, v = new THREE.Vector3(), o = new THREE.Vector3();
  for (let i = 0; i <= seg; i++) {
    const t = i / seg; c.getPointAt(t, o); const R = lerp(r0, r1, Math.pow(t, 0.85));
    for (let j = 0; j <= rad; j++) { const k = i * (rad + 1) + j; v.fromBufferAttribute(p, k).sub(o).multiplyScalar(R * (1 + 0.1 * noise2(t * 14, j * 1.3))).add(o); p.setXYZ(k, v.x, v.y, v.z); }
  }
  g.computeVertexNormals(); return plain(g);
}
const hornShape = () => { const V = (x, y, z) => new THREE.Vector3(x, y, z); return horn([V(-0.03, -0.12, 0), V(0.02, 0.3, 0.02), V(0.13, 0.66, 0.01), V(0.31, 1, -0.03)], 0.088, 0.003, 22, 9); };
function antlerShape(seed) {                              // grows up and outwards along +x, about 1 unit tall
  const r = rng(seed), V = (x, y, z) => new THREE.Vector3(x, y, z), list = [];
  const beam = [V(0, -0.06, 0), V(0.13, 0.14, 0.0), V(0.33, 0.36, -0.03), V(0.40, 0.62, -0.07), V(0.30, 0.86, -0.1), V(0.22, 1.06, -0.08)];
  list.push(horn(beam, 0.068, 0.006, 40, 12));
  const c = new THREE.CatmullRomCurve3(beam);
  for (const [t, dx, dy, dz, l] of [[0.24, 0.55, 0.65, 0.5, 0.26], [0.42, 0.95, 0.35, -0.25, 0.34], [0.56, -0.35, 0.85, 0.45, 0.27], [0.68, 0.85, 0.75, 0.1, 0.27], [0.82, 0.75, 0.6, -0.4, 0.16]]) {
    const o = c.getPointAt(t), d = V(dx, dy, dz).normalize().multiplyScalar(l * (0.85 + r() * 0.3)), m = o.clone().addScaledVector(d, 0.5).add(V(0.03, -0.035, 0));
    const tip = o.clone().add(d).add(V(-0.02, 0.05, 0)), w = lerp(0.036, 0.016, t);
    list.push(horn([o, m, tip], w, 0.004, 12, 7));
    if (l > 0.25) { const mm = m.clone().lerp(tip, 0.3); list.push(horn([mm, mm.clone().add(V(0.05, 0.06, -0.04)), mm.clone().add(V(0.055, 0.15, -0.06))], w * 0.55, 0.003, 8, 6)); }
  }
  return mergeGeometries(list);
}

function browAntler(seed) {                               // reaches forward along -z, about 1 unit long
  const r = rng(seed), V = (x, y, z) => new THREE.Vector3(x, y, z), beam = [V(0, -0.1, 0.06), V(0.07, 0.05, -0.12), V(0.19, 0.13, -0.38), V(0.33, 0.16, -0.68), V(0.42, 0.22, -0.9), V(0.46, 0.38, -1.1)], c = new THREE.CatmullRomCurve3(beam), list = [horn(beam, 0.066, 0.007, 40, 12)];
  for (const [t, l, lean, out] of [[0.17, 0.3, 0.05, 0.02], [0.42, 0.44, -0.3, 0.05], [0.63, 0.5, -0.34, -0.03], [0.76, 0.30, 0.1, 0.12], [0.86, 0.24, -0.1, -0.1]]) {
    const o = c.getPointAt(t), L = l * (0.9 + r() * 0.2), tip = o.clone().add(V(out * L * 2, L, lean * L)), m = o.clone().lerp(tip, 0.45).add(V(0.01, -0.01, -0.05 * L)); list.push(horn([o.clone().add(V(0, -0.02, 0)), m, tip], lerp(0.036, 0.02, t), 0.003, 14, 8));
    if (l > 0.4) { const q = m.clone().lerp(tip, 0.25); list.push(horn([q, q.clone().add(V(0.02, 0.07, 0.05)), q.clone().add(V(0.03, 0.17, 0.06))], 0.014, 0.002, 8, 6)); }
  }
  return mergeGeometries(list);
}

// --- Giants ------------------------------------------------------------------------------
// Where the skin of a giant is for one spot around its body. Everything that grows on it (moss, eyes)
// asks the same function, so it stays attached. `shade` is how deep in a fold the spot sits.
const bump = (x, m, w) => Math.exp(-(((x - m) / w) ** 2));
export const EYE_K = 0.6, EYE_DROP = 9.2, EYE_R = 2.75;
const foldDepth = (k) => 6.3 + 0.7 * smooth(-0.2, 0.05, k) + 6.5 * smooth(0.04, 0.5, k);          // metres below mid-body
function skin(out, b, s, a, eye) {
  const k = b.k, c = Math.cos(a), n = Math.sin(a), size = clamp(b.rx / 9);
  let x = b.rx * superCos(c), y, down = 0, push, fwd = 0, shade = 0;
  if (n >= 0) y = b.top - b.ry + b.ry * superCos(n);
  else {
    // the throat hangs straight down behind the head, then the jaw carries it forward to the chin
    const jaw = k > -0.04 ? smooth(-0.04, 0.12, k) * lerp(0.98, 1.16, smooth(0.13, 0.5, k)) * (1 - smooth(0.9, 1, k)) : 0;
    down = -b.ry * n * (1.05 + jaw * 1.75); y = b.top - b.ry - down; x *= 1 - 0.2 * n * n * (k > 0 ? 1 : 0.5);
  }
  const off = 1 - smooth(8.4, 5.6, Math.abs(x)) * (n > 0 ? 1 : 0);
  push = (fbm(a * 1.6 + 9, s / 26, 2) * 0.9 + ridged(a * 1.5, s / 31, 2) * 0.25 - 0.15) * off * size;
  if (eye) {
    // one great fold: the neck and cheek overlap the throat, which sits back in their shadow
    if (n < 0.1) {
      const D = down - foldDepth(k) - 1.1 * noise2(s / 15, 5.5), f = lerp(0.5, 1, smooth(-0.8, -0.2, k)) * (1 - smooth(0.40, 0.58, k)) * size;
      push += f * (1.2 * bump(D, -2.4, 1.7) - 3.5 * bump(D, 0.4, 1.0) + 1.0 * bump(D, 2.5, 0.8) - 2.9 * smooth(3.2, 6, D) * (1 - 0.55 * smooth(13, 25, D)));
      shade = f * Math.min(1, bump(D, 0.5, 1.15) + 0.5 * smooth(3, 6.5, D));
      // a second, shallower crease under the cheek that runs on towards the chin
      const D2 = down - 9 - 5 * smooth(0.45, 0.85, k) - noise2(s / 9, 2.2), f2 = smooth(0.46, 0.6, k) * (1 - smooth(0.84, 0.95, k));
      push += f2 * (0.9 * bump(D2, -1.9, 1.3) - 1.5 * bump(D2, 0.2, 0.7) + 0.5 * bump(D2, 1.7, 0.9)); shade = Math.max(shade, f2 * 0.7 * bump(D2, 0.2, 0.8));
    }
    if (k > 0.02) {
      const head = smooth(0.02, 0.3, k) * off;
      push += head * (0.75 * noise2(y / 3.4 + 7, s / 3.6) + 0.35 * noise2(y / 1.7, s / 1.8 + 4)) * size;                // knuckled hide
      push += 3.0 * bump(k, 0.62, 0.08) * bump(n, 0.7, 0.24) * off;                                                      // brow ridge
      fwd = (4.4 * bump(k, 0.672, 0.045) - 1.7 * bump(k, 0.775, 0.035)) * smooth(0.25, 0.75, n);                          // it hooks out over the snout
      push -= 0.9 * bump(k, 0.93, 0.022) * bump(n, 0.3, 0.18);                                                            // nostril
      // eye socket: a raised rim of skin around a hole
      const ey = (y - eye.y) / EYE_R, ez = (s - eye.s) / (EYE_R * 0.78) + ey * 0.16, r = Math.hypot(ey, ez);
      if (r < 2.4 && n < 0.75) { push += 1.25 * bump(r, 1.42, 0.3) - 3.4 * (1 - smooth(0.86, 1.2, r)); shade = Math.max(shade, 1 - smooth(0.95, 1.32, r)); }
    }
  } else if (k > 0.05) push += 3.2 * bump(k, 0.62, 0.085) * bump(n, 0.66, 0.2) * off - 1.8 * bump(k, 0.665, 0.07) * bump(n, 0.05, 0.3);
  out.x = x + push * c; out.y = y + push * n * (n > 0 ? 0.6 : 1); out.fwd = fwd; out.lat = x; out.shade = n > 0 && shade < 0.02 ? 0 : shade; out.top = n > 0;
  return out;
}
const eyeSpot = (h) => { const s = lerp(h.launch, h.snout, EYE_K); return { s, y: beastSection(h, s).top - EYE_DROP }; };

// Lofts a body from a section function; used for the drivable giants and the distant ones
function loft(section, stops, xOf, zOf, RAD, eye) {
  const P = [], L = [], T = [], I = [], o = {}, rows = stops.length - 1, ring = [];
  // more columns down the sides, where the folds and the eye are
  for (let j = 0; j <= RAD; j++) { const t = (j / RAD) * 4, quarter = Math.min(3, t | 0), f = t - quarter; ring.push(Math.PI / 2 * (1 + quarter + (!eye ? f : quarter === 1 ? Math.pow(f, 1.4) : quarter === 2 ? 1 - Math.pow(1 - f, 1.4) : f))); }
  for (let i = 0; i <= rows; i++) {
    const s = stops[i], b = section(s), cx = xOf(s), z = zOf(s);
    for (let j = 0; j <= RAD; j++) {
      skin(o, b, s, ring[j], eye); P.push(cx + o.x, o.y, z - o.fwd); L.push(o.lat); T.push(o.shade > 0 ? -o.shade : o.top ? 1 - (eye ? smooth(0.56, 0.68, b.k) : 0) : 0);
      if (i < rows && j < RAD) { const v = i * (RAD + 1) + j; I.push(v, v + RAD + 1, v + 1, v + 1, v + RAD + 1, v + RAD + 2); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('aLat', new THREE.Float32BufferAttribute(L, 1)); g.setAttribute('aTop', new THREE.Float32BufferAttribute(T, 1));
  g.setIndex(I); g.computeVertexNormals();
  // weld the seam along the back
  const n = g.attributes.normal; for (let i = 0; i <= rows; i++) { const a = i * (RAD + 1), b = a + RAD; const x = n.getX(a) + n.getX(b), y = n.getY(a) + n.getY(b), z = n.getZ(a) + n.getZ(b), l = Math.hypot(x, y, z) || 1; n.setXYZ(a, x / l, y / l, z / l); n.setXYZ(b, x / l, y / l, z / l); }
  return g;
}
const even = (a, b, d) => { const n = Math.ceil((b - a) / d); return Array.from({ length: n + 1 }, (_, i) => a + (b - a) * i / n); };

export class World {
  constructor(scene, mats) {
    this.scene = scene; this.M = mats; this.chunks = new Map(); this.giants = new Map(); this.queue = []; this.colliders = [];
    // phones get the same shapes with fewer triangles
    this.treeHi = [1, 2, 3].map((s) => (LITE ? conifer(25, 7, 2, s, 1.2) : conifer(34, 8, 2, s))); this.treeMid = LITE ? conifer(17, 5, 1, 6, 1.35) : conifer(26, 6, 1, 6, 1.1); this.treeLo = LITE ? conifer(9, 4, 1, 4, 1.75) : conifer(12, 5, 1, 4, 1.35); this.treeFar = LITE ? conifer(6, 4, 1, 4, 2.3) : conifer(8, 4, 1, 4, 1.9); this.pebbles = [rockShape(4, 0.7, LITE ? 0 : 1), rockShape(6, 0.8, LITE ? 0 : 1)];
    const rocks = (d) => [rockShape(1, 0.82, d), rockShape(2, 0.95, d), rockShape(3, 0.74, d)]; this.rocks = rocks(LITE ? 3 : 5); this.rocksLo = rocks(LITE ? 1 : 2); this.reach = 1; this.spires = [spireShape(1), spireShape(5), spireShape(8)];
    this.grass = grassClump(3); this.antler = antlerShape(2); this.horn = hornShape();
    const mirror = (g) => { const m = g.clone().scale(-1, 1, 1), ix = m.index.array; for (let i = 0; i < ix.length; i += 3) { const t = ix[i]; ix[i] = ix[i + 1]; ix[i + 1] = t; } return m; };
    this.antlerL = mirror(this.antler); this.brow = browAntler(4); this.browL = mirror(this.brow);
    this.distant = this.makeDistantGiant();
    this.lats = [];                                       // fine columns near the road, coarse on the flanks
    for (let a = 0; a < 6; a += 0.55) this.lats.push(a); for (let a = 6, d = 0.8; a < 150; a += d, d *= 1.085) this.lats.push(a);
    this.lats = [...this.lats.slice(1).reverse().map((a) => -a), ...this.lats];
  }

  inst(geo, mat, n, shadow = true) {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(n, 1)); m.count = n; m.castShadow = shadow; m.receiveShadow = true; return m;
  }

  buildChunk(c) {
    const s0 = c * CH, z0 = -s0, group = new THREE.Group(); group.position.z = z0;
    const near = [], h = haulAt(s0 + CH / 2);
    // terrain
    const rows = 48, cols = this.lats.length, P = new Float32Array((rows + 1) * cols * 3), L = new Float32Array((rows + 1) * cols), I = [], Hh = [];
    for (let i = -1; i <= rows + 1; i++) { const s = s0 + (i / rows) * CH, row = []; for (let j = 0; j < cols; j++) row.push(ridgeHeight(s, this.lats[j])); Hh.push(row); }
    const N = new Float32Array(P.length), ds = CH / rows;
    let any = false;
    for (let i = 0; i <= rows; i++) {
      const s = s0 + i * ds, cx = roadX(s), dcx = (roadX(s + 1) - roadX(s - 1)) / 2;
      for (let j = 0; j < cols; j++) {
        const k = i * cols + j, y = Hh[i + 1][j]; if (y > -90) any = true;
        P[k * 3] = cx + this.lats[j]; P[k * 3 + 1] = y; P[k * 3 + 2] = -(s - s0); L[k] = this.lats[j];
        const a = Math.max(j - 1, 0), b = Math.min(j + 1, cols - 1), dl = (Hh[i + 1][b] - Hh[i + 1][a]) / (this.lats[b] - this.lats[a]);
        const dsy = (Hh[i + 2][j] - Hh[i][j]) / (2 * ds) - dl * dcx, l = Math.hypot(dl, 1, dsy);   // height gradient in world space (z = -s)
        N[k * 3] = -dl / l; N[k * 3 + 1] = 1 / l; N[k * 3 + 2] = dsy / l;
        if (i < rows && j < cols - 1 && Math.max(y, Hh[i + 2][j], Hh[i + 1][j + 1], Hh[i + 2][j + 1]) > -95) I.push(k, k + 1, k + cols, k + 1, k + cols + 1, k + cols);
      }
    }
    if (any && I.length) {
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.BufferAttribute(N, 3)); g.setAttribute('aLat', new THREE.BufferAttribute(L, 1)); fill(g, 'aTop', 0); g.setIndex(I);
      const m = new THREE.Mesh(g, this.M.earth); m.receiveShadow = true; m.castShadow = true; group.add(m);
    }
    const r = rng(c * 31 + 7), ok = (s, lat, y) => y > CLOUD_Y - 14 && beastHeight(s, lat) < y - 1;
    // forest: thick on the flanks, thinning towards the road
    const T = [[], [], []];
    for (let k = 0; k < (LITE ? 330 : 700); k++) {
      const s = s0 + r() * CH, side = r() < 0.5 ? -1 : 1, a = 9.5 + Math.pow(r(), 0.9) * 58, lat = side * a;
      const dens = noise2(s / 62 + side * 9, 4.4) * 0.95 + noise2(s / 19, a / 16 + side * 3) * 0.4 + smooth(9, 24, a) * 0.5 + 0.06;
      const hh = haulAt(s), u = s - hh.start; if (dens < 0.13) continue;
      if (u < 34 || (u < 130 && a < 16) || (a < 11 && side > 0) || (s > hh.climb - 225 && a < 18) || s > hh.climb + 24) continue;
      const y = ridgeHeight(s, lat); if (!ok(s, lat, y)) continue;
      const H = (a < 16 ? 7 : 10.5) + r() * 11; T[(r() * 3) | 0].push([roadX(s) + lat, y - 0.35, s0 - s, H, r() * 6.28, r()]);
      if (a < 24) near.push({ s, x: roadX(s) + lat, z: -s, r: 0.45, tree: true });
    }
    const casters = new THREE.Group(), hi = new THREE.Group(), mid = new THREE.Group(), lo = new THREE.Group();
    T.forEach((list, v) => {
      if (!list.length) return;
      const a = this.inst(this.treeHi[v], this.M.tree, list.length), b = this.inst(this.treeMid, this.M.tree, list.length), c = this.inst(this.treeLo, this.M.tree, list.length, false);
      list.forEach((t, i) => { const w = 0.92 + t[5] * 0.34; set(a, i, t[0], t[1], t[2], (t[5] - 0.5) * 0.06, t[4], (t[5] * 7 % 1 - 0.5) * 0.06, t[3] * w, t[3], t[3] * w); const g = 0.62 + t[5] * 0.6; a.setColorAt(i, col.setRGB(g * (0.95 + t[5] * 0.2), g, g * 0.92)); });
      b.instanceMatrix = a.instanceMatrix; b.instanceColor = a.instanceColor; a.computeBoundingSphere(); b.boundingSphere = a.boundingSphere;
      c.instanceMatrix = a.instanceMatrix; c.instanceColor = a.instanceColor; c.boundingSphere = a.boundingSphere; hi.add(a); mid.add(b); lo.add(c);
      // shadows are drawn from the light tree only: this copy has no instances outside the shadow pass
      a.castShadow = b.castShadow = false; const p = this.inst(this.treeLo, this.M.tree, list.length); p.instanceMatrix = a.instanceMatrix; p.boundingSphere = a.boundingSphere;
      p.count = 0; p.onBeforeShadow = () => { p.count = list.length; }; p.onAfterShadow = () => { p.count = 0; }; casters.add(p);
    });
    group.add(hi, mid, lo, casters);
    // grass
    const G = [];
    for (let k = 0; k < (LITE ? 1100 : 2300); k++) {
      const s = s0 + r() * CH, side = r() < 0.5 ? -1 : 1, a = r() < 0.05 ? r() * 0.6 : 2.9 + Math.pow(r(), 1.5) * 17, lat = side * a;
      if (noise2(s / 4.2, lat / 3.6) + 0.5 * noise2(s / 23, lat / 15) < 0.12) continue;
      const u = s - h.start; if (u < 5 || s > h.climb + 30) continue;
      const y = ridgeHeight(s, lat); if (!ok(s, lat, y)) continue; G.push([roadX(s) + lat, y - 0.04, s0 - s, (a < 1 ? 0.35 : 0.55 + Math.pow(r(), 1.6) * 0.95), r() * 6.28]);
    }
    let grass = null;
    if (G.length) { grass = this.inst(this.grass, this.M.grass, G.length, false); G.forEach((t, i) => { set(grass, i, t[0], t[1], t[2], 0, t[4], 0, t[3], t[3], t[3]); }); grass.computeBoundingSphere(); group.add(grass); }
    // boulders and scattered stones
    const R = [[], [], []];
    for (const hh of new Set([haulAt(s0), haulAt(s0 + CH)])) for (const o of hh.rocks) {
      if (o.s < s0 || o.s >= s0 + CH) continue; const y = ridgeHeight(o.s, o.lat); o.x = roadX(o.s) + o.lat;
      R[o.kind].push([o.x, y + o.r * 0.26, s0 - o.s, o.r, o.rot]); if (o.solid) near.push({ s: o.s, x: o.x, z: -o.s, r: o.r * 0.86, ref: o });
    }
    const small = new THREE.Group(), Q = [[], []]; group.add(small);
    for (let k = 0; k < 330; k++) { const s = s0 + r() * CH, a = 2.6 + Math.pow(r(), 1.25) * 30, lat = (r() < 0.5 ? -1 : 1) * a, y = ridgeHeight(s, lat); if (!ok(s, lat, y)) continue; const z = 0.06 + Math.pow(r(), 4) * (a > 8 ? 2.6 : 0.45), t = [roadX(s) + lat, y, s0 - s, z, r() * 6.28]; if (z > 0.7) R[(r() * 3) | 0].push(t); else Q[(r() * 2) | 0].push(t); }
    Q.forEach((list, v) => { const m = this.inst(this.pebbles[v], this.M.rock, list.length); list.forEach((t, i) => set(m, i, t[0], t[1], t[2], (t[4] % 1) * 0.5, t[4], 0.1, t[3], t[3], t[3])); m.computeBoundingSphere(); small.add(m); });
    const rockHi = new THREE.Group(), rockLo = new THREE.Group(); group.add(rockHi, rockLo);
    R.forEach((list, v) => { if (!list.length) return; const m = this.inst(this.rocks[v], this.M.rock, list.length), f = this.inst(this.rocksLo[v], this.M.rock, list.length); list.forEach((t, i) => set(m, i, t[0], t[1], t[2], (t[4] % 1) * 0.5, t[4], 0.1, t[3], t[3], t[3] * 1.08)); m.computeBoundingSphere(); f.instanceMatrix = m.instanceMatrix; f.boundingSphere = m.boundingSphere; rockHi.add(m); rockLo.add(f); });
    this.scene.add(group);
    return { c, group, casters, hi, mid, lo, rockHi, rockLo, grass, small, near };
  }

  buildGiant(h) {
    const group = new THREE.Group(), M = this.M, r = rng(h.i * 13 + 5), z0 = -h.launch; group.position.z = z0;
    const local = (s) => -(s - h.launch);
    // coarse rows down the neck, fine ones over the head, finest around the eye
    const eyeAt = eyeSpot(h), q = LITE ? 1.7 : 1, back = h.launch - 34, sect = (s) => beastSection(h, clamp(s, beastStart(h), h.snout));
    const stops = [...even(beastStart(h), back, 1.5 * q), ...even(back, eyeAt.s - 4.5, 0.75 * q).slice(1), ...even(eyeAt.s - 4.5, eyeAt.s + 9, 0.42 * q).slice(1), ...even(eyeAt.s + 9, h.snout, 0.7 * q).slice(1)];
    const body = new THREE.Mesh(loft(sect, stops, roadX, local, LITE ? 88 : 152, eyeAt), M.hide); body.castShadow = body.receiveShadow = true; group.add(body);
    const cx = roadX(h.launch);
    // antlers: a great pair framing the crest, a second pair reaching forward from the brow
    const antler = (side, s, lat, drop, size, rx, ry, rz, R = this.antler, L = this.antlerL) => { const m = new THREE.Mesh(side > 0 ? R : L, M.antler); m.position.set(roadX(s) + side * lat, beastHeight(s, lat * 0.9) - drop, local(s)); m.rotation.set(rx, side * ry, side * rz); m.scale.setScalar(size); m.castShadow = m.receiveShadow = true; group.add(m); };
    for (const side of [-1, 1]) { antler(side, h.launch - 9, 9.4, 0.8, 35, -0.18, 0.1, -0.16); antler(side, h.launch + 19, 9.2, 0.7, 20, -0.34, -0.3, 0, this.brow, this.browL); }
    // spikes along both edges of the neck
    const sp = []; for (let s = h.climb + 6; s < h.launch - 14; s += 9.5) for (const side of [-1, 1]) { const b = beastSection(h, s), lat = side * b.rx * (0.78 + r() * 0.08); sp.push([roadX(s) + lat, beastHeight(s, lat) - 0.5, local(s) + r() * 2, 0.55 + r() * 0.45, 4.5 + r() * 5.5, side]); }
    const spikes = this.inst(this.horn, M.antler, sp.length); sp.forEach((t, i) => set(spikes, i, t[0], t[1], t[2], 0.25 + r() * 0.25, (t[5] > 0 ? 0 : Math.PI) + (r() - 0.5) * 0.9, -0.12 - r() * 0.3, t[4], t[4], t[4])); spikes.computeBoundingSphere(); group.add(spikes);
    // loose stones on the dirt of the neck
    const st = this.inst(this.rocks[0], M.rock, 90); for (let i = 0; i < 90; i++) { const s = lerp(h.climb + 4, h.launch + 6, r()), lat = (r() < 0.5 ? -1 : 1) * (3 + r() * 6.4), z = 0.08 + Math.pow(r(), 4) * 0.62; set(st, i, roadX(s) + lat, beastHeight(s, lat) + z * 0.1, local(s), 0.5, r() * 6, 0, z, z, z); } st.computeBoundingSphere(); group.add(st);
    // hanging moss: ragged clumps along the lip of the fold and under the belly, a few tufts on the face
    const P = [], C = [], W = [], N = [], o = {};
    const strand = (x, y, z, len, w, side, g) => {                                                    // a ribbon that narrows to a point
      const az = (r() - 0.5) * 1.5, dx = Math.sin(az) * w, dz = Math.cos(az) * w, bx = (r() - 0.5) * 0.35, m = len * 0.55;
      const v = [[x - dx, y, z - dz, 0], [x + dx, y, z + dz, 0], [x - dx * 0.75 + bx, y - m, z - dz * 0.75, 0.45], [x + dx * 0.75 + bx, y - m, z + dz * 0.75, 0.45], [x + bx * 0.6, y - len, z, 1]];
      for (const i of [0, 1, 2, 1, 3, 2, 2, 3, 4]) { const [a, b, c, t] = v[i], k = lerp(0.5, 1.2, t); P.push(a, b, c); W.push(t); N.push(side * 0.86, 0.36, 0.36); C.push(lerp(0.040, 0.120, g) * k, lerp(0.042, 0.123, g) * k, lerp(0.017, 0.048, g) * k); }
    };
    const clump = (s, side, depth, n, long, spread) => {
      const k = (s - h.launch) / (h.snout - h.launch), b = sect(s), drop = (a) => -b.ry * Math.sin(a) * (1.05 + 1.75 * (k > -0.04 ? smooth(-0.04, 0.12, k) * lerp(0.98, 1.16, smooth(0.13, 0.5, k)) : 0));
      let lo = 0, hi = -Math.PI / 2; for (let i = 0; i < 12; i++) { const m = (lo + hi) / 2; if (drop(m) < depth) lo = m; else hi = m; }
      const ang = side > 0 ? lo : Math.PI - lo, tone = r();
      for (let i = 0; i < n; i++) { const u = clamp(s + (r() + r() - 1) * spread, beastStart(h), h.snout), at = skin(o, sect(u), u, ang + (r() - 0.5) * 0.05, eyeAt); strand(roadX(u) + at.x + side * 0.05, at.y + 0.35, local(u) - at.fwd, long * (0.2 + r() * 0.95), 0.035 + r() * r() * 0.12, side, clamp(tone * 0.7 + r() * 0.4)); }
    };
    const many = LITE ? 0.4 : 1;
    for (const side of [-1, 1]) {
      for (let i = 0; i < 170 * many; i++) { const k = lerp(-1.15, 0.46, Math.pow(r(), 0.72)), s = lerp(h.launch, h.snout, k); clump(s, side, foldDepth(k) + 2.3 + 1.1 * noise2(s / 15, 5.5), 3 + r() * r() * 11, lerp(3.5, 17, r() * r()) * (1 - 0.6 * smooth(0.2, 0.46, k)) * lerp(0.55, 1, smooth(-1, -0.1, k)), 0.75); }
      for (let i = 0; i < 90 * many; i++) { const k = lerp(-1.3, 0.62, r()), s = lerp(h.launch, h.snout, k); clump(s, side, k < 0 ? 8.2 : 18 + r() * 12, 5 + r() * 7, 2.5 + r() * 7, 0.8); }
      for (let i = 0; i < 34 * many; i++) { const k = lerp(0.2, 0.9, r()), s = lerp(h.launch, h.snout, k), d = 4 + r() * 16; if (Math.abs(s - eyeAt.s) < 5 && d < 7) continue; clump(s, side, d, 3 + r() * 4, 1.2 + r() * 2.4, 0.5); }
    }
    const mg = new THREE.BufferGeometry(); mg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); mg.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3)); mg.setAttribute('color', new THREE.Float32BufferAttribute(C, 3)); mg.setAttribute('aSway', new THREE.Float32BufferAttribute(W, 1));
    const moss = new THREE.Mesh(mg, M.moss); moss.castShadow = true; moss.receiveShadow = true; group.add(moss);
    // eyes, sunk into their sockets
    const eye = eyeMaterial(), eb = sect(eyeAt.s);
    for (const side of [-1, 1]) { const m = new THREE.Mesh(new THREE.SphereGeometry(EYE_R * 1.16, 48, 32), eye); m.position.set(roadX(eyeAt.s) + side * (eb.rx - EYE_R * 0.98), eyeAt.y, local(eyeAt.s)); m.rotation.y = side > 0 ? 0 : Math.PI; group.add(m); }
    // spires waiting under the road
    const spires = h.spires.map((p, i) => { const m = new THREE.Mesh(this.spires[i % 3], M.rock); p.x = roadX(p.s) + p.lat; p.y = ridgeHeight(p.s, p.lat); m.position.set(p.x, p.y - p.h - 6, local(p.s)); m.rotation.set(0, p.lat > 0 ? 0.3 : Math.PI - 0.3, 0); m.scale.set(p.r, p.h, p.r); m.castShadow = m.receiveShadow = true; m.visible = false; group.add(m); return m; });
    // pickups
    const crates = h.crates.map((c) => { c.x = roadX(c.s) + c.lat; c.y = ridgeHeight(c.s, c.lat); return c; });
    this.scene.add(group);
    const far = this.buildFar(h, rng(h.i * 31 + 7));
    return { h, group, eye, spires, crates, far, open: 0 };
  }

  // A small self-contained giant used as living scenery in the cloud sea
  makeDistantGiant() {
    const curve = (t) => ({ y: 30 * Math.sin(Math.PI * clamp(t * 1.12)) * (1 - t * 0.1) - 8 + (t > 0.72 ? -(t - 0.72) * 30 : 0) });
    const section = (s) => { const t = s / 100, k = (t - 0.62) / 0.38, tip = clamp((k - 0.8) / 0.2), rd = Math.sqrt(Math.max(0.0005, 1 - tip * tip)); return { top: curve(t).y + 6, k, rx: (k > 0 ? lerp(6.5, 8, smooth(0, 0.5, k)) - 3 * smooth(0.6, 1, k) : lerp(10, 6.5, smooth(0, 0.6, t))) * rd, ry: (k > 0 ? lerp(5.5, 6.4, smooth(0, 0.5, k)) - 3 * smooth(0.6, 1, k) : lerp(8, 5.5, smooth(0, 0.6, t))) * rd }; };
    const g = loft(section, even(0, 100, LITE ? 4 : 2.5), () => 0, (s) => -s, LITE ? 22 : 36); fill(g, 'aTop', 0); g.translate(0, 0, 60);
    const horns = []; for (const side of [-1, 1]) for (const [z, y, size, rx] of [[-6, 24, 24, -0.5], [4, 27, 15, -0.2]]) { const a = (side > 0 ? this.antler : this.antlerL).clone(); a.scale(size, size, size); a.rotateX(rx); a.translate(side * 4.5, y, z); horns.push(a); }
    return { body: g, horns: mergeGeometries(horns) };
  }

  buildFar(h, r) {
    const g = new THREE.Group(), swimmers = [];
    // forested mountains rising out of the clouds, kept clear of the jump cameras
    const spots = [[h.end + 95 + r() * 30, -(152 + r() * 14), 160, 205 + r() * 30], [h.start + h.len * (0.3 + r() * 0.2), (r() < 0.5 ? -1 : 1) * (430 + r() * 260), 150 + r() * 120, 90 + r() * 120], [h.start + h.len * 0.62, (h.i % 2 ? -1 : 1) * (330 + r() * 240), 120 + r() * 90, 70 + r() * 80]];
    for (const [s, lat, R, H] of spots) {
      const A = LITE ? 96 : 170, B = LITE ? 48 : 84, P = [], I = [], seed = r() * 99, hAt = (x, z) => { const d = Math.hypot(x, z) / R, b = Math.pow(Math.max(0, 1 - d), 1.25); return -85 + (H + 55) * (b * (0.70 + 0.55 * ridged(x / (R * 0.5) + seed, z / (R * 0.5), 5))) + (10 * fbm(x / 17, z / 17 + seed, 4) + 15 * (ridged(x / 31 + seed, z / 31, 4) - 0.5)) * smooth(0, 0.2, b); };
      for (let i = 0; i <= B; i++) for (let j = 0; j <= A; j++) { const a = j / A * 6.28318, d = Math.pow(i / B, 1.1) * R; const x = Math.cos(a) * d, z = Math.sin(a) * d; P.push(x, hAt(x, z), z); if (i < B && j < A) { const o = i * (A + 1) + j; I.push(o, o + 1, o + A + 1, o + 1, o + A + 2, o + A + 1); } }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setIndex(I); geo.computeVertexNormals(); plain(geo); geo.attributes.aTop.array.fill(1);
      const m = new THREE.Mesh(geo, this.M.earth); const X = roadX(s) + lat; m.position.set(X, 0, -s); g.add(m);
      const main = R === 160, list = []; for (let k = 0; k < (LITE ? 1800 : main ? 17000 : 4000); k++) { const a = r() * 6.28, d = Math.sqrt(r()) * R * 0.85, x = Math.cos(a) * d, z = Math.sin(a) * d, y = hAt(x, z); const st = Math.hypot(hAt(x + 2, z) - y, hAt(x, z + 2) - y) / 2; if (y < CLOUD_Y - 8 || st > (main ? 4.6 : 2.3) || noise2(x / 34 + seed, z / 34) < (main ? -0.93 : -0.62) || (main && r() > 0.25 + st * 0.36)) continue; list.push([x, y - 1.2, z, 8 + r() * 8, r()]); }
      const t = this.inst(this.treeFar, this.M.tree, list.length, false); t.receiveShadow = false; list.forEach((k, i) => { set(t, i, X + k[0], k[1], -s + k[2], 0, k[4] * 6, 0, k[3] * 1.2, k[3], k[3] * 1.2); const v = 0.6 + k[4] * 0.5; t.setColorAt(i, col.setRGB(v, v, v * 0.92)); }); t.computeBoundingSphere(); g.add(t);
    }
    for (let k = 0; k < 4; k++) {
      const s = h.start + h.len * (0.16 + k * 0.25 + r() * 0.1), side = k % 2 ? 1 : -1, lat = side * (150 + r() * 260), n = new THREE.Group();
      const b = new THREE.Mesh(this.distant.body, this.M.hide), a = new THREE.Mesh(this.distant.horns, this.M.antler); n.add(b, a);
      const back = this.inst(this.treeLo, this.M.tree, 46, false); for (let q = 0; q < 46; q++) { const t = 0.12 + r() * 0.42, x = (r() - 0.5) * 11, hh = 4 + r() * 5; set(back, q, x, 30 * Math.sin(Math.PI * Math.min(1, t * 1.12)) * (1 - t * 0.1) - 3 - Math.abs(x) * 0.3, 60 - t * 100, 0, r() * 6, 0, hh, hh, hh); back.setColorAt(q, col.setRGB(0.8, 0.8, 0.75)); } back.computeBoundingSphere(); n.add(back);
      n.scale.setScalar(0.75 + r() * 0.7); n.position.set(roadX(s) + lat, CLOUD_Y - 4, -s); n.rotation.y = (r() - 0.5) * 1.6; g.add(n);
      swimmers.push({ n, x: n.position.x, z: n.position.z, p: r() * 6, v: 2 + r() * 2.5 });
    }
    this.scene.add(g); return { g, swimmers };
  }

  // Which chunks and giants should exist around position s; build at most one per call
  update(s, time, instant = false) {
    const c0 = Math.floor(s / CH);
    let built = 0;
    for (let k = 0; k <= AHEAD; k++) { const c = c0 + k; if (c >= 0 && !this.chunks.has(c)) { this.chunks.set(c, this.buildChunk(c)); if (++built >= 1 && !instant) break; } }
    if (instant || !built) for (let c = c0 - 1; c >= Math.max(0, c0 - BEHIND); c--) if (!this.chunks.has(c)) { this.chunks.set(c, this.buildChunk(c)); if (!instant) { built++; break; } }
    for (const [c, k] of this.chunks) {
      if (c < c0 - BEHIND - 1 || c > c0 + AHEAD + 2) { this.drop(k.group); this.chunks.delete(c); continue; }
      const d = Math.min(Math.abs(c * CH - s), Math.abs((c + 1) * CH - s)); const near = d < 34 || (s >= c * CH && s <= (c + 1) * CH);
      const q = this.reach, m = 170 * q, rk = near || d < 60 * q;
      k.hi.visible = near; k.mid.visible = !near && d < m; k.lo.visible = !near && d >= m; k.casters.visible = d < m; k.rockHi.visible = rk; k.rockLo.visible = !rk; if (k.grass) k.grass.visible = d < 230 * q; k.small.visible = d < (LITE ? 200 : 330) * q;
    }
    const i0 = haulAt(s).i;
    for (const i of [i0, i0 + 1, i0 - 1]) if (i >= 0 && !this.giants.has(i) && (instant || !built)) { this.giants.set(i, this.buildGiant(getHaul(i))); built++; if (!instant) break; }
    for (const [i, g] of this.giants) {
      if (i < i0 - 1 || i > i0 + 2) { this.drop(g.group); this.drop(g.far.g); this.giants.delete(i); continue; }
      for (const w of g.far.swimmers) { w.n.position.y = CLOUD_Y - 7 + Math.sin(time * 0.22 + w.p) * 5; w.n.rotation.x = Math.sin(time * 0.22 + w.p + 1.4) * 0.06; w.n.position.x = w.x - Math.sin(w.n.rotation.y) * Math.sin(time * 0.05 + w.p) * 30; w.n.position.z = w.z - Math.cos(w.n.rotation.y) * Math.sin(time * 0.05 + w.p) * 30; }
    }
  }

  drop(g) {
    this.scene.remove(g);
    const keep = new Set([...this.treeHi, this.treeMid, this.treeLo, ...this.rocks, ...this.rocksLo, ...this.pebbles, ...this.spires, this.grass, this.antler, this.antlerL, this.brow, this.browL, this.horn, this.treeFar, this.distant.body, this.distant.horns]);
    g.traverse((o) => { if (o.isInstancedMesh) o.dispose(); if (o.geometry && !keep.has(o.geometry)) o.geometry.dispose(); });
  }

  // Solid things close to position s
  *solids(s) {
    const c = Math.floor(s / CH);
    for (const k of [c, c + 1, c - 1]) { const ch = this.chunks.get(k); if (ch) for (const o of ch.near) if (Math.abs(o.s - s) < 9) yield o; }
    for (const g of this.giants.values()) for (const p of g.h.spires) if (p.up > 0.3 && Math.abs(p.s - s) < 10) yield { s: p.s, x: p.x, z: -p.s, r: p.r * 1.15, spire: true };
  }
}
