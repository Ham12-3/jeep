// Lorry physics: a rigid body on six suspended wheels, tuned to feel heavy but forgiving.
import { Vector3, Quaternion } from 'three';
import { clamp, damp } from './noise.js';
import { groundAt, groundNormal, haulAt, roadX, roadY } from './track.js';

export const RIDE = 1.3;            // centre of mass above the road at rest
export const WHEEL_R = 0.56;
const G = 11.5, REST = 0.72, ATTACH = -0.24, UNIT_K = 7.1;
export const WHEELS = [
  { x: -1.06, z: -2.85, k: 1.52, steer: true }, { x: 1.06, z: -2.85, k: 1.52, steer: true },
  { x: -1.06, z: 1.6, k: 1 }, { x: 1.06, z: 1.6, k: 1 },
  { x: -1.06, z: 2.86, k: 1 }, { x: 1.06, z: 2.86, k: 1 },
];
const HULL = [[-1.2, -0.62, -4], [1.2, -0.62, -4], [-1.2, -0.62, 3.9], [1.2, -0.62, 3.9], [-1.1, 1.7, -3.6], [1.1, 1.7, -3.6], [-1.15, 1.1, 3.8], [1.15, 1.1, 3.8]];
const INERTIA = new Vector3(5.2, 5.6, 1.7); // per unit mass, around local x / y / z

const v1 = new Vector3(), v2 = new Vector3(), v3 = new Vector3(), n = new Vector3();
const fwd = new Vector3(), right = new Vector3(), up = new Vector3(), acc = new Vector3(), tq = new Vector3();
const q1 = new Quaternion(), q2 = new Quaternion();

export class LorryBody {
  constructor() {
    this.pos = new Vector3(); this.vel = new Vector3();
    this.quat = new Quaternion(); this.ang = new Vector3();
    this.wheels = WHEELS.map(() => ({ len: REST, contact: false, spin: 0, slip: 0 }));
    this.steer = 0; this.throttle = 0; this.boost = 1; this.boosting = false;
    this.fwd = new Vector3(0, 0, -1); this.up = new Vector3(0, 1, 0); this.right = new Vector3(1, 0, 0);
    this.normal = new Vector3(0, 1, 0);
    this.airTime = 0; this.airDist = 0; this.grounded = true; this.contacts = 0;
    this.events = [];
  }

  place(s, speed = 0) {
    const x = roadX(s), z = -s;
    const dx = roadX(s + 2) - roadX(s - 2), dy = roadY(s + 2) - roadY(s - 2);
    this.pos.set(x, groundAt(x, z) + RIDE + 0.05, z);
    v1.set(dx, dy, -4).normalize();
    q1.setFromAxisAngle(v2.set(0, 1, 0), Math.atan2(-dx, 4));
    q2.setFromAxisAngle(v2.set(1, 0, 0), Math.asin(clamp(v1.y, -1, 1)));
    this.quat.copy(q1).multiply(q2);
    this.vel.copy(v1).multiplyScalar(speed);
    this.ang.set(0, 0, 0);
    this.steer = 0; this.airTime = 0; this.airDist = 0; this.grounded = true; this.tumble = 0;
    this.wheels.forEach((w) => { w.len = REST - 0.2; });
    this.axes();
  }

  axes() {
    this.fwd.set(0, 0, -1).applyQuaternion(this.quat);
    this.up.set(0, 1, 0).applyQuaternion(this.quat);
    this.right.set(1, 0, 0).applyQuaternion(this.quat);
  }

  get speed() { return this.vel.length(); }

  addForce(f, at) { acc.add(f); tq.add(v3.crossVectors(at, f)); }

  step(dt, input) {
    const { pos, vel, ang, quat } = this;
    this.axes();
    fwd.copy(this.fwd); up.copy(this.up); right.copy(this.right);
    const forwardSpeed = vel.dot(fwd), speed = vel.length();
    acc.set(0, -G, 0); tq.set(0, 0, 0);

    // Steering slows down and tightens up with speed, like a real lorry
    const maxSteer = 0.52 / (1 + Math.pow(Math.max(speed, 0) / 13, 1.75));
    this.steer = damp(this.steer, -input.steer * maxSteer, 7, dt);
    this.throttle = damp(this.throttle, input.throttle, 6, dt);
    this.boosting = input.boost && this.boost > 0.01 && input.throttle > 0;
    this.boost = clamp(this.boost + (this.boosting ? -dt / 3.2 : dt / 26));

    groundNormal(pos.x, pos.z, n, 0.9);
    this.normal.copy(n);
    let contacts = 0, rear = 0, impact = 0;

    for (let i = 0; i < 6; i++) {
      const c = WHEELS[i], w = this.wheels[i];
      v1.set(c.x, ATTACH, c.z).applyQuaternion(quat);          // attach point relative to centre
      const gy = groundAt(pos.x + v1.x, pos.z + v1.z);
      const len = (pos.y + v1.y - gy) / Math.max(up.y, 0.4) - WHEEL_R;
      const was = w.contact;
      w.contact = len < REST && up.y > 0.1;
      const target = w.contact ? Math.max(len, 0.02) : REST;
      w.vlen = target; w.len = w.contact ? target : damp(w.len, REST, 9, dt);
      w.slip = 0;
      if (!w.contact) { w.spin += (w.rate || 0) * dt; continue; }
      contacts++; if (!c.steer) rear++;
      // Velocity at the tyre
      v2.copy(ang).cross(v1).add(vel);
      const vn = v2.dot(n);
      if (!was) impact = Math.max(impact, -vn);
      const comp = REST - len;
      let N = c.k * UNIT_K * comp - vn * (vn < 0 ? 1.45 : 1.75) * c.k;
      if (comp > 0.5) N += (comp - 0.5) * 95 * c.k;
      N = clamp(N, 0, 55);
      this.addForce(v2.copy(n).multiplyScalar(N), v1);

      // Grip. Applied near the centre of mass height so the lorry leans instead of rolling over
      const a = c.steer ? this.steer : 0, ca = Math.cos(a), sa = Math.sin(a);
      const lat = v3.copy(right).multiplyScalar(ca).addScaledVector(fwd, sa);
      lat.addScaledVector(n, -lat.dot(n)).normalize();
      const L = lat.clone();
      v2.copy(ang).cross(v1).add(vel);
      const vl = v2.dot(L);
      const mu = (c.steer ? 1.3 : 1.2) * (input.handbrake && !c.steer ? 0.42 : 1);
      const load = Math.min(N, 4.2);
      const fl = clamp(-vl * 2.7 * c.k, -mu * load, mu * load);
      w.slip = Math.abs(vl);
      v1.addScaledVector(up, 0.42);
      this.addForce(v2.copy(L).multiplyScalar(fl), v1);
      const vf = vel.dot(fwd);
      const locked = input.handbrake && !c.steer;
      w.rate = locked ? 0 : vf / WHEEL_R;
      w.spin += w.rate * dt;
    }
    this.contacts = contacts;

    // Drive, brakes and drag act along the slope
    if (contacts) {
      v2.copy(fwd).addScaledVector(n, -fwd.dot(n)).normalize();
      const grip = rear / 4;
      let a = 0;
      if (this.throttle > 0) a += this.throttle * Math.min(8.2, 188 / Math.max(Math.abs(forwardSpeed), 1)) * grip;
      if (this.boosting) a += 2.6 * grip;
      if (input.brake > 0) a += forwardSpeed > 1 ? -11 * input.brake : forwardSpeed > -8 ? -4 * input.brake : 0;
      if (input.handbrake && Math.abs(forwardSpeed) > 0.5) a -= Math.sign(forwardSpeed) * 5;
      a -= clamp(forwardSpeed, -1, 1) * (0.7 + (input.throttle > 0 ? 0 : 0.9));
      acc.addScaledVector(v2, a);
      ang.multiplyScalar(1 - 1.1 * dt);
    }
    acc.addScaledVector(vel, -0.0026 * speed);

    // In the air: tilt with the pedals, and let the lorry settle towards its flight path
    const airborne = contacts === 0;
    if (airborne) {
      const flat = Math.hypot(vel.x, vel.z);
      const pitch = Math.asin(clamp(fwd.y, -1, 1));
      const want = flat > 5 ? clamp(Math.atan2(vel.y, flat) * 0.62, -0.75, 0.6) : 0;
      const localAng = v1.copy(ang).applyQuaternion(q1.copy(quat).invert());
      const px = (want - pitch) * 1.5 + input.pitch * 3.3 - localAng.x * 1.7;
      const rz = -right.y * 3.2 - localAng.z * 2.2;
      const yawErr = flat > 5 ? (vel.x * fwd.z - vel.z * fwd.x) / flat : 0;
      const ry = -yawErr * 1.2 - localAng.y * 1.6 - input.steer * 0.5;
      ang.addScaledVector(right, px * dt).addScaledVector(up, ry * dt).addScaledVector(fwd, -rz * dt);
    }

    // Integrate
    vel.addScaledVector(acc, dt);
    v1.copy(tq).applyQuaternion(q1.copy(quat).invert()).divide(INERTIA).applyQuaternion(quat);
    ang.addScaledVector(v1, dt);
    ang.clampLength(0, 5);
    pos.addScaledVector(vel, dt);
    const w = ang.length();
    if (w > 1e-6) quat.premultiply(q1.setFromAxisAngle(v1.copy(ang).divideScalar(w), w * dt)).normalize();
    this.axes();

    // Big landings: the suspension swallows most of the hit so the lorry squashes, not bounces
    if (contacts && this.airTime > 0.35 && !this.landed) {
      const vn = vel.dot(n);
      if (vn < 0) vel.addScaledVector(n, -vn * 0.62);
      const tilt = Math.acos(clamp(this.up.dot(n), -1, 1));
      this.landed = true;
      this.events.push({ type: 'land', impact: Math.max(impact, -vn), tilt, air: this.airTime, dist: this.airDist });
    }
    if (contacts >= 2) {
      this.groundTime = (this.groundTime || 0) + dt;
      if (this.groundTime > 0.12) { this.airTime = 0; this.airDist = 0; this.landed = false; this.grounded = true; }
    } else if (airborne) {
      this.groundTime = 0; this.grounded = false; this.landed = this.landed && this.airTime > 0;
      if (this.landed) { this.landed = false; this.airTime = 0; this.airDist = 0; }
      this.airTime += dt; this.airDist += Math.hypot(vel.x, vel.z) * dt;
    }

    // Keep the bodywork out of the ground
    for (const h of HULL) {
      v1.set(h[0], h[1], h[2]).applyQuaternion(quat);
      const gy = groundAt(pos.x + v1.x, pos.z + v1.z);
      const pen = gy - (pos.y + v1.y);
      if (pen <= 0 || pen > 6) continue;
      v2.copy(ang).cross(v1).add(vel);
      const vn = v2.dot(n);
      pos.addScaledVector(n, Math.min(pen * n.y, 0.4) * 0.35);
      if (vn < 0) {
        const j = -vn * 0.45;
        vel.addScaledVector(n, j);
        v3.crossVectors(v1, v2.copy(n).multiplyScalar(j));
        v3.applyQuaternion(q1.copy(quat).invert()).divide(INERTIA).applyQuaternion(quat);
        ang.addScaledVector(v3, 0.55);
        vel.multiplyScalar(1 - 1.4 * dt);
        if (vn < -4) this.events.push({ type: 'scrape', impact: -vn });
      }
    }
    this.tumble = this.up.y < 0.25 || (speed < 1.2 && contacts < 3) ? (this.tumble || 0) + dt : 0;
  }

  // Shove from hitting something solid at (ox, oz)
  bump(ox, oz, dist, min) {
    v1.set(this.pos.x - ox, 0, this.pos.z - oz).normalize();
    this.pos.addScaledVector(v1, (min - dist) * 0.6);
    const vn = this.vel.dot(v1);
    if (vn < 0) this.vel.addScaledVector(v1, -vn * 1.05);
    this.vel.multiplyScalar(0.86);
    this.ang.y += clamp(v1.dot(this.right), -1, 1) * -0.5;
    return -vn;
  }

  // Seconds until a ballistic path meets the ground again
  timeToLand() {
    let x = this.pos.x, y = this.pos.y - RIDE, z = this.pos.z, vy = this.vel.y;
    for (let t = 0; t < 6; t += 0.05) {
      x += this.vel.x * 0.05; z += this.vel.z * 0.05; vy -= G * 0.05; y += vy * 0.05;
      if (y < groundAt(x, z)) return t;
      if (y < -60) return 9;
    }
    return 9;
  }
}

// Simple driver used behind the title screen (and for automated testing)
export function autopilot(b, out) {
  const s = -b.pos.z, v = Math.max(b.speed, 6);
  const look = s + 9 + v * 0.62;
  const tx = roadX(look), dx = tx - b.pos.x, dz = look - s;
  const want = Math.atan2(dx, dz), head = Math.atan2(b.fwd.x, -b.fwd.z);
  let e = want - head; e = Math.atan2(Math.sin(e), Math.cos(e));
  out.steer = clamp(e * 5.5 - -b.ang.y * 0.55 * -1, -1, 1);
  const bend = Math.abs(roadX(s + v * 1.9) - 2 * roadX(s + v * 1.1) + roadX(s + v * 0.3)) / Math.pow(v * 0.8, 2);
  const safe = Math.sqrt(9.2 / Math.max(bend, 1e-4));
  const h = haulAt(s), runUp = s > h.climb - 60 && s < h.launch;
  out.throttle = v < safe || runUp ? 1 : 0; out.brake = v > safe + 5 && !runUp ? 0.6 : 0;
  out.boost = s > h.climb - 20 && s < h.launch; out.handbrake = false; out.pitch = 0;
  if (!b.contacts && b.airTime > 0.5) {
    // Match the slope we are about to land on
    const t = Math.min(b.timeToLand(), 4), fs = s - b.vel.z * t;
    const slope = Math.atan((roadY(fs + 3) - roadY(fs - 3)) / 6);
    out.pitch = clamp((slope - Math.asin(clamp(b.fwd.y, -1, 1))) * 2.5, -1, 1);
  }
  return out;
}
