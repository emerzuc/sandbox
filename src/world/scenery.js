import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE, BIOMES, placeAt } from '../art/direction.js';
import { loft, sec, slab, upright, box, tube, OCT, HEX } from '../view/shapes.js';
import { guardFlatNormals } from '../view/shaderGuards.js';
import { injectHaze } from './terrainMaterial.js';
import { mulberry32 } from '../core/rng.js';
import { clamp01 } from '../core/math.js';
import { CHUNK_LEN } from './terrain.js';
import { WORLD_SEED, WORLD_HALF_W, shoreSDF, terrainHeight, riverCenterX, riverHalfWidth, islandAt } from './river.js';

/**
 * What lives on the banks. Nothing here touches the simulation: it is placed
 * from the chunk index alone, on land, and the land is what collides.
 *
 * Cost is one draw call per *kind*, however many stand in view: every kind is
 * one merged geometry with its paint baked into the vertices, drawn through an
 * InstancedMesh. Scenery sits on layer 1 with the machines, so the water's
 * mirrored camera — which would double the bill — never sees it.
 */
const SCENERY_LAYER = 1;
const AHEAD = 860; // past this, fog has it
const BEHIND = 60;

// ---------------------------------------------------------------- modelling

const _c = new THREE.Color();

/** Bake a palette colour (and an optional glow, 0..n) into a geometry. */
function paint(geo, hex, { glow = 0, dark = 0.62, base = 0, top = 8 } = {}) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal') g.deleteAttribute(k);
  _c.set(hex);
  const p = g.attributes.position;
  const col = new Float32Array(p.count * 3);
  const gl = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    // Darker toward the foot: the contact shadow these objects do not cast.
    const k = dark + (1 - dark) * clamp01((p.getY(i) - base) / (top - base));
    col[i * 3] = _c.r * k; col[i * 3 + 1] = _c.g * k; col[i * 3 + 2] = _c.b * k;
    gl[i] = glow;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('aGlow', new THREE.BufferAttribute(gl, 1));
  return g;
}
const stand = (outline, sections) => loft(outline, sections).rotateX(-Math.PI / 2);
const blob = (r, sy, x, y, z) => new THREE.IcosahedronGeometry(r, 0).scale(1, sy, 1).translate(x, y, z);
const P = PALETTE;

/** Dry-country tree: crooked trunk, flat crowns at different heights. */
function savannaTree(crown) {
  const o = { base: 0, top: 9 };
  return mergeGeometries([
    paint(stand(HEX, [sec(0, 0.55), sec(2.6, 0.38, 0.38, 0.5), sec(5.2, 0.3, 0.3, -0.3), sec(7, 0.16)]), P.trunk, o),
    paint(stand(HEX, [sec(0, 0.24), sec(3.4, 0.1)]).rotateZ(-0.9).translate(0.1, 3.0, 0), P.trunk, o),
    paint(blob(3.0, 0.36, -0.3, 7.6, 0), crown, o),
    paint(blob(2.2, 0.38, 2.7, 5.7, 0.4), crown, o),
    paint(blob(1.7, 0.4, -2.2, 6.3, -1.1), crown, o),
  ]);
}

/** Buriti palm: bare pole, a burst of fans. */
function palm() {
  const o = { base: 0, top: 11 };
  const parts = [paint(stand(HEX, [sec(0, 0.5), sec(5, 0.34, 0.34, 0.3), sec(10.5, 0.28, 0.28, 0.9)]), P.trunkPale, o)];
  for (let i = 0; i < 9; i++) {
    const frond = slab([[0, 0], [0.75, 1.7], [0.45, 3.9], [0, 4.6], [-0.45, 3.9], [-0.75, 1.7]], 0.1);
    parts.push(paint(frond.rotateX(0.55 - (i % 3) * 0.5).rotateY((i / 9) * Math.PI * 2).translate(0, 10.6, -0.9), i % 3 ? P.leafPalm : P.leafLight, o));
  }
  return mergeGeometries(parts);
}

/** Forest giant: buttressed trunk, stacked crown catching light on top. */
function jungleTree() {
  const o = { base: 1, top: 17 };
  return mergeGeometries([
    paint(stand(HEX, [sec(0, 1.5), sec(1.8, 0.6), sec(10, 0.42)]), P.trunkPale, o),
    paint(blob(4.6, 0.62, 0, 10.4, 0), P.leafDeep, o),
    paint(blob(3.6, 0.62, 2.2, 13.0, 1.0), P.leafMid, o),
    paint(blob(3.3, 0.62, -2.1, 13.4, -0.8), P.leafMid, o),
    paint(blob(2.4, 0.6, 0.2, 15.6, 0.2), P.leafLight, o),
  ]);
}

/** Undergrowth, or a flowering crown, depending on the paint. */
function bush(a, b) {
  const o = { base: -0.5, top: 3 };
  return mergeGeometries([
    paint(blob(1.7, 0.75, 0, 0.8, 0), a, o), paint(blob(1.3, 0.8, 1.6, 0.6, 0.5), b, o), paint(blob(1.1, 0.8, -1.3, 0.5, -0.7), b, o),
  ]);
}

function mound() {
  const o = { base: 0, top: 5 };
  return mergeGeometries([
    paint(stand(OCT, [sec(0, 1.5), sec(1.6, 1.0, 1.0, 0.1), sec(3.4, 0.6, 0.6, 0.2), sec(4.8, 0.05, 0.05, 0.2)]), P.mound, o),
    paint(stand(OCT, [sec(0, 0.9), sec(1.6, 0.5), sec(2.5, 0.05)]).translate(1.3, 0, 0.5), P.mound, o),
  ]);
}

/** Riverside house on stilts, porch to the water (+Z), window lit. */
function house(wall) {
  const o = { base: -2, top: 7 };
  const parts = [];
  for (const x of [-2.4, 2.4]) for (const z of [-1.9, 2.9]) parts.push(paint(box(0.35, 8, 0.35).translate(x, -1, z), P.plank, o));
  parts.push(paint(box(6.2, 0.35, 6.6).translate(0, 2.9, 0.6), P.plank, o));
  parts.push(paint(box(5.2, 3.2, 4).translate(0, 4.6, -0.4), wall, o));
  parts.push(paint(loft([[-3.4, 0], [3.4, 0], [0, 2.3]], [sec(-3.0), sec(3.6)]).translate(0, 6.1, 0), P.houseRoof, o));
  parts.push(paint(box(1.1, 1.1, 0.1).translate(-1.3, 4.9, 1.66), P.window, { glow: 0.9 }));
  parts.push(paint(box(1.1, 2.1, 0.1).translate(1.2, 4.2, 1.66), P.plank, o));
  return mergeGeometries(parts);
}

/** Drowned tower: broken crown, moss at the foot, a few windows still lit. */
function tower(seed, w, h) {
  const rnd = mulberry32(seed);
  const o = { base: 0, top: h * 0.8, dark: 0.5 };
  const parts = [
    paint(box(w, h, w).translate(0, h / 2 - 3, 0), P.ruin, o),
    paint(box(w * 0.55, h * 0.24, w).translate(-w * 0.22, h * 1.1 - 3, 0), P.ruin, o),
    paint(box(w * 1.08, 0.7, w * 1.08).translate(0, h * 0.5 - 3, 0), P.ruinDark, o),
    paint(blob(w * 0.62, 0.5, w * 0.25, 0.4, w * 0.3), P.ruinMoss, o),
    paint(blob(w * 0.4, 0.45, w * 0.2, h - 2.8, 0), P.ruinMoss, { ...o, top: h * 0.4 }),
  ];
  const floors = Math.floor(h / 3.6);
  for (let f = 1; f < floors; f++) {
    for (const [nx, nz] of [[0, -1], [1, 0], [-1, 0]]) {
      for (const u of [-0.28, 0.02, 0.3]) {
        const lit = rnd() < 0.3;
        if (!lit && rnd() < 0.35) continue;
        const win = nz ? box(w * 0.16, 1.7, 0.12) : box(0.12, 1.7, w * 0.16);
        win.translate(nx ? nx * w * 0.5 : u * w, f * 3.6 - 2.4, nz ? nz * w * 0.5 : u * w);
        parts.push(paint(win, lit ? P.window : P.ruinDark, lit ? { glow: 1.5, dark: 1 } : { dark: 1 }));
      }
    }
  }
  return mergeGeometries(parts);
}

/** Two broken piers and what is left of the arch between them. */
function arch() {
  const o = { base: 0, top: 12, dark: 0.55 };
  return mergeGeometries([
    paint(box(2.2, 14, 2.6).translate(-4.6, 4, 0), P.ruin, o),
    paint(box(2.2, 10, 2.6).translate(4.6, 2, 0), P.ruin, o),
    paint(upright([[10.6, 1.3], [12.6, 1.3], [12.6, -1.3], [10.6, -1.3]], 6).translate(-3.4, 0, 0), P.ruinDark, o),
    paint(blob(1.7, 0.6, -4.6, 11.4, 0.4), P.ruinMoss, o), paint(blob(1.5, 0.6, 4.6, 7.2, 0), P.ruinMoss, o),
  ]);
}

/** Highland pine: bare trunk, branches turned up into a candelabrum. */
function pine() {
  const o = { base: 0, top: 13 };
  const parts = [paint(stand(HEX, [sec(0, 0.55), sec(7, 0.38), sec(11.5, 0.24)]), P.trunk, o)];
  for (const [y, r, h, c] of [[8.6, 4.4, 1.5, P.pine], [10.4, 3.5, 1.3, P.pine], [12.0, 2.2, 1.0, P.pineTop]]) {
    parts.push(paint(stand(OCT, [sec(0, 0.3), sec(h, r), sec(h + 0.5, r * 0.8), sec(h + 0.7, 0.2)]).translate(0, y - h, 0), c, o));
  }
  return mergeGeometries(parts);
}

/** Lamp on a pole, for the night stretch. */
function lantern() {
  return mergeGeometries([
    paint(tube(0.14, 0.2, 5, 6).translate(0, 2.5, 0), P.plank, { base: 0, top: 5 }),
    paint(box(0.9, 1.1, 0.9).translate(0, 5.4, 0), P.window, { glow: 1.8, dark: 1 }),
    paint(stand(HEX, [sec(0, 0.9), sec(0.6, 0.1)]).translate(0, 6.0, 0), P.houseRoof, { dark: 1 }),
  ]);
}

/** Wooden riverboat left on the sand, ribs showing. */
function wreck() {
  const o = { base: -1, top: 4, dark: 0.55 };
  const HULL = [[-1, 1], [-0.7, -0.7], [0, -1], [0.7, -0.7], [1, 1], [0.8, 1], [0, -0.7], [-0.8, 1]];
  const parts = [paint(loft(HULL, [sec(-6, 0.8, 1.2, 0.8), sec(-2, 2.4, 1.8, 0.4), sec(2, 2.4, 1.8, 0.4), sec(6.5, 0.2, 1.4, 1.4)]), P.hullWood, o)];
  for (let i = 0; i < 4; i++) for (const sx of [-1, 1]) parts.push(paint(box(0.3, 2.6, 0.35).rotateZ(-sx * 0.25).translate(sx * 2.3, 2.4, -3 + i * 1.7), P.trunkPale, o));
  return mergeGeometries(parts).rotateZ(0.32);
}

/**
 * The kinds. `sway` is how far the wind moves the top; `cap` bounds the
 * instance buffer. Per biome, `mix` says what grows and how thickly.
 */
const KINDS = {
  tree: { geo: () => savannaTree(P.leafDry), cap: 420, sway: 1 },
  ipe: { geo: () => savannaTree(P.leafWarm), cap: 120, sway: 1 },
  palm: { geo: palm, cap: 220, sway: 1.6 },
  giant: { geo: jungleTree, cap: 620, sway: 0.7 },
  bush: { geo: () => bush(P.leafMid, P.leafLight), cap: 520, sway: 0.4 },
  scrub: { geo: () => bush(P.leafDry, P.leafLight), cap: 320, sway: 0.4 },
  bloom: { geo: () => bush(P.blossom, P.leafMid), cap: 200, sway: 0.4 },
  mound: { geo: mound, cap: 120, sway: 0 },
  houseA: { geo: () => house(P.houseWall), cap: 40, sway: 0 },
  houseB: { geo: () => house(P.houseWallB), cap: 40, sway: 0 },
  houseC: { geo: () => house(P.houseWallC), cap: 40, sway: 0 },
  towerA: { geo: () => tower(11, 11, 34), cap: 80, sway: 0 },
  towerB: { geo: () => tower(23, 9, 22), cap: 100, sway: 0 },
  arch: { geo: arch, cap: 60, sway: 0 },
  pine: { geo: pine, cap: 420, sway: 0.5 },
  lantern: { geo: lantern, cap: 160, sway: 0 },
  wreck: { geo: wreck, cap: 60, sway: 0 },
};

/** [kind, how many tries per chunk, min shore distance, max, scale lo, hi] */
const PLANTING = {
  chapada: [
    ['tree', 26, 12, 95, 0.8, 1.5], ['ipe', 5, 12, 70, 0.9, 1.5], ['scrub', 22, 5, 80, 0.6, 1.3],
    ['palm', 9, 7, 22, 0.8, 1.2], ['mound', 7, 9, 70, 0.7, 1.5],
  ],
  mata: [
    ['giant', 52, 14, 100, 0.8, 1.35], ['bush', 44, 4.5, 60, 0.8, 1.9], ['palm', 14, 7, 30, 0.9, 1.4],
    ['bloom', 9, 5, 40, 0.8, 1.6],
  ],
  cidade: [
    ['towerA', 5, 24, 90, 0.8, 1.3], ['towerB', 7, 15, 80, 0.8, 1.3], ['arch', 3, 11, 40, 0.8, 1.2],
    ['bush', 22, 4.5, 50, 0.7, 1.5], ['giant', 9, 16, 80, 0.6, 1.0], ['bloom', 8, 5, 40, 0.8, 1.5],
  ],
  dunas: [
    ['palm', 15, 8, 60, 0.8, 1.4], ['scrub', 14, 5, 70, 0.5, 1.1], ['wreck', 8, 11, 60, 0.9, 1.5],
  ],
  serra: [
    ['pine', 36, 13, 100, 0.8, 1.5], ['bush', 20, 4.5, 50, 0.6, 1.4], ['lantern', 11, 6, 14, 0.9, 1.2],
  ],
};
// A village every so often on the tableland, so the river is somewhere people live.
const VILLAGE_CHANCE = 0.34;
const VILLAGES = new Set(['chapada', 'dunas', 'serra']);
// On the strip of land in a double channel only low things grow: a crown there
// would hide the other arm.
const LOW = new Set(['bush', 'scrub', 'bloom', 'mound']);

function biomeNameAt(z, roll) {
  const { i, prev, t } = placeAt(z);
  // Inside the blend band the two plantings interleave, plant by plant.
  return BIOMES[t < 1 && roll > t ? prev : i].name;
}

/** Everything standing in chunk ci: [{ kind, x, y, z, yaw, s, tint }]. Pure. */
export function plantChunk(ci) {
  const out = [];
  const z0 = ci * CHUNK_LEN;
  const rnd = mulberry32((Math.imul(ci, 0x9e3779b1) ^ WORLD_SEED ^ 0x7ee5) >>> 0);

  for (const { name } of BIOMES) {
    for (const [kind, tries, lo, hi, s0, s1] of PLANTING[name]) {
      for (let i = 0; i < tries; i++) {
        const z = z0 + rnd() * CHUNK_LEN;
        const side = rnd() < 0.5 ? -1 : 1;
        const u = rnd();
        const roll = rnd();
        const s = s0 + (s1 - s0) * rnd();
        const yaw = rnd() * Math.PI * 2;
        const tint = 0.82 + rnd() * 0.34;
        if (biomeNameAt(z, roll) !== name) continue;
        const isl = islandAt(z);
        const cx = riverCenterX(z);
        let x;
        if (isl.amt > 0.9 && LOW.has(kind) && roll < 0.4) x = cx + isl.off + (u * 2 - 1) * (isl.hw - lo);
        // Squared: thicker near the water, where the eye is.
        else x = cx + side * (riverHalfWidth(z) + lo + (hi - lo) * u * u);
        if (Math.abs(x) > WORLD_HALF_W - 4) continue;
        if (shoreSDF(x, z) < lo - 0.5) continue;
        const y = terrainHeight(x, z);
        // Not on a cliff face.
        const g = Math.abs(terrainHeight(x + 2, z) - y) + Math.abs(terrainHeight(x, z + 2) - y);
        if (g > (LOW.has(kind) ? 4.5 : kind === 'wreck' ? 0.9 : 3)) continue;
        out.push({ kind, x, y: y - 0.3, z, yaw, s, tint });
      }
    }
  }

  if (rnd() < VILLAGE_CHANCE) {
    const side = rnd() < 0.5 ? -1 : 1;
    const at = z0 + CHUNK_LEN * (0.3 + 0.3 * rnd());
    for (let i = 0; i < 5; i++) {
      const z = at + (i - 2) * 11 + rnd() * 3;
      const k = 13 + rnd() * 10;
      if (!VILLAGES.has(biomeNameAt(z, 0.5))) continue;
      const x = riverCenterX(z) + side * (riverHalfWidth(z) + k);
      if (shoreSDF(x, z) < 12) continue;
      // Porch (+Z in the model) turned to the river.
      out.push({ kind: ['houseA', 'houseB', 'houseC'][Math.floor(rnd() * 3)], x, y: terrainHeight(x, z) - 0.4, z, yaw: -side * Math.PI / 2 + (rnd() - 0.5) * 0.5, s: 1.05 + rnd() * 0.25, tint: 1 });
    }
  }
  return out;
}

/** Waterfall at this chunk, or null: forest only, off a wall that is tall enough. */
export function fallAt(ci) {
  const rnd = mulberry32((Math.imul(ci, 0x85ebca6b) ^ 0xfa11) >>> 0);
  if (rnd() > 0.55) return null;
  const z = (ci + 0.2 + 0.6 * rnd()) * CHUNK_LEN;
  if (biomeNameAt(z, 0.5) !== 'mata') return null;
  const side = rnd() < 0.5 ? -1 : 1;
  const w = 5 + rnd() * 5;
  return { z, side, w };
}

function buildFall({ z, side, w }) {
  const ROWS = 22;
  const COLS = 5;
  const REACH = 34;
  const pos = []; const uv = []; const idx = [];
  let y0 = 0;
  for (let r = 0; r <= ROWS; r++) {
    // From the lip, inland, down to just past the waterline.
    const d = REACH - (r / ROWS) * (REACH + 1.5);
    for (let c = 0; c <= COLS; c++) {
      const u = c / COLS;
      const zz = z + (u - 0.5) * w * (1 + (r / ROWS) * 0.35);
      const x = riverCenterX(zz) + side * (riverHalfWidth(zz) + d);
      const y = Math.max(terrainHeight(x, zz), 0) + 0.7 + Math.sin(u * Math.PI) * 0.5;
      if (r === 0 && c === 0) y0 = y;
      pos.push(x, y, zz);
      uv.push(u, r / ROWS);
      if (r < ROWS && c < COLS) {
        const a = r * (COLS + 1) + c;
        idx.push(a, a + 1, a + COLS + 1, a + 1, a + COLS + 2, a + COLS + 1);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.userData.top = y0;
  return g;
}

function fallMaterial(uTime) {
  return new THREE.ShaderMaterial({
    name: 'Waterfall',
    uniforms: {
      ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
      uTime,
      uFoam: { value: new THREE.Color(PALETTE.waterFoam) },
      uBody: { value: new THREE.Color(PALETTE.waterShallow) },
    },
    fog: true,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec2 vUv;
      void main() {
        vUv = uv;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: /* glsl */ `
      #include <common>
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform vec3 uFoam;
      uniform vec3 uBody;
      varying vec2 vUv;
      float h(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
      float n(vec2 p) {
        vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
        return mix(mix(h(i), h(i + vec2(1, 0)), f.x), mix(h(i + vec2(0, 1)), h(i + vec2(1, 1)), f.x), f.y);
      }
      void main() {
        float s = n(vec2(vUv.x * 13.0, vUv.y * 5.0 - uTime * 2.1)) * 0.6 + n(vec2(vUv.x * 27.0, vUv.y * 11.0 - uTime * 3.7)) * 0.4;
        float edge = smoothstep(0.0, 0.18, vUv.x) * smoothstep(1.0, 0.82, vUv.x);
        float foam = smoothstep(0.3, 0.7, s + vUv.y * 0.35);
        float a = edge * smoothstep(0.0, 0.08, vUv.y) * (0.55 + 0.45 * foam);
        gl_FragColor = vec4(mix(uBody, uFoam * 0.72, 0.2 + 0.7 * foam), a);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  });
}

// -------------------------------------------------------------------- stream

function sceneryMaterial(uTime, sway) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 0.9, metalness: 0 });
  m.onBeforeCompile = (shader) => {
    guardFlatNormals(shader);
    injectHaze(shader);
    shader.uniforms.uTime = uTime;
    shader.uniforms.uSway = { value: sway };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
        attribute float aGlow;
        varying float vGlow;
        uniform float uTime;
        uniform float uSway;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
        vGlow = aGlow;
        #ifdef USE_INSTANCING
          float ph = instanceMatrix[3].x * 0.13 + instanceMatrix[3].z * 0.09;
          float k = max(position.y, 0.0) * 0.012 * uSway;
          transformed.x += (sin(uTime * 1.3 + ph) + 0.4 * sin(uTime * 3.1 + ph * 2.0)) * k;
        #endif`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
        varying float vGlow;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
        // A little of its own colour always, for the side the sun misses.
        totalEmissiveRadiance += diffuseColor.rgb * ( 0.10 + vGlow );`);
  };
  return m;
}

export class Scenery {
  constructor(scene) {
    this.scene = scene;
    this.uTime = { value: 0 };
    this.group = new THREE.Group();
    scene.add(this.group);
    this.kinds = {};
    const mats = new Map();
    for (const [name, k] of Object.entries(KINDS)) {
      if (!mats.has(k.sway)) mats.set(k.sway, sceneryMaterial(this.uTime, k.sway));
      const mesh = new THREE.InstancedMesh(k.geo(), mats.get(k.sway), k.cap);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.setColorAt(0, _c.setScalar(1)); // allocates the buffer before first compile
      mesh.frustumCulled = false; // its bounds are the whole visible river
      mesh.count = 0;
      mesh.layers.set(SCENERY_LAYER);
      this.group.add(mesh);
      this.kinds[name] = mesh;
    }
    this.fallMat = fallMaterial(this.uTime);
    this.chunks = new Map(); // ci -> { items, fall }
    this.first = NaN;
    this.last = NaN;
    this.dropped = 0;
  }

  /** Follow the player; `budget` new chunks at most, so a frame never hitches. */
  update(playerZ, time, budget = 1) {
    this.uTime.value = time;
    const first = Math.floor((playerZ - BEHIND) / CHUNK_LEN);
    const last = Math.floor((playerZ + AHEAD) / CHUNK_LEN);
    let dirty = first !== this.first;
    this.first = first;
    for (const [ci, c] of this.chunks) {
      if (ci >= first && ci <= last) continue;
      if (c.fall) { this.group.remove(c.fall); c.fall.geometry.dispose(); }
      this.chunks.delete(ci);
      dirty = true;
    }
    for (let ci = first; ci <= last && budget > 0; ci++) {
      if (this.chunks.has(ci)) continue;
      const c = { items: plantChunk(ci), fall: null };
      const f = fallAt(ci);
      if (f) {
        c.fall = new THREE.Mesh(buildFall(f), this.fallMat);
        c.fall.layers.set(SCENERY_LAYER);
        this.group.add(c.fall);
      }
      this.chunks.set(ci, c);
      budget--;
      dirty = true;
    }
    if (dirty) this.upload();
  }

  clear() {
    for (const c of this.chunks.values()) if (c.fall) { this.group.remove(c.fall); c.fall.geometry.dispose(); }
    this.chunks.clear();
  }

  prime(playerZ, time = 0) {
    this.update(playerZ, time, 64);
  }

  upload() {
    for (const m of Object.values(this.kinds)) m.count = 0;
    this.dropped = 0;
    // Nearest chunks first, so if a buffer ever fills it is the horizon that
    // goes without.
    for (const ci of [...this.chunks.keys()].sort((a, b) => a - b)) {
      for (const it of this.chunks.get(ci).items) {
        const m = this.kinds[it.kind];
        if (m.count >= m.instanceMatrix.count) { this.dropped++; continue; }
        _e.set(0, it.yaw, 0);
        _m.compose(_p.set(it.x, it.y, it.z), _q.setFromEuler(_e), _s.setScalar(it.s));
        m.setMatrixAt(m.count, _m);
        m.setColorAt(m.count, _c.setScalar(it.tint));
        m.count++;
      }
    }
    for (const m of Object.values(this.kinds)) {
      m.visible = m.count > 0;
      m.instanceMatrix.needsUpdate = true;
      m.instanceColor.needsUpdate = true;
    }
  }
}
const _m = new THREE.Matrix4();
const _p = new THREE.Vector3();
const _q = new THREE.Quaternion();
const _s = new THREE.Vector3();
const _e = new THREE.Euler();
