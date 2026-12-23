// Cat model: unit part geometries, six coat colourings with a procedural
// stripe/patch coat shader, a bone-free Object3D rig per cat, and a renderer
// that draws every part of every cat as one InstancedMesh per part type.
import * as THREE from 'three';

export const COATS = [
  { name: 'ginger tabby', base: 0xd2873e, c2: 0x7a3c14, c3: 0x7a3c14, stripe: 1, patch: 0, eye: 0xc8a020,
    parts: { muzzle: 0xf0d2a8, chest: 0xe6aa6a } },
  { name: 'black', base: 0x2a2a2e, c2: 0x161618, c3: 0x161618, stripe: 0.15, patch: 0, eye: 0xd8b020, parts: {} },
  { name: 'silver tabby', base: 0xa09e9a, c2: 0x34322f, c3: 0x34322f, stripe: 1, patch: 0, eye: 0x6aa040,
    parts: { muzzle: 0xe2ded6 } },
  { name: 'tuxedo', base: 0x18181a, c2: 0x101012, c3: 0x101012, stripe: 0, patch: 0, eye: 0x8ab030,
    parts: { muzzle: 0xf0eee8, chest: 0xf0eee8, paw: 0xf0eee8, legL: 0xe8e6e0 } },
  { name: 'calico', base: 0xf0ebe0, c2: 0xd27a30, c3: 0x1e1c1a, stripe: 0, patch: 1, eye: 0xc89a30,
    parts: { muzzle: 0xf6f2ea, paw: 0xf6f2ea } },
  { name: 'colourpoint', base: 0xe6dac0, c2: 0x4a3426, c3: 0x4a3426, stripe: 0, patch: 0, eye: 0x4a8ae0,
    parts: { muzzle: 0x4a3426, ear: 0x3e2a1e, paw: 0x4a3426, legL: 0x6a5240, tail: 0x4a3426, nose: 0x2a1e18 } },
];

// Per-cat counts of each part, and the stripe axis/frequency of its coat.
const PARTS = {
  body: { n: 1, axis: [0, 0, 1], freq: 9, coat: true },
  chest: { n: 1, axis: [0, 0, 1], freq: 7, coat: true },
  neck: { n: 1, axis: [0, 1, 0], freq: 8, coat: true },
  head: { n: 1, axis: [0, 1, 0], freq: 10, coat: true },
  muzzle: { n: 1, axis: [1, 0, 0], freq: 0, coat: true },
  ear: { n: 2, axis: [0, 1, 0], freq: 0, coat: true },
  legU: { n: 4, axis: [0, 1, 0], freq: 14, coat: true },
  legL: { n: 4, axis: [0, 1, 0], freq: 16, coat: true },
  paw: { n: 4, axis: [0, 1, 0], freq: 0, coat: true },
  tail: { n: 8, axis: [0, 1, 0], freq: 5, coat: true },
  eye: { n: 2, coat: false, rough: 0.08 },
  pupil: { n: 2, coat: false, rough: 0.2 },
  nose: { n: 1, coat: false, rough: 0.4 },
};

function geometryFor(part) {
  if (part === 'ear') {
    const g = new THREE.ConeGeometry(1, 1, 12, 2);
    g.translate(0, 0.5, 0);
    return g;
  }
  if (part === 'legU' || part === 'legL' || part === 'tail' || part === 'neck') {
    const g = new THREE.CapsuleGeometry(0.25, 0.5, 5, 12);
    g.translate(0, -0.5, 0); // top cap at y = 0, extends down to y = -1
    return g;
  }
  const detail = part === 'body' || part === 'head' || part === 'chest' ? [28, 20] : [14, 10];
  return new THREE.SphereGeometry(1, detail[0], detail[1]);
}

const COAT_VERT_PARS = `
attribute vec3 aC2; attribute vec3 aC3; attribute vec3 aP;
varying vec3 vLp; varying vec3 vC2; varying vec3 vC3; varying vec3 vP;`;
const COAT_FRAG_PARS = `
uniform vec3 uAxis; uniform float uFreq;
varying vec3 vLp; varying vec3 vC2; varying vec3 vC3; varying vec3 vP;
float ch(vec3 p){ return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float cn(vec3 p){ vec3 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(mix(ch(i),ch(i+vec3(1,0,0)),f.x), mix(ch(i+vec3(0,1,0)),ch(i+vec3(1,1,0)),f.x), f.y),
             mix(mix(ch(i+vec3(0,0,1)),ch(i+vec3(1,0,1)),f.x), mix(ch(i+vec3(0,1,1)),ch(i+vec3(1,1,1)),f.x), f.y), f.z); }`;
const COAT_FRAG = `
{ vec3 lp = vLp;
  float warp = cn(lp*2.6 + vP.z*3.0) * 2.0 - 1.0;
  float sc = dot(lp, uAxis) * uFreq + warp * 1.6 + vP.z * 7.0;
  float stripe = smoothstep(0.42, 0.8, 0.5 + 0.5*sin(sc)) * vP.x * step(0.01, uFreq);
  float pa = smoothstep(0.56, 0.63, cn(lp*1.5 + vP.z*13.0)) * vP.y;
  float pb = smoothstep(0.6, 0.67, cn(lp*1.8 + vP.z*29.0 + 5.0)) * vP.y;
  diffuseColor.rgb = mix(diffuseColor.rgb, vC2, max(stripe, pa));
  diffuseColor.rgb = mix(diffuseColor.rgb, vC3, pb);
  float fur = cn(lp*55.0)*0.6 + cn(lp*140.0)*0.4;
  diffuseColor.rgb *= 0.86 + 0.24*fur; }`;

function coatMaterial(part, def) {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.82, metalness: 0 });
  const uAxis = { value: new THREE.Vector3(...def.axis) }, uFreq = { value: def.freq };
  m.onBeforeCompile = (sh) => {
    sh.uniforms.uAxis = uAxis; sh.uniforms.uFreq = uFreq;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>' + COAT_VERT_PARS)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvLp = position; vC2 = aC2; vC3 = aC3; vP = aP;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>' + COAT_FRAG_PARS)
      .replace('#include <color_fragment>', '#include <color_fragment>' + COAT_FRAG);
  };
  m.customProgramCacheKey = () => 'catcoat';
  return m;
}

const tmpColor = new THREE.Color();

export class CatRenderer {
  constructor(scene, maxCats) {
    this.maxCats = maxCats;
    this.parts = {};
    for (const [name, def] of Object.entries(PARTS)) {
      const count = def.n * maxCats;
      const geo = geometryFor(name);
      let mat;
      if (def.coat) {
        mat = coatMaterial(name, def);
        geo.setAttribute('aC2', new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3));
        geo.setAttribute('aC3', new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3));
        geo.setAttribute('aP', new THREE.InstancedBufferAttribute(new Float32Array(count * 3), 3));
      } else {
        mat = new THREE.MeshStandardMaterial({ roughness: def.rough, metalness: 0 });
      }
      const mesh = new THREE.InstancedMesh(geo, mat, count);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false; // instances move every frame
      mesh.castShadow = name !== 'pupil' && name !== 'eye' && name !== 'nose';
      mesh.receiveShadow = true;
      const zero = new THREE.Matrix4().makeScale(0, 0, 0);
      for (let i = 0; i < count; i++) { mesh.setMatrixAt(i, zero); mesh.setColorAt(i, tmpColor.set(1, 1, 1)); }
      scene.add(mesh);
      this.parts[name] = { mesh, def, geo };
    }
    this.shapes = [];
  }

  // Register a shape node of cat `cat`, part `part`, k-th of that part.
  addShape(cat, part, k, node) {
    const p = this.parts[part];
    this.shapes.push({ node, mesh: p.mesh, idx: cat * p.def.n + k });
  }

  setCoat(cat, coat, rand) {
    const jit = () => 0.92 + rand() * 0.16;
    const seed = rand() * 10;
    for (const [name, p] of Object.entries(this.parts)) {
      for (let k = 0; k < p.def.n; k++) {
        const i = cat * p.def.n + k;
        let hex;
        if (name === 'eye') hex = coat.eye;
        else if (name === 'pupil') hex = 0x050505;
        else if (name === 'nose') hex = coat.parts.nose ?? 0xc07878;
        else hex = coat.parts[name] ?? coat.base;
        tmpColor.setHex(hex);
        if (p.def.coat) tmpColor.multiplyScalar(jit());
        p.mesh.setColorAt(i, tmpColor);
        if (p.def.coat) {
          const plain = coat.parts[name] !== undefined && name !== 'tail' && name !== 'ear';
          tmpColor.setHex(coat.c2); p.geo.attributes.aC2.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
          tmpColor.setHex(coat.c3); p.geo.attributes.aC3.setXYZ(i, tmpColor.r, tmpColor.g, tmpColor.b);
          p.geo.attributes.aP.setXYZ(i, plain ? 0 : coat.stripe, plain ? 0 : coat.patch, seed + k * 0.37);
        }
      }
      p.mesh.instanceColor.needsUpdate = true;
      if (p.def.coat) for (const a of ['aC2', 'aC3', 'aP']) p.geo.attributes[a].needsUpdate = true;
    }
  }

  flush() {
    for (const s of this.shapes) s.mesh.setMatrixAt(s.idx, s.node.matrixWorld);
    for (const p of Object.values(this.parts)) p.mesh.instanceMatrix.needsUpdate = true;
  }

  stats() { return Object.keys(this.parts).length; }
}

// Build the Object3D rig of one cat. Shapes are leaf nodes carrying the
// part's scale/offset; the animation code only rotates/moves joints.
export function buildRig(renderer, cat, size = 1) {
  const node = (parent, x = 0, y = 0, z = 0) => {
    const o = new THREE.Object3D(); o.position.set(x, y, z); parent.add(o); return o;
  };
  const shape = (parent, part, k, pos, scale, rot = null) => {
    const s = node(parent, ...pos);
    s.scale.set(...scale);
    if (rot) s.rotation.set(...rot);
    renderer.addShape(cat, part, k, s);
    return s;
  };
  const root = new THREE.Object3D();
  root.scale.setScalar(size);
  const tilt = node(root);
  const body = node(tilt, 0, 0.21, 0);
  shape(body, 'body', 0, [0, 0, -0.035], [0.084, 0.09, 0.2]);
  const chest = node(body, 0, 0.005, 0.095);
  const chestShape = shape(chest, 'chest', 0, [0, 0, 0], [0.084, 0.096, 0.1]);
  const neck = node(body, 0, 0.05, 0.165);
  neck.rotation.x = -0.75;
  shape(neck, 'neck', 0, [0, -0.02, 0], [0.2, 0.125, 0.22], [Math.PI, 0, 0]);
  const head = node(neck, 0, 0.095, 0.03);
  head.scale.setScalar(1.12);
  head.rotation.x = 0.75;
  shape(head, 'head', 0, [0, 0, 0], [0.068, 0.062, 0.066]);
  shape(head, 'muzzle', 0, [0, -0.024, 0.052], [0.035, 0.025, 0.03]);
  shape(head, 'nose', 0, [0, -0.008, 0.08], [0.009, 0.0065, 0.006]);
  const ears = [], eyes = [], pupils = [];
  for (const [k, sx] of [[0, -1], [1, 1]]) {
    const ear = node(head, sx * 0.037, 0.04, -0.005);
    ear.rotation.set(-0.12, 0, -sx * 0.3);
    shape(ear, 'ear', k, [0, 0, 0], [0.026, 0.05, 0.011]);
    ears.push(ear);
    const eye = shape(head, 'eye', k, [sx * 0.027, 0.008, 0.053], [0.0135, 0.0135, 0.0135]);
    eye.rotation.y = sx * 0.3;
    eyes.push(eye);
    pupils.push(shape(head, 'pupil', k, [sx * 0.0305, 0.008, 0.0655], [0.0036, 0.0108, 0.0036]));
  }
  const legs = [];
  const LEGS = [
    { front: true, side: -1, x: -0.052, y: -0.03, z: 0.12, L1: 0.1, L2: 0.1, r1: 0.03, r2: 0.021 },
    { front: true, side: 1, x: 0.052, y: -0.03, z: 0.12, L1: 0.1, L2: 0.1, r1: 0.03, r2: 0.021 },
    { front: false, side: -1, x: -0.058, y: -0.02, z: -0.15, L1: 0.11, L2: 0.1, r1: 0.042, r2: 0.021 },
    { front: false, side: 1, x: 0.058, y: -0.02, z: -0.15, L1: 0.11, L2: 0.1, r1: 0.042, r2: 0.021 },
  ];
  LEGS.forEach((d, k) => {
    const joint = node(body, d.x, d.y, d.z);
    shape(joint, 'legU', k, [0, 0.01, 0], [d.r1 * 4, d.L1 + d.r1, d.r1 * 4]);
    const lower = node(joint, 0, -d.L1, 0);
    shape(lower, 'legL', k, [0, 0.005, 0], [d.r2 * 4, d.L2 + 0.005, d.r2 * 4]);
    const paw = node(lower, 0, -d.L2, 0);
    shape(paw, 'paw', k, [0, 0.008, 0.012], [0.024, 0.014, 0.032]);
    legs.push({ ...d, joint, lower, paw, k });
  });
  const tail = [];
  let parent = node(body, 0, 0.035, -0.205);
  const TN = 8;
  for (let i = 0; i < TN; i++) {
    const seg = i === 0 ? parent : node(parent, 0, 0, -0.034);
    const r = 0.021 - i * 0.0011;
    shape(seg, 'tail', i, [0, 0, 0], [r * 4, 0.05, r * 4], [Math.PI / 2, 0, 0]);
    tail.push(seg);
    parent = seg;
  }
  return { root, tilt, body, chest, chestShape, neck, head, ears, eyes, pupils, legs, tail };
}
