// The world is an endless chain of "hauls". Each haul is: a steep landing slope, a winding
// ridge, a row of erupting spires, a climb up a stone giant's neck, and a leap over its head.
// The road always runs towards -z, so position along it is simply s = -z.
import { clamp, lerp, smooth, noise2, fbm, ridged, rng } from './noise.js';

export const LAND = 48;          // height of the landing lip above the ridge
export const CLOUD_Y = -34;      // rough top of the cloud sea
const CLIMB = 0.68;              // tan(34 deg)
const CLIMB_EASE = 45, CLIMB_HOLD = 60;
export const CLIMB_LEN = CLIMB_EASE + CLIMB_HOLD;

const haulCache = [];

function makeHaul(i) {
  const r = rng(i * 77 + 1234);
  const start = i === 0 ? 0 : getHaul(i - 1).end;
  const x0 = i === 0 ? 0 : getHaul(i - 1).x1;
  const gap = 58 + Math.min(i, 7) * 2.2;                // launch point to landing lip
  const len = Math.round((i === 0 ? 880 : 960) + r() * 160);
  const end = start + len;
  const launch = len - gap;                              // local coordinates (u)
  const climb = launch - CLIMB_LEN;
  const snout = len - 13;
  const x1 = x0 + (r() - 0.5) * 130;
  const n = len + 3;
  const top = new Float32Array(n), cx = new Float32Array(n);
  const wiggle = 15 + Math.min(i, 6) * 2.2, hills = 4.6 + Math.min(i, 5) * 0.5;

  // Integrate the designed slope
  const slope = (u) => {
    if (u < 52) return -0.5;
    if (u < 140) return -0.5 * (1 - (u - 52) / 88);
    if (u < climb) return 0;
    if (u < climb + CLIMB_EASE) return CLIMB * (u - climb) / CLIMB_EASE;
    if (u < launch) return CLIMB;
    const k = u - launch, h = snout - launch;
    if (k < 26) return lerp(CLIMB, -0.72, k / 26);
    if (k < h * 0.6) return -0.72;
    if (k < h * 0.7) return lerp(-0.72, -0.12, (k - h * 0.6) / (h * 0.1));   // the brow juts out...
    if (k < h * 0.77) return -2.5;                                             // ...and hooks down to the snout
    return lerp(-1.0, -2.6, clamp((k - h * 0.77) / (h * 0.23)));
  };
  let y = LAND;
  for (let u = 0; u < n; u++) {
    const env = smooth(110, 230, u) * (1 - smooth(climb - 130, climb - 25, u));
    const s = start + u;
    top[u] = y + env * (hills * noise2(s / 150, 3.1) + 1.7 * noise2(s / 58, 8.7));
    const bend = smooth(120, 300, u) * (1 - smooth(climb - 200, climb - 40, u));
    cx[u] = lerp(x0, x1, smooth(160, climb - 70, u)) + bend * wiggle * (noise2(s / 128, 21.4) + 0.35 * noise2(s / 61, 40.2));
    y += slope(u + 0.5);
  }

  const haul = { i, start, len, end, gap, x0, x1, top, cx, launch: start + launch, climb: start + climb, snout: start + snout };

  // Spires that burst out of the ground as you approach the giant
  haul.spires = [];
  const count = 9 + Math.min(i, 5);
  for (let k = 0; k < count; k++) {
    const s = haul.climb - 215 + (k / count) * 235 + r() * 9;
    const side = k % 2 ? 1 : -1;
    haul.spires.push({ s, lat: side * (10.5 + r() * 5), h: 15 + r() * 15, r: 2.3 + r() * 1.5, lean: side * (0.02 + r() * 0.2), rot: r() * 6.28, up: 0, fired: false });
  }

  // Boulders: mostly beside the road, creeping onto it as hauls get harder
  haul.rocks = [];
  for (let s = start + 170; s < haul.climb - 20; s += 9 + r() * 12) {
    const side = r() < 0.5 ? -1 : 1;
    const onRoad = i > 0 && r() < Math.min(0.05 + i * 0.025, 0.2);
    const lat = side * (onRoad ? 2.2 + r() * 2.4 : 7.5 + Math.pow(r(), 1.6) * 9);
    const size = onRoad ? 0.75 + r() * 0.45 : 0.5 + Math.pow(r(), 2.4) * 2.6;
    haul.rocks.push({ s, lat, r: size, rot: r() * 6.28, kind: (r() * 3) | 0, solid: size > 0.7 });
  }

  // Lost cargo waiting to be collected
  haul.crates = [];
  for (let k = 0; k < 3; k++) {
    haul.crates.push({ s: lerp(start + 260, haul.climb - 60, (k + 0.3 + r() * 0.4) / 3), lat: (r() - 0.5) * 8, taken: false });
  }
  return haul;
}

export function getHaul(i) {
  if (i < 0) i = 0;
  while (haulCache.length <= i) haulCache.push(makeHaul(haulCache.length));
  return haulCache[i];
}

let last = 0;
export function haulAt(s) {
  if (s < 0) return getHaul(0);
  while (last > 0 && getHaul(last).start > s) last--;
  while (getHaul(last).end <= s) last++;
  return getHaul(last);
}

export function resetTrack() {
  for (const h of haulCache) {
    for (const c of h.crates) c.taken = false;
    for (const p of h.spires) { p.up = 0; p.fired = false; }
    for (const r of h.rocks) r.hit = 0;
  }
}

function sample(arr, u) {
  const n = arr.length;
  u = clamp(u, 0, n - 1.001);
  const i = u | 0, f = u - i;
  const p1 = arr[i], p2 = arr[i + 1], p0 = i > 0 ? arr[i - 1] : 2 * p1 - p2, p3 = i + 2 < n ? arr[i + 2] : 2 * p2 - p1;
  return p1 + 0.5 * f * (p2 - p0 + f * (2 * p0 - 5 * p1 + 4 * p2 - p3 + f * (3 * (p1 - p2) + p3 - p0)));
}

export const roadX = (s) => { const h = haulAt(s); return sample(h.cx, s - h.start); };
export const roadY = (s) => { const h = haulAt(s); return sample(h.top, s - h.start); };

// Height of the earth ridge (not the giant) along its centre
function ridgeTop(h, s) {
  let y = sample(h.top, s - h.start);
  const d = s - (h.climb + 26);
  if (d > 0) y -= d * d * 0.034 + d * 0.15;
  const q = h.end - s;                                  // cliff face below the next landing lip
  if (q < 34) y = Math.max(y, LAND - 0.6 * q - Math.pow(q / 10, 2.1) * 13);
  return y;
}

export function ridgeHeight(s, lat) {
  const h = haulAt(s);
  let y = ridgeTop(h, s);
  if (y < -115) return -120;
  const a = Math.abs(lat), side = lat < 0 ? 11.5 : 47.5;
  const u = s - h.start;
  const landing = (1 - smooth(60, 190, u)) + smooth(len34(h), h.end, s);
  const w = 7.9 + 2.5 * noise2(s / 55, side) + 5 * landing;
  // Wheel ruts and road crown
  if (a < 5) {
    const q = (a - 1.05) / 0.4;
    y -= 0.1 * Math.exp(-q * q);
  }
  const verge = smooth(3.4, 8, a);
  if (verge > 0) y += verge * (0.42 * noise2(lat / 4.3, s / 5.7) + 0.55 * noise2(lat / 12, s / 15) + 0.18);
  const d = a - w;
  if (d > 0) {
    const k = 1.0 + 0.3 * noise2(s / 85, side + 5);
    y -= k * d * d / (d + 4.5);
    const m = Math.min(d * 0.7, 19);
    y += (ridged(lat / 34 + side, s / 27, 3) - 0.6) * m * 1.75;
    y += fbm(lat / 8, s / 8, 2) * Math.min(d * 0.3, 3);
  }
  return y;
}
const len34 = (h) => h.end - 34;

// --- The giant ---------------------------------------------------------------------------
export const beastStart = (h) => h.climb - 24;
export function beastSection(h, s) {
  const neck0 = beastStart(h);
  if (s < neck0 || s > h.snout) return null;
  const k = (s - h.launch) / (h.snout - h.launch);      // <0 on the neck, 0..1 over the head
  const top = sample(h.top, s - h.start) - (1 - smooth(neck0, h.climb + 14, s)) * 1.6;
  let rx, ry;
  if (k < 0) { rx = lerp(13, 10.5, smooth(h.climb, h.launch - 20, s)); ry = lerp(11, 8.2, smooth(h.climb, h.launch, s)); }
  else {
    rx = k < 0.62 ? lerp(10.5, 14, smooth(0.1, 0.55, k)) : lerp(14, 8.6, smooth(0.62, 0.92, k));
    ry = k < 0.5 ? lerp(8.2, 10.5, smooth(0, 0.5, k)) : lerp(10.5, 6.4, smooth(0.58, 0.95, k));
    const tip = clamp((k - 0.89) / 0.11);
    const round = Math.sqrt(Math.max(0.0004, 1 - tip * tip));
    rx *= lerp(1, round, 0.96); ry *= lerp(1, round, 0.96);
  }
  return { top, rx, ry, k };
}
const P = 3.2;
export function beastHeight(s, lat) {
  const h = haulAt(s);
  const b = beastSection(h, s);
  if (!b) return -999;
  const q = Math.abs(lat) / b.rx;
  if (q >= 1) return -999;
  return b.top - b.ry * (1 - Math.pow(1 - Math.pow(q, P), 1 / P));
}
export const superCos = (c) => Math.sign(c) * Math.pow(Math.abs(c), 2 / P);

// Ground height at a world position: whatever is higher, earth or giant
export function groundAt(x, z) {
  const s = -z, lat = x - roadX(s);
  return Math.max(ridgeHeight(s, lat), beastHeight(s, lat));
}
export function onBeast(x, z) {
  const s = -z, lat = x - roadX(s);
  return beastHeight(s, lat) > ridgeHeight(s, lat);
}
export function groundNormal(x, z, out, e = 0.45) {
  const hx = groundAt(x + e, z) - groundAt(x - e, z), hz = groundAt(x, z + e) - groundAt(x, z - e);
  out.set(-hx, 2 * e, -hz).normalize();
  return out;
}
