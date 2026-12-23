// Procedural cat animation on the bone-free rig: gait-driven two-bone leg IK,
// pose blending (stand/sit/lie/groom), slope tilt, head look-at, spring tail,
// ear twitches, breathing and blinking.
import * as THREE from 'three';
import { buildRig } from './catModel.js';
import { smoothstep, lerp, clamp } from './rng.js';

const POSES = {
  //       body y, body z, pitch, front z, hind z, neck, head down
  stand: { py: 0.21, pz: 0, pitch: 0, fz: 0.12, hz: -0.15, neck: -0.75, hd: 0.0 },
  sit: { py: 0.15, pz: -0.05, pitch: -0.7, fz: 0.085, hz: -0.03, neck: -0.35, hd: 0.0 },
  lie: { py: 0.1, pz: 0, pitch: 0.02, fz: 0.21, hz: -0.07, neck: -0.25, hd: 0.15 },
  groom: { py: 0.15, pz: -0.05, pitch: -0.7, fz: 0.085, hz: -0.03, neck: 0.05, hd: 0.8 },
};
const KEYS = Object.keys(POSES.stand);

// Tail rest shapes per mood: [base pitch, per-segment pitch, tip curl, per-segment yaw]
const TAIL = {
  calm: [0.35, -0.13, -0.1, 0], happy: [1.35, 0.03, -0.45, 0], afraid: [-0.7, 0.03, 0, 0],
  angry: [0.5, -0.05, 0, 0], sit: [-1.0, 0.02, 0, 0.32], lie: [-0.35, 0.0, 0, 0.26],
};

const WALK_OFF = [0.25, 0.75, 0.0, 0.5], RUN_OFF = [0.55, 0.65, 0.0, 0.1];

export class CatBody {
  constructor(renderer, index, coat, rand, size = 1) {
    this.rig = buildRig(renderer, index, size);
    renderer.setCoat(index, coat, rand);
    this.size = size;
    this.coat = coat;
    this.pos = new THREE.Vector3();
    this.yaw = 0; this.prevYaw = 0; this.yawRate = 0;
    this.speed = 0;
    this.pose = 'stand';
    this.mood = 'calm';
    this.lookAt = null;
    this.sleeping = false;
    this.phase = rand();
    this.t = rand() * 100;
    this.p = { ...POSES.stand };
    this.slope = 0;
    this.headYaw = 0; this.headPitch = 0;
    this.tailA = this.rig.tail.map(() => ({ x: 0, y: 0, vx: 0, vy: 0 }));
    this.earTimer = 1 + rand() * 4; this.earTwitch = [0, 0]; this.earSide = 0;
    this.blinkTimer = 2 + rand() * 3; this.blink = 0;
    this.breath = 0; this.exertion = 0;
    this.night = 0;
    this.rand = rand;
  }

  update(dt, world) {
    const r = this.rig;
    this.t += dt;
    // Ground and slope.
    const h = world.heightAt(this.pos.x, this.pos.z);
    r.root.position.set(this.pos.x, h, this.pos.z);
    r.root.rotation.y = this.yaw;
    let dy = this.yaw - this.prevYaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    this.yawRate = lerp(this.yawRate, dy / Math.max(dt, 1e-4), 0.3);
    this.prevYaw = this.yaw;
    const fx = Math.sin(this.yaw) * 0.18 * this.size, fz = Math.cos(this.yaw) * 0.18 * this.size;
    const hf = world.heightAt(this.pos.x + fx, this.pos.z + fz), hb = world.heightAt(this.pos.x - fx, this.pos.z - fz);
    this.slope = lerp(this.slope, Math.atan2(hf - hb, 0.36 * this.size), 0.2);
    r.tilt.rotation.x = -this.slope * 0.85;

    // Pose blend.
    const target = POSES[this.pose] || POSES.stand;
    const k = 1 - Math.exp(-dt * 5);
    for (const key of KEYS) this.p[key] = lerp(this.p[key], target[key], k);
    const p = this.p;
    const standW = smoothstep(0.17, 0.205, p.py) * (1 - smoothstep(-0.05, -0.4, p.pitch));

    // Gait.
    const sp = this.speed / this.size;
    const stride = 0.3 + 0.12 * sp;
    this.phase = (this.phase + dt * sp / stride) % 1;
    const run = smoothstep(2.0, 3.5, sp);
    const gaitW = smoothstep(0.03, 0.25, sp) * standW;
    const duty = lerp(0.62, 0.38, run);
    const A = Math.min(duty * stride * 0.5, 0.1);
    const lift = 0.03 + 0.012 * Math.min(sp, 4);
    this.exertion = clamp(this.exertion + dt * (run > 0.5 ? 0.25 : -0.08), 0, 1);

    const pitch = p.pitch + Math.sin(this.phase * Math.PI * 2) * 0.09 * run * gaitW;
    const bob = (-0.006 * Math.cos(this.phase * Math.PI * 4) * (1 - run) + 0.018 * Math.sin(this.phase * Math.PI * 2 + 1) * run) * gaitW;
    r.body.position.set(0, p.py + bob, p.pz);
    r.body.rotation.x = pitch;
    r.body.rotation.z = Math.sin(this.phase * Math.PI * 2) * 0.03 * (1 - run) * gaitW;

    // Legs: foot targets in tilt space, solved with planar two-bone IK.
    const cp = Math.cos(pitch), sP = Math.sin(pitch);
    for (const L of r.legs) {
      const off = lerp(WALK_OFF[L.k], RUN_OFF[L.k], run);
      const ph = (this.phase + off) % 1;
      let gz, gy;
      if (ph < duty) { const u = ph / duty; gz = A * (1 - 2 * u); gy = 0; }
      else { const u = (ph - duty) / (1 - duty); gz = A * (-1 + 2 * smoothstep(0, 1, u)); gy = lift * Math.sin(Math.PI * u); }
      let tz = (L.front ? p.fz : p.hz) + gz * gaitW;
      let ty = gy * gaitW;
      if (this.pose === 'groom' && L.k === 1) {
        // Paw raised to the mouth, lowered while the cat turns to lick its flank.
        const gw = smoothstep(-0.4, -0.65, p.pitch) * (1 - this.groomFlank());
        tz = lerp(tz, 0.17, gw); ty = lerp(ty, 0.25 + 0.02 * Math.sin(this.t * 5), gw);
      }
      const jy = r.body.position.y + L.y * cp - L.z * sP;
      const jz = r.body.position.z + L.y * sP + L.z * cp;
      const ddz = tz - jz, ddy = ty - jy;
      let D = Math.hypot(ddz, ddy);
      D = clamp(D, Math.abs(L.L1 - L.L2) + 0.02, L.L1 + L.L2 - 1e-3);
      const a = Math.atan2(ddz, -ddy);
      const ck = clamp((L.L1 * L.L1 + D * D - L.L2 * L.L2) / (2 * L.L1 * D), -1, 1);
      const kA = Math.acos(ck);
      const phi1 = L.front ? a - kA : a + kA;
      const kz = jz + L.L1 * Math.sin(phi1), ky = jy - L.L1 * Math.cos(phi1);
      const phi2 = Math.atan2(tz - kz, -(ty - ky));
      L.joint.rotation.x = -phi1 - pitch;
      L.lower.rotation.x = -(phi2 - phi1);
      L.paw.rotation.x = phi2 + (ty > 0.005 ? 0.4 * ty / lift : 0);
    }

    // Head and neck.
    r.neck.rotation.x = p.neck;
    let wantYaw = 0, wantPitch = 0;
    if (this.lookAt && !this.sleeping) {
      const ex = this.lookAt.x - this.pos.x, ez = this.lookAt.z - this.pos.z;
      const c = Math.cos(-this.yaw), s = Math.sin(-this.yaw);
      const lx = ex * c + ez * s, lz = -ex * s + ez * c;
      const ly = this.lookAt.y - (h + 0.3 * this.size);
      wantYaw = clamp(Math.atan2(lx, lz), -1.2, 1.2);
      wantPitch = clamp(Math.atan2(ly, Math.hypot(lx, lz)), -0.5, 0.6);
      if (Math.abs(Math.atan2(lx, lz)) > 2.4) wantYaw = 0;
    }
    if (this.pose === 'groom') {
      const fl = this.groomFlank();
      wantYaw = lerp(0.15 + Math.sin(this.t * 0.7) * 0.1, 1.15, fl);
      wantPitch = lerp(-0.3, -0.2, fl);
    }
    const hk = 1 - Math.exp(-dt * 6);
    this.headYaw = lerp(this.headYaw, wantYaw, hk);
    this.headPitch = lerp(this.headPitch, wantPitch, hk);
    let headDown = p.hd - this.headPitch + (this.sleeping ? 0.45 : 0);
    if (this.pose === 'groom') headDown += Math.max(0, Math.sin(this.t * 5)) * 0.28;
    headDown += Math.sin(this.phase * Math.PI * 4) * 0.03 * gaitW;
    r.head.rotation.x = headDown - r.neck.rotation.x - pitch;
    r.head.rotation.y = this.headYaw * 0.75;
    r.neck.rotation.y = this.headYaw * 0.25;
    r.head.rotation.z = -this.headYaw * 0.12 + (this.sleeping ? 0.25 : 0);

    this.updateTail(dt, run, gaitW);
    this.updateFace(dt);
    r.root.updateMatrixWorld(true);
  }

  // 0..1: how far into the flank-licking part of a 6 s grooming cycle.
  groomFlank() {
    const c = this.t % 6;
    return smoothstep(4, 4.4, c) * (1 - smoothstep(5.6, 6, c));
  }

  updateTail(dt, run, gaitW) {
    let shape = TAIL[this.mood] || TAIL.calm;
    const seated = this.pose === 'sit' || this.pose === 'groom';
    if (this.pose === 'lie') shape = TAIL.lie;
    else if (seated && this.mood !== 'angry') shape = TAIL.sit;
    const n = this.tailA.length;
    const angry = this.mood === 'angry';
    const swayAmp = angry ? 0.3 : seated || this.pose === 'lie' ? 0.04 : 0.09;
    const swayF = angry ? 7 : 2.2;
    const sub = Math.max(1, Math.ceil(dt / 0.016));
    const h = dt / sub;
    for (let s = 0; s < sub; s++) {
      for (let i = 0; i < n; i++) {
        const a = this.tailA[i];
        const tx = (i === 0 ? shape[0] : shape[1]) + (i >= n - 2 ? shape[2] : 0)
          - run * gaitW * (i === 0 ? 0.6 : 0.02);
        const tipW = (i + 1) / n;
        const ty = (i === 0 ? 0 : shape[3]) + Math.sin(this.t * swayF - i * 0.7) * swayAmp * tipW;
        const kS = 70 - i * 4, damp = 7;
        a.vx += (kS * (tx - a.x) - damp * a.vx) * h;
        a.vy += (kS * (ty - a.y) - damp * a.vy - this.yawRate * 6 * tipW) * h;
        a.x += a.vx * h; a.y += a.vy * h;
      }
    }
    for (let i = 0; i < n; i++) {
      this.rig.tail[i].rotation.x = this.tailA[i].x;
      this.rig.tail[i].rotation.y = this.tailA[i].y;
    }
  }

  updateFace(dt) {
    const r = this.rig;
    // Ear twitches, flattened when afraid or angry.
    this.earTimer -= dt;
    if (this.earTimer <= 0) {
      this.earSide = this.rand() < 0.5 ? 0 : 1;
      this.earTwitch[this.earSide] = 1;
      this.earTimer = 1.5 + this.rand() * 5;
    }
    const flat = this.mood === 'afraid' || this.mood === 'angry' ? 1 : 0;
    this.flat = lerp(this.flat || 0, flat, 1 - Math.exp(-dt * 8));
    r.ears.forEach((ear, k) => {
      const sx = k === 0 ? -1 : 1;
      this.earTwitch[k] *= Math.exp(-dt * 10);
      const tw = this.earTwitch[k] * Math.sin(this.t * 40) * 0.35;
      ear.rotation.set(-0.12 - this.flat * 0.8, this.headYaw * 0.3 * sx, -sx * (0.3 + this.flat * 0.7) + tw);
    });
    // Breathing.
    const rate = this.sleeping ? 1.3 : 2.0 + this.exertion * 5;
    this.breath += dt * rate;
    const b = Math.sin(this.breath) * (0.022 + this.exertion * 0.02);
    r.chestShape.scale.set(0.084 * (1 + b), 0.096 * (1 + b * 1.2), 0.1);
    // Blinking; closed while asleep.
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) { this.blink = 0.15; this.blinkTimer = 2 + this.rand() * 4; }
    this.blink = Math.max(0, this.blink - dt);
    const closed = this.sleeping || this.blink > 0;
    const happy = this.mood === 'happy' ? 0.55 : 1;
    const ey = closed ? 0.0015 : 0.0135 * happy;
    for (const e of r.eyes) e.scale.y = lerp(e.scale.y, ey, 1 - Math.exp(-dt * 30));
    const dil = lerp(0.0036, 0.0085, this.night) * (flat ? 1.3 : 1);
    for (const pu of r.pupils) {
      pu.scale.x = dil;
      pu.scale.y = closed ? 0.0005 : 0.0108 * happy;
    }
  }
}
