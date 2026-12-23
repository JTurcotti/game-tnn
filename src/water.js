// Pond water: a flat disc per pond with a fresnel shader that reflects the
// sky colours, shows animated ripples and a sun glint, and supports fog.
import * as THREE from 'three';

let mat = null;
export const waterUniforms = {
  uTime: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uSunColor: { value: new THREE.Color(1, 1, 1) },
  uZenith: { value: new THREE.Color(0x3a6ab0) },
  uHorizon: { value: new THREE.Color(0xa8c8e8) },
  uDeep: { value: new THREE.Color(0x0e2a26) },
};

function material() {
  if (mat) return mat;
  mat = new THREE.ShaderMaterial({
    uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {}]),
    transparent: true, depthWrite: false, fog: true,
    vertexShader: /* glsl */`
      varying vec3 vW; varying vec2 vUvLocal;
      #include <fog_pars_vertex>
      void main(){
        vec4 w = modelMatrix * vec4(position, 1.0);
        vW = w.xyz; vUvLocal = position.xy;
        vec4 mvPosition = viewMatrix * w;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime; uniform vec3 uSunDir, uSunColor, uZenith, uHorizon, uDeep;
      varying vec3 vW; varying vec2 vUvLocal;
      #include <common>
      #include <fog_pars_fragment>
      float wh(vec2 p){ return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
      float wn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
        return mix(mix(wh(i),wh(i+vec2(1,0)),f.x), mix(wh(i+vec2(0,1)),wh(i+vec2(1,1)),f.x), f.y); }
      float hgt(vec2 p){
        return wn(p*1.3 + vec2(uTime*0.35, uTime*0.2))*0.5 + wn(p*3.1 - vec2(uTime*0.5, -uTime*0.3))*0.3
             + wn(p*7.0 + vec2(uTime*0.9, uTime*0.7))*0.2; }
      void main(){
        vec2 p = vW.xz;
        float e = 0.08;
        float h0 = hgt(p);
        vec3 n = normalize(vec3((h0 - hgt(p + vec2(e,0.0)))*0.9, 1.0, (h0 - hgt(p + vec2(0.0,e)))*0.9));
        vec3 v = normalize(cameraPosition - vW);
        float fres = 0.02 + 0.98 * pow(1.0 - max(dot(n, v), 0.0), 5.0);
        vec3 r = reflect(-v, n);
        vec3 sky = mix(uHorizon, uZenith, pow(clamp(r.y, 0.0, 1.0), 0.5));
        float spec = pow(max(dot(r, normalize(uSunDir)), 0.0), 220.0) * step(0.0, uSunDir.y);
        float diff = max(uSunDir.y, 0.05);
        vec3 body = uDeep * (0.35 + 0.8*diff) * (uHorizon*0.6 + 0.4);
        vec3 col = mix(body, sky, fres) + uSunColor * spec * 6.0;
        float alpha = mix(0.78, 0.97, fres);
        gl_FragColor = vec4(col, alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
  // Share the animated uniforms by reference.
  Object.assign(mat.uniforms, waterUniforms);
  return mat;
}

export function buildPond(pond, cx, cz, CHUNK) {
  const g = new THREE.CircleGeometry(pond.r * 1.02, 48);
  const m = new THREE.Mesh(g, material());
  m.rotation.x = -Math.PI / 2;
  m.position.set(pond.x, pond.level, pond.z);
  m.renderOrder = 2;
  return m;
}
