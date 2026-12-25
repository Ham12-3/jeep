import * as THREE from 'three';
import { clamp, lerp, damp, smooth, noise2, LITE } from './noise.js';
import { haulAt, getHaul, resetTrack, roadX, roadY, groundAt, onBeast, CLOUD_Y } from './track.js';
import { LorryBody, autopilot, RIDE, WHEELS } from './physics.js';
import { createMaterials, shared } from './materials.js';
import { createLorry } from './lorry.js';
import { World } from './world.js';
import { Renderer, LOWEST } from './render.js';
import { Sound } from './audio.js';

const $ = (s) => document.querySelector(s);
const FULL_LOAD = 8;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const store = { get: () => { try { return +localStorage.getItem('ridgeback-best') || 0; } catch { return 0; } }, set: (v) => { try { localStorage.setItem('ridgeback-best', v); } catch { /* private mode */ } } };

const R = new Renderer($('#c')); if (calm) R.blur = 0.25;
const cam = R.camera, body = new LorryBody(), sound = new Sound();
let world, lorry, pickupMesh = [];
const G = { state: 'loading', time: 0, cargo: FULL_LOAD, pay: 0, shownPay: 0, hauls: 0, longest: 0, haul: 0, slow: 1, trauma: 0, fade: 0, fadeTo: 1, respawn: 0, shot: 'chase', shotT: 0, cine: true, launched: -1, groaned: -1, airS: 0, airM: 0, airHold: 0, msgT: 0, hit: 0 };
const input = { steer: 0, throttle: 0, brake: 0, handbrake: false, boost: false, pitch: 0 };
const keys = new Set(), touch = { steer: 0 }, pads = {}, coarseNow = () => matchMedia('(pointer: coarse)').matches;
const buzz = (ms) => { if (!calm && coarseNow()) try { navigator.vibrate?.(ms); } catch { /* not allowed here */ } };
const v1 = new THREE.Vector3(), v2 = new THREE.Vector3(), v3 = new THREE.Vector3();

// --- interface ---------------------------------------------------------------------------
const ui = { cargo: $('#cargo'), haul: $('#haul'), pay: $('#pay b'), air: $('#air'), airS: $('#airS'), airM: $('#airM'), slope: $('#slope'), slopeN: $('#slope b'), slopeL: $('#slope .lbl'), speed: $('#speed'), speedN: $('#speed b'), bar: $('#bar i'), turbo: $('#turbo i'), turboBox: $('#turbo'), left: $('#left'), unit: $('#unit'), msg: $('#msg'), screen: $('#screen'), go: $('#go'), stats: $('#stats'), blurb: $('#blurb') };
for (let i = 0; i < FULL_LOAD; i++) ui.cargo.append(document.createElement('i'));
const text = (el, t) => { if (el._t !== t) { el._t = t; el.textContent = t; } };
function say(a, b = '', secs = 2.2) { ui.msg.firstElementChild.textContent = a; ui.msg.lastElementChild.textContent = b; ui.msg.classList.add('on'); G.msgT = secs; }
function showCargo() { [...ui.cargo.children].forEach((e, i) => e.classList.toggle('on', i < G.cargo)); ui.cargo.setAttribute('aria-label', `${G.cargo} of ${FULL_LOAD} crates on board`); lorry.setCargo(G.cargo); text(ui.left, String(G.cargo)); text(ui.unit, G.cargo === 1 ? 'crate' : 'crates'); ui.left.parentElement.classList.toggle('hot', G.cargo <= 2); }
const plural = (n) => `${n} crate${n === 1 ? '' : 's'}`;

// --- cargo ---------------------------------------------------------------------------------
const loose = [];
function loseCargo(n, why) {
  if (G.state !== 'drive') return 0;
  n = Math.min(n, G.cargo); if (!n) return 0;
  for (let i = 0; i < n; i++) {
    G.cargo--; const c = lorry.crates[G.cargo], m = new THREE.Mesh(lorry.crateGeo, lorry.materials.crate); c.getWorldPosition(m.position); c.getWorldQuaternion(m.quaternion); m.castShadow = true;
    m.userData = { v: body.vel.clone().multiplyScalar(0.8).addScaledVector(body.right, (Math.random() - 0.5) * 9).add(v1.set(0, 4 + Math.random() * 4, 0)), w: new THREE.Vector3((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 6, (Math.random() - 0.5) * 9), t: 0 };
    R.scene.add(m); loose.push(m);
  }
  showCargo(); sound.crunch(); buzz([40, 40, 60]);
  if (why) say(why, `${plural(n)} lost`);
  if (G.cargo === 0) { G.state = 'ending'; G.endT = 1.6; }
  return n;
}
function stepLoose(dt) {
  for (let i = loose.length - 1; i >= 0; i--) {
    const m = loose[i], u = m.userData; u.t += dt; u.v.y -= 12 * dt; m.position.addScaledVector(u.v, dt);
    const g = groundAt(m.position.x, m.position.z) + 0.45; if (m.position.y < g && m.position.y > g - 5) { m.position.y = g; u.v.y = Math.abs(u.v.y) * 0.34; u.v.x *= 0.8; u.v.z *= 0.8; u.w.multiplyScalar(0.75); }
    const w = u.w.length(); if (w > 0.05) m.quaternion.premultiply(new THREE.Quaternion().setFromAxisAngle(v1.copy(u.w).divideScalar(w), w * dt));
    if (u.t > 7 || m.position.y < -70) { R.scene.remove(m); loose.splice(i, 1); }
  }
}

// --- flow ------------------------------------------------------------------------------------
function begin() {
  if (G.state === 'loading') return;
  sound.start(); resetTrack();
  Object.assign(G, { state: 'drive', cargo: FULL_LOAD, pay: 0, shownPay: 0, hauls: 0, longest: 0, haul: 0, launched: -1, groaned: -1, shot: 'chase', slow: 1, fade: 0, fadeTo: 1, respawn: 0, airHold: 0, trauma: 0 });
  body.boost = 1; body.place(178, 12); body.events.length = 0; world.update(178, G.time, true); camReset(); showCargo();
  ui.screen.classList.add('off'); ui.screen.inert = true; $('#hud').hidden = false; showTouch(true); extras();
  text(ui.haul, 'Haul 1'); say('Haul 1', 'Leap the giant with your load on board', 3); $('#go').blur();
}
// Buttons that only make sense on some of the menu screens
function extras(on) { $('#share').hidden = on !== 'title' && on !== 'over'; $('#tow').hidden = on !== 'paused' || G.cargo < 2; $('#mute').hidden = on !== 'paused' && on !== 'title'; $('#hint').hidden = on === 'over'; }
function showTouch(on) { $('#touch').hidden = !on || !coarseNow(); touch.steer = 0; touch.brake = touch.boost = false; for (const e of document.querySelectorAll('#touch .on')) e.classList.remove('on'); $('#wheel i').style.transform = ''; }
const LINK = 'https://ridgeback-haulage.vercel.app/';
async function share() {
  const words = G.state === 'over' && G.pay ? `I earned £${G.pay.toLocaleString('en-GB')} hauling crates over sleeping giants in Ridgeback Haulage. Beat that:` : 'Ridgeback Haulage: drive a lorry along the backs of sleeping giants. Free in your browser:', b = $('#share');
  if (navigator.share && coarseNow()) try { await navigator.share({ title: 'Ridgeback Haulage', text: words, url: LINK }); return; } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(`${words} ${LINK}`); b.textContent = 'Link copied'; } catch { b.textContent = 'ridgeback-haulage.vercel.app'; }
  setTimeout(() => { b.textContent = 'Share'; }, 2600);
}
function finish() {
  G.state = 'over'; const best = Math.max(store.get(), G.pay), fresh = G.pay > store.get(); store.set(best);
  $('h1').textContent = 'Load lost'; ui.blurb.textContent = fresh ? 'That is your best run yet.' : 'The giants keep what you drop.';
  ui.stats.hidden = false; ui.stats.replaceChildren(...[['Earned', '£' + G.pay.toLocaleString('en-GB')], ['Giants cleared', G.hauls], ['Longest leap', Math.round(G.longest) + ' m'], ['Best run', '£' + best.toLocaleString('en-GB')]].flatMap(([a, b]) => { const t = document.createElement('dt'), d = document.createElement('dd'); t.textContent = a; d.textContent = b; return [t, d]; }));
  ui.go.textContent = 'Load up again'; extras('over'); ui.screen.classList.remove('off'); ui.screen.inert = false; $('#hud').hidden = true; showTouch(false); ui.go.focus({ preventScroll: true });
}
function pause(on) {
  if (on && G.state === 'drive') { G.state = 'paused'; $('#hud').hidden = true; showTouch(false); sound.hold(true); extras('paused'); $('h1').textContent = 'Paused'; ui.blurb.textContent = 'The giants will wait.'; ui.stats.hidden = true; ui.go.textContent = 'Carry on'; ui.screen.classList.remove('off'); ui.screen.inert = false; ui.go.focus({ preventScroll: true }); }
  else if (!on && G.state === 'paused') { G.state = 'drive'; $('#hud').hidden = false; sound.hold(false); showTouch(true); extras(); ui.screen.classList.add('off'); ui.screen.inert = true; ui.go.blur(); }
}
function recover(cost, why) {
  if (G.respawn > 0 || G.state !== 'drive') return;
  if (cost) loseCargo(cost, why); if (G.state === 'drive') { G.respawn = 0.55; G.fadeTo = 0; }
}
function putBack() {
  let s = -body.pos.z; const h = haulAt(s);
  s = s > h.climb - 130 ? h.climb - 130 : Math.max(s - 25, h.i ? h.start + 70 : 175);
  body.place(s, 17); body.boost = Math.max(body.boost, 0.75); G.launched = -1; G.shot = 'chase'; G.fadeTo = 1; world.update(s, G.time, true); camReset();
}

ui.go.addEventListener('click', () => (G.state === 'paused' ? pause(false) : begin()));
addEventListener('keydown', (e) => {
  const k = e.code; if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(k) && G.state === 'drive') e.preventDefault();
  if (e.repeat) return; keys.add(k);
  if (k === 'KeyM') say(mute() ? 'Sound off' : 'Sound on', '', 1);
  if (k === 'KeyP' || k === 'Escape') pause(G.state === 'drive');
  if (G.state === 'title' && k === 'Enter' && document.activeElement !== ui.go) begin();
  if (G.state !== 'drive') return;
  if (k === 'KeyH') honk(); if (k === 'KeyR') recover(1, 'Towed back'); if (k === 'KeyC') { G.cine = !G.cine; say(G.cine ? 'Jump cameras on' : 'Jump cameras off', '', 1.2); }
});
addEventListener('keyup', (e) => keys.delete(e.code)); addEventListener('blur', () => { keys.clear(); pause(true); });
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(true); });
const mute = () => { const off = sound.toggle(); $('#mute').textContent = off ? 'Sound: off' : 'Sound: on'; return off; }, honk = () => { sound.horn(); G.honk = 1; };
$('#share').addEventListener('click', share); $('#mute').addEventListener('click', mute); $('#tow').addEventListener('click', () => { pause(false); recover(1, 'Towed back'); });
$('#tPause').addEventListener('click', () => pause(true)); $('#tHorn').addEventListener('pointerdown', (e) => { e.preventDefault(); honk(); });
$('#c').addEventListener('webglcontextlost', () => { G.manual = true; $('h1').textContent = 'Picture lost'; ui.blurb.textContent = 'Your device ran short of graphics memory.'; ui.go.textContent = 'Reload the game'; ui.go.onclick = () => location.reload(); extras(); ui.screen.classList.remove('off'); ui.screen.inert = false; });
{ // steering pad: how far the thumb sits from the middle is how hard the lorry turns
  const w = $('#wheel'), knob = $('#wheel i'); let id = null;
  const move = (e) => { if (e.pointerId !== id) return; const r = w.getBoundingClientRect(), k = clamp((e.clientX - r.left - r.width / 2) / (r.width * 0.36), -1, 1); touch.steer = Math.abs(k) < 0.08 ? 0 : Math.sign(k) * Math.pow(Math.abs(k), 1.35); knob.style.transform = `translateX(${(k * r.width * 0.33).toFixed(1)}px)`; w.setAttribute('aria-valuenow', Math.round(touch.steer * 100)); };
  const end = (e) => { if (e.pointerId !== id) return; id = null; touch.steer = 0; knob.style.transform = ''; w.classList.remove('on'); w.setAttribute('aria-valuenow', 0); };
  w.addEventListener('pointerdown', (e) => { e.preventDefault(); id = e.pointerId; try { w.setPointerCapture(id); } catch { /* already gone */ } w.classList.add('on'); move(e); });
  w.addEventListener('pointermove', move); for (const t of ['pointerup', 'pointercancel', 'lostpointercapture']) w.addEventListener(t, end);
}
addEventListener('contextmenu', (e) => { if (coarseNow()) e.preventDefault(); });
for (const b of document.querySelectorAll('#touch [data-k]')) { pads[b.dataset.k] = b; const set = (on) => (e) => { e.preventDefault(); touch[b.dataset.k] = on; b.classList.toggle('on', on); }; b.addEventListener('pointerdown', set(true)); for (const t of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(t, set(false)); }

function readInput() {
  const d = (...k) => k.some((c) => keys.has(c)), coarse = !$('#touch').hidden;
  const up = d('KeyW', 'ArrowUp'), down = d('KeyS', 'ArrowDown') || touch.brake;
  input.steer = clamp((d('KeyD', 'ArrowRight') ? 1 : 0) - (d('KeyA', 'ArrowLeft') ? 1 : 0) + touch.steer, -1, 1);
  if (coarse) { const fly = !body.contacts && body.airTime > 0.35; text(pads.brake, fly ? 'Nose up' : 'Brake'); text(pads.boost, fly ? 'Nose down' : 'Turbo'); }
  input.throttle = up || d('ShiftLeft', 'ShiftRight') || touch.boost || (coarse && !down) ? 1 : 0; input.brake = down ? 1 : 0; input.handbrake = d('Space'); input.boost = d('ShiftLeft', 'ShiftRight') || !!touch.boost;
  input.pitch = (down ? 1 : 0) - (up || (coarse && touch.boost) ? 1 : 0);
  // light lane help so the lorry is happy on a keyboard
  if (!input.steer && body.contacts && body.speed > 8) { const s = -body.pos.z, dx = roadX(s + 4) - roadX(s - 4), e = Math.atan2(dx, 8) - Math.atan2(body.fwd.x, -body.fwd.z); input.steer = clamp(e * 1.6, -0.35, 0.35); }
}

// --- things that happen on the road ----------------------------------------------------------
const dustCol = (g, k = 1) => (g ? [0.66 * k, 0.42 * k, 0.24 * k] : [0.55 * k, 0.375 * k, 0.235 * k]);
function burst(x, y, z, n, spread, up, size, a = 0.5) { for (let i = 0; i < n; i++) { const q = Math.random() * 6.28, d = Math.random(), [r, g, b] = dustCol(false, 0.8 + Math.random() * 0.35); R.puff({ x: x + Math.cos(q) * d * spread * 0.5, y: y + Math.random(), z: z + Math.sin(q) * d * spread * 0.5, vx: Math.cos(q) * spread * d * 1.5, vy: up * (0.2 + Math.random()), vz: Math.sin(q) * spread * d * 1.5, size: size * (0.6 + Math.random() * 0.7), grow: size * 1.5, life: 1.3 + Math.random() * 1.8, a: a * (0.5 + Math.random() * 0.5), r, g, b, drag: 1.7 }); } }
function debris(x, y, z, n, up) { for (let i = 0; i < n; i++) R.puff({ x, y, z, vx: (Math.random() - 0.5) * 15, vy: up * (0.4 + Math.random()), vz: (Math.random() - 0.5) * 15, size: 0.08 + Math.random() * 0.24, grow: 0, life: 1.6 + Math.random(), a: 3, r: 0.2, g: 0.1, b: 0.055, grav: 13, drag: 0.1 }); }

let dustDebt = 0;
function effects(dt) {
  const s = -body.pos.z, sp = body.speed;
  if (body.contacts && sp > 4) {
    dustDebt += dt * clamp(sp / 30, 0, 1.3) * 78 * (input.handbrake || input.brake ? 1.5 : 1);
    while (dustDebt > 1) {
      dustDebt--; const i = 2 + ((Math.random() * 4) | 0), w = body.wheels[i]; if (!w.contact) continue;
      v1.set(WHEELS[i].x, -0.24 - w.len - 0.45, WHEELS[i].z + 0.4).applyQuaternion(body.quat).add(body.pos); const [r, g, b] = dustCol(false, 0.78 + Math.random() * 0.4), side = Math.sign(WHEELS[i].x);
      R.puff({ x: v1.x, y: v1.y + 0.2, z: v1.z, vx: body.vel.x * 0.32 + body.right.x * side * (1 + Math.random() * 2.4), vy: 0.9 + Math.random() * 2.2, vz: body.vel.z * 0.32, size: 0.35 + Math.random() * 0.4, grow: 1.7 + Math.random() * 1.5, life: 0.8 + Math.random() * 1.6, a: 0.2 + Math.random() * 0.2, r, g, b, drag: 1.5 });
    }
  }
  if ((body.boosting || body.throttle > 0.8) && Math.random() < dt * (body.boosting ? 48 : 12)) for (const x of [-1.02, 1.02]) { v1.set(x, 3.3 - RIDE, -1.86).applyQuaternion(body.quat).add(body.pos); const k = body.boosting ? 0.09 : 0.2; R.puff({ x: v1.x, y: v1.y, z: v1.z, vx: body.vel.x * 0.8, vy: 2.2, vz: body.vel.z * 0.8, size: 0.12, grow: 0.9, life: 0.6, a: body.boosting ? 0.5 : 0.22, r: k, g: k, b: k, drag: 1.1 }); }

  for (const g of world.giants.values()) {
    // spires punch up through the ground as the lorry comes near
    g.h.spires.forEach((p, i) => {
      if (!p.fired && s > p.s - 96 && s < p.s + 30 && G.state !== 'title-idle') { p.fired = true; G.trauma = Math.min(1, G.trauma + 0.3); if (i % 2 === 0) sound.rumble(); burst(p.x, p.y, -p.s, 15, 6, 8, 2.6, 0.55); debris(p.x, p.y + 1, -p.s, 9, 14); }
      if (p.fired && p.up < 1) { const was = p.up; p.up = Math.min(1, p.up + dt * 1.75); if (was < 0.5) burst(p.x, p.y, -p.s, Math.random() < dt * 40 ? 1 : 0, 6, 6, 2.6, 0.5); }
      const k = 1 - Math.pow(1 - p.up, 3), m = g.spires[i]; m.visible = p.up > 0; m.position.y = p.y - (1 - k) * (p.h + 6) - 1;
    });
    // the giant opens an eye when you climb its neck, and wider if you sound the horn
    const near = s > g.h.climb + 10 ? 1 : 0; g.open = damp(g.open, near ? (G.honk > 0 ? 1.15 : 0.92) : 0, 1.6, dt); const bl = Math.sin(G.time * 0.7 + g.h.i); g.eye.uniforms.uOpen.value = g.open * (bl > 0.985 ? 0.1 : 1);
    if (near && G.groaned < g.h.i && s < g.h.end) { G.groaned = g.h.i; sound.groan(); G.trauma = Math.min(1, G.trauma + 0.35); }
  }
  G.honk = Math.max(0, (G.honk || 0) - dt * 0.4);
}

function collide(dt) {
  G.hit -= dt; const s = -body.pos.z;
  if (body.pos.y - RIDE - groundAt(body.pos.x, body.pos.z) < 2.2) for (const o of world.solids(s)) {
    // test against three circles along the lorry
    for (const f of [2.9, 0, -2.9]) {
      const x = body.pos.x + body.fwd.x * f, z = body.pos.z + body.fwd.z * f, d = Math.hypot(x - o.x, z - o.z), min = o.r + 1.12;
      if (d < min) { const v = body.bump(o.x + body.pos.x - x, o.z + body.pos.z - z, d, min); if (G.hit <= 0 && v > 5 && G.respawn <= 0) { G.hit = 1.1; G.trauma = Math.min(1, G.trauma + 0.6); sound.thud(0.8); lorry.kick(2); burst(x, body.pos.y - 0.6, z, 12, 4, 4, 1.2); debris(x, body.pos.y, z, 10, 8); loseCargo(v > 17 ? 2 : 1, o.tree ? 'Hit a tree' : o.spire ? 'Hit a spire' : 'Hit a boulder'); } break; }
    }
  }
  for (const g of world.giants.values()) g.crates.forEach((c, i) => {
    if (c.taken || Math.abs(c.s - s) > 7 || Math.hypot(c.x - body.pos.x, -c.s - body.pos.z) > 3.4 || Math.abs(body.pos.y - c.y) > 4 || G.state !== 'drive') return;
    c.taken = true; sound.coin(); if (G.cargo < FULL_LOAD) { G.cargo++; showCargo(); say('Crate recovered', '', 1.3); } else { G.pay += 50; say('+£50', 'Full load, crate sold', 1.3); }
  });
}

function landed(e) {
  if (e.type === 'scrape') { if (e.impact > 7) { G.trauma = Math.min(1, G.trauma + 0.25); sound.thud(0.35); } return; }
  const k = clamp(e.impact / 16); if (e.air < 0.45) return;
  G.trauma = Math.min(1, G.trauma + k * 0.75); sound.thud(0.3 + k * 0.7); lorry.kick(1.5 + k * 4.5); if (k > 0.3) sound.hiss();
  burst(body.pos.x, body.pos.y - 1.1, body.pos.z, Math.round(6 + 22 * k), 7, 2.6, 1.3, 0.34);
  const s = -body.pos.z, h = haulAt(s); G.airS = e.air; G.airM = e.dist; G.airHold = 2.2;
  if (G.state !== 'drive' || G.respawn > 0 || body.pos.y < CLOUD_Y) return;
  if (e.air > 1) G.longest = Math.max(G.longest, e.dist);
  const crossed = h.i > G.haul && s - h.start < 200, deg = e.tilt * 57.3;
  if (deg > 24 && e.air > 0.9) loseCargo(deg > 42 ? 3 : 2, crossed ? null : 'Rough landing');
  else if (deg > 14 && e.air > 1.6) loseCargo(1, crossed ? null : 'Heavy landing');
  if (k > 0.25) buzz(25 + k * 50);
  if (crossed && G.state === 'drive') {
    G.hauls += h.i - G.haul; const clean = deg <= 14, pay = G.cargo * 50 * h.i * (clean ? 2 : 1); G.haul = h.i; G.pay += pay; if (clean) body.boost = 1; else body.boost = Math.min(1, body.boost + 0.4);
    say(clean ? 'Clean landing' : 'Giant cleared', `${plural(G.cargo)} delivered${clean ? ', double pay' : ''}: £${pay}`, 3); text(ui.haul, `Haul ${h.i + 1}`);
  }
}

// --- cameras -----------------------------------------------------------------------------------
const C = { yaw: 0, pitch: 0, pos: new THREE.Vector3(), look: new THREE.Vector3(), fov: 62, dist: 11, y: 0 };
function camReset() { C.yaw = Math.atan2(body.fwd.x, -body.fwd.z); C.pitch = Math.asin(clamp(body.fwd.y, -1, 1)); C.y = body.pos.y; R.first = true; C.cut = true; }
function chase(dt) {
  const v = body.vel, flat = Math.hypot(v.x, v.z), sp = body.speed;
  const yaw = flat > 4 ? Math.atan2(v.x * 0.6 + body.fwd.x * flat * 0.4, -(v.z * 0.6 + body.fwd.z * flat * 0.4)) : Math.atan2(body.fwd.x, -body.fwd.z);
  let d = yaw - C.yaw; d = Math.atan2(Math.sin(d), Math.cos(d)); C.yaw += d * (1 - Math.exp(-4.4 * dt));
  const pt = body.contacts ? Math.asin(clamp(body.fwd.y, -1, 1)) : flat > 4 ? clamp(Math.atan2(v.y, flat) * 0.75, -0.62, 0.45) : 0; C.pitch = damp(C.pitch, pt, body.contacts ? 3.2 : 2.2, dt);
  C.dist = damp(C.dist, 10.6 + sp * 0.035 + (body.boosting ? 1.1 : 0), 2.4, dt); C.fov = damp(C.fov, 56 + clamp(sp / 38) * 13 + (body.boosting ? 5 : 0), 2.6, dt);
  const cp = Math.cos(C.pitch), dir = v1.set(Math.sin(C.yaw) * cp, Math.sin(C.pitch), -Math.cos(C.yaw) * cp); C.y = damp(C.y, body.pos.y, 13, dt); C.y = clamp(C.y, body.pos.y - 0.6, body.pos.y + 0.6);
  C.pos.set(body.pos.x, C.y, body.pos.z).addScaledVector(dir, -C.dist); C.pos.y += 3.35 + Math.max(0, -C.pitch) * 3.2;
  C.pos.y = Math.max(C.pos.y, groundAt(C.pos.x, C.pos.z) + 1.5); C.look.set(body.pos.x, C.y + 1.35, body.pos.z).addScaledVector(dir, 7);
}
function cameras(dt) {
  G.shotT += dt; const s = -body.pos.z, h = haulAt(s); let slow = 1;
  if (G.cine && !body.contacts && body.airTime > 0.22 && G.launched !== h.i && s > h.launch - 8 && s < h.end) { G.launched = h.i; const t = body.timeToLand(); if (t > 1.9 && t < 6) { G.shot = 'side'; G.shotT = 0; C.cut = true; G.shotH = h; } }
  if (G.shot === 'side') { slow = 0.62; if (body.airTime > 1.55 || body.contacts) { G.shot = 'track'; G.shotT = 0; C.cut = true; } }
  if (G.shot === 'track') { slow = 0.7; if (body.timeToLand() < 0.95 || body.contacts || G.shotT > 4) { G.shot = 'chase'; camReset(); C.pitch = -0.42; } }
  chase(dt); let fov = C.fov; const p = v2.copy(C.pos), l = v3.copy(C.look);
  if (G.shot === 'side') {                               // off to the side, giant's head below, lorry above
    const H = G.shotH, x = roadX(H.launch), k = G.shotT; p.set(x + 71, roadY(H.launch) + 3.5 + k * 2, -(H.launch + 25 + k * 2.5)); const f = 0.5;
    l.set(lerp(x, body.pos.x, f), lerp(roadY(H.launch) - 9, body.pos.y, f), lerp(-(H.launch + 37), body.pos.z, f * 0.82)); fov = 47;
  } else if (G.shot === 'track') {                       // flying alongside, next ridge opening up beyond
    const k = clamp(G.shotT / 1.8); const e = k * k * (3 - 2 * k); p.set(body.pos.x + lerp(19, 11, e), body.pos.y + lerp(1.5, 6.4, e), body.pos.z + lerp(1, 15, e)); l.set(body.pos.x - e * 1.2, body.pos.y - 0.2 - e * 2.2, body.pos.z - lerp(3, 8, e)); fov = lerp(46, 55, e);
  }
  if (G.state === 'title' || G.state === 'over') { const a = G.time * 0.07; const o = 0.42 * Math.sin(a); p.sub(body.pos).applyAxisAngle(v1.set(0, 1, 0), o * 0.5).add(body.pos); }
  G.slow = damp(G.slow, G.state === 'drive' ? slow : 1, 9, dt);
  cam.position.copy(p); cam.up.set(0, 1, 0); cam.lookAt(l); cam.fov = fov * (cam.aspect < 1 ? 1.22 : 1);
  if (G.state === 'title' && cam.aspect > 1.2) cam.setViewOffset(innerWidth, innerHeight, innerWidth * -0.3, 0, innerWidth, innerHeight); else cam.clearViewOffset();
  G.trauma = Math.max(0, G.trauma - dt * 1.3); const q = (G.trauma ** 2 + (body.contacts ? clamp(body.speed / 40) ** 2 * 0.012 : 0)) * (calm ? 0.15 : 1), t = G.time * 24;
  cam.rotateX(noise2(t, 1) * 0.034 * q); cam.rotateY(noise2(t, 7) * 0.034 * q); cam.rotateZ(noise2(t, 13) * 0.04 * q - (G.shot === 'chase' ? clamp(body.steer * body.speed * 0.012, -0.03, 0.03) : 0));
  if (C.cut) { R.first = true; C.cut = false; }
}

function hud(dt) {
  if ((G.msgT -= dt) <= 0) ui.msg.classList.remove('on');
  const deg = Math.round(Math.asin(clamp(body.fwd.y, -1, 1)) * 57.3), k = Math.round(body.speed * 3.6);
  text(ui.slopeN, Math.abs(deg) + '°'); text(ui.slopeL, deg < 0 ? 'Drop' : 'Climb'); ui.slope.classList.toggle('hot', Math.abs(deg) >= 16); text(ui.speedN, String(k)); ui.slope.classList.toggle('off', G.airHold > 0);
  ui.bar.style.transform = `scaleX(${clamp(k / 150).toFixed(3)})`; ui.turbo.style.transform = `scaleX(${body.boost.toFixed(3)})`; ui.turboBox.classList.toggle('on', body.boosting || body.boost < 0.995);
  if (!body.contacts && body.airTime > 0.4) { G.airS = body.airTime; G.airM = body.airDist; G.airHold = 0.4; } G.airHold -= dt;
  ui.air.classList.toggle('on', G.airHold > 0); ui.air.classList.toggle('hot', G.airS > 3); text(ui.airS, G.airS.toFixed(1)); text(ui.airM, String(Math.round(G.airM)));
  G.shownPay = G.shownPay + (G.pay - G.shownPay) * Math.min(1, dt * 6); if (Math.abs(G.pay - G.shownPay) < 1) G.shownPay = G.pay; text(ui.pay, '£' + Math.round(G.shownPay).toLocaleString('en-GB'));
}

function pickups() {
  let n = 0; for (const g of world.giants.values()) for (const c of g.crates) { if (c.taken) continue; let m = pickupMesh[n]; if (!m) { m = new THREE.Mesh(lorry.crateGeo, G.pickMat); m.castShadow = true; R.scene.add(m); pickupMesh.push(m); } m.visible = true; m.position.set(c.x, c.y + 1.35 + Math.sin(G.time * 2.4 + c.s) * 0.16, -c.s); m.rotation.set(0.18, G.time * 1.3 + c.s, 0); n++; }
  for (; n < pickupMesh.length; n++) pickupMesh[n].visible = false;
}

function tick(real) {
  const playing = G.state === 'drive' || G.state === 'ending', demo = G.state === 'title' || G.state === 'over';
  const dt = Math.min(real, 0.05) * G.slow; G.time += dt; shared.uTime.value = G.time;
  if (demo || G.auto) { autopilot(body, input); if (demo) { input.boost = -body.pos.z > haulAt(-body.pos.z).climb - 40; body.boost = 1; } } else if (G.state === 'drive') readInput(); else Object.assign(input, { steer: 0, throttle: 0, brake: 0.4, boost: false, pitch: 0, handbrake: false });
  const n = Math.max(1, Math.ceil(dt * 120)); for (let i = 0; i < n; i++) body.step(dt / n, input);
  for (const e of body.events) landed(e); body.events.length = 0;
  collide(dt); effects(dt); stepLoose(dt);
  if (G.respawn > 0) { G.respawn -= real; if (G.respawn <= 0) putBack(); }
  else if (body.pos.y < CLOUD_Y - 9) { if (demo) putBack(); else if (playing) recover(2, 'Lost in the clouds'); }
  else if (body.tumble > 2.2) { if (demo) putBack(); else recover(1, 'Towed back'); }
  if (G.state === 'ending' && (G.endT -= real) <= 0) finish();
  if (demo && body.pos.y < CLOUD_Y - 9) putBack();
  world.update(-body.pos.z, G.time); pickups(); lorry.update(body, dt, input.brake > 0 && body.contacts > 0); cameras(dt); R.stepDust(dt); R.focusSun(body.pos, G.shot === 'side' ? { x: 0, z: -0.3 } : v1.set(Math.sin(C.yaw), 0, -Math.cos(C.yaw)));
  hud(real); sound.update(real, body, playing);
  G.fade = damp(G.fade, G.fadeTo, 7, real); R.final.uniforms.uFade.value = G.fade; R.final.uniforms.uFx.value = body.boosting ? 1 : 0;
}

// Match the picture quality to the machine: judged on short runs of frames, ignoring the odd hitch
const START = LITE ? 1 : 0, perf = { ms: [], settle: 20, good: 0, wait: 12, same: 0, cap: 0 };
function setLevel(l) { R.setLevel(l); world.reach = R.reach; perf.ms.length = 0; perf.settle = 10; perf.good = 0; }
function adapt(ms) {
  if (perf.settle > 0) { perf.settle--; return; }
  if (perf.ms.push(ms) < 24) return;
  const avg = perf.ms.sort((x, y) => x - y).slice(0, 21).reduce((x, y) => x + y) / 21, goal = perf.cap || 16.7; perf.ms.length = 0; G.ms = avg;
  if (perf.cap && avg < 21) { perf.cap = 0; perf.same = 0; }
  if (avg > goal * 1.28 && R.level < LOWEST) {
    // four cuts and still exactly 30 fps means the phone or laptop is holding it there to save power: go back up and aim for 30
    perf.same = Math.abs(avg - 33.3) < 1 ? perf.same + 1 : 0; if (perf.same >= 4) { perf.cap = 33.3; setLevel(START); return; }
    setLevel(Math.min(LOWEST, R.level + (avg > goal * 2.3 ? 2 : 1))); return;
  }
  // smooth for a while: step back up, waiting longer each time
  if (!perf.cap && avg < 17.6 && R.level > 0) { if (++perf.good >= perf.wait) { perf.wait *= 2; setLevel(R.level - 1); } } else perf.good = 0;
}
let last = 0;
function frame(t) {
  requestAnimationFrame(frame); const ms = Math.min(t - last, 250); last = t; if (G.manual) return;
  if (G.state === 'paused') return; tick(Math.max(ms, 1) / 1000); R.render(Math.max(ms, 1) / 1000); if (ms < 200) adapt(ms);
}

addEventListener('resize', () => { R.resize(innerWidth, innerHeight); if (G.state === 'paused') R.render(0.016); });
setTimeout(() => {
  const M = createMaterials(); lorry = createLorry(); R.scene.add(lorry.root); world = new World(R.scene, M);
  G.pickMat = lorry.materials.crate.clone(); G.pickMat.emissive = new THREE.Color('#ff9a3c'); G.pickMat.emissiveIntensity = 0.55; G.pickMat.onBeforeCompile = () => {};
  body.place(300, 26); world.update(300, 0, true); showCargo(); camReset(); R.resize(innerWidth, innerHeight); setLevel(START);
  G.state = 'title'; extras('title'); ui.go.disabled = false; ui.go.textContent = 'Start driving'; ui.go.focus({ preventScroll: true });
  requestAnimationFrame((t) => { last = t; frame(t); });
}, 60);
// Handy from the console: __game.G.auto = true lets the lorry drive itself
window.__game = { G, R, body, input, haulAt, getHaul, tick, begin, get world() { return world; }, get lorry() { return lorry; } };
