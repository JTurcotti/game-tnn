// NPC cats: ten named cats with personalities, a small state machine
// (wander, nap, groom, watch, approach, flee, follow) and trust 0-100 that
// grows with calm presence, meowing and sitting, and drops when you sprint at them.
import * as THREE from 'three';
import { mulberry32, R, lerp, clamp } from './rng.js';
import { CatBody } from './catAnim.js';
import { COATS } from './catModel.js';
import { RUN } from './player.js';

export const FRIEND_AT = 60;
const NAMES = ['Juniper', 'Moss', 'Biscuit', 'Clove', 'Pepper', 'Sable', 'Nettle', 'Wren', 'Tansy', 'Ember'];
const TYPES = ['shy', 'shy', 'shy', 'bold', 'bold', 'playful', 'playful', 'playful', 'grumpy', 'grumpy'];
export const PERSONALITY = {
  // flee: distance at which a sprinting player scares it; nerve: walking-approach
  // distance that makes it back off at zero trust; rate: trust gain multiplier.
  shy: { flee: 9, nerve: 3.0, rate: 0.7, start: 0, approachAt: 40, blurb: 'skittish, needs patience' },
  bold: { flee: 3, nerve: 0, rate: 1.5, start: 15, approachAt: 25, blurb: 'curious and fearless' },
  playful: { flee: 5, nerve: 0.8, rate: 1.1, start: 10, approachAt: 20, blurb: 'loves company and games' },
  grumpy: { flee: 5, nerve: 1.6, rate: 0.45, start: 5, approachAt: 45, blurb: 'prefers you keep your distance' },
};

export class Npc {
  constructor(i, renderer, world, rand) {
    this.name = NAMES[i];
    this.type = TYPES[i];
    this.P = PERSONALITY[this.type];
    const coat = COATS[(i + 1 + (world.seed % 6)) % 6];
    this.body = new CatBody(renderer, i + 1, coat, rand, 0.88 + rand() * 0.22);
    this.coatName = coat.name;
    this.rand = rand;
    this.trust = this.P.start;
    this.met = false; this.befriended = false;
    this.state = 'wander'; this.timer = 0;
    this.target = new THREE.Vector3();
    this.home = new THREE.Vector3();
    this.followT = 0; this.meowCd = 0; this.hissCd = 0; this.replyT = -1;
    this.lastDist = 99;
    // Deterministic placement near the start, avoiding water.
    for (let tries = 0; tries < 40; tries++) {
      const a = (i / 10) * Math.PI * 2 + rand() * 0.5, d = 8 + rand() * 34;
      const x = Math.cos(a) * d, z = Math.sin(a) * d;
      if (world.waterDepth(x, z) === 0) { this.home.set(x, 0, z); break; }
    }
    this.body.pos.copy(this.home);
    this.body.yaw = rand() * Math.PI * 2;
    this.pickWander(world);
  }

  setState(s, t) { this.state = s; this.timer = t; }

  pickWander(world) {
    for (let k = 0; k < 10; k++) {
      const a = this.rand() * Math.PI * 2, d = 2 + this.rand() * 10;
      const x = this.home.x + Math.cos(a) * d, z = this.home.z + Math.sin(a) * d;
      if (world.waterDepth(x, z) === 0) { this.target.set(x, 0, z); break; }
    }
    this.setState('wander', 12);
  }

  idleChoice(world, night) {
    const r = this.rand();
    if (r < (night ? 0.45 : 0.18)) this.setState('nap', 15 + this.rand() * 25);
    else if (r < (night ? 0.65 : 0.45)) this.setState('groom', 5 + this.rand() * 6);
    else if (r < 0.6 && !night) this.setState('sitidle', 3 + this.rand() * 5);
    else this.pickWander(world);
  }

  // ctx: { player, playerSpeed, sitting, meows: [{x,z}], world, chunks, night, audio, ui, others }
  update(dt, ctx) {
    const b = this.body, pp = ctx.player.pos, P = this.P;
    const dx = pp.x - b.pos.x, dz = pp.z - b.pos.z;
    const dist = Math.hypot(dx, dz);
    const closing = (this.lastDist - dist) / Math.max(dt, 1e-4);
    this.lastDist = dist;
    this.timer -= dt; this.meowCd -= dt; this.hissCd -= dt;
    const running = ctx.playerSpeed > RUN * 0.6;
    const calm = ctx.playerSpeed < 2.0;

    if (!this.met && dist < 7) { this.met = true; ctx.ui.toast(`You met ${this.name}, a ${this.type} ${this.coatName} cat.`); }

    // Trust dynamics.
    const tPrev = this.trust;
    if (this.state !== 'flee') {
      if (calm && dist < 6) {
        let g = P.rate * (dist < 3 ? 1.4 : 0.8) * 0.8;
        if (ctx.sitting) g *= 2.6;
        if (this.state === 'nap') g *= 0.4;
        // Shy and grumpy cats dislike being crowded before they trust you.
        if (dist < P.nerve * (1 - this.trust / 70) && !ctx.sitting) g = -P.rate * 0.6;
        this.trust += g * dt;
      }
    }
    for (const m of ctx.meows) {
      const md = Math.hypot(m.x - b.pos.x, m.z - b.pos.z);
      if (md < 12 && this.meowCd <= 0) {
        this.meowCd = 2.5;
        this.trust += P.rate * (this.type === 'grumpy' && this.trust < 30 ? 1 : 4);
        if (this.state === 'nap' && this.type !== 'grumpy') this.setState('watch', 4);
        if (this.trust > 15 || this.type === 'bold' || this.type === 'playful') this.replyT = 0.6 + this.rand() * 0.8;
        if (this.befriended && this.state !== 'follow') this.startFollow(60, ctx, false);
      }
    }
    if (running && dist < P.flee * 1.6 && closing > 1.5 && this.state !== 'follow') {
      this.trust -= 14 * dt;
      if (this.trust < 75 && this.state !== 'flee') {
        this.setState('flee', 3 + this.rand() * 2);
        if (this.type === 'grumpy' && this.hissCd <= 0) { this.hissCd = 4; ctx.audio.hiss(b.pos); }
      }
    }
    this.trust = clamp(this.trust, 0, 100);
    if (!this.befriended && this.trust >= FRIEND_AT) {
      this.befriended = true;
      ctx.ui.toast(`${this.name} trusts you now and will follow you for a while.`, true);
      this.startFollow(120, ctx, true);
    }
    if (this.replyT >= 0) {
      this.replyT -= dt;
      if (this.replyT < 0) ctx.audio.meow(b.pos, b.size, this.type);
    }

    // State machine.
    let speed = 0, face = null;
    b.mood = this.befriended && dist < 8 ? 'happy' : 'calm';
    b.sleeping = false;
    b.lookAt = dist < 14 ? ctx.player.body.rig.head.getWorldPosition(_v) : null;
    const wantWatch = dist < 11 && this.trust < P.approachAt && !running;
    const canApproach = this.trust >= P.approachAt && dist < 15 && dist > 1.1 &&
      (ctx.sitting || this.type === 'playful' || ctx.meows.length > 0);
    switch (this.state) {
      case 'wander': {
        b.pose = 'stand';
        const tx = this.target.x - b.pos.x, tz = this.target.z - b.pos.z;
        if (Math.hypot(tx, tz) < 0.5 || this.timer <= 0) this.idleChoice(ctx.world, ctx.night);
        else { speed = 0.7 + (this.type === 'playful' ? 0.3 : 0); face = Math.atan2(tx, tz); }
        if (canApproach) this.setState('approach', 10);
        else if (wantWatch && dist < 7 && this.rand() < dt * 0.8) this.setState('watch', 4 + this.rand() * 4);
        break;
      }
      case 'sitidle': case 'groom':
        b.pose = this.state === 'groom' ? 'groom' : 'sit';
        if (this.timer <= 0) this.idleChoice(ctx.world, ctx.night);
        if (canApproach) this.setState('approach', 10);
        break;
      case 'nap':
        b.pose = 'lie'; b.sleeping = true; b.lookAt = null;
        if (this.timer <= 0) this.setState('watch', 3);
        if (dist < 2.5 && !calm) this.setState('watch', 3);
        break;
      case 'watch':
        b.pose = 'sit'; face = Math.atan2(dx, dz);
        if (dist < 4 && this.type === 'grumpy' && this.trust < 25 && !ctx.sitting) {
          b.mood = 'angry';
          if (this.hissCd <= 0 && dist < 2.2) { this.hissCd = 5; ctx.audio.hiss(b.pos); }
        }
        if (dist < P.nerve * (1 - this.trust / 70) && !ctx.sitting) this.setState('flee', 1.5);
        else if (canApproach) this.setState('approach', 10);
        else if (this.timer <= 0) (wantWatch ? this.setState('watch', 4) : this.idleChoice(ctx.world, ctx.night));
        break;
      case 'approach':
        b.pose = 'stand'; face = Math.atan2(dx, dz);
        speed = dist > 5 ? 1.4 : 0.8;
        if (dist < 1.0) { this.setState('watch', 5 + this.rand() * 5); speed = 0; }
        if (this.timer <= 0 || dist > 18) this.pickWander(ctx.world);
        break;
      case 'flee': {
        b.pose = 'stand'; b.mood = 'afraid';
        face = Math.atan2(-dx, -dz) + Math.sin(this.timer * 1.3) * 0.4;
        speed = this.type === 'bold' ? 3 : 4.5;
        if (this.timer <= 0 && dist > P.flee * 2) { this.home.copy(b.pos); this.setState('watch', 4); }
        else if (this.timer <= -4) { this.home.copy(b.pos); this.setState('watch', 4); }
        break;
      }
      case 'follow': {
        this.followT -= dt;
        b.mood = 'happy';
        const behind = ctx.slot(this);
        const tx = behind.x - b.pos.x, tz = behind.z - b.pos.z, td = Math.hypot(tx, tz);
        if (ctx.sitting && dist < 2.2) { b.pose = 'sit'; face = Math.atan2(dx, dz); }
        else if (td > 0.4) { b.pose = 'stand'; face = Math.atan2(tx, tz); speed = td > 5 ? RUN * 0.85 : td > 1.5 ? 1.6 : 0.8; }
        else { b.pose = 'sit'; face = Math.atan2(dx, dz); }
        if (dist > 40) this.followT = 0;
        if (this.followT <= 0) {
          this.home.copy(b.pos); this.pickWander(ctx.world);
          ctx.ui.toast(`${this.name} wanders off. Meow to call them back.`);
        }
        break;
      }
    }
    this.purring = this.state === 'follow' && dist < 3;
    this.move(dt, speed, face, ctx);
    if (tPrev < this.trust || tPrev > this.trust) this.trustDelta = this.trust - tPrev;
  }

  startFollow(t, ctx, first) {
    this.followT = t;
    this.setState('follow', t);
    if (!first) ctx.ui.toast(`${this.name} comes trotting back to you.`);
  }

  move(dt, speed, face, ctx) {
    const b = this.body;
    if (face !== null) {
      let d = face - b.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
      b.yaw += d * (1 - Math.exp(-dt * (speed > 2 ? 7 : 4)));
    }
    this.curSpeed = lerp(this.curSpeed || 0, speed, 1 - Math.exp(-dt * 4));
    const ox = b.pos.x, oz = b.pos.z;
    // Move along the body's heading so feet and travel agree.
    b.pos.x += Math.sin(b.yaw) * this.curSpeed * dt;
    b.pos.z += Math.cos(b.yaw) * this.curSpeed * dt;
    // Separation from other cats.
    for (const o of ctx.others) {
      if (o === b) continue;
      const ex = b.pos.x - o.pos.x, ez = b.pos.z - o.pos.z, d = Math.hypot(ex, ez);
      if (d < 0.45 && d > 1e-4) { b.pos.x += (ex / d) * (0.45 - d) * 0.5; b.pos.z += (ez / d) * (0.45 - d) * 0.5; }
    }
    ctx.chunks.collide(b.pos, 0.12);
    if (ctx.world.waterDepth(b.pos.x, b.pos.z) > 0.05) {
      b.pos.x = ox; b.pos.z = oz;
      if (this.state === 'wander') this.pickWander(ctx.world);
      else b.yaw += 0.8;
    }
    b.speed = Math.hypot(b.pos.x - ox, b.pos.z - oz) / Math.max(dt, 1e-4);
    b.pos.y = ctx.world.heightAt(b.pos.x, b.pos.z);
  }
}
const _v = new THREE.Vector3();

export class NpcSet {
  constructor(renderer, world, seed) {
    const rand = mulberry32(seed ^ 0xca7);
    this.list = [];
    for (let i = 0; i < 10; i++) this.list.push(new Npc(i, renderer, world, rand));
  }

  update(dt, ctx) {
    const followers = this.list.filter((n) => n.state === 'follow');
    const pb = ctx.player.body;
    ctx.others = [pb, ...this.list.map((n) => n.body)];
    ctx.slot = (npc) => {
      // Followers trail in a fan behind the player.
      const k = followers.indexOf(npc), n = followers.length;
      const a = pb.yaw + Math.PI + (k - (n - 1) / 2) * 0.55;
      const r = 1.0 + 0.25 * k;
      return { x: pb.pos.x + Math.sin(a) * r, z: pb.pos.z + Math.cos(a) * r };
    };
    for (const n of this.list) {
      n.update(dt, ctx);
      n.body.night = ctx.nightAmt;
      n.body.update(dt, ctx.world);
    }
  }

  nearest(pos) {
    let best = null, bd = Infinity;
    for (const n of this.list) {
      const d = Math.hypot(n.body.pos.x - pos.x, n.body.pos.z - pos.z);
      if (d < bd) { bd = d; best = n; }
    }
    return { npc: best, dist: bd };
  }
}
