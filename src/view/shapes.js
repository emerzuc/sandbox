import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE, SCALE } from '../art/direction.js';
import { guardFlatNormals } from './shaderGuards.js';

/**
 * The cast, built in code from lofted cross-sections and extruded planforms.
 *
 *   Martim      the player: a kingfisher — dagger beak, crest, feathered wings
 *   Jacaré      river barge with a caiman's jaw and back plates   (kind 'ship')
 *   Libélula    four-winged dragonfly drone that shoots           (kind 'heli')
 *   Vespa       striped wasp that dives straight down the river   (kind 'jet')
 *   Baiacu      spiked puffer moored in mid-air                   (kind 'balloon')
 *   Caranguejo  crab dug into the bank, one claw is a cannon      (kind 'tank')
 *   Comporta    steel floodgate across the whole river            (kind 'bridge')
 *   Vitória-régia  four giant lily pads of nectar                 (kind 'fuel')
 *
 * Rules:
 *
 *   - Silhouette first, then hue. At 200 units and 80 units/s of closing speed
 *     that is all anyone can resolve. Every machine has an outline and a colour
 *     no other one has, and an eye that glows.
 *   - Nothing on a hostile reaches past its collision radius.
 *   - One template per kind, built once and cloned, so geometry and materials
 *     are shared; `assemble()` merges every part that shares a material.
 *   - Colour never appears literally in this file. It comes from PALETTE.
 */

// --------------------------------------------------------------- materials

const std = (color, opts = {}) => {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.62, metalness: 0.1, flatShading: true, ...opts });
  m.onBeforeCompile = guardFlatNormals;
  return m;
};

/**
 * Lacquer for anything the player has to recognise in time. Lit normally, plus
 * two things physics would not give it: a floor of its own colour, so a machine
 * seen against the light is still its hue instead of a black cut-out, and a rim
 * around the silhouette, so it separates from whatever is behind it.
 */
function signalShader(shader) {
  guardFlatNormals(shader);
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <opaque_fragment>',
    `float rim = 1.0 - clamp( dot( normalize( vViewPosition ), normal ), 0.0, 1.0 );
     outgoingLight += diffuseColor.rgb * ( 0.30 + 0.85 * rim * rim * rim );
     #include <opaque_fragment>`
  );
}
const signal = (color, opts = {}) => {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.5, metalness: 0.05, flatShading: true, ...opts });
  m.onBeforeCompile = signalShader;
  return m;
};
/** Unlit and brighter than white: lands above the bloom knee. */
const glow = (color, k) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(k) });

export const MAT = {
  // The plane is always near and always lit; the signal floor on top of the
  // sun pushed its cream past the bloom knee. Plain lacquer is enough.
  player: std(PALETTE.planeBody),
  playerWing: std(PALETTE.planeWing),
  playerAccent: std(PALETTE.planeAccent),
  playerBeak: std(PALETTE.planeBeak, { roughness: 0.3, metalness: 0.4 }),

  caiman: signal(PALETTE.foeCaiman),
  dragonfly: signal(PALETTE.foeDragonfly),
  dragonflyWing: signal(PALETTE.foeDragonfly, { transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
  wasp: signal(PALETTE.foeWasp),
  puffer: signal(PALETTE.foePuffer),
  crab: signal(PALETTE.foeCrab),
  bone: signal(PALETTE.foeBone),
  dark: std(PALETTE.foeDark),
  eye: glow(PALETTE.foeEye, 1.05),

  pad: signal(PALETTE.lilyPad, { roughness: 0.7 }),
  padRim: signal(PALETTE.lilyRim, { roughness: 0.6 }),
  petal: signal(PALETTE.lilyPetal, { roughness: 0.6 }),
  heart: glow(PALETTE.lilyHeart, 1.7),

  gate: signal(PALETTE.gateSteel, { roughness: 0.55 }),
  gateRib: std(PALETTE.gateRib),
  gateMark: signal(PALETTE.gateMark),
  gateLamp: glow(PALETTE.gateMark, 1.8),
  stone: std(PALETTE.gateStone, { roughness: 0.9 }),

  // Re-tinted per biome where it is placed (see Game.add).
  rock: std(PALETTE.rockCliff, { roughness: 0.92 }),
  rockTop: std(PALETTE.rockHigh, { roughness: 0.9 }),

  bullet: glow(PALETTE.tracer, 1.4),
};

// -------------------------------------------------------------- primitives

/** One cross-section of a loft: outline scaled by (sx, sy), lifted by oy, at z. */
export const sec = (z, sx = 1, sy = sx, oy = 0) => ({ z, sx, sy, oy });

/**
 * Sweep a closed 2D outline along +Z through a run of scaled cross-sections.
 * This is the workhorse: fuselages, hulls, booms, nose cones and pods are all
 * the same operation with different numbers. A section scaled to zero collapses
 * to a point and is left uncapped, which is how every nose in here is made.
 */
export function loft(outline, sections) {
  // Winding decides which way the faces point, and half these outlines get
  // mirrored to build a left-hand part. Normalising here means callers can
  // write the outline in whatever order reads best.
  let pts = outline;
  let area = 0;
  for (let i = 0; i < pts.length; i++) {
    const q = pts[(i + 1) % pts.length];
    area += pts[i][0] * q[1] - q[0] * pts[i][1];
  }
  if (area < 0) pts = pts.slice().reverse();

  const n = pts.length;
  const v = [];
  const at = (i, k) => {
    const s = sections[k];
    return [pts[i][0] * s.sx, pts[i][1] * s.sy + s.oy, s.z];
  };
  const push = (...ps) => { for (const p of ps) v.push(p[0], p[1], p[2]); };

  for (let k = 0; k < sections.length - 1; k++) {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      push(at(i, k), at(j, k), at(j, k + 1));
      push(at(i, k), at(j, k + 1), at(i, k + 1));
    }
  }

  const cap = (k, front) => {
    const s = sections[k];
    if (Math.abs(s.sx * s.sy) < 1e-3) return;
    const m = [0, 0, 0];
    for (let i = 0; i < n; i++) {
      const p = at(i, k);
      m[0] += p[0] / n; m[1] += p[1] / n; m[2] += p[2] / n;
    }
    for (let i = 0; i < n; i++) {
      const a = at(i, k);
      const b = at((i + 1) % n, k);
      if (front) push(m, a, b); else push(m, b, a);
    }
  };
  cap(sections.length - 1, true);
  cap(0, false);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.computeVertexNormals();
  return g;
}

/**
 * A planform — points in the XZ plane — given thickness in Y. Wings, tails,
 * fins and truss members are all planforms; the outline is the whole read and
 * the thickness is noise, so it stays constant and cheap.
 */
export const slab = (points, thickness) =>
  loft(points.map(([x, z]) => [x, -z]), [sec(-thickness / 2), sec(thickness / 2)])
    .rotateX(-Math.PI / 2);

/** Same planform trick, stood on edge: for vertical fins, points are [height, z]. */
export const upright = (points, thickness) => slab(points, thickness).rotateZ(Math.PI / 2);

/** Mirror a planform across X, for the opposite wing. */
export const mirrorX = (points) => points.map(([x, z]) => [-x, z]);

export const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
export const tube = (rTop, rBot, h, seg = 8) => new THREE.CylinderGeometry(rTop, rBot, h, seg);

/** Unit outlines. Everything round in this game is an octagon or a hexagon. */
export const OCT = [
  [1, 0], [0.7, 0.7], [0, 1], [-0.7, 0.7],
  [-1, 0], [-0.7, -0.7], [0, -1], [0.7, -0.7],
];
export const HEX = [
  [1, 0], [0.5, 0.87], [-0.5, 0.87], [-1, 0], [-0.5, -0.87], [0.5, -0.87],
];

// ---------------------------------------------------------------- assembly

/**
 * Merge every part sharing a material into a single mesh. Attributes are
 * normalised first: `mergeGeometries` refuses a mixed set, and UVs are dead
 * weight when no material in the game samples a texture.
 */
export function mergeAll(geos) {
  const prepared = geos.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    for (const key of Object.keys(ng.attributes)) {
      if (key !== 'position' && key !== 'normal') ng.deleteAttribute(key);
    }
    return ng;
  });
  return prepared.length === 1 ? prepared[0] : mergeGeometries(prepared);
}

/** parts: [material, geometry][] -> Group with one merged mesh per material. */
function assemble(parts) {
  const byMat = new Map();
  for (const [mat, geo] of parts) {
    if (!byMat.has(mat)) byMat.set(mat, []);
    byMat.get(mat).push(geo);
  }
  const g = new THREE.Group();
  for (const [mat, geos] of byMat) g.add(new THREE.Mesh(mergeAll(geos), mat));
  return g;
}

// ------------------------------------------------------------- projectiles

// A dart, not a cube: the tracer is drawn unlit, so its taper is the only cue
// that tells the player which end is travelling.
export const BULLET_GEO = tube(0.09, 0.26, 3.2, 6).rotateX(Math.PI / 2);

/**
 * Wreckage. An icosahedron pushed off-sphere so no two facets catch the light
 * the same way. The jitter is a hash of the vertex position rather than of its
 * index, so the duplicated corners of adjacent faces move together and the
 * solid stays closed — and, being a hash, it is the same on every run.
 */
export const DEBRIS_GEO = (() => {
  const g = new THREE.IcosahedronGeometry(0.72, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453;
    const k = 0.72 + (h - Math.floor(h)) * 0.55;
    p.setXYZ(i, x * k, y * k, z * k);
  }
  g.computeVertexNormals();
  return g;
})();

// ------------------------------------------------------------------ Martim

/**
 * The player, beak on +Z. From the chase camera the read is planform and back:
 * broad turquoise wings ending in three separate feathers, a cream body, an
 * orange tail, and the long dark beak that says which way is forward.
 */
function buildPlane() {
  const half = SCALE.planeWingspan / 2;
  const BODY = [[1, 0], [0.74, 0.62], [0, 0.95], [-0.74, 0.62], [-1, 0], [-0.7, -0.7], [0, -0.92], [0.7, -0.7]];

  const body = loft(BODY, [
    sec(-4.6, 0.3, 0.3, 0.1), sec(-3.0, 0.85, 0.75, 0.05), sec(-0.6, 1.25, 1.1, 0),
    sec(1.6, 1.2, 1.1, 0.05), sec(2.6, 0.95, 0.95, 0.15),
  ]);
  // Head: a touch proud of the body, the way a kingfisher's is.
  const head = loft(BODY, [sec(2.3, 0.95, 0.95, 0.2), sec(3.1, 1.12, 1.1, 0.3), sec(4.2, 0.8, 0.78, 0.2), sec(4.8, 0.36, 0.32, 0.05)]);
  const beak = loft(HEX, [sec(4.6, 0.42, 0.36, 0.05), sec(6.2, 0.3, 0.26, 0.05), sec(9.2, 0.04, 0.04, 0)]);

  // Crest: three blades swept back off the crown.
  const crest = [0, 1, 2].map((i) =>
    upright([[0, 3.4 - i], [0.9 - i * 0.12, 2.0 - i * 1.15], [0, 1.9 - i * 0.9]], 0.3).translate(0, 1.0 - i * 0.08, 0));

  const wing = [[0.9, 2.3], [2.6, 2.5], [4.6, 1.5], [4.6, -1.3], [2.4, -2.1], [0.9, -2.2]];
  const feathers = [
    [[4.5, 1.5], [half, 0.9], [half, 0.4], [4.5, 0.55]],
    [[4.5, 0.4], [half - 0.25, -0.35], [half - 0.3, -0.85], [4.5, -0.45]],
    [[4.5, -0.6], [half - 0.9, -1.5], [half - 1.1, -1.95], [4.4, -1.35]],
  ];
  // The pale bar across the wing is what keeps turquoise off blue water.
  const bar = [[1.2, 0.5], [4.7, 0.1], [4.7, -0.5], [1.2, -0.35]];
  const both = (pts, t, y) => [slab(pts, t).translate(0, y, 0), slab(mirrorX(pts), t).translate(0, y, 0)];

  const tail = [[0.1, -3.6], [1.7, -6.0], [0.9, -6.1], [0.1, -4.9]];
  const pupil = (sx) => tube(0.2, 0.2, 0.12, 8).rotateZ(Math.PI / 2).translate(sx * 1.0, 0.55, 3.5);

  return assemble([
    [MAT.player, body],
    [MAT.playerWing, head],
    ...crest.map((g) => [MAT.playerWing, g]),
    ...both(wing, 0.4, 0.05).map((g) => [MAT.playerWing, g]),
    ...feathers.flatMap((p) => both(p, 0.26, 0.05)).map((g) => [MAT.playerAccent, g]),
    ...both(bar, 0.12, 0.3).map((g) => [MAT.player, g]),
    ...both(tail, 0.28, 0.1).map((g) => [MAT.playerAccent, g]),
    [MAT.playerBeak, beak], [MAT.playerBeak, pupil(1)], [MAT.playerBeak, pupil(-1)],
  ]);
}

// ---------------------------------------------------------------- machines

/** Jacaré. Sails beam-on, so the read is the side view: long jaw with teeth,
 *  saw-tooth back, tail. Head on +Z. */
function buildCaiman() {
  const HULL = [[-1, 0.7], [-1.1, 0], [-0.5, -1], [0.5, -1], [1.1, 0], [1, 0.7]];
  const hull = loft(HULL, [
    sec(-6.6, 0.35, 0.7, 0.5), sec(-4.4, 1.5, 1.5, 0.3), sec(-1.6, 2.6, 2.1, 0.2),
    sec(1.2, 2.5, 2.0, 0.2), sec(2.6, 1.8, 1.5, 0.3),
  ]);
  const lower = loft(HULL, [sec(2.2, 1.7, 0.8, 0.2), sec(6.0, 1.2, 0.5, 0.2), sec(6.9, 0.6, 0.35, 0.3)]);
  // The upper jaw stands open, so the mouth is a wedge of dark with teeth in it.
  const upper = loft(HULL, [sec(0, 1.8, 0.9, 0.3), sec(3.4, 1.25, 0.55, 0.2), sec(4.6, 0.7, 0.4, 0.2)])
    .rotateX(-0.3).translate(0, 1.7, 2.2);
  const teeth = [];
  for (let i = 0; i < 4; i++) {
    for (const sx of [-1, 1]) {
      teeth.push(loft(HEX, [sec(0, 0.28), sec(0.95, 0.02)]).rotateX(-Math.PI / 2).translate(sx * (1.35 - i * 0.18), 0.5, 3.2 + i * 1.0));
    }
  }
  const plates = [];
  for (let i = 0; i < 5; i++) {
    const h = 2.4 - Math.abs(i - 2) * 0.45;
    plates.push(upright([[0, 1.0], [h, -0.3], [0, -0.9]], 0.6).translate(0, 1.35, 1.0 - i * 1.55));
  }
  const brow = (sx) => box(0.9, 0.9, 1.1).translate(sx * 1.05, 2.75, 2.5);
  const eye = (sx) => new THREE.IcosahedronGeometry(0.55, 1).translate(sx * 1.25, 3.1, 2.85);
  return assemble([
    [MAT.caiman, hull], [MAT.caiman, upper], [MAT.caiman, brow(1)], [MAT.caiman, brow(-1)],
    [MAT.dark, lower],
    ...plates.map((g) => [MAT.bone, g]), ...teeth.map((g) => [MAT.bone, g]),
    [MAT.eye, eye(1)], [MAT.eye, eye(-1)],
  ]);
}

/** Libélula. Faces -Z, toward the player: two huge eyes, four long wings, a
 *  thin segmented tail. The wings are a separate mesh because they beat. */
function buildDragonfly() {
  const thorax = loft(OCT, [sec(-1.6, 0.8, 0.8, 0.1), sec(-0.4, 1.35, 1.3, 0.1), sec(1.0, 1.1, 1.1, 0.1), sec(1.8, 0.5, 0.5, 0.1)]);
  const segs = [];
  for (let i = 0; i < 4; i++) {
    const z = 1.6 + i * 0.78;
    segs.push(loft(HEX, [sec(z, 0.42 - i * 0.05), sec(z + 0.35, 0.52 - i * 0.05), sec(z + 0.7, 0.36 - i * 0.05)]).translate(0, 0.1 + i * 0.1, 0));
  }
  const eye = (sx) => new THREE.IcosahedronGeometry(0.85, 1).translate(sx * 0.8, 0.35, -1.9);
  const gun = tube(0.24, 0.32, 1.7, 6).rotateX(Math.PI / 2).translate(0, -0.85, -1.7);
  const g = assemble([
    [MAT.dragonfly, thorax],
    ...segs.map((q, i) => [i % 2 ? MAT.dark : MAT.dragonfly, q]),
    [MAT.eye, eye(1)], [MAT.eye, eye(-1)], [MAT.dark, gun],
  ]);
  const vein = (z0, sweep) => [[0.5, z0 + 0.3], [4.4, z0 + sweep + 0.75], [4.6, z0 + sweep], [4.1, z0 + sweep - 0.6], [0.5, z0 - 0.35]];
  // Raised toward the tips, so scaling Y through zero beats them.
  const lift = (geo, sx) => geo.rotateZ(sx * 0.32);
  const wings = new THREE.Mesh(mergeAll([
    lift(slab(vein(-0.4, -1.1), 0.1), 1), lift(slab(mirrorX(vein(-0.4, -1.1)), 0.1), -1),
    lift(slab(vein(0.8, 0.9), 0.1), 1), lift(slab(mirrorX(vein(0.8, 0.9)), 0.1), -1),
  ]), MAT.dragonflyWing);
  wings.name = 'wings';
  wings.position.set(0, 1.2, 0);
  g.add(wings);
  return g;
}

/** Vespa. Dives at the player head first (-Z): narrow waist, striped abdomen
 *  ending in a sting, wings swept into a V. */
function buildWasp() {
  const head = loft(OCT, [sec(-4.2, 0.5, 0.45), sec(-3.4, 1.05, 0.95), sec(-2.5, 0.7, 0.7)]);
  const thorax = loft(OCT, [sec(-2.5, 0.7, 0.7), sec(-1.4, 1.2, 1.1), sec(-0.3, 0.5, 0.5)]);
  const bands = [];
  const R = [0.45, 1.15, 1.4, 1.25, 0.9, 0.1];
  for (let i = 0; i < 5; i++) bands.push(loft(OCT, [sec(-0.3 + i * 0.86, R[i]), sec(0.56 + i * 0.86, R[i + 1])]));
  const wing = [[0.6, -1.6], [4.2, 1.6], [4.0, 2.7], [2.6, 2.3], [0.6, -0.2]];
  const eye = (sx) => new THREE.IcosahedronGeometry(0.5, 1).translate(sx * 0.75, 0.3, -3.6);
  const feeler = (sx) => slab([[sx * 0.2, -4.0], [sx * 1.3, -4.3], [sx * 1.25, -4.05], [sx * 0.25, -3.7]], 0.14).translate(0, 0.5, 0);
  return assemble([
    [MAT.wasp, head], [MAT.dark, thorax],
    ...bands.map((b, i) => [i % 2 ? MAT.dark : MAT.wasp, b]),
    [MAT.bone, slab(wing, 0.16).translate(0, 0.7, 0)], [MAT.bone, slab(mirrorX(wing), 0.16).translate(0, 0.7, 0)],
    [MAT.dark, feeler(1)], [MAT.dark, feeler(-1)],
    [MAT.eye, eye(1)], [MAT.eye, eye(-1)],
  ]);
}

/** Baiacu. A ball of spikes on a chain: the outline says "do not touch". */
function buildPuffer() {
  const ball = new THREE.IcosahedronGeometry(3.3, 2);
  const belly = loft(OCT, [sec(0, 2.6), sec(0.9, 1.7), sec(1.3, 0.3)]).rotateX(Math.PI / 2).translate(0, -2.15, 0);
  const spikes = [];
  const dir = new THREE.Vector3();
  const up = new THREE.Vector3(0, 0, 1);
  const q = new THREE.Quaternion();
  const N = 22;
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N;
    const a = i * 2.39996;
    const r = Math.sqrt(1 - y * y);
    dir.set(Math.cos(a) * r, y, Math.sin(a) * r);
    // The face stays clear: eyes and mouth look at the player, on -Z.
    if (dir.z < -0.72 && Math.abs(dir.y) < 0.7) continue;
    spikes.push(loft(HEX, [sec(3.0, 0.5), sec(5.0, 0.02)]).applyQuaternion(q.setFromUnitVectors(up, dir)));
  }
  const eye = (sx) => new THREE.IcosahedronGeometry(0.72, 1).translate(sx * 1.35, 0.9, -2.75);
  const mouth = tube(0.62, 0.62, 0.7, 8).rotateX(Math.PI / 2).translate(0, -0.45, -3.2);
  const fin = [[3.0, 0.9], [4.7, 1.6], [4.7, -0.6], [3.0, -0.6]];
  const chain = [];
  for (let i = 0; i < 5; i++) chain.push(box(i % 2 ? 0.16 : 0.42, 0.7, i % 2 ? 0.42 : 0.16).translate(0, -4.1 - i * 0.78, 0));
  return assemble([
    [MAT.puffer, ball], [MAT.bone, belly], ...spikes.map((g) => [MAT.bone, g]),
    [MAT.puffer, slab(fin, 0.2)], [MAT.puffer, slab(mirrorX(fin), 0.2)],
    [MAT.eye, eye(1)], [MAT.eye, eye(-1)], [MAT.dark, mouth],
    ...chain.map((g) => [MAT.dark, g]),
  ]);
}

/**
 * Caranguejo. Faces +Z; the sim yaws it straight across the river. The cannon
 * claw is the group named 'turret', slewed toward the player, and its glowing
 * muzzle is the one bright point on the model: the player has to *see* it come
 * round. Sits on y = 0; the plinth runs well below so no slope leaves it hanging.
 */
function buildCrab() {
  const shell = loft(OCT, [sec(0, 3.6, 2.9), sec(0.9, 4.1, 3.3), sec(1.7, 3.2, 2.6), sec(2.2, 1.6, 1.3)])
    .rotateX(-Math.PI / 2).translate(0, 0.7, -0.6);
  const legs = [];
  for (const sx of [-1, 1]) {
    for (let i = 0; i < 3; i++) {
      const z = -2.2 + i * 1.5;
      legs.push(upright([[0, 0.3], [0, -0.3], [2.3, -0.2], [2.3, 0.2]], 0.5).rotateZ(sx * 0.9).translate(sx * 5.3, 0, z));
      legs.push(upright([[0, 0.2], [0, -0.2], [2.5, -0.35], [2.5, 0.35]], 0.55).rotateZ(-sx * 1.15).translate(sx * 3.1, 0.6, z));
    }
  }
  const pincer = [
    slab([[4.2, 1.8], [5.6, 3.4], [5.0, 5.0], [4.5, 3.6], [3.6, 2.6]], 1.0).translate(0, 1.6, 0),
    slab([[4.0, 1.9], [3.0, 3.6], [3.9, 5.0], [4.1, 3.6]], 0.8).translate(0, 1.6, 0),
  ];
  const stalk = (sx) => box(0.24, 1.3, 0.24).translate(sx * 1.0, 3.2, 1.3);
  const eye = (sx) => new THREE.IcosahedronGeometry(0.5, 1).translate(sx * 1.0, 4.0, 1.3);
  const plinth = loft(HEX, [sec(0, 6.4, 5.6), sec(5.1, 5.8, 5.0)]).rotateX(-Math.PI / 2).translate(0, -4.9, 0);

  const g = assemble([
    [MAT.crab, shell], ...legs.map((q) => [MAT.crab, q]), ...pincer.map((q) => [MAT.bone, q]),
    [MAT.dark, stalk(1)], [MAT.dark, stalk(-1)], [MAT.eye, eye(1)], [MAT.eye, eye(-1)],
    [MAT.stone, plinth],
  ]);

  const mount = loft(OCT, [sec(0, 1.5), sec(0.8, 1.3), sec(1.2, 0.8)]).rotateX(-Math.PI / 2);
  const arm = loft(OCT, [sec(0.4, 0.8, 0.7, 0.7), sec(2.6, 1.15, 0.95, 0.7), sec(4.2, 0.75, 0.65, 0.7)]);
  const barrel = tube(0.36, 0.42, 1.6, 8).rotateX(Math.PI / 2).translate(0, 0.72, 4.8);
  const muzzle = tube(0.5, 0.5, 0.3, 8).rotateX(Math.PI / 2).translate(0, 0.72, 5.5);
  const turret = assemble([[MAT.crab, arm], [MAT.dark, mount], [MAT.dark, barrel], [MAT.eye, muzzle]]);
  turret.name = 'turret';
  turret.position.set(0, 2.2, -0.4);
  g.add(turret);
  return g;
}

// ------------------------------------------------------------------- river

/**
 * Four giant lily pads, nearest first. Each is a disc with its natural notch
 * and an upturned rim, and a flower whose heart glows: that light is the
 * nectar. A pad that has been shot is gone, and its share with it.
 */
function buildLilies() {
  // Must match FUEL_SEGS / FUEL_SEG_LEN / FUEL_HALF_W in game/entities.js.
  const SEGS = 4;
  const LEN = 11;
  const R = 5.15;
  const NOTCH = 0.26;
  const N = 18;

  const group = new THREE.Group();
  for (let i = 0; i < SEGS; i++) {
    const zc = (i - (SEGS - 1) / 2) * LEN;
    const turn = i * 2.1 + 0.6;
    const arc = (r, k) => {
      const a = turn + NOTCH + (k / N) * (Math.PI * 2 - 2 * NOTCH);
      return [Math.cos(a) * r, Math.sin(a) * r];
    };
    const outline = [[0, 0]];
    for (let k = 0; k <= N; k++) outline.push(arc(R, k));
    const pad = slab(outline, 0.35).translate(0, 0.75, zc);
    const rim = [];
    const ribs = [];
    for (let k = 0; k < N; k++) {
      const [ax, az] = arc(R, k);
      const [bx, bz] = arc(R, k + 1);
      const [cx, cz] = arc(R - 0.45, k + 1);
      const [dx, dz] = arc(R - 0.45, k);
      rim.push(slab([[ax, az], [bx, bz], [cx, cz], [dx, dz]], 1.0).translate(0, 1.2, zc));
      if (k % 3 === 1) {
        const [ex, ez] = arc(R - 0.5, k);
        const [fx, fz] = arc(R - 0.5, k + 0.35);
        ribs.push(slab([[0, 0], [ex, ez], [fx, fz]], 0.12).translate(0, 1.0, zc));
      }
    }
    const petals = [];
    for (let k = 0; k < 8; k++) {
      petals.push(
        loft(HEX, [sec(0.4, 0.3, 0.12), sec(1.5, 0.7, 0.16), sec(2.6, 0.05, 0.05)])
          .rotateX(-0.55 - (k % 2) * 0.35).rotateY((k / 8) * Math.PI * 2).translate(0, 1.0, zc)
      );
    }
    const heart = new THREE.IcosahedronGeometry(0.95, 1).translate(0, 1.7, zc);
    const seg = assemble([
      [MAT.pad, pad], ...rim.map((g) => [MAT.padRim, g]), ...ribs.map((g) => [MAT.padRim, g]),
      ...petals.map((g) => [MAT.petal, g]), [MAT.heart, heart],
    ]);
    seg.name = `seg${i}`;
    group.add(seg);
  }
  return group;
}

/**
 * Comporta. A wall of steel shutters from bank to bank: it does not have to be
 * learned that this is in the way. Built at unit width on X; the instance sets
 * scale.x to the span (95-130 units), so any X thickness here is a fraction of
 * the river. The wheel in the middle must stay round, so it is a separate group
 * named 'wheel' that entities.js un-stretches.
 */
function buildGate() {
  const parts = [];
  const PANELS = 9;
  for (let i = 0; i < PANELS; i++) {
    const x = -0.5 + (i + 0.5) / PANELS;
    parts.push([MAT.gate, box(0.94 / PANELS, 9.6, 1.2).translate(x, 4.4, i % 2 ? 0.7 : -0.7)]);
    for (const y of [1.4, 4.2, 7.0]) parts.push([MAT.gateRib, box(0.94 / PANELS, 0.5, 0.5).translate(x, y, (i % 2 ? 0.7 : -0.7) - 0.8)]);
    // Slanted warning bars, authored as sheared quads so the stretch keeps them.
    const w = 0.94 / PANELS;
    for (let k = 0; k < 2; k++) {
      const x0 = x - w / 2 + (k * w) / 2;
      parts.push([MAT.gateMark, loft([[x0, 8.0], [x0 + w * 0.25, 8.0], [x0 + w * 0.5, 9.2], [x0 + w * 0.25, 9.2]], [sec(-1.5), sec(-1.3)])]);
    }
    parts.push([MAT.gateRib, box(0.012, 11.0, 2.6).translate(-0.5 + i / PANELS, 5.0, 0)]);
  }
  parts.push([MAT.stone, box(1, 1.5, 4.4).translate(0, 10.2, 0)]);
  for (let i = 0; i <= PANELS; i++) parts.push([MAT.gateLamp, box(0.012, 0.9, 0.9).translate(-0.5 + i / PANELS, 11.4, -1.4)]);
  for (const x of [0.485, -0.485]) {
    parts.push([MAT.stone, box(0.05, 19, 7).translate(x, 6, 0)]);
    parts.push([MAT.gateLamp, box(0.03, 0.8, 7.2).translate(x, 13.4, 0)]);
  }
  const g = assemble(parts);

  const spokes = [0, 1, 2].map((i) => box(8.4, 0.7, 0.5).rotateZ((i * Math.PI) / 3));
  const wheel = assemble([
    [MAT.gateMark, new THREE.TorusGeometry(4.2, 0.55, 6, 20)], ...spokes.map((q) => [MAT.gateMark, q]),
    [MAT.gateLamp, new THREE.IcosahedronGeometry(1.2, 1)],
  ]);
  wheel.name = 'wheel';
  wheel.position.set(0, 5.4, -2.2);
  g.add(wheel);
  return g;
}

/**
 * Island prow: a wind-carved stone goblet — thin waist, wide top — like the
 * ones that stand on real sandstone tableland. Tall enough to announce the
 * split in the channel from far off. Scenery: the land it stands on is what
 * collides.
 */
function buildRock() {
  const stand = (sections) => loft(OCT, sections).rotateX(-Math.PI / 2);
  return assemble([
    [MAT.rock, stand([sec(0, 6.6, 5.6), sec(2.2, 4.6, 4.0), sec(5, 2.9, 2.6, 0.2), sec(8.2, 2.1, 1.9, 0.4), sec(10.4, 3.0, 2.7, 0.5)])],
    [MAT.rockTop, stand([sec(10.4, 3.4, 3.1, 0.5), sec(11.6, 5.2, 4.6, 0.5), sec(12.9, 5.5, 4.9, 0.5)])],
    [MAT.rock, stand([sec(12.9, 4.6, 4.1, 0.5), sec(14.1, 4.4, 3.9, 0.5)])],
    [MAT.rockTop, stand([sec(14.1, 4.9, 4.3, 0.5), sec(15.2, 4.2, 3.7, 0.5), sec(15.9, 2.4, 2.1, 0.5)])],
  ]);
}

// ------------------------------------------------------------------ export

const PLANE = buildPlane();

const TEMPLATES = {
  ship: buildCaiman(),
  heli: buildDragonfly(),
  jet: buildWasp(),
  tank: buildCrab(),
  balloon: buildPuffer(),
  fuel: buildLilies(),
  bridge: buildGate(),
  rock: buildRock(),
};

export function makePlane() {
  return PLANE.clone();
}

export function makeEntityMesh(kind) {
  return TEMPLATES[kind].clone();
}
