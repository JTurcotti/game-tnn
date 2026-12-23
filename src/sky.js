// Sky dome shader (gradient, sun disk and glow, moon, stars), sun/moon
// directional light with a player-following shadow camera, hemisphere fill,
// fog, and the 6-minute day/night cycle.
import * as THREE from 'three';
import { smoothstep, lerp } from './rng.js';
import { waterUniforms } from './water.js';

export const DAY_LENGTH = 360; // seconds

const K = {
  dayZen: new THREE.Color(0x2f62b8), dayHor: new THREE.Color(0xb4d2ec),
  setZen: new THREE.Color(0x2c3e70), setHor: new THREE.Color(0xf09a5a),
  nightZen: new THREE.Color(0x020610), nightHor: new THREE.Color(0x0c1830),
  sunDay: new THREE.Color(0xfff2e0), sunSet: new THREE.Color(0xff8a40),
  moon: new THREE.Color(0x9fb4e8),
  hemiDay: new THREE.Color(0xa8c8ff), hemiNight: new THREE.Color(0x3a4c78),
  groundDay: new THREE.Color(0x5a5030), groundNight: new THREE.Color(0x101418),
};

export class Sky {
  constructor(scene) {
    this.scene = scene;
    this.t = 0.3; // 0.25 sunrise, 0.5 noon, 0.75 sunset
    this.paused = false;
    this.uniforms = {
      uSunDir: { value: new THREE.Vector3() }, uMoonDir: { value: new THREE.Vector3() },
      uZenith: { value: new THREE.Color() }, uHorizon: { value: new THREE.Color() },
      uSunColor: { value: new THREE.Color() }, uNight: { value: 0 }, uTime: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms, side: THREE.BackSide, depthWrite: false, fog: false,
      vertexShader: /* glsl */`
        varying vec3 vDir;
        void main(){ vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0); gl_Position = p.xyww; }`,
      fragmentShader: /* glsl */`
        uniform vec3 uSunDir, uMoonDir, uZenith, uHorizon, uSunColor; uniform float uNight, uTime;
        varying vec3 vDir;
        float sh(vec3 p){ return fract(sin(dot(p, vec3(12.9898, 78.233, 45.164))) * 43758.5453); }
        void main(){
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = mix(uHorizon, uZenith, pow(clamp(h, 0.0, 1.0), 0.45));
          col = mix(col, uHorizon * 0.55, smoothstep(0.0, -0.25, h));
          float sd = max(dot(d, uSunDir), 0.0);
          float sunUp = smoothstep(-0.12, 0.05, uSunDir.y);
          col += uSunColor * (pow(sd, 6.0) * 0.28 + pow(sd, 64.0) * 0.6) * sunUp;
          // Horizon warmth on the sun side around sunrise/sunset.
          float low = 1.0 - smoothstep(0.0, 0.35, abs(uSunDir.y));
          col += uSunColor * low * pow(sd, 2.0) * smoothstep(0.4, 0.0, h) * 0.35;
          col += uSunColor * smoothstep(0.99955, 0.9998, sd) * 18.0 * sunUp;
          // Moon and stars.
          float md = max(dot(d, uMoonDir), 0.0);
          col += vec3(0.9, 0.95, 1.1) * smoothstep(0.9993, 0.9996, md) * 2.5 * uNight;
          col += vec3(0.5, 0.6, 0.9) * pow(md, 40.0) * 0.08 * uNight;
          vec3 cell = floor(d * 260.0);
          float s = sh(cell);
          float star = step(0.9975, s) * smoothstep(0.0, 0.2, h);
          float tw = 0.6 + 0.4 * sin(uTime * (2.0 + s * 5.0) + s * 40.0);
          col += vec3(1.0, 0.95, 0.85) * star * tw * uNight * 1.6;
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.dome = new THREE.Mesh(new THREE.SphereGeometry(900, 32, 16), mat);
    this.dome.frustumCulled = false;
    this.dome.renderOrder = -1;
    scene.add(this.dome);

    this.sun = new THREE.DirectionalLight(0xffffff, 3);
    this.sun.castShadow = true;
    const sc = this.sun.shadow.camera;
    sc.left = -28; sc.right = 28; sc.top = 28; sc.bottom = -28; sc.near = 1; sc.far = 160;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    scene.add(this.sun, this.sun.target);
    this.hemi = new THREE.HemisphereLight(0xa8c8ff, 0x5a5030, 1);
    scene.add(this.hemi);
    scene.fog = new THREE.FogExp2(0xb4d2ec, 0.0105);
    this.lightDir = new THREE.Vector3();
    this.apply();
  }

  setTime(t) { this.t = ((t % 1) + 1) % 1; this.apply(); }

  update(dt, focus, camera) {
    if (!this.paused) this.t = (this.t + dt / DAY_LENGTH) % 1;
    this.uniforms.uTime.value += dt;
    this.dome.position.copy(camera.position);
    this.apply();
    // Shadow camera follows the player, snapped to shadow texels to avoid shimmer.
    const d = this.lightDir;
    const texel = 56 / 2048;
    const fx = Math.round(focus.x / texel) * texel, fz = Math.round(focus.z / texel) * texel;
    this.sun.target.position.set(fx, focus.y, fz);
    this.sun.position.set(fx + d.x * 80, focus.y + d.y * 80, fz + d.z * 80);
  }

  apply() {
    const a = (this.t - 0.25) * Math.PI * 2;
    const sunDir = this.uniforms.uSunDir.value.set(Math.cos(a), Math.sin(a), 0.35).normalize();
    const moonDir = this.uniforms.uMoonDir.value.copy(sunDir).multiplyScalar(-1);
    moonDir.z = 0.35; moonDir.normalize();
    const e = sunDir.y;
    const day = smoothstep(-0.05, 0.3, e);       // 0 at dusk, 1 by mid-morning
    const night = smoothstep(0.02, -0.18, e);      // 1 at full night
    const setAmt = 1 - smoothstep(0.0, 0.35, Math.abs(e + 0.02));
    const zen = this.uniforms.uZenith.value, hor = this.uniforms.uHorizon.value;
    zen.copy(K.setZen).lerp(K.dayZen, day).lerp(K.nightZen, night);
    hor.copy(K.setHor).lerp(K.dayHor, day).lerp(K.nightHor, night);
    hor.lerp(K.setHor, setAmt * 0.6 * (1 - night));
    const sunCol = this.uniforms.uSunColor.value.copy(K.sunSet).lerp(K.sunDay, day);
    this.uniforms.uNight.value = night;

    // Main light: sun by day, moon by night (crossfading through dusk).
    const useMoon = e < -0.04;
    this.lightDir.copy(useMoon ? moonDir : sunDir);
    // The moon is lifted well above the horizon as a light so the meadow is
    // readable from early evening; a grazing moon leaves the ground black.
    const minY = useMoon ? 0.55 : 0.12;
    if (this.lightDir.y < minY) { this.lightDir.y = minY; this.lightDir.normalize(); }
    if (useMoon) {
      this.sun.color.copy(K.moon);
      this.sun.intensity = 1.05 * smoothstep(-0.03, -0.15, e);
    } else {
      this.sun.color.copy(sunCol);
      this.sun.intensity = 3.2 * smoothstep(-0.06, 0.08, e) * (0.6 + 0.4 * day);
    }
    // Twilight glow: the sky still lights the ground while the sun is just
    // under the horizon and before the moon takes over, so dusk never goes
    // darker than full night.
    const tw = setAmt * (1 - night);
    this.hemi.color.copy(K.hemiNight).lerp(K.hemiDay, day);
    this.hemi.color.lerp(K.setHor, tw * 0.35);
    this.hemi.groundColor.copy(K.groundNight).lerp(K.groundDay, Math.max(day, tw * 0.6));
    this.hemi.intensity = lerp(0.72, 1.1, day) + 1.2 * tw * (1 - day);
    this.scene.fog.color.copy(hor);
    // Cats see well in the dark: open the exposure through dusk and night.
    this.exposure = 1 + 0.55 * night + 0.45 * tw * (1 - day);

    waterUniforms.uSunDir.value.copy(sunDir);
    waterUniforms.uSunColor.value.copy(sunCol).multiplyScalar(day);
    waterUniforms.uZenith.value.copy(zen);
    waterUniforms.uHorizon.value.copy(hor);
  }

  // Hours on a 24 h clock, for the HUD.
  clock() {
    const h = (this.t * 24 + 0) % 24;
    const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  }
  isNight() { return this.uniforms.uNight.value > 0.5; }
}
