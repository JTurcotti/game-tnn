// Seeded per-chunk scatter: instanced grass tufts and flowers (near chunks
// only, with wind sway), instanced rocks, and merged trees.
import * as THREE from 'three';
import { mulberry32, hashInts, smoothstep } from './rng.js';
import { CHUNK } from './terrain.js';
import { SPECIES, TRUNK_R, mergeTrees } from './trees.js';

export const wind = { uTime: { value: 0 } };

function addWind(mat, strength) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uTime = wind.uTime;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uTime;\nattribute float aTint;\nvarying float vTint;')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
{ vec3 ip = vec3(instanceMatrix[3][0], 0.0, instanceMatrix[3][2]);
  float w = sin(uTime*1.6 + ip.x*0.31 + ip.z*0.23)*0.6 + sin(uTime*3.7 + ip.x*1.7 - ip.z*0.9)*0.25;
  float hh = max(position.y, 0.0);
  transformed.x += w * hh * hh * ${strength.toFixed(2)};
  transformed.z += w * hh * hh * ${(strength * 0.6).toFixed(2)}; }`)
      .replace('#include <color_vertex>', `#include <color_vertex>
#ifdef USE_INSTANCING_COLOR
  vColor.rgb = color.rgb * mix(vec3(1.0), instanceColor.rgb, aTint);
#endif`);
  };
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh, r) => {
    prev(sh, r);
    // Keep the up-facing normals on both sides so blades never go black.
    sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>',
      '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
  };
  mat.customProgramCacheKey = () => 'wind' + strength;
}

function grassGeometry() {
  // 5 curved blades, each a two-segment tapered strip; normals point up.
  const pos = [], col = [], tint = [];
  const rand = mulberry32(99);
  const base = new THREE.Color(0x2c4a18), tip = new THREE.Color(0x8fb04a);
  for (let b = 0; b < 5; b++) {
    const a = rand() * Math.PI * 2, lean = 0.2 + rand() * 0.3, h = 0.12 + rand() * 0.16;
    const w = 0.03, dx = Math.cos(a), dz = Math.sin(a);
    const px = -dz * w, pz = dx * w;
    const ox = (rand() - 0.5) * 0.14, oz = (rand() - 0.5) * 0.14;
    const P = (t, side) => {
      const s = (1 - t) * side;
      return [ox + dx * lean * t * t * h * 2 + px * s, h * t, oz + dz * lean * t * t * h * 2 + pz * s];
    };
    const tri = (a1, a2, a3, t1, t2, t3) => {
      for (const [p, t] of [[a1, t1], [a2, t2], [a3, t3]]) {
        pos.push(...p);
        const c = base.clone().lerp(tip, t);
        col.push(c.r, c.g, c.b); tint.push(1);
      }
    };
    const l0 = P(0, -1), r0 = P(0, 1), l1 = P(0.55, -1), r1 = P(0.55, 1), top = P(1, 0);
    tri(l0, r0, l1, 0, 0, 0.55); tri(r0, r1, l1, 0, 0.55, 0.55); tri(l1, r1, top, 0.55, 0.55, 1);
  }
  return finish(pos, col, tint, true);
}

function flowerGeometry() {
  const pos = [], col = [], tint = [];
  const green = new THREE.Color(0x3d6a24), white = new THREE.Color(0xffffff), eye = new THREE.Color(0xe8c030);
  const push = (p, c, t) => { pos.push(...p); col.push(c.r, c.g, c.b); tint.push(t); };
  const H = 0.3, w = 0.006;
  // Stem: two crossed thin quads.
  for (const [ax, az] of [[1, 0], [0, 1]]) {
    const a = [-ax * w, 0, -az * w], b = [ax * w, 0, az * w], c = [ax * w, H, az * w], d = [-ax * w, H, -az * w];
    for (const p of [a, b, c, a, c, d]) push(p, green, 0);
  }
  // Petals: 6 small triangles fanned round a centre, slightly cupped.
  const n = 6, r = 0.05;
  for (let i = 0; i < n; i++) {
    const a0 = (i / n) * Math.PI * 2, a1 = ((i + 0.5) / n) * Math.PI * 2, a2 = ((i + 1) / n) * Math.PI * 2;
    const c = [0, H, 0];
    push(c, eye, 0);
    push([Math.cos(a0) * r * 0.5, H + 0.008, Math.sin(a0) * r * 0.5], white, 1);
    push([Math.cos(a1) * r, H + 0.02, Math.sin(a1) * r], white, 1);
    push(c, eye, 0);
    push([Math.cos(a1) * r, H + 0.02, Math.sin(a1) * r], white, 1);
    push([Math.cos(a2) * r * 0.5, H + 0.008, Math.sin(a2) * r * 0.5], white, 1);
  }
  return finish(pos, col, tint, true);
}

function finish(pos, col, tint, upNormals) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aTint', new THREE.Float32BufferAttribute(tint, 1));
  if (upNormals) {
    const nrm = new Float32Array(pos.length);
    for (let i = 1; i < nrm.length; i += 3) nrm[i] = 1;
    g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
  } else g.computeVertexNormals();
  return g;
}

function rockGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const p = g.attributes.position;
  const rand = mulberry32(7);
  const bumps = [];
  for (let i = 0; i < 6; i++) bumps.push([rand() * 2 - 1, rand() * 2 - 1, rand() * 2 - 1, rand() * 0.3]);
  for (let i = 0; i < p.count; i++) {
    let x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    let d = 1;
    for (const [bx, by, bz, s] of bumps) d += s * Math.max(0, x * bx + y * by + z * bz);
    d = Math.min(d, 1.25);
    p.setXYZ(i, x * d, y * d * 0.62, z * d);
  }
  // Merge seam vertices so normals are smooth: icosahedron is non-indexed.
  g.deleteAttribute('uv');
  g.deleteAttribute('normal');
  const merged = mergeVerts(g);
  merged.computeVertexNormals();
  const n = merged.attributes.normal, mp = merged.attributes.position;
  const col = new Float32Array(mp.count * 3), c = new THREE.Color();
  const stone = new THREE.Color(0x77726a), moss = new THREE.Color(0x4d6a2a);
  for (let i = 0; i < mp.count; i++) {
    c.copy(stone).multiplyScalar(0.8 + 0.3 * rand()).lerp(moss, smoothstep(0.55, 0.9, n.getY(i)) * 0.7);
    col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b;
  }
  merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return merged;
}

function mergeVerts(g) {
  const p = g.attributes.position, map = new Map(), verts = [], idx = [];
  for (let i = 0; i < p.count; i++) {
    const key = `${p.getX(i).toFixed(4)},${p.getY(i).toFixed(4)},${p.getZ(i).toFixed(4)}`;
    let k = map.get(key);
    if (k === undefined) { k = verts.length / 3; map.set(key, k); verts.push(p.getX(i), p.getY(i), p.getZ(i)); }
    idx.push(k);
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  out.setIndex(idx);
  return out;
}

let shared = null;
export function scatterAssets() {
  if (shared) return shared;
  const grassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, side: THREE.DoubleSide });
  addWind(grassMat, 1.3);
  const flowerMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide });
  addWind(flowerMat, 1.0);
  shared = {
    grassGeo: grassGeometry(), flowerGeo: flowerGeometry(), rockGeo: rockGeometry(),
    grassMat, flowerMat,
    rockMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.92 }),
    treeMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
  };
  return shared;
}

const FLOWER_COLS = [0xf4f0f8, 0xf2d24a, 0xd85a8a, 0x8a7ae0, 0xf08a3a].map((h) => new THREE.Color(h));
const dummy = new THREE.Object3D(), col = new THREE.Color(), nrm = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

function okGround(world, x, z, maxSlope) {
  const h = world.heightAt(x, z);
  const p = world.pondAt(x, z);
  if (p && Math.hypot(x - p.x, z - p.z) < p.r + 0.8 && h < p.level + 0.35) return null;
  world.normalAt(x, z, nrm);
  if (1 - nrm.y > maxSlope) return null;
  return h;
}

// Static scatter: trees (merged) and rocks (instanced), plus colliders.
export function buildChunkStatic(world, lib, cx, cz) {
  const A = scatterAssets();
  const rand = mulberry32(hashInts(world.seed, cx, cz));
  const ox = cx * CHUNK, oz = cz * CHUNK;
  const group = new THREE.Group();
  group.position.set(ox, 0, oz);
  const colliders = [];
  const forest = smoothstep(-0.3, 0.5, world.n1.noise(ox / 300 + 3.3, oz / 300 - 7.1));
  const nTrees = Math.floor(4 + forest * 34 + rand() * 4);
  const trees = [];
  for (let i = 0; i < nTrees; i++) {
    const lx = rand() * CHUNK, lz = rand() * CHUNK, x = ox + lx, z = oz + lz;
    if (Math.hypot(x, z) < 9) continue;
    const h = okGround(world, x, z, 0.35);
    if (h === null) continue;
    const bias = world.n2.noise(x / 150, z / 150);
    const species = bias > 0.25 ? 'pine' : bias < -0.25 ? 'birch' : SPECIES[Math.floor(rand() * 3)];
    const scale = 0.75 + rand() * 0.6;
    trees.push({ species, variant: Math.floor(rand() * 3), lx, lz, y: h, rot: rand() * 6.283, scale,
      stretch: 0.9 + rand() * 0.25, tint: 0.85 + rand() * 0.3 });
    colliders.push({ x, z, r: TRUNK_R[species] * scale + 0.12, top: Infinity });
  }
  const tg = mergeTrees(lib, trees);
  if (tg) {
    const tm = new THREE.Mesh(tg, A.treeMat);
    tm.castShadow = true; tm.receiveShadow = true;
    group.add(tm);
  }
  const nRocks = 10 + Math.floor(rand() * 18);
  const rocks = new THREE.InstancedMesh(A.rockGeo, A.rockMat, nRocks);
  let r = 0;
  for (let i = 0; i < nRocks; i++) {
    const lx = rand() * CHUNK, lz = rand() * CHUNK, x = ox + lx, z = oz + lz;
    const big = rand() < 0.2;
    const s = big ? 0.8 + rand() * 1.0 : 0.12 + rand() * 0.35;
    const h = world.heightAt(x, z);
    if (Math.hypot(x, z) < 4) continue;
    dummy.position.set(lx, h - s * 0.25, lz);
    dummy.rotation.set((rand() - 0.5) * 0.4, rand() * 6.28, (rand() - 0.5) * 0.4);
    dummy.scale.set(s * (0.8 + rand() * 0.5), s, s * (0.8 + rand() * 0.5));
    dummy.updateMatrix();
    rocks.setMatrixAt(r, dummy.matrix);
    col.setScalar(0.8 + rand() * 0.35);
    rocks.setColorAt(r, col);
    r++;
    if (s > 0.5) colliders.push({ x, z, r: s * 0.95, top: h + s * 0.7 });
  }
  rocks.count = r;
  rocks.castShadow = true; rocks.receiveShadow = true;
  rocks.computeBoundingSphere();
  group.add(rocks);
  return { group, colliders };
}

// Detail scatter: grass tufts and flowers, only built for chunks near the player.
export function buildChunkDetail(world, cx, cz) {
  const A = scatterAssets();
  const rand = mulberry32(hashInts(world.seed ^ 0xbeef, cx, cz));
  const ox = cx * CHUNK, oz = cz * CHUNK;
  const group = new THREE.Group();
  group.position.set(ox, 0, oz);
  // Grass is split into 2x2 cells of 32 m so far cells can be thinned each
  // frame (see thinGrass); instance order is random, so thinning is uniform.
  const N = 1050, H = CHUNK / 2, cells = [];
  for (let q = 0; q < 4; q++) {
    const qx = (q & 1) * H, qz = (q >> 1) * H;
    const grass = new THREE.InstancedMesh(A.grassGeo, A.grassMat, N);
    let g = 0;
    for (let i = 0; i < N; i++) {
      const lx = qx + rand() * H, lz = qz + rand() * H, x = ox + lx, z = oz + lz;
      const dens = 0.55 + 0.45 * world.n3.noise(x / 18, z / 18);
      if (rand() > dens + 0.2) continue;
      const h = okGround(world, x, z, 0.3);
      if (h === null) continue;
      const s = 0.7 + rand() * 0.8 * (0.5 + dens);
      dummy.position.set(lx, h - 0.02, lz);
      dummy.rotation.set(0, rand() * 6.283, 0);
      dummy.scale.set(s, s * (0.8 + rand() * 0.5), s);
      dummy.updateMatrix();
      grass.setMatrixAt(g, dummy.matrix);
      const dry = smoothstep(-0.2, 0.6, world.n2.noise(x / 110, z / 110));
      col.setRGB(0.85 + rand() * 0.25, 0.9 + rand() * 0.2 - dry * 0.05, 0.8 + rand() * 0.2 - dry * 0.25);
      col.lerp(new THREE.Color(1.25, 1.05, 0.55), dry * 0.5);
      grass.setColorAt(g, col);
      g++;
    }
    grass.count = g;
    grass.receiveShadow = true;
    grass.computeBoundingSphere();
    group.add(grass);
    cells.push({ mesh: grass, full: g, x0: ox + qx, z0: oz + qz, x1: ox + qx + H, z1: oz + qz + H });
  }
  group.userData.grassCells = cells;

  const nF = 400;
  const flowers = new THREE.InstancedMesh(A.flowerGeo, A.flowerMat, nF);
  let f = 0, clusterX = 0, clusterZ = 0, ci = 0;
  for (let i = 0; i < nF; i++) {
    if (i % 25 === 0) { clusterX = rand() * CHUNK; clusterZ = rand() * CHUNK; ci = Math.floor(rand() * FLOWER_COLS.length); }
    const lx = clusterX + (rand() - 0.5) * 7, lz = clusterZ + (rand() - 0.5) * 7;
    if (lx < 0 || lz < 0 || lx > CHUNK || lz > CHUNK) continue;
    const h = okGround(world, ox + lx, oz + lz, 0.25);
    if (h === null) continue;
    const s = 0.7 + rand() * 0.7;
    dummy.position.set(lx, h - 0.01, lz);
    dummy.rotation.set((rand() - 0.5) * 0.3, rand() * 6.283, (rand() - 0.5) * 0.3);
    dummy.scale.setScalar(s);
    dummy.updateMatrix();
    flowers.setMatrixAt(f, dummy.matrix);
    flowers.setColorAt(f, FLOWER_COLS[ci]);
    f++;
  }
  flowers.count = f;
  flowers.receiveShadow = true;
  flowers.computeBoundingSphere();
  group.add(flowers);
  return { group };
}

// Thin a detail group's grass by distance from the player: full density
// within ~14 m of a cell, tapering to a sparse 12% beyond ~55 m.
export function thinGrass(group, pos) {
  for (const c of group.userData.grassCells || []) {
    const dx = Math.max(c.x0 - pos.x, 0, pos.x - c.x1), dz = Math.max(c.z0 - pos.z, 0, pos.z - c.z1);
    const d = Math.hypot(dx, dz);
    const f = d < 14 ? 1 : Math.max(0.12, 1 - (d - 14) / 40);
    c.mesh.count = Math.round(c.full * f);
  }
}

export function disposeGroup(group) {
  group.traverse((o) => {
    if (o.isInstancedMesh) o.dispose();
    if (o.isMesh && o.geometry && !isShared(o.geometry)) o.geometry.dispose();
  });
}
function isShared(g) {
  return shared && (g === shared.grassGeo || g === shared.flowerGeo || g === shared.rockGeo);
}
