// Chunk manager: loads 64 m chunks within a radius of 3 chunks around the
// player (terrain, trees, rocks, ponds), adds grass/flower detail within 1
// chunk, and unloads/disposes everything beyond.
import * as THREE from 'three';
import { CHUNK, buildTerrainMesh } from './terrain.js';
import { buildChunkStatic, buildChunkDetail, disposeGroup, thinGrass } from './scatter.js';
import { buildPond } from './water.js';

const LOAD_R = 3, DETAIL_R = 1;

export class Chunks {
  constructor(world, lib, scene) {
    this.world = world; this.lib = lib; this.scene = scene;
    this.map = new Map();
    this.center = [NaN, NaN];
  }

  key(cx, cz) { return cx + ',' + cz; }

  update(pos, budget = 1) {
    const cx = Math.floor(pos.x / CHUNK), cz = Math.floor(pos.z / CHUNK);
    // Fractional position within the chunk, so the circular radius is measured
    // from the player rather than from the chunk corner.
    const fx = pos.x / CHUNK - 0.5, fz = pos.z / CHUNK - 0.5;
    const want = [];
    for (let dz = -LOAD_R; dz <= LOAD_R; dz++) {
      for (let dx = -LOAD_R; dx <= LOAD_R; dx++) {
        const x = cx + dx, z = cz + dz;
        const d = Math.hypot(x - fx, z - fz);
        if (d <= LOAD_R + 0.25) want.push({ x, z, d, detail: Math.max(Math.abs(dx), Math.abs(dz)) <= DETAIL_R });
      }
    }
    want.sort((a, b) => a.d - b.d);
    const keep = new Set();
    let built = 0;
    for (const w of want) {
      const k = this.key(w.x, w.z);
      keep.add(k);
      let c = this.map.get(k);
      if (!c) {
        if (built >= budget) continue;
        c = this.build(w.x, w.z);
        this.map.set(k, c);
        built++;
      }
      if (w.detail && !c.detail) {
        if (built >= budget) continue;
        c.detail = buildChunkDetail(this.world, w.x, w.z).group;
        this.scene.add(c.detail);
        built++;
      } else if (!w.detail && c.detail) {
        this.scene.remove(c.detail); disposeGroup(c.detail); c.detail = null;
      }
    }
    for (const [k, c] of this.map) {
      if (!keep.has(k)) { this.dispose(c); this.map.delete(k); }
      else if (c.detail) thinGrass(c.detail, pos);
    }
    return built;
  }

  // Load everything around pos at once (used before the game starts).
  preload(pos) { while (this.update(pos, 8) > 0); }

  build(cx, cz) {
    const terrain = buildTerrainMesh(this.world, cx, cz);
    const st = buildChunkStatic(this.world, this.lib, cx, cz);
    this.scene.add(terrain, st.group);
    const pond = this.world.pond(cx, cz);
    let water = null;
    if (pond) { water = buildPond(pond); this.scene.add(water); }
    return { cx, cz, terrain, static: st.group, colliders: st.colliders, water, detail: null };
  }

  dispose(c) {
    this.scene.remove(c.terrain, c.static);
    c.terrain.geometry.dispose();
    disposeGroup(c.static);
    if (c.water) { this.scene.remove(c.water); c.water.geometry.dispose(); }
    if (c.detail) { this.scene.remove(c.detail); disposeGroup(c.detail); }
  }

  // First fraction t in (0, 1] along the segment a -> b (3D points) where it
  // enters a trunk or rock (inflated by pad) below the obstacle's top; 1 if clear.
  segmentHit(a, b, pad) {
    const dx = b.x - a.x, dz = b.z - a.z, L2 = dx * dx + dz * dz;
    if (L2 < 1e-8) return 1;
    let best = 1;
    const cx = Math.floor(a.x / CHUNK), cz = Math.floor(a.z / CHUNK);
    for (let oz = -1; oz <= 1; oz++) for (let ox = -1; ox <= 1; ox++) {
      const c = this.map.get(this.key(cx + ox, cz + oz));
      if (!c) continue;
      for (const o of c.colliders) {
        const r = o.r + pad, fx = a.x - o.x, fz = a.z - o.z;
        const B = fx * dx + fz * dz, C = fx * fx + fz * fz - r * r;
        if (C < 0) continue; // the cat itself is inside: ignore
        const disc = B * B - L2 * C;
        if (disc < 0) continue;
        const t = (-B - Math.sqrt(disc)) / L2;
        if (t <= 0 || t >= best) continue;
        if (a.y + (b.y - a.y) * t < o.top) best = t;
      }
    }
    return best;
  }

  // Push a circle (x, z, r) out of tree trunks and big rocks; returns true if moved.
  collide(p, r) {
    const cx = Math.floor(p.x / CHUNK), cz = Math.floor(p.z / CHUNK);
    let moved = false;
    for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
      const c = this.map.get(this.key(cx + dx, cz + dz));
      if (!c) continue;
      for (const o of c.colliders) {
        const ex = p.x - o.x, ez = p.z - o.z, rr = o.r + r;
        const d2 = ex * ex + ez * ez;
        if (d2 < rr * rr && d2 > 1e-8) {
          const d = Math.sqrt(d2), k = (rr - d) / d;
          p.x += ex * k; p.z += ez * k; moved = true;
        }
      }
    }
    return moved;
  }

  get count() { return this.map.size; }
  get detailCount() { let n = 0; for (const c of this.map.values()) if (c.detail) n++; return n; }
}

export { THREE };
