// Entry point: renderer, scene, world, cats, game loop and the window.__cat
// debug hook for scripted tests.
import * as THREE from 'three';
import { mulberry32 } from './rng.js';
import { World, CHUNK } from './terrain.js';
import { buildTreeLibrary } from './trees.js';
import { Chunks } from './chunks.js';
import { wind } from './scatter.js';
import { waterUniforms } from './water.js';
import { Sky } from './sky.js';
import { CatRenderer, COATS } from './catModel.js';
import { CatBody } from './catAnim.js';
import { Input, Player } from './player.js';
import { NpcSet } from './npc.js';
import { UI } from './ui.js';
import { Audio } from './audio.js';

const params = new URLSearchParams(location.search);
const seed = params.has('seed') ? (parseInt(params.get('seed'), 10) >>> 0) : 20261222;

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.03, 1200);
addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
  renderer.setSize(innerWidth, innerHeight);
});

const world = new World(seed);
const lib = buildTreeLibrary(seed);
const chunks = new Chunks(world, lib, scene);
const sky = new Sky(scene);
const cats = new CatRenderer(scene, 11);
const playerBody = new CatBody(cats, 0, COATS[0], mulberry32(seed ^ 0x51), 1);
const input = new Input(renderer.domElement);
const player = new Player(playerBody, world, chunks, camera, input);
player.teleport(0, 0);
const npcs = new NpcSet(cats, world, seed);
const ui = new UI();
const audio = new Audio();

chunks.preload(player.pos);

let paused = true;
ui.overlay.addEventListener('click', () => {
  audio.start();
  renderer.domElement.requestPointerLock?.();
  paused = false;
  ui.showOverlay(false);
});
renderer.domElement.addEventListener('click', () => { if (!input.locked) renderer.domElement.requestPointerLock?.(); });
document.addEventListener('pointerlockchange', () => {
  if (!document.pointerLockElement && !window.__cat.scripted) { paused = true; ui.showOverlay(true); }
});

const events = [];
let last = performance.now();
let simTime = 0;

function step(dt) {
  simTime += dt;
  events.length = 0;
  if (input.wasPressed('KeyJ')) ui.toggleJournal(npcs.list);
  player.update(dt, events);
  const meows = events.filter((e) => e.type === 'meow');
  for (const m of meows) audio.meow(null, 1, 'player');
  chunks.update(player.pos, 1);
  const nightAmt = sky.uniforms.uNight.value;
  playerBody.night = nightAmt;
  playerBody.update(dt, world);
  npcs.update(dt, {
    player, playerSpeed: playerBody.speed, sitting: player.sitting, meows, world, chunks,
    night: sky.isNight(), nightAmt, audio, ui,
  });
  player.updateCamera(dt);
  cats.flush();
  sky.update(dt, player.focus, camera);
  wind.uTime.value = simTime;
  waterUniforms.uTime.value = simTime;
  audio.listener = { pos: camera.position, yaw: player.camYaw };
  let purr = 0;
  for (const n of npcs.list) {
    if (n.purring) purr = Math.max(purr, 1 - Math.hypot(n.body.pos.x - player.pos.x, n.body.pos.z - player.pos.z) / 3);
  }
  audio.setPurr(purr);
  ui.update(dt, { camera, npcs: npcs.list, nearest: npcs.nearest(player.pos), clock: sky.clock(), player });
  input.endFrame();
}

function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.1);
  last = now;
  if (!paused) step(dt);
  else { player.updateCamera(dt); cats.flush(); sky.update(0, player.focus, camera); }
  renderer.toneMappingExposure = sky.exposure ?? 1;
  renderer.render(scene, camera);
}
// Prime one frame so the first view (behind the overlay) is composed.
playerBody.update(0.016, world);
for (const n of npcs.list) n.body.update(0.016, world);
player.updateCamera(1);
requestAnimationFrame(frame);

// Debug / test hook.
window.__cat = {
  seed, scripted: false, THREE, scene, camera, renderer, world, chunks, sky, audio, ui,
  start() { this.scripted = true; paused = false; ui.showOverlay(false); },
  pause(p = true) { paused = p; },
  player: {
    get pos() { return { x: player.pos.x, y: player.pos.y, z: player.pos.z }; },
    teleport(x, z) { player.teleport(x, z); chunks.preload(player.pos); },
    get sitting() { return player.sitting; },
    get speed() { return playerBody.speed; },
    setCamYaw(y) { player.camYaw = y; },
  },
  npcObjs() { return npcs.list; },
  npcs() {
    return npcs.list.map((n) => ({
      name: n.name, personality: n.type, coat: n.coatName, state: n.state, trust: +n.trust.toFixed(1),
      met: n.met, befriended: n.befriended, pose: n.body.pose,
      x: +n.body.pos.x.toFixed(2), z: +n.body.pos.z.toFixed(2),
      dist: +Math.hypot(n.body.pos.x - player.pos.x, n.body.pos.z - player.pos.z).toFixed(2),
    }));
  },
  setTrust(name, v) { const n = npcs.list.find((k) => k.name === name); if (n) n.trust = v; },
  key(code, down) { input.key(code, down); },
  async press(code, ms = 100) { input.key(code, true); await new Promise((r) => setTimeout(r, ms)); input.key(code, false); },
  meow() { input.key('KeyM', true); setTimeout(() => input.key('KeyM', false), 50); },
  sit(on = true) { if (player.sitting !== on) input.pressed.add('KeyC'); },
  journal() { input.pressed.add('KeyJ'); },
  // Advance the simulation deterministically by n fixed steps of dt seconds.
  advance(n = 60, dt = 1 / 60) { for (let i = 0; i < n; i++) step(dt); renderer.toneMappingExposure = sky.exposure ?? 1; renderer.render(scene, camera); },
  stats() {
    const r = renderer.info.render;
    return { calls: r.calls, triangles: r.triangles, geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures, chunks: chunks.count, detailChunks: chunks.detailCount,
      chunkSize: CHUNK, toasts: ui.log.slice(-10), audio: audio.counts };
  },
  setTime(t) { sky.setTime(t); },
  getTime() { return sky.t; },
  pauseDay(p = true) { sky.paused = p; },
};
