import * as THREE from 'three';
import { PALETTE } from '../art/direction.js';
import { STRIKE_R, STRIKE_WARN } from '../game/climax.js';
import { WATER_Y } from '../world/river.js';
import { hash1 } from '../core/rng.js';

/**
 * What a storm looks like: rain around the camera, a circle on the water where
 * each bolt is about to land, and the bolt. All of it only shows; the sim in
 * game/climax.js decides.
 */
const DROPS = 520;
const POOL = 5;

export class StormView {
  constructor(scene) {
    this.scene = scene;
    this.uTime = { value: 0 };
    this.uMix = { value: 0 };

    const pos = [];
    for (let i = 0; i < DROPS; i++) {
      const x = (hash1(i, 1) - 0.5) * 90;
      const y = hash1(i, 2) * 60;
      const z = hash1(i, 3) * 110 - 10;
      pos.push(x, y, z, x + 0.25, y + 2.6, z + 0.7);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const end = new Float32Array(DROPS * 2).map((_, i) => i & 1);
    g.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));
    this.rain = new THREE.LineSegments(g, new THREE.ShaderMaterial({
      name: 'Rain',
      transparent: true,
      depthWrite: false,
      uniforms: { uTime: this.uTime, uMix: this.uMix, uColor: { value: new THREE.Color(PALETTE.rain) } },
      vertexShader: /* glsl */ `
        attribute float aEnd;
        uniform float uTime;
        void main() {
          vec3 p = position;
          // Both ends of a drop wrap together: wrap the foot, add the length.
          float foot = position.y - aEnd * 2.6;
          p.y = mod(foot - uTime * 95.0, 60.0) - 24.0 + aEnd * 2.6;
          gl_Position = projectionMatrix * viewMatrix * vec4(p + vec3(cameraPosition.x, cameraPosition.y, cameraPosition.z), 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uMix;
        void main() { gl_FragColor = vec4(uColor, 0.34 * uMix); }`,
    }));
    this.rain.frustumCulled = false;
    this.rain.layers.set(1);
    this.rain.visible = false;
    scene.add(this.rain);

    const ring = new THREE.RingGeometry(STRIKE_R - 0.9, STRIKE_R, 32).rotateX(-Math.PI / 2);
    const disc = new THREE.CircleGeometry(STRIKE_R, 32).rotateX(-Math.PI / 2);
    // A bolt is a stack of kinked slabs, two crossed ribbons wide.
    const bolt = [];
    let x0 = 0; let z0 = 0;
    for (let i = 0; i < 9; i++) {
      const x1 = i === 8 ? 5 : (hash1(i, 9) - 0.5) * 9;
      const z1 = (hash1(i, 10) - 0.5) * 7;
      const w = 0.35 + i * 0.09;
      const y0 = i * 13; const y1 = y0 + 13;
      bolt.push(x0 - w, y0, z0, x0 + w, y0, z0, x1 + w, y1, z1, x0 - w, y0, z0, x1 + w, y1, z1, x1 - w, y1, z1);
      bolt.push(x0, y0, z0 - w, x0, y0, z0 + w, x1, y1, z1 + w, x0, y0, z0 - w, x1, y1, z1 + w, x1, y1, z1 - w);
      x0 = x1; z0 = z1;
    }
    const boltGeo = new THREE.BufferGeometry();
    boltGeo.setAttribute('position', new THREE.Float32BufferAttribute(bolt, 3));

    const flat = (k) => new THREE.MeshBasicMaterial({
      color: new THREE.Color(PALETTE.strike).multiplyScalar(k), transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
    });
    this.items = [];
    for (let i = 0; i < POOL; i++) {
      const it = { ring: new THREE.Mesh(ring, flat(1.6)), disc: new THREE.Mesh(disc, flat(1)), bolt: new THREE.Mesh(boltGeo, flat(3)) };
      for (const m of Object.values(it)) { m.visible = false; m.layers.set(1); m.renderOrder = 6; scene.add(m); }
      this.items.push(it);
    }
  }

  update(game, time) {
    this.uTime.value = time;
    this.uMix.value = game.stormMix;
    this.rain.visible = game.stormMix > 0.02;
    for (let i = 0; i < POOL; i++) {
      const { ring, disc, bolt } = this.items[i];
      const s = game.strikes[i];
      ring.visible = disc.visible = !!s;
      bolt.visible = !!s && s.t <= 0;
      if (!s) continue;
      // The disc fills toward the ring: full means now.
      const k = Math.min(1, 1 - s.t / STRIKE_WARN);
      ring.position.set(s.x, WATER_Y + 0.35, s.z);
      disc.position.set(s.x, WATER_Y + 0.3, s.z);
      disc.scale.setScalar(Math.max(0.05, k));
      disc.material.opacity = 0.25 + 0.4 * k;
      bolt.position.set(s.x, WATER_Y, s.z);
      bolt.rotation.y = s.x;
    }
  }
}
