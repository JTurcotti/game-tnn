// Three procedural tree species (pine, oak, birch), each with a few seeded
// variants. Geometry is non-indexed with position/normal/color so a chunk can
// merge all its trees into one draw call.
import * as THREE from 'three';
import { mulberry32, Simplex2 } from './rng.js';

const tmpC = new THREE.Color();

// Convert to non-indexed, drop uv, paint a colour (optionally per vertex).
function prep(geo, colorFn) {
  let g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    colorFn(p.getX(i), p.getY(i), p.getZ(i), tmpC, i);
    col[i * 3] = tmpC.r; col[i * 3 + 1] = tmpC.g; col[i * 3 + 2] = tmpC.b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// A foliage blob: displaced sphere with normals bent outward and upward for a
// soft canopy look.
function blob(rand, noise, cx, cy, cz, r, sy, baseHex, varAmt) {
  const g = new THREE.SphereGeometry(1, 9, 6);
  const p = g.attributes.position, nr = g.attributes.normal;
  const off = rand() * 100;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const d = 1 + 0.28 * noise.noise(x * 1.7 + off, (y + z) * 1.7 - off);
    p.setXYZ(i, cx + x * r * d, cy + y * r * sy * d, cz + z * r * d);
    const nx = x, ny = y * 0.7 + 0.45, nz = z, l = Math.hypot(nx, ny, nz);
    nr.setXYZ(i, nx / l, ny / l, nz / l);
  }
  const base = new THREE.Color(baseHex);
  return prep(g, (x, y, z, c) => {
    const t = (y - (cy - r)) / (2 * r * sy);
    c.copy(base).multiplyScalar(0.55 + 0.6 * Math.min(1, Math.max(0, t)));
    c.offsetHSL((noise.noise(x * 0.9, z * 0.9) * varAmt), 0, 0);
  });
}

function trunk(h, r0, r1, hex, x = 0, z = 0, tilt = 0, yaw = 0, y0 = 0, markFn = null) {
  const g = new THREE.CylinderGeometry(r1, r0, h, 8, 3, true);
  g.translate(0, h / 2, 0);
  if (tilt) { g.rotateZ(tilt); g.rotateY(yaw); }
  g.translate(x, y0, z);
  const base = new THREE.Color(hex);
  return prep(g, (px, py, pz, c) => {
    c.copy(base);
    if (markFn) markFn(px, py, pz, c);
  });
}

function merge(parts) {
  let count = 0;
  for (const g of parts) count += g.attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.attributes.position.array, o);
    nor.set(g.attributes.normal.array, o);
    col.set(g.attributes.color.array, o);
    o += g.attributes.position.count * 3;
    g.dispose();
  }
  const m = new THREE.BufferGeometry();
  m.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  m.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  m.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return m;
}

function makePine(rand, noise) {
  const H = 9 + rand() * 6;
  const parts = [trunk(H * 0.95, 0.32, 0.08, 0x4a3524)];
  const layers = 6 + Math.floor(rand() * 3);
  for (let i = 0; i < layers; i++) {
    const t = i / (layers - 1);
    const y = H * (0.28 + 0.68 * t);
    const r = (1 - t) * 2.6 + 0.5;
    const h = 2.4 - t * 0.9;
    const g = new THREE.ConeGeometry(r, h, 10, 2);
    const p = g.attributes.position;
    for (let k = 0; k < p.count; k++) {
      const x = p.getX(k), z = p.getZ(k);
      const j = 1 + 0.18 * noise.noise(x * 2 + i * 7, z * 2);
      p.setX(k, x * j); p.setZ(k, z * j);
      if (p.getY(k) < -h * 0.4) p.setY(k, p.getY(k) - 0.25 * Math.hypot(x, z) / r);
    }
    g.computeVertexNormals();
    g.rotateY(rand() * Math.PI);
    g.translate(0, y, 0);
    const shade = 0.75 + 0.35 * t;
    parts.push(prep(g, (x, py, z, c) => {
      c.setHex(0x23401f).multiplyScalar(shade * (0.8 + 0.25 * ((py - y + h / 2) / h)));
    }));
  }
  return merge(parts);
}

function makeOak(rand, noise) {
  const H = 4.5 + rand() * 2;
  const parts = [trunk(H, 0.42, 0.26, 0x55402c)];
  const branches = 3 + Math.floor(rand() * 2);
  const crown = [];
  for (let i = 0; i < branches; i++) {
    const yaw = (i / branches) * Math.PI * 2 + rand();
    const tilt = 0.7 + rand() * 0.3;
    const len = 2.2 + rand() * 1.2, y0 = H * (0.55 + rand() * 0.3);
    parts.push(trunk(len, 0.18, 0.08, 0x55402c, 0, 0, tilt, yaw, y0));
    const ex = -Math.sin(tilt) * len * Math.cos(yaw), ez = Math.sin(tilt) * len * Math.sin(yaw);
    crown.push([ex, y0 + Math.cos(tilt) * len, ez]);
  }
  crown.push([0, H + 0.8, 0]);
  for (const [x, y, z] of crown) {
    parts.push(blob(rand, noise, x, y + 0.6, z, 2.0 + rand() * 0.9, 0.75, 0x3d6a26, 0.03));
    parts.push(blob(rand, noise, x * 0.5 + (rand() - 0.5), y + 1.6, z * 0.5 + (rand() - 0.5), 1.6 + rand() * 0.6, 0.8, 0x4a7a2c, 0.03));
  }
  return merge(parts);
}

function makeBirch(rand, noise) {
  const H = 8 + rand() * 4;
  const mark = (x, y, z, c) => {
    const n = noise.noise(y * 3.1, Math.atan2(z, x) * 1.3);
    if (n > 0.45) c.setHex(0x2a2622);
  };
  const parts = [trunk(H, 0.17, 0.07, 0xe4e0d6, 0, 0, 0, 0, 0, mark)];
  const n = 5 + Math.floor(rand() * 3);
  for (let i = 0; i < n; i++) {
    const t = i / n;
    const y = H * (0.5 + 0.5 * t);
    const a = rand() * Math.PI * 2, d = (1 - t) * 1.3 + 0.3;
    parts.push(blob(rand, noise, Math.cos(a) * d, y, Math.sin(a) * d, 1.1 + rand() * 0.6, 1.3, 0x6f9a3a, 0.04));
  }
  return merge(parts);
}

export const SPECIES = ['pine', 'oak', 'birch'];
export function buildTreeLibrary(seed) {
  const noise = new Simplex2(seed ^ 0x3ee);
  const lib = {};
  const makers = { pine: makePine, oak: makeOak, birch: makeBirch };
  for (const s of SPECIES) {
    lib[s] = [];
    for (let v = 0; v < 3; v++) lib[s].push(makers[s](mulberry32(seed + v * 101 + s.length * 7), noise));
  }
  return lib;
}

// Trunk collision radius per species.
export const TRUNK_R = { pine: 0.4, oak: 0.55, birch: 0.25 };

// Merge many transformed tree instances into one geometry.
export function mergeTrees(lib, list) {
  if (!list.length) return null;
  let count = 0;
  for (const t of list) count += lib[t.species][t.variant].attributes.position.count;
  const pos = new Float32Array(count * 3), nor = new Float32Array(count * 3), col = new Float32Array(count * 3);
  const m = new THREE.Matrix4(), nm = new THREE.Matrix3(), v = new THREE.Vector3();
  const q = new THREE.Quaternion(), s = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let o = 0;
  for (const t of list) {
    const g = lib[t.species][t.variant];
    q.setFromAxisAngle(up, t.rot);
    s.set(t.scale, t.scale * t.stretch, t.scale);
    m.compose(v.set(t.lx, t.y - 0.2, t.lz), q, s);
    nm.getNormalMatrix(m);
    const P = g.attributes.position.array, N = g.attributes.normal.array, Cc = g.attributes.color.array;
    for (let i = 0; i < P.length; i += 3) {
      v.set(P[i], P[i + 1], P[i + 2]).applyMatrix4(m);
      pos[o + i] = v.x; pos[o + i + 1] = v.y; pos[o + i + 2] = v.z;
      v.set(N[i], N[i + 1], N[i + 2]).applyMatrix3(nm).normalize();
      nor[o + i] = v.x; nor[o + i + 1] = v.y; nor[o + i + 2] = v.z;
      col[o + i] = Cc[i] * t.tint; col[o + i + 1] = Cc[i + 1] * t.tint; col[o + i + 2] = Cc[i + 2] * t.tint;
    }
    o += P.length;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.computeBoundingSphere();
  return geo;
}
