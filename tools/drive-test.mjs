// Headless check: the autopilot drives several hauls and reports jumps, landings and falls.
import { LorryBody, autopilot } from '../src/physics.js';
import * as T from '../src/track.js';
const noBoost = process.argv.includes('--no-boost');
const b = new LorryBody(); b.place(175, 20);
const inp = { steer: 0, throttle: 1, brake: 0, pitch: 0 };
let tm = 0, falls = 0, maxLat = 0; const dt = 1 / 120;
for (let i = 0; i < 120 * 200; i++) {
  autopilot(b, inp); if (noBoost) inp.boost = false;
  b.step(dt, inp); tm += dt;
  const s = -b.pos.z, h = T.haulAt(s), lat = b.pos.x - T.roadX(s);
  if (b.contacts) maxLat = Math.max(maxLat, Math.abs(lat));
  for (const e of b.events) if ((e.type === 'land' && e.air > 1) || (e.type === 'scrape' && e.impact > 6)) console.log(tm.toFixed(1), 'haul', h.i, 'u', (s - h.start).toFixed(0), e.type, 'impact', e.impact.toFixed(1), 'tilt', ((e.tilt || 0) * 57).toFixed(0), 'air', (e.air || 0).toFixed(2), 'dist', (e.dist || 0).toFixed(0));
  b.events.length = 0;
  if (i % 600 === 0 || Math.abs(s - h.launch) < 0.15) console.log(tm.toFixed(1), 'haul', h.i, 'u', (s - h.start).toFixed(0), 'kmh', (b.speed * 3.6).toFixed(0), 'y', b.pos.y.toFixed(1), 'lat', lat.toFixed(1), 'wheels', b.contacts, 'up', b.up.y.toFixed(2));
  if (b.pos.y < -45 || b.tumble > 2) { console.log('FELL', tm.toFixed(1), 'u', (s - h.start).toFixed(0), 'lat', lat.toFixed(1), 'tumble', b.tumble.toFixed(1)); b.place(h.start + 30, 20); if (++falls > 4) break; }
}
console.log('falls', falls, 'max offset from road', maxLat.toFixed(1));
