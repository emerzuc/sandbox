/**
 * ART DIRECTION — the single source of colour. No other file holds a literal
 * colour; if a hue is not here it is not in the game.
 *
 * The world is a Brazilian river seen from just above the canopy: layered
 * sandstone tableland, then deep forest, then a drowned city at dusk. Three
 * rules carry it:
 *
 *   - The land is painted in *bands* — strata, not dunes. Rock is layered,
 *     flat ground is green, and the river is the only smooth thing in frame.
 *   - Every type of machine has a hue of its own and a lit window or lamp. You name the
 *     threat by its colour before you can make out its shape.
 *   - The player's plane is cream and turquoise, and nothing hostile wears either.
 *
 * PALETTE and ATMOSPHERE below are the tableland of stretches 1-2. The BIOMES
 * table re-colours a subset of them further upriver; consumers that travel
 * with the player read `biomeAt(z)` instead of the tables directly.
 */

import * as THREE from 'three';

/** Hex is authoring-friendly; convert with new THREE.Color(...) at use site. */
export const PALETTE = {
  // --- Sky: late-afternoon blue over a peach horizon ---
  skyZenith: 0x2f7fb8,
  skyHorizon: 0xf3c79a,
  skyMid: 0x86b9cc,
  cloud: 0xfff1de,

  // --- Sun: from the side and a little ahead. High enough that both banks
  // are readable, low enough that the strata throw shadows. ---
  sunColor: 0xffe0b0,
  sunIntensity: 3.3,
  /** Normalised direction TO the sun. */
  sunDirection: [-0.72, 0.42, 0.34],

  // --- Ambient: sky bounce above, warm ground bounce below ---
  ambientSky: 0x86b4cc,
  ambientGround: 0x6b4a34,
  ambientIntensity: 0.72,

  // --- Water ---
  waterDeep: 0x0c3a46,
  waterShallow: 0x2a8a8a,
  waterFoam: 0xe6efe9,
  waterSpecular: 0xfff0d2,

  // --- Land: red sandstone in bands, green on anything flat enough to grow ---
  rockLit: 0xc8693c,
  rockShadow: 0x7a4236,
  rockCliff: 0x7c3222,
  rockHigh: 0xe8b27c,
  sand: 0xe6c793,
  grass: 0x7f9440,

  // --- The player ---
  planeBody: 0xd9ccb2,
  planeWing: 0x14b8b0,
  planeAccent: 0xf08a2c,
  planeGlass: 0x23303a,

  // --- The blockade: one hue per type of machine ---
  foeBoat: 0xe8502c,
  foeHeli: 0xa050d8,
  foeJet: 0xffc21a,
  foeBalloon: 0xff6f9a,
  foeBattery: 0xd2263c,
  foePale: 0xe4ddd0,
  foeDark: 0x33303a,
  foeLamp: 0xffe45c,
  hostileBody: 0x6d6470,

  // --- Fuel rafts. Green on the water always means fuel. ---
  raftDeck: 0x2f9a58,
  raftTrim: 0xa8dc5a,
  raftTank: 0xc9d2ba,
  raftLamp: 0xffc84a,

  // --- Floodgates ---
  gateSteel: 0x6f94a4,
  gateRib: 0x2c3a44,
  gateMark: 0xffb52e,
  gateStone: 0x8d8478,

  // --- Scenery ---
  trunk: 0x6a4a34,
  trunkPale: 0xb9a083,
  leafDry: 0x9aa03c,
  leafWarm: 0xd9a22e,
  leafDeep: 0x1f6b3a,
  leafMid: 0x3a9447,
  leafLight: 0x86bf4a,
  leafPalm: 0x4f9a4a,
  blossom: 0xd46ad0,
  mound: 0xb4603a,
  houseWall: 0xf2e3c2,
  houseWallB: 0x4fa6b8,
  houseWallC: 0xe98a5a,
  houseRoof: 0xa8452e,
  plank: 0x7a5a40,
  ruin: 0x8b7f92,
  ruinDark: 0x574d66,
  ruinMoss: 0x5a8a5a,
  window: 0xffb85a,

  // --- Effects: the only place fully saturated emissive is allowed ---
  tracer: 0xc8fff2,
  /** Incoming fire. The one hue reserved for "this will kill you". */
  hostileTracer: 0xff4a2e,
  muzzle: 0xfff2c4,
  explosionCore: 0xfff0c0,
  explosionMid: 0xf58a3c,
  explosionSmoke: 0x4a3a33,
};

/** Atmosphere. Coloured fog, not grey — distance should shift hue, not just fade. */
export const ATMOSPHERE = {
  fogColor: 0xd9c3a6,
  fogNear: 360,
  fogFar: 1180,
  /** Extra haze that accumulates toward the horizon, on top of linear fog. */
  hazeStrength: 0.42,
  /** 0..1: how much of the flat ground is green, and how stepped the hills are. */
  grassAmt: 0.62,
};

/** Renderer-level grade. Owned by main.js; nobody else sets these. */
export const GRADE = {
  exposure: 1.15,
  /** Applied in post: 1.0 = untouched. */
  saturation: 1.16,
  contrast: 1.06,
  vignette: 0.28,
};

/**
 * Post-processing intensities. Deliberately restrained: the look is carried by
 * palette and light, and heavy post is how a stylised scene turns to mush.
 */
export const POST = {
  bloomStrength: 0.42,
  bloomRadius: 0.5,
  bloomThreshold: 0.82,
  motionBlurStrength: 0.26,
  dofFocusDistance: 90,
  dofBokehScale: 1.4,
  grain: 0.035,
  chromaticAberration: 0.0018,
};

/** Rough scale reference so modules size effects consistently. */
export const SCALE = {
  planeWingspan: 13,
  riverWidthTypical: 55,
  bankHeight: 15,
  cruiseSpeed: 80,
};

// =============================================================================
// BIOMES — three places along one river, told apart in a glance.
//
// Each biome is a *partial* override of PALETTE + ATMOSPHERE; what it does not
// name it inherits from the tableland, whose own override is empty.
//
// The blend band BEGINS at the boundary gate and runs BIOME_BLEND units into
// the new stretch, rather than straddling it: terrain is painted once per
// streamed chunk and never repainted, so a band centred on the gate would paint
// the far end of one place in the colours of the next. The band is wide because
// adjacent chunks are painted at different times — the ramp has to be shallow
// enough that a chunk edge never shows as a step in the paint.
// =============================================================================

/**
 * Sector length in world units. Mirrors BRIDGE_SPACING in game/entities.js —
 * the game owns the gates, this only needs to know where they stand.
 */
export const SECTOR_LENGTH = 1000;

/** Width of the blend band, in world units, starting at the boundary bridge. */
export const BIOME_BLEND = 400;

/**
 * How the live rig (lights, fog, water) follows biomeAt(playerZ): exponential
 * rate per second, and the forward jump in a single frame past which the move
 * is a respawn rather than flight, so the rig snaps instead of time-lapsing.
 * The plane never covers more than ~35 units in one frame.
 */
export const BIOME_FOLLOW = { rate: 2.0, teleport: 200 };

/**
 * Sector tables. `startSector` is 1-based, as the HUD counts it. Keys must be
 * ones biomeAt blends (the colour and scalar lists below); anything else —
 * sunDirection in particular — is fixed for the whole run, and a typo here
 * throws at load rather than silently doing nothing.
 */
export const BIOMES = [
  {
    // Red layered tableland, dry trees, stilt houses. Late afternoon.
    name: 'chapada',
    startSector: 1,
    palette: {},
    atmosphere: {},
  },
  {
    // Deep forest: green to the waterline, black-tea water, wet blue air,
    // waterfalls off the walls.
    name: 'mata',
    startSector: 3,
    palette: {
      skyZenith: 0x3f8f9c,
      skyHorizon: 0xdff0d2,
      skyMid: 0x9fd0c0,
      cloud: 0xf4fff4,
      sunColor: 0xfff0c4,
      sunIntensity: 3.1,
      ambientSky: 0x8fcab8,
      ambientGround: 0x3f5a34,
      ambientIntensity: 0.8,
      waterDeep: 0x10291f,
      waterShallow: 0x3c7a4c,
      waterFoam: 0xe4f2e4,
      rockLit: 0x6f7a5e,
      rockShadow: 0x3e4c44,
      rockCliff: 0x46503f,
      rockHigh: 0x8fa05c,
      sand: 0xb59a68,
      grass: 0x2f7f38,
    },
    atmosphere: {
      fogColor: 0xb4d6c4,
      fogNear: 260,
      fogFar: 1080,
      hazeStrength: 0.5,
      grassAmt: 1,
    },
  },
  {
    // The drowned city at dusk: violet rock, magenta horizon, lit windows on
    // towers the reservoir swallowed.
    name: 'cidade',
    startSector: 5,
    palette: {
      skyZenith: 0x2b2a6a,
      skyHorizon: 0xff9a7a,
      skyMid: 0xa0589c,
      cloud: 0xffb0a0,
      sunColor: 0xffb48a,
      sunIntensity: 2.7,
      ambientSky: 0x8f86d0,
      ambientGround: 0x6a4468,
      ambientIntensity: 0.95,
      waterDeep: 0x1a1a48,
      waterShallow: 0x5a4a96,
      waterFoam: 0xf0dcf0,
      waterSpecular: 0xffc8a8,
      rockLit: 0x9a7090,
      rockShadow: 0x54456e,
      rockCliff: 0x5e4a72,
      rockHigh: 0xd49aa0,
      sand: 0xc8a0a0,
      grass: 0x5a7a6a,
    },
    atmosphere: {
      fogColor: 0xd088a0,
      fogNear: 340,
      fogFar: 1120,
      hazeStrength: 0.42,
      grassAmt: 0.5,
    },
  },
];

/** The entries of a blended biome, by type. Everything else is fixed for the run. */
export const BIOME_COLOR_KEYS = [
  'skyZenith', 'skyHorizon', 'skyMid', 'cloud',
  'sunColor',
  'ambientSky', 'ambientGround',
  'waterDeep', 'waterShallow', 'waterFoam', 'waterSpecular',
  'rockLit', 'rockShadow', 'rockCliff', 'rockHigh', 'sand', 'grass',
  'fogColor',
];
export const BIOME_SCALAR_KEYS = [
  'sunIntensity', 'ambientIntensity', 'fogNear', 'fogFar', 'hazeStrength', 'grassAmt',
];

function resolveBiome(biome) {
  for (const k of Object.keys(biome.palette).concat(Object.keys(biome.atmosphere))) {
    if (!BIOME_COLOR_KEYS.includes(k) && !BIOME_SCALAR_KEYS.includes(k)) {
      throw new Error(`direction.js: biome '${biome.name}' overrides '${k}', which is not blendable`);
    }
  }
  const src = { ...PALETTE, ...ATMOSPHERE, ...biome.palette, ...biome.atmosphere };
  const out = { name: biome.name, startZ: (biome.startSector - 1) * SECTOR_LENGTH, from: 0, to: 0, t: 1 };
  // Hex -> linear at load, once, with the same conversion every use site does.
  for (const k of BIOME_COLOR_KEYS) out[k] = new THREE.Color(src[k]);
  for (const k of BIOME_SCALAR_KEYS) out[k] = src[k];
  return out;
}

const RESOLVED = BIOMES.map(resolveBiome);
const INV_BLEND = 1 / BIOME_BLEND;

/**
 * The one object biomeAt ever returns. Preallocated, including its Colors, so
 * the per-row call in the terrain paint and the per-frame calls in the light
 * and water rigs allocate nothing.
 */
const BLENDED = resolveBiome(BIOMES[0]);

/**
 * Palette + atmosphere at world z, blended across the band past each bridge.
 *
 * Returns `BLENDED` — THE SAME OBJECT EVERY CALL, its Colors included. Read or
 * copy what you need before calling it again; never keep a reference to it or
 * to one of its Colors expecting the value to stay put. Besides the blended
 * entries it carries `from`, `to` (indices into BIOMES) and `t` (0 = all
 * `from`, 1 = all `to`; pure biomes report from === to and t = 1).
 *
 * Inside a pure biome the entries are copied, not interpolated.
 */
export function biomeAt(z) {
  let i = RESOLVED.length - 1;
  while (i > 0 && z < RESOLVED[i].startZ) i--;

  let t = 1;
  if (i > 0) {
    const u = (z - RESOLVED[i].startZ) * INV_BLEND;
    if (u < 1) t = u * u * (3 - 2 * u);
  }

  const to = RESOLVED[i];
  if (t >= 1) {
    for (let k = 0; k < BIOME_COLOR_KEYS.length; k++) {
      const key = BIOME_COLOR_KEYS[k];
      BLENDED[key].copy(to[key]);
    }
    for (let k = 0; k < BIOME_SCALAR_KEYS.length; k++) {
      const key = BIOME_SCALAR_KEYS[k];
      BLENDED[key] = to[key];
    }
    BLENDED.from = i;
    BLENDED.to = i;
    BLENDED.t = 1;
    return BLENDED;
  }

  const from = RESOLVED[i - 1];
  for (let k = 0; k < BIOME_COLOR_KEYS.length; k++) {
    const key = BIOME_COLOR_KEYS[k];
    BLENDED[key].lerpColors(from[key], to[key], t);
  }
  for (let k = 0; k < BIOME_SCALAR_KEYS.length; k++) {
    const key = BIOME_SCALAR_KEYS[k];
    const a = from[key];
    BLENDED[key] = a + (to[key] - a) * t;
  }
  BLENDED.from = i - 1;
  BLENDED.to = i;
  BLENDED.t = t;
  return BLENDED;
}
