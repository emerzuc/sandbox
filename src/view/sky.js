import * as THREE from 'three';
import { PALETTE, biomeAt } from '../art/direction.js';

/**
 * Sky dome: three stops of the biome's sky, a sun, and long flat evening
 * clouds. One inverted sphere that rides with the camera. It writes no depth,
 * so the post chain still treats it as background, and it sits on layer 0, so
 * the water's mirrored camera sees it too.
 */

const RADIUS = 1600;

export class Sky {
  constructor(scene) {
    const sun = new THREE.Vector3(...PALETTE.sunDirection).normalize();

    this.uniforms = {
      uZenith: { value: new THREE.Color() },
      uMid: { value: new THREE.Color() },
      uHorizon: { value: new THREE.Color() },
      uFog: { value: new THREE.Color() },
      uCloud: { value: new THREE.Color() },
      uStars: { value: 0 },
      uSunColor: { value: new THREE.Color() },
      uSunDir: { value: sun },
    };

    const material = new THREE.ShaderMaterial({
      name: 'Sky',
      uniforms: this.uniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          // The dome is centred on the camera, so the direction is the
          // vertex itself; the projection ignores the camera's translation.
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith;
        uniform vec3 uMid;
        uniform vec3 uHorizon;
        uniform vec3 uFog;
        uniform vec3 uSunColor;
        uniform vec3 uCloud;
        uniform float uStars;
        uniform vec3 uSunDir;
        varying vec3 vDir;

        float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vn(vec2 p) {
          vec2 i = floor(p), f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
        }

        void main() {
          vec3 d = normalize(vDir);
          float y = d.y;

          // Three stops, biased toward the horizon: most of the sky the chase
          // camera sees is the band just above the ridge line.
          vec3 sky = mix(uHorizon, uMid, smoothstep(0.0, 0.22, y));
          sky = mix(sky, uZenith, smoothstep(0.18, 0.75, y));

          // Stars: one per cell of a grid on the dome, most cells empty.
          if (uStars > 0.01) {
            vec2 g = vec2(atan(d.x, d.z) * 46.0, y * 70.0);
            vec2 id = floor(g);
            vec2 q = fract(g) - 0.5 - (vec2(h21(id + 3.1), h21(id + 7.7)) - 0.5) * 0.6;
            float on = step(0.86, h21(id));
            sky += vec3(0.9, 0.95, 1.0) * on * smoothstep(0.16, 0.02, length(q)) * smoothstep(0.05, 0.3, y) * uStars * 0.9;
          }

          // Clouds: noise stretched flat, on a plane overhead, so they run in
          // long bars toward the horizon.
          vec2 cp = d.xz / (max(y, 0.02) + 0.12);
          float c = vn(cp * vec2(0.9, 2.6)) * 0.6 + vn(cp * vec2(2.3, 6.1) + 7.0) * 0.4;
          sky = mix(sky, uCloud, smoothstep(0.52, 0.8, c) * smoothstep(0.03, 0.16, y) * 0.62);

          // The last few degrees above the horizon meet the fogged terrain,
          // so they must agree with the fog colour or the ridge line shows a
          // seam. Below the horizon (seen only in the reflection) it darkens.
          sky = mix(uFog, sky, smoothstep(0.0, 0.09, y));
          sky *= 1.0 - 0.35 * smoothstep(0.0, -0.3, y);

          // Sun: a tight disc and a wide warm halo, both in the palette's sun
          // colour.
          float s = max(dot(d, uSunDir), 0.0);
          vec3 sun = uSunColor * (pow(s, 900.0) * 3.0 + pow(s, 14.0) * 0.45 + pow(s, 3.0) * 0.08);

          gl_FragColor = vec4(sky + sun, 1.0);
          #include <colorspace_fragment>
        }
      `,
    });

    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 32, 18), material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -10;
    scene.add(this.mesh);
  }

  update(camera, playerZ) {
    this.mesh.position.copy(camera.position);
    const b = biomeAt(playerZ);
    this.uniforms.uZenith.value.copy(b.skyZenith);
    this.uniforms.uMid.value.copy(b.skyMid);
    this.uniforms.uHorizon.value.copy(b.skyHorizon);
    this.uniforms.uFog.value.copy(b.fogColor);
    this.uniforms.uCloud.value.copy(b.cloud);
    this.uniforms.uStars.value = b.stars;
    this.uniforms.uSunColor.value.copy(b.sunColor);
  }
}
