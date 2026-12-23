// Player cat: keyboard/mouse input (with a scriptable key interface), movement
// relative to the camera, collisions with trunks/rocks/water, and a
// third-person pointer-lock camera that never passes through terrain.
import * as THREE from 'three';
import { lerp, clamp } from './rng.js';

export const WALK = 1.3, RUN = 5.2;

export class Input {
  constructor(dom) {
    this.down = new Set();
    this.pressed = new Set();
    this.mx = 0; this.my = 0;
    this.locked = false;
    this.wheel = 0;
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      this.down.add(e.code); this.pressed.add(e.code);
    });
    addEventListener('keyup', (e) => this.down.delete(e.code));
    addEventListener('blur', () => this.down.clear());
    addEventListener('mousemove', (e) => {
      if (!this.locked) return;
      this.mx += e.movementX; this.my += e.movementY;
    });
    addEventListener('wheel', (e) => { this.wheel += Math.sign(e.deltaY); }, { passive: true });
    document.addEventListener('pointerlockchange', () => { this.locked = document.pointerLockElement === dom; });
  }
  key(code, isDown) {
    if (isDown) { if (!this.down.has(code)) this.pressed.add(code); this.down.add(code); }
    else this.down.delete(code);
  }
  wasPressed(code) { return this.pressed.has(code); }
  endFrame() { this.pressed.clear(); this.mx = 0; this.my = 0; this.wheel = 0; }
}

export class Player {
  constructor(body, world, chunks, camera, input) {
    this.body = body; this.world = world; this.chunks = chunks; this.camera = camera; this.input = input;
    this.vel = new THREE.Vector3();
    this.camYaw = Math.PI; this.camPitch = 0.28; this.camDist = 1.7;
    this.sitting = false;
    this.running = false;
    this.lastMeow = -10;
    this.time = 0;
    this.camPos = new THREE.Vector3();
    this.focus = new THREE.Vector3();
  }

  get pos() { return this.body.pos; }

  teleport(x, z) {
    this.body.pos.set(x, 0, z);
    this.vel.set(0, 0, 0);
    this.camPos.set(NaN, 0, 0);
  }

  update(dt, events) {
    const inp = this.input, b = this.body;
    this.time += dt;
    this.camYaw -= inp.mx * 0.0025;
    this.camPitch = clamp(this.camPitch + inp.my * 0.002, -0.35, 1.2);
    this.camDist = clamp(this.camDist + inp.wheel * 0.25, 0.9, 5);

    let ix = 0, iz = 0;
    if (inp.down.has('KeyW') || inp.down.has('ArrowUp')) iz += 1;
    if (inp.down.has('KeyS') || inp.down.has('ArrowDown')) iz -= 1;
    if (inp.down.has('KeyA') || inp.down.has('ArrowLeft')) ix += 1;
    if (inp.down.has('KeyD') || inp.down.has('ArrowRight')) ix -= 1;
    const moving = ix !== 0 || iz !== 0;
    if (inp.wasPressed('KeyC')) this.sitting = !this.sitting;
    if (moving) this.sitting = false;
    if (inp.wasPressed('KeyM') && this.time - this.lastMeow > 0.6) {
      this.lastMeow = this.time;
      events.push({ type: 'meow', x: b.pos.x, z: b.pos.z });
    }
    this.running = moving && (inp.down.has('ShiftLeft') || inp.down.has('ShiftRight'));

    // Desired velocity relative to the camera's heading.
    const fwdX = Math.sin(this.camYaw), fwdZ = Math.cos(this.camYaw);
    const wantX = (fwdX * iz + fwdZ * ix), wantZ = (fwdZ * iz - fwdX * ix);
    const len = Math.hypot(wantX, wantZ) || 1;
    const sp = moving ? (this.running ? RUN : WALK) : 0;
    const tx = (wantX / len) * sp, tz = (wantZ / len) * sp;
    const acc = 1 - Math.exp(-dt * (moving ? 6 : 9));
    this.vel.x = lerp(this.vel.x, tx, acc);
    this.vel.z = lerp(this.vel.z, tz, acc);

    // Integrate with collisions; water deeper than paw height blocks.
    const ox = b.pos.x, oz = b.pos.z;
    b.pos.x += this.vel.x * dt; b.pos.z += this.vel.z * dt;
    this.chunks.collide(b.pos, 0.12);
    if (this.world.waterDepth(b.pos.x, b.pos.z) > 0.08) {
      // Try sliding along each axis before stopping.
      if (this.world.waterDepth(b.pos.x, oz) <= 0.08) b.pos.z = oz;
      else if (this.world.waterDepth(ox, b.pos.z) <= 0.08) b.pos.x = ox;
      else { b.pos.x = ox; b.pos.z = oz; }
      if (!this.splashT || this.time - this.splashT > 2) { this.splashT = this.time; events.push({ type: 'water' }); }
    }
    const actual = Math.hypot(b.pos.x - ox, b.pos.z - oz) / Math.max(dt, 1e-4);
    b.speed = lerp(b.speed, actual, 0.5);
    if (Math.hypot(this.vel.x, this.vel.z) > 0.15) {
      const want = Math.atan2(this.vel.x, this.vel.z);
      let d = want - b.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      b.yaw += d * (1 - Math.exp(-dt * (this.running ? 8 : 10)));
    }
    b.pose = this.sitting ? 'sit' : 'stand';
    b.pos.y = this.world.heightAt(b.pos.x, b.pos.z);
  }

  updateCamera(dt) {
    const b = this.body, w = this.world;
    const groundY = b.pos.y;
    this.focus.set(b.pos.x, groundY + (this.sitting ? 0.32 : 0.3), b.pos.z);
    const cp = Math.cos(this.camPitch), sp = Math.sin(this.camPitch);
    let dist = this.camDist;
    const want = new THREE.Vector3(
      this.focus.x - Math.sin(this.camYaw) * cp * dist,
      this.focus.y + sp * dist,
      this.focus.z - Math.cos(this.camYaw) * cp * dist);
    // Pull the camera in front of any terrain between it and the cat.
    for (let i = 1; i <= 8; i++) {
      const t = i / 8;
      const x = lerp(this.focus.x, want.x, t), z = lerp(this.focus.z, want.z, t);
      const y = lerp(this.focus.y, want.y, t);
      const g = w.heightAt(x, z) + 0.12;
      if (y < g) { want.y += (g - y) / Math.max(t, 0.25); }
    }
    // Pull the camera in front of tree trunks and big rocks behind the cat.
    const hit = this.chunks.segmentHit(this.focus, want, 0.18);
    if (hit < 1) {
      const k = Math.max(hit - 0.04, 0.45 / dist);
      want.set(lerp(this.focus.x, want.x, k), lerp(this.focus.y, want.y, k), lerp(this.focus.z, want.z, k));
    }
    want.y = Math.max(want.y, w.heightAt(want.x, want.z) + 0.15);
    if (Number.isNaN(this.camPos.x)) this.camPos.copy(want);
    else this.camPos.lerp(want, 1 - Math.exp(-dt * 12));
    // Never ease through an obstacle: snap in when it would otherwise clip.
    if (hit < 1 && this.camPos.distanceTo(this.focus) > want.distanceTo(this.focus)) this.camPos.copy(want);
    this.camPos.y = Math.max(this.camPos.y, w.heightAt(this.camPos.x, this.camPos.z) + 0.12);
    this.camera.position.copy(this.camPos);
    this.camera.lookAt(this.focus);
  }
}
