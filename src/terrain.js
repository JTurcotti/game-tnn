// Terrain: the analytic height field (simplex fBm plus carved ponds), terrain
// colouring, and building one 64 m chunk mesh with a detail-noise shader.
import * as THREE from 'three';
import { Simplex2, mulberry32, hashInts, smoothstep, lerp } from './rng.js';

export const CHUNK = 64;
const SEGS = 48;

export class World {
  constructor(seed) {
    this.seed = seed;
    this.n1 = new Simplex2(seed ^ 0x1234);
    this.n2 = new Simplex2(seed ^ 0x5678);
    this.n3 = new Simplex2(seed ^ 0x9abc);
    this.pondCache = new Map();
    this.h00 = this.baseHeight(0, 0);
  }

  rawHeight(x, z) {
    const m = 0.5 + 0.5 * this.n3.noise(x / 520, z / 520);
    let h = this.n1.fbm(x / 240, z / 240, 3) * 16 * (0.35 + m);
    h += this.n2.noise(x / 70 + 5.2, z / 70 - 1.3) * 3.2 * (0.4 + m);
    h += this.n3.noise(x / 23, z / 23) * 0.55;
    return h;
  }

  baseHeight(x, z) {
    const h = this.rawHeight(x, z);
    if (this.h00 === undefined) return h;
    // Gentle meadow around the start so the first cats are easy to reach.
    const r = Math.hypot(x, z);
    const s = smoothstep(70, 18, r);
    return h - s * (h - this.h00) * 0.75;
  }

  // Pond for a chunk, or null. Fully contained in its chunk.
  pond(cx, cz) {
    const key = cx + ',' + cz;
    if (this.pondCache.has(key)) return this.pondCache.get(key);
    let p = null;
    const rand = mulberry32(hashInts(this.seed ^ 0x77, cx, cz));
    if (rand() < 0.3 && !(cx === 0 && cz === 0)) {
      const r = 7 + rand() * 7;
      const m = r + 3;
      const x = cx * CHUNK + m + rand() * (CHUNK - 2 * m);
      const z = cz * CHUNK + m + rand() * (CHUNK - 2 * m);
      let minH = Infinity;
      for (let i = 0; i < 20; i++) {
        const a = (i / 20) * Math.PI * 2;
        minH = Math.min(minH, this.baseHeight(x + Math.cos(a) * r, z + Math.sin(a) * r));
      }
      p = { x, z, r, level: minH - 0.25 };
    }
    this.pondCache.set(key, p);
    return p;
  }

  pondAt(x, z) {
    return this.pond(Math.floor(x / CHUNK), Math.floor(z / CHUNK));
  }

  heightAt(x, z) {
    let h = this.baseHeight(x, z);
    const p = this.pondAt(x, z);
    if (p) {
      const d = Math.hypot(x - p.x, z - p.z);
      if (d < p.r) {
        const k = smoothstep(p.r, p.r * 0.35, d);
        h = lerp(h, p.level - 1.4, k);
      }
    }
    return h;
  }

  // Water depth at a point (0 on land).
  waterDepth(x, z) {
    const p = this.pondAt(x, z);
    if (!p) return 0;
    if (Math.hypot(x - p.x, z - p.z) > p.r) return 0;
    return Math.max(0, p.level - this.heightAt(x, z));
  }

  normalAt(x, z, out = new THREE.Vector3()) {
    const e = 0.6;
    const hx = this.heightAt(x - e, z) - this.heightAt(x + e, z);
    const hz = this.heightAt(x, z - e) - this.heightAt(x, z + e);
    return out.set(hx, 2 * e, hz).normalize();
  }
}

const C = (hex) => new THREE.Color(hex);
const COL = {
  lush: C(0x3a5e22), lush2: C(0x4f6e2a), dry: C(0x86803e), dirt: C(0x6b5236),
  rock: C(0x6f6a62), sand: C(0xa89a72), mud: C(0x4a3e2c),
};
const tmp = new THREE.Color(), tmp2 = new THREE.Color();

export function terrainColor(world, x, z, h, ny, out) {
  const dry = smoothstep(-0.2, 0.6, world.n2.noise(x / 110, z / 110));
  const vary = 0.5 + 0.5 * world.n1.noise(x / 13, z / 13);
  out.copy(COL.lush).lerp(COL.lush2, vary).lerp(COL.dry, dry * 0.55);
  const slope = 1 - ny;
  if (slope > 0.12) out.lerp(COL.dirt, smoothstep(0.12, 0.3, slope));
  if (slope > 0.3) out.lerp(COL.rock, smoothstep(0.3, 0.5, slope));
  const p = world.pondAt(x, z);
  if (p) {
    const d = Math.hypot(x - p.x, z - p.z);
    if (d < p.r + 2.5) {
      const above = h - p.level;
      tmp.copy(COL.sand);
      if (above < 0.05) tmp.lerp(COL.mud, smoothstep(0.05, -0.5, above));
      out.lerp(tmp, smoothstep(p.r + 2.5, p.r - 0.5, d) * smoothstep(1.2, 0.2, above));
    }
  }
  return out;
}

let terrainMaterial = null;
export function getTerrainMaterial() {
  if (terrainMaterial) return terrainMaterial;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWPos;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vWPos;
float th(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float tn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(th(i),th(i+vec2(1,0)),f.x), mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x), f.y); }`)
      .replace('#include <color_fragment>', `#include <color_fragment>
{ vec2 q = vWPos.xz;
  float n = tn(q*0.35)*0.45 + tn(q*1.7)*0.3 + tn(q*6.0)*0.25;
  diffuseColor.rgb *= 0.72 + 0.5*n;
  float speck = smoothstep(0.82, 0.95, tn(q*11.0));
  diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb*vec3(1.25,1.2,0.8), speck*0.5); }`);
  };
  terrainMaterial = m;
  return m;
}

// Build the terrain mesh of chunk (cx, cz). Positions are chunk-local.
export function buildTerrainMesh(world, cx, cz) {
  const n = SEGS + 1, step = CHUNK / SEGS;
  const ox = cx * CHUNK, oz = cz * CHUNK;
  const pos = new Float32Array(n * n * 3);
  const nor = new Float32Array(n * n * 3);
  const col = new Float32Array(n * n * 3);
  const v = new THREE.Vector3();
  let k = 0;
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const lx = i * step, lz = j * step;
      const x = ox + lx, z = oz + lz;
      const h = world.heightAt(x, z);
      world.normalAt(x, z, v);
      pos[k] = lx; pos[k + 1] = h; pos[k + 2] = lz;
      nor[k] = v.x; nor[k + 1] = v.y; nor[k + 2] = v.z;
      terrainColor(world, x, z, h, v.y, tmp2);
      col[k] = tmp2.r; col[k + 1] = tmp2.g; col[k + 2] = tmp2.b;
      k += 3;
    }
  }
  const idx = new Uint32Array(SEGS * SEGS * 6);
  k = 0;
  for (let j = 0; j < SEGS; j++) {
    for (let i = 0; i < SEGS; i++) {
      const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
      idx[k++] = a; idx[k++] = c; idx[k++] = b;
      idx[k++] = b; idx[k++] = c; idx[k++] = d;
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(new THREE.BufferAttribute(idx, 1));
  g.computeBoundingSphere();
  const mesh = new THREE.Mesh(g, getTerrainMaterial());
  mesh.position.set(ox, 0, oz);
  mesh.receiveShadow = true;
  return mesh;
}
