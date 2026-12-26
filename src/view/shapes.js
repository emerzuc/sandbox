import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { PALETTE, SCALE } from '../art/direction.js';
import { guardFlatNormals } from './shaderGuards.js';

/**
 * The cast, built in code from lofted cross-sections and extruded planforms.
 *
 *   Hidroavião  the player: twin-engined flying boat, high wing, two floats
 *   Lancha      river gunboat: raked wheelhouse, deck gun      (kind 'ship')
 *   Helicóptero coaxial gunship, no tail rotor, twin fins      (kind 'heli')
 *   Caça        forward-swept interceptor, single intake       (kind 'jet')
 *   Aeróstato   moored balloon with a sensor ring and a cable  (kind 'balloon')
 *   Bateria     armoured dome with a twin-rail gun             (kind 'tank')
 *   Comporta    steel floodgate across the whole river         (kind 'bridge')
 *   Balsas      four moored fuel rafts                         (kind 'fuel')
 *
 * and, further up: Drone (quadcopter), Mina (horned mine), Couraçado (river
 * monitor) and Dirigível (mine-laying airship).
 *
 * Rules:
 *
 *   - Silhouette first, then hue. At 200 units and 80 units/s of closing speed
 *     that is all anyone can resolve. Every machine has an outline and a colour
 *     no other one has, and a lit window or lamp.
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
  playerGlass: std(PALETTE.planeGlass, { roughness: 0.15, metalness: 0.5 }),
  prop: new THREE.MeshBasicMaterial({ color: PALETTE.planeBody, transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),

  boat: signal(PALETTE.foeBoat),
  heli: signal(PALETTE.foeHeli),
  jet: signal(PALETTE.foeJet),
  balloon: signal(PALETTE.foeBalloon),
  battery: signal(PALETTE.foeBattery),
  drone: signal(PALETTE.foeDrone),
  mine: signal(PALETTE.foeMine, { roughness: 0.35 }),
  monitor: signal(PALETTE.foeMonitor),
  airship: signal(PALETTE.foeAirship),
  warn: glow(PALETTE.hostileTracer, 1.7),
  gift: glow(PALETTE.planeWing, 1.3),
  bubble: new THREE.MeshBasicMaterial({ color: PALETTE.planeWing, transparent: true, opacity: 0.09, depthWrite: false }),
  soot: std(PALETTE.explosionSmoke, { roughness: 1 }),
  pale: signal(PALETTE.foePale),
  dark: std(PALETTE.foeDark),
  lamp: glow(PALETTE.foeLamp, 0.8),

  raft: signal(PALETTE.raftDeck, { roughness: 0.7 }),
  raftTrim: signal(PALETTE.raftTrim, { roughness: 0.6 }),
  raftTank: std(PALETTE.raftTank),
  raftLamp: glow(PALETTE.raftLamp, 1.15),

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

// ------------------------------------------------------------------ player

/**
 * The player: a twin-engined flying boat, nose on +Z. From the chase camera the
 * read is planform: one long straight wing with orange tips, two engine
 * nacelles ahead of it, a float under each, and a low tail well clear of the wing.
 */
function buildPlane() {
  const half = SCALE.planeWingspan / 2;
  // Boat hull: flat keel, round back.
  const HULL = [[1, 0.05], [0.72, 0.68], [0, 0.95], [-0.72, 0.68], [-1, 0.05], [-0.62, -0.7], [0, -0.98], [0.62, -0.7]];
  const hull = loft(HULL, [
    sec(-5.4, 0.3, 0.32, 0.55), sec(-3.2, 0.6, 0.62, 0.25), sec(-0.8, 1.0, 1.0, 0),
    sec(2.4, 1.05, 1.02, 0), sec(4.2, 0.86, 0.8, 0),
  ]);
  const nose = loft(HULL, [sec(4.2, 0.86, 0.8, 0), sec(5.6, 0.5, 0.46, -0.05), sec(6.2, 0.12, 0.12, -0.08)]);
  const cockpit = loft(HEX, [sec(1.7, 0.5, 0.3, 0.8), sec(2.6, 0.72, 0.52, 0.85), sec(3.7, 0.6, 0.3, 0.72)]);
  const stripe = slab([[0.2, 1.4], [0.2, -4.6], [-0.2, -4.6], [-0.2, 1.4]], 0.22).translate(0, 1.0, 0);

  const both = (pts, t, y) => [slab(pts, t).translate(0, y, 0), slab(mirrorX(pts), t).translate(0, y, 0)];
  const wing = [[0, 1.5], [5.3, 1.1], [5.3, -0.9], [0, -1.3]];
  const tip = [[5.3, 1.1], [half - 0.2, 0.75], [half, 0.2], [half - 0.1, -0.7], [5.3, -0.9]];
  const flap = [[1.0, -1.0], [5.0, -0.75], [5.0, -1.15], [1.0, -1.55]];
  const tail = [[0, -4.6], [2.3, -5.1], [2.4, -6.0], [0, -6.1]];
  const fin = upright([[0.2, -3.4], [2.5, -4.9], [2.5, -5.9], [0.2, -5.5]], 0.28).translate(0, 0.6, 0);

  const parts = [
    [MAT.player, hull], [MAT.playerAccent, nose], [MAT.playerGlass, cockpit], [MAT.playerWing, stripe],
    ...both(wing, 0.36, 1.05).map((g) => [MAT.playerWing, g]),
    ...both(tip, 0.3, 1.05).map((g) => [MAT.playerAccent, g]),
    ...both(flap, 0.16, 1.05).map((g) => [MAT.player, g]),
    ...both(tail, 0.26, 0.75).map((g) => [MAT.playerWing, g]),
    [MAT.playerAccent, fin],
  ];
  for (const sx of [-1, 1]) {
    parts.push([MAT.player, loft(OCT, [sec(-1.4, 0.2), sec(-0.4, 0.55), sec(1.9, 0.6), sec(2.5, 0.42)]).translate(sx * 2.7, 1.15, 0)]);
    parts.push([MAT.playerGlass, loft(OCT, [sec(2.5, 0.3), sec(3.1, 0.05)]).translate(sx * 2.7, 1.15, 0)]);
    parts.push([MAT.player, loft(HULL, [sec(-1.6, 0.1, 0.1, 0.2), sec(-0.6, 0.36, 0.4), sec(1.0, 0.36, 0.4), sec(1.9, 0.08, 0.1, 0.15)]).translate(sx * 5.0, -0.55, 0)]);
    parts.push([MAT.playerGlass, box(0.16, 1.3, 0.5).translate(sx * 5.0, 0.35, 0.1)]);
  }
  const g = assemble(parts);

  // Armour, shown while there is any (Game.render).
  const bubble = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 2).scale(7.4, 3.2, 7), MAT.bubble);
  bubble.name = 'bubble';
  g.add(bubble);

  // Spinning discs, driven by name from Game.render.
  for (const sx of [-1, 1]) {
    const prop = new THREE.Mesh(new THREE.CircleGeometry(1.35, 14), MAT.prop);
    prop.add(new THREE.Mesh(mergeAll([box(2.6, 0.2, 0.08), box(0.2, 2.6, 0.08)]), MAT.playerGlass));
    prop.name = sx > 0 ? 'propL' : 'propR';
    prop.position.set(sx * 2.7, 1.15, 2.75);
    g.add(prop);
  }
  return g;
}

// ---------------------------------------------------------------- hostiles

/** Lancha. Sails beam-on, so the read is the side view: raked bow, stepped
 *  wheelhouse with a lit band of windows, gun forward, crane arch aft. */
function buildBoat() {
  const HULL = [[-1, 1], [-1.05, 0.3], [-0.5, -0.9], [0.5, -0.9], [1.05, 0.3], [1, 1]];
  const hull = loft(HULL, [
    sec(-6.2, 2.2, 1.6, 0.2), sec(-2.0, 2.6, 1.8, 0.1), sec(2.4, 2.4, 1.8, 0.15),
    sec(5.2, 1.3, 1.9, 0.5), sec(7.0, 0.08, 1.6, 1.0),
  ]);
  const waist = loft(HULL, [sec(-6.0, 2.3, 0.3, 1.45), sec(2.4, 2.5, 0.3, 1.5), sec(5.2, 1.4, 0.3, 1.9)]);
  // Wheelhouse in profile: raked windscreen toward the bow.
  const cabin = upright([[0, 1.7], [2.1, 0.7], [2.1, -2.6], [0, -3.0]], 3.4).translate(0, 1.7, 0);
  const glass = upright([[1.15, 1.3], [1.85, 0.95], [1.85, -2.4], [1.15, -2.4]], 3.55).translate(0, 1.7, 0);
  const roof = box(3.8, 0.3, 3.9).translate(0, 3.95, -0.95);
  const mast = box(0.24, 1.9, 0.24).translate(0, 5.0, -1.4);
  const dish = loft(OCT, [sec(0, 0.3), sec(0.4, 0.95)]).translate(0, 5.5, -1.2);
  const mount = tube(0.8, 1.0, 0.8, 8).translate(0, 2.3, 3.6);
  const gun = tube(0.18, 0.22, 2.6, 6).rotateX(Math.PI / 2).translate(0, 2.8, 4.7);
  const archs = [box(0.3, 2.2, 0.3).translate(1.6, 2.8, -4.8), box(0.3, 2.2, 0.3).translate(-1.6, 2.8, -4.8), box(3.5, 0.3, 0.3).translate(0, 3.9, -4.8)];
  return assemble([
    [MAT.boat, hull], [MAT.boat, roof], [MAT.pale, waist], [MAT.pale, cabin], [MAT.lamp, glass],
    [MAT.dark, mast], [MAT.pale, dish], [MAT.dark, mount], [MAT.dark, gun], ...archs.map((g) => [MAT.dark, g]),
  ]);
}

/** Helicóptero. Faces -Z, toward the player. Two rotors on one mast, so it has
 *  no tail rotor: a short boom ending in a pair of fins. */
function buildHeli() {
  const cabin = loft(OCT, [sec(-3.0, 0.35, 0.4, -0.3), sec(-2.1, 1.05, 1.0, -0.1), sec(-0.4, 1.4, 1.35, 0), sec(1.2, 1.1, 1.1, 0.15), sec(2.0, 0.5, 0.5, 0.35)]);
  const glass = loft(OCT, [sec(-2.95, 0.4, 0.3, 0.25), sec(-2.0, 0.95, 0.55, 0.5), sec(-0.9, 1.0, 0.5, 0.85)]);
  const boom = loft(HEX, [sec(1.4, 0.55, 0.5, 0.35), sec(4.4, 0.24, 0.24, 0.5)]);
  const tail = box(3.2, 0.18, 0.8).translate(0, 0.5, 4.0);
  const fins = [1, -1].map((sx) => upright([[-0.7, 3.5], [1.3, 3.9], [1.3, 4.7], [-0.7, 4.5]], 0.2).translate(sx * 1.6, 0.5, 0));
  const pods = [1, -1].map((sx) => tube(0.4, 0.4, 1.9, 8).rotateX(Math.PI / 2).translate(sx * 2.0, -0.35, -0.2));
  const stubs = box(4.0, 0.22, 0.9).translate(0, -0.1, -0.1);
  const skids = [1, -1].map((sx) => box(0.22, 0.22, 3.8).translate(sx * 1.15, -1.9, -0.3));
  const legs = [1, -1].map((sx) => box(0.18, 0.9, 0.18).translate(sx * 1.05, -1.45, -0.3));
  const gun = tube(0.2, 0.26, 1.5, 6).rotateX(Math.PI / 2).translate(0, -0.9, -2.0);
  const mast = tube(0.2, 0.34, 1.7, 6).translate(0, 2.0, -0.2);
  const g = assemble([
    [MAT.heli, cabin], [MAT.heli, boom], [MAT.heli, tail], [MAT.lamp, glass],
    ...fins.map((q) => [MAT.pale, q]), ...pods.map((q) => [MAT.pale, q]),
    ...[stubs, gun, mast, ...skids, ...legs].map((q) => [MAT.dark, q]),
  ]);
  const blade = [[4.6, 0.32], [4.6, -0.32], [0.3, -0.24], [0.3, 0.24]];
  const disc = (y, turn) => [0, 1, 2].map((i) => slab(blade, 0.1).rotateY(turn + (i * Math.PI * 2) / 3).translate(0, y, 0));
  const rotor = new THREE.Mesh(mergeAll([...disc(0, 0), ...disc(0.7, Math.PI / 3)]), MAT.pale);
  rotor.name = 'rotor';
  rotor.position.set(0, 2.1, -0.2);
  g.add(rotor);
  return g;
}

/** Caça. Nose on -Z, because it flies at the player. Wings swept *forward*,
 *  one intake on the back, one tall fin: an arrow no other shape here makes. */
function buildJet() {
  const body = loft(OCT, [sec(-4.4, 0.12), sec(-3.0, 0.6, 0.55), sec(-0.8, 0.95, 0.85), sec(2.2, 0.95, 0.85), sec(3.8, 0.62, 0.6)]);
  const canopy = loft(HEX, [sec(-2.9, 0.15, 0.1, 0.5), sec(-1.9, 0.42, 0.36, 0.6), sec(-0.7, 0.38, 0.25, 0.75)]);
  const intake = loft(HEX, [sec(-0.5, 0.6, 0.45, 1.0), sec(1.0, 0.65, 0.5, 0.95), sec(3.2, 0.3, 0.25, 0.7)]);
  const wing = [[0.7, 2.6], [4.3, -0.7], [4.3, -1.6], [3.6, -1.3], [0.7, 0.3]];
  const band = [[2.6, 0.9], [3.3, 0.25], [3.3, -1.0], [2.6, -0.65]];
  const nozzle = tube(0.62, 0.5, 0.7, 8).rotateX(Math.PI / 2).translate(0, 0, 4.0);
  const both = (p, t, y) => [slab(p, t).translate(0, y, 0), slab(mirrorX(p), t).translate(0, y, 0)];
  const fin = upright([[0.5, 1.8], [2.6, 3.4], [2.6, 4.2], [0.5, 3.8]], 0.24);
  return assemble([
    [MAT.jet, body], ...both(wing, 0.28, 0.05).map((g) => [MAT.jet, g]), [MAT.jet, fin],
    ...both(band, 0.34, 0.05).map((g) => [MAT.dark, g]), [MAT.dark, intake], [MAT.dark, nozzle], [MAT.lamp, canopy],
  ]);
}

/** Aeróstato. A round balloon girdled by a sensor ring, moored by a cable to
 *  a buoy: fixed here, so go round it or shoot it. Origin at its centre. */
function buildBalloon() {
  const bag = new THREE.IcosahedronGeometry(3.7, 2).scale(1, 1.08, 1).translate(0, 0.5, 0);
  const ring = new THREE.TorusGeometry(4.2, 0.36, 6, 20).rotateX(Math.PI / 2).translate(0, 0.2, 0);
  const lamps = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    lamps.push(box(0.6, 0.6, 0.6).translate(Math.cos(a) * 4.5, 0.2, Math.sin(a) * 4.5));
  }
  const cap = loft(OCT, [sec(0, 1.7), sec(0.5, 0.9)]).rotateX(-Math.PI / 2).translate(0, 4.1, 0);
  const pod = loft(HEX, [sec(-1.1, 0.5), sec(-0.6, 0.85), sec(0.6, 0.85), sec(1.1, 0.5)]).translate(0, -3.9, 0);
  const cable = tube(0.12, 0.12, 3.4, 4).translate(0, -6.0, 0);
  const buoy = tube(0.7, 1.2, 0.9, 8).translate(0, -7.5, 0);
  return assemble([
    [MAT.balloon, bag], [MAT.pale, cap], [MAT.dark, ring], ...lamps.map((q) => [MAT.lamp, q]),
    [MAT.dark, pod], [MAT.dark, cable], [MAT.balloon, buoy],
  ]);
}

/**
 * Bateria. Faces +Z; the sim yaws it straight across the river. The gun house
 * is the group named 'turret', slewed toward the player, with lit muzzles: the
 * player has to *see* it come round. Sits on y = 0; the plinth runs well below
 * so no slope leaves it hanging.
 */
function buildBattery() {
  const stand = (outline, secs) => loft(outline, secs).rotateX(-Math.PI / 2);
  const plinth = stand(HEX, [sec(0, 6.4, 5.8), sec(5.1, 5.7, 5.1)]).translate(0, -4.9, 0);
  const drum = stand(OCT, [sec(0, 3.9), sec(1.5, 3.5), sec(2.0, 2.6)]).translate(0, 0.2, 0);
  const shields = [0, 1, 2, 3, 4].map((i) => box(2.3, 2.2, 0.5).translate(0, 1.2, 4.3).rotateY((i - 2) * 0.55));
  const radar = [box(0.24, 3.2, 0.24).translate(-3.2, 1.8, -2.6), box(2.2, 1.0, 0.25).translate(-3.2, 3.6, -2.6)];
  const g = assemble([
    [MAT.stone, plinth], [MAT.dark, drum], ...shields.map((q, i) => [i % 2 ? MAT.pale : MAT.battery, q]),
    ...radar.map((q) => [MAT.pale, q]),
  ]);

  const dome = stand(OCT, [sec(0, 2.3), sec(0.9, 2.1), sec(1.6, 1.4), sec(1.9, 0.6)]);
  const rails = [1, -1].map((sx) => box(0.42, 0.5, 4.2).translate(sx * 0.55, 0.72, 3.2));
  const brace = box(1.8, 0.3, 0.6).translate(0, 0.72, 3.4);
  const muzzles = [1, -1].map((sx) => box(0.55, 0.6, 0.35).translate(sx * 0.55, 0.72, 5.4));
  const turret = assemble([
    [MAT.battery, dome], ...rails.map((q) => [MAT.dark, q]), [MAT.pale, brace], ...muzzles.map((q) => [MAT.lamp, q]),
  ]);
  turret.name = 'turret';
  turret.position.set(0, 2.2, -0.4);
  g.add(turret);
  return g;
}

/** Drone. A cross of arms with a guarded rotor at each end; lamp to the front. */
function buildDrone() {
  const parts = [
    [MAT.drone, loft(OCT, [sec(-1.3, 0.5, 0.35), sec(-0.5, 1.0, 0.6), sec(0.8, 0.9, 0.55), sec(1.4, 0.4, 0.3)])],
    [MAT.lamp, new THREE.IcosahedronGeometry(0.42, 1).translate(0, 0, -1.4)],
  ];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      parts.push([MAT.dark, box(2.6, 0.22, 0.34).rotateY(-sx * sz * 0.75).translate(sx * 1.1, 0.1, sz * 1.0)]);
      parts.push([MAT.drone, new THREE.TorusGeometry(1.0, 0.16, 5, 12).rotateX(Math.PI / 2).translate(sx * 2.0, 0.3, sz * 1.8)]);
      parts.push([MAT.dark, box(1.8, 0.06, 0.24).rotateY(sx + sz).translate(sx * 2.0, 0.38, sz * 1.8)]);
    }
  }
  return assemble(parts);
}

/** Mina. Black ball, pale belt, lit horns: danger that does not move. */
function buildMine() {
  const parts = [
    [MAT.mine, new THREE.IcosahedronGeometry(2.5, 1)],
    [MAT.pale, new THREE.TorusGeometry(2.45, 0.28, 5, 16).rotateX(Math.PI / 2)],
  ];
  for (let i = 0; i < 7; i++) {
    const g = tube(0.2, 0.34, 1.1, 6).translate(0, 2.7, 0);
    const tip = new THREE.IcosahedronGeometry(0.36, 0).translate(0, 3.3, 0);
    if (i) { const a = (i / 6) * Math.PI * 2; for (const q of [g, tip]) q.rotateZ(1.0).rotateY(a); }
    parts.push([MAT.mine, g], [MAT.warn, tip]);
  }
  return assemble(parts);
}

/** Supply crate: a lit ring to fly through, with what it holds in the middle. */
function buildCrate() {
  const g = new THREE.Group();
  g.add(...assemble([
    [MAT.gift, new THREE.TorusGeometry(4.6, 0.3, 6, 24)],
    ...[0, 1, 2, 3].map((i) => [MAT.pale, box(1.6, 0.9, 0.9).translate(0, 4.6, 0).rotateZ((i * Math.PI) / 2)]),
  ]).children);
  const gifts = [
    [[MAT.playerAccent, box(3.2, 1.2, 1.4)], ...[1, -1].map((sx) => [MAT.dark, tube(0.4, 0.4, 3.6, 8).rotateX(Math.PI / 2).translate(sx * 0.9, 0.2, 0.8)])],
    [[MAT.playerWing, loft([[0, -2.3], [1.8, -0.6], [1.8, 1.7], [0, 2.2], [-1.8, 1.7], [-1.8, -0.6]], [sec(-0.4), sec(0.4)])], [MAT.pale, box(0.5, 3.2, 1.0)]],
    [[MAT.raft, tube(1.4, 1.4, 3.4, 10)], [MAT.raftLamp, tube(1.46, 1.46, 0.6, 10)]],
  ];
  gifts.forEach((parts, i) => g.add(named(`gift${i}`, assemble(parts))));
  return g;
}

const named = (name, group, x = 0, y = 0, z = 0) => { group.name = name; group.position.set(x, y, z); return group; };
const smokePile = () => assemble([
  [MAT.soot, new THREE.IcosahedronGeometry(1.8, 1).translate(-1, 1, 0)],
  [MAT.soot, new THREE.IcosahedronGeometry(2.4, 1).translate(0.8, 3, 1.5)],
  [MAT.soot, new THREE.IcosahedronGeometry(3.0, 1).translate(-0.4, 5.6, 3.6)],
]);

/**
 * Couraçado. It backs away upriver, so what the player sees is the stern: a
 * wide low deck, a turret on each quarter with the lamp that says which one is
 * next, a stepped tower between them. The parts called keep0 and keep1 are shot
 * away as it takes damage; `smoke` shows near the end.
 */
function buildMonitor() {
  const g = new THREE.Group();
  const HULL = [[-1, 1], [-1.04, 0.2], [-0.8, -0.9], [0.8, -0.9], [1.04, 0.2], [1, 1]];
  const parts = [
    [MAT.monitor, loft(HULL, [sec(-13, 5.2, 1.9, 0.4), sec(-11, 6.4, 2.2, 0.4), sec(6, 6.4, 2.2, 0.4), sec(13, 1.4, 2.4, 0.9)])],
    [MAT.pale, box(13.2, 0.35, 20).translate(0, 2.0, -2.5)],
    [MAT.monitor, box(5.4, 2.6, 8).translate(0, 3.6, 1.5)],
    [MAT.dark, box(10, 1.3, 0.3).translate(0, 0.8, -13.0)],
    [MAT.dark, tube(0.3, 0.4, 5, 6).translate(0, 9.6, 2.5)],
  ];
  for (const x of [-3.4, 0, 3.4]) parts.push([MAT.lamp, box(1.2, 0.6, 0.3).translate(x, 0.8, -13.15)]);
  g.add(...assemble(parts).children);
  const turret = () => assemble([
    [MAT.monitor, loft(OCT, [sec(0, 2.3), sec(1.5, 2.0), sec(2.0, 1.2)]).rotateX(-Math.PI / 2)],
    [MAT.dark, tube(0.38, 0.46, 4.6, 8).rotateX(Math.PI / 2).translate(0, 1.0, -3.8)],
  ]);
  for (const sx of [-1, 1]) g.add(named(`turret${sx}`, turret(), sx * 3.9, 2.2, -6.5));
  const lamp = () => new THREE.Mesh(new THREE.IcosahedronGeometry(0.95, 1), MAT.warn);
  g.add(named('lamp0', lamp(), -3.9, 5.2, -7), named('lamp1', lamp(), 3.9, 5.2, -7));
  g.add(named('keep0', assemble([[MAT.pale, box(4.4, 2.2, 4).translate(0, 6, 1.8)], [MAT.lamp, box(3.8, 0.6, 0.2).translate(0, 6.2, -0.3)]])));
  g.add(named('keep1', assemble([
    [MAT.boat, tube(0.9, 1.1, 3.4, 8).translate(-1.9, 6.4, 5.2)], [MAT.boat, tube(0.9, 1.1, 3.4, 8).translate(1.9, 6.4, 5.2)],
    [MAT.dark, box(6.6, 0.3, 0.6).translate(0, 9.4, 2.5)],
  ])));
  g.add(named('smoke', smokePile(), 0, 5, 2));
  return g;
}

/** Dirigível. Ribbed envelope seen from astern: four fins, engine cars, and a
 *  lit bomb bay under it, which is where the mines come from. */
function buildAirship() {
  const g = new THREE.Group();
  const parts = [[MAT.airship, loft(OCT, [
    sec(-18, 0.6), sec(-14, 3.2), sec(-7, 5.6), sec(2, 6.2), sec(11, 5.2), sec(16, 2.8), sec(18.5, 0.4),
  ])]];
  for (const [z, r] of [[-10, 4.7], [-3, 6.0], [5, 6.15], [12, 4.8]]) parts.push([MAT.dark, new THREE.TorusGeometry(r, 0.3, 5, 16).translate(0, 0, z)]);
  parts.push([MAT.dark, box(3.4, 2.4, 11).translate(0, -7.2, -1)]);
  parts.push([MAT.lamp, box(3.5, 0.6, 8).translate(0, -6.9, -1)]);
  for (const sx of [-1, 1]) {
    parts.push([MAT.dark, loft(OCT, [sec(-2, 0.7), sec(1.4, 0.8), sec(2, 0.3)]).translate(sx * 6.6, -3.4, 2)]);
    parts.push([MAT.dark, box(2.0, 0.3, 0.6).translate(sx * 5.6, -3.4, 2)]);
  }
  g.add(...assemble(parts).children);
  const fin = [[2.2, -10], [7.4, -15], [7.4, -18.5], [1.0, -17]];
  g.add(named('keep0', assemble([[MAT.jet, slab(fin, 0.4)], [MAT.jet, slab(mirrorX(fin), 0.4)]])));
  g.add(named('keep1', assemble([[MAT.jet, upright(fin, 0.4)]])));
  g.add(named('lamp0', new THREE.Mesh(new THREE.IcosahedronGeometry(1.1, 1), MAT.warn), 0, -8.6, -7));
  g.add(named('smoke', smokePile(), 1, 3, -4));
  return g;
}

// ------------------------------------------------------------------- river

/**
 * Balsas de combustível: four moored rafts, nearest first. A green deck with a
 * lime kerb, a tank lying along it, and a lit arrow pointing upriver: fly this
 * way, over the top. A raft that has been shot is gone, and its fuel with it.
 */
function buildRafts() {
  // Must match FUEL_SEGS / FUEL_SEG_LEN / FUEL_HALF_W in game/entities.js.
  const SEGS = 4;
  const LEN = 11;
  const group = new THREE.Group();
  for (let i = 0; i < SEGS; i++) {
    const zc = (i - (SEGS - 1) / 2) * LEN;
    const at = (g) => g.translate(0, 0, zc);
    const deck = slab([[-5, -3.6], [-3.8, -4.8], [3.8, -4.8], [5, -3.6], [5, 3.6], [3.8, 4.8], [-3.8, 4.8], [-5, 3.6]], 0.9).translate(0, 0.6, 0);
    const parts = [[MAT.raft, at(deck)]];
    for (const sx of [-1, 1]) {
      parts.push([MAT.raftTrim, at(box(0.5, 0.7, 7.2).translate(sx * 4.7, 1.3, 0))]);
      parts.push([MAT.raftTank, at(loft(OCT, [sec(-3.7, 0.5), sec(-3.1, 1.05), sec(3.1, 1.05), sec(3.7, 0.5)]).translate(sx * 3.0, 1.9, 0))]);
      parts.push([MAT.raftTrim, at(box(2.3, 0.35, 0.5).translate(sx * 3.0, 2.85, 0))]);
      // Two bars leaning together: an arrowhead lying on the deck.
      for (const z of [-1.6, 1.4]) parts.push([MAT.raftLamp, at(slab([[0, z + 1.5], [sx * 1.5, z], [sx * 1.5, z - 0.9], [0, z + 0.6]], 0.2).translate(0, 1.2, 0))]);
    }
    const seg = assemble(parts);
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
  ship: buildBoat(),
  heli: buildHeli(),
  jet: buildJet(),
  tank: buildBattery(),
  balloon: buildBalloon(),
  fuel: buildRafts(),
  bridge: buildGate(),
  rock: buildRock(),
  drone: buildDrone(),
  crate: buildCrate(),
  mine: buildMine(),
  monitor: buildMonitor(),
  airship: buildAirship(),
};

export function makePlane() {
  return PLANE.clone();
}

export function makeEntityMesh(kind) {
  return TEMPLATES[kind].clone();
}
