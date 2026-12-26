import * as THREE from 'three';
import { mulberry32, hash1 } from '../core/rng.js';
import { clamp, lerp, damp } from '../core/math.js';
import { CHUNK_LEN } from '../world/terrain.js';
import {
  riverCenterX, riverHalfWidth, pickChannelX, islandAt,
  shoreSDF, WORLD_SEED, HOME_SEED, GATE_SPACING, doubleChannel,
} from '../world/river.js';
import { makeEntityMesh } from '../view/shapes.js';
import { climaxOf, armBoss, stepMonitor, stepAirship, BOSS_AT } from './climax.js';

export const BRIDGE_SPACING = GATE_SPACING;
const FUEL_SPACING = 700;

/**
 * A depot is four moored rafts in a row down the river, each holding a
 * quarter of the fuel. Long on purpose — the first, a single tank, gave
 * a third of a second of refuelling at cruise, which is a pickup, not a
 * decision. Forty-four units is over half a second at cruise and nearly a full
 * second throttled back, so slowing down to drink is a real choice again.
 * Segment 0 is the near end of the row: a shot takes the nearest raft first.
 */
export const FUEL_SEGS = 4;
export const FUEL_SEG_LEN = 11;
export const FUEL_HALF_W = 5;
export const FUEL_HALF_LEN = (FUEL_SEGS * FUEL_SEG_LEN) / 2;
// Nothing hostile is placed this close, up- or downstream, to a depot in its
// chunk: a depot that dies to the crossfire aimed at its neighbour is not a
// choice the player made.
const FUEL_CLEAR = 70;
// A depot under a bridge cannot be flown over and cannot be spared by anyone
// shooting the bridge; keep it this far short of the gate.
const FUEL_BRIDGE_CLEAR = 150;

/** Stretch of river left empty of hostiles at a (re)start — see game.clearUntil. */
export const RUNWAY = 350;

/**
 * Collision radius and score per kind. `y` is the nominal altitude. `hitY`
 * lifts the centre of the bullet-hit sphere above the origin, for things whose
 * origin sits at their feet.
 *
 * The tank is a shore battery dug in at the waterline. It used to sit on the
 * crest of the bank, out of reach of every gun the player had — a threat with
 * no answer, which the playtest called out. It is worth the most of any
 * regular target because it needs the angled shot and a deliberate swing
 * toward the bank it is on.
 *
 * `fuel.score` is per raft; game.js handles the depot's segments itself.
 */
export const SPEC = {
  ship: { r: 6.0, score: 30, y: 0 },
  heli: { r: 4.6, score: 60, y: 9 },
  jet: { r: 4.4, score: 100, y: 7 },
  tank: { r: 4.5, score: 150, y: 1.6, hitY: 2.6 },
  balloon: { r: 5.4, score: 40, y: 7.5 },
  fuel: { r: 0, score: 20, y: 0 },
  bridge: { r: 0, score: 500, y: 7 },
  rock: { r: 0, score: 0, y: 0 },
  drone: { r: 3.0, score: 40, y: 7 },
  // A gift: flown into, never shot (Game.collide).
  crate: { r: 0, score: 100, y: 6, shootable: false },
  mine: { r: 3.4, score: 30, y: 1.4, hitY: 3.2 },
  // Bosses are hit in plan, over halfW x halfL (see Game.bulletHits).
  monitor: { r: 9, score: 2500, y: 0, halfW: 8.2, halfL: 16.5, scale: 1.27 },
  airship: { r: 3, score: 3000, y: 21, halfW: 10, halfL: 29, scale: 1.6 },
};

/**
 * DIFFICULTY — one row per sector, indexed by `sector - 1` and clamped at the
 * last row, so the ramp ends rather than running away.
 *
 * The three new threats each demand a different answer, and the table decides
 * how often the player is asked each question:
 *   - a ship or a balloon is shot;
 *   - a jet is sidestepped;
 *   - a tank cannot be shot and cannot be outrun — its shell is *read* and
 *     flown around;
 *   - a heli from sector 2 fires back, so it is shot *before* it finishes its
 *     tell, or dodged when it does.
 *
 * The curve was halved after the second playtest ("muitos inimigos logo de
 * cara") and now introduces one idea per sector instead of all of them at
 * once: sector 1 is ships and helicopters that do not fire — things to shoot,
 * nothing that shoots back; sector 2 adds jets and balloons; the shore battery
 * and returning fire only arrive in sector 3, by which time the angled shot
 * has had two sectors to be discovered. `lead` under 1 means a shell is aimed
 * short of where a plane flying straight will be; full lead arrives in 5.
 *
 *   density    hostiles per 120-unit chunk (fractional part is a coin flip)
 *   weights    [ship, heli, jet, tank] relative kind weights
 *   jetSpeed   jet closing speed range, units/s (on top of the player's own)
 *   tankFire   seconds between tank shells
 *   tankRange  tank engagement distance, units
 *   tankCone   half-angle (rad) of the cone, centred straight across the
 *              river, inside which the tank will fire
 *   shellSpeed tank shell speed, units/s — slow enough to be seen and avoided
 *   lead       0..1, how much of the player's velocity the gunners lead by
 *   heliBurst  seconds between heli shots; 0 = helis never fire
 *   heliAim    0 = the heli fires straight down its own line; 1 = at where
 *              the plane is now. Never at where it is going to be.
 *   balloon    probability of a balloon per chunk at a choke point
 *   drones     probability per chunk of a flight of three, weaving together
 *   mines      probability per chunk of a mine barrier with one gap in it
 *
 * Stretches 3, 6, 9... hold a climax (climax.js). A boss gets the river to
 * itself, so rows 3 and 6 mostly show in the stretches either side.
 */
export const DIFFICULTY = [
  { density: 0.35, weights: [0.70, 0.30, 0.00, 0.00], jetSpeed: [55, 80], tankFire: 4.5, tankRange: 110, tankCone: 0.60, shellSpeed: 90, lead: 0.55, heliBurst: 0, heliAim: 0, balloon: 0 },
  { density: 0.55, weights: [0.55, 0.27, 0.18, 0.00], jetSpeed: [55, 80], tankFire: 4.5, tankRange: 110, tankCone: 0.60, shellSpeed: 90, lead: 0.55, heliBurst: 0, heliAim: 0, balloon: 0.15 },
  { density: 0.80, weights: [0.42, 0.28, 0.16, 0.14], jetSpeed: [60, 88], tankFire: 4.0, tankRange: 130, tankCone: 0.75, shellSpeed: 92, lead: 0.70, heliBurst: 3.2, heliAim: 0, balloon: 0.22 },
  { density: 1.10, weights: [0.34, 0.28, 0.20, 0.18], jetSpeed: [68, 96], tankFire: 3.2, tankRange: 150, tankCone: 0.90, shellSpeed: 96, lead: 0.85, heliBurst: 2.6, heliAim: 0, balloon: 0.30 },
  { density: 1.50, weights: [0.28, 0.27, 0.24, 0.21], jetSpeed: [76, 106], tankFire: 2.6, tankRange: 170, tankCone: 1.00, shellSpeed: 100, lead: 1.0, heliBurst: 2.1, heliAim: 1, balloon: 0.38 },
  { density: 2.00, weights: [0.22, 0.26, 0.28, 0.24], jetSpeed: [84, 116], tankFire: 2.1, tankRange: 190, tankCone: 1.10, shellSpeed: 104, lead: 1.0, heliBurst: 1.7, heliAim: 1, balloon: 0.45 },
  // From here the stretches belong to new machines in formation, so the old
  // ones step back a little to make room: more *kinds* of question, not more
  // things on screen.
  { density: 1.60, weights: [0.24, 0.26, 0.28, 0.22], jetSpeed: [84, 116], tankFire: 2.1, tankRange: 190, tankCone: 1.10, shellSpeed: 104, lead: 1.0, heliBurst: 1.7, heliAim: 1, balloon: 0.35, drones: 0.55, mines: 0 },
  { density: 1.60, weights: [0.28, 0.24, 0.28, 0.20], jetSpeed: [86, 118], tankFire: 2.1, tankRange: 190, tankCone: 1.10, shellSpeed: 104, lead: 1.0, heliBurst: 1.7, heliAim: 1, balloon: 0.35, drones: 0.35, mines: 0.5 },
  { density: 0.70, weights: [0.50, 0.00, 0.50, 0.00], jetSpeed: [80, 110], tankFire: 2.1, tankRange: 190, tankCone: 1.10, shellSpeed: 104, lead: 1.0, heliBurst: 1.7, heliAim: 1, balloon: 0, drones: 0, mines: 0 },
  { density: 1.90, weights: [0.22, 0.26, 0.28, 0.24], jetSpeed: [88, 120], tankFire: 2.0, tankRange: 190, tankCone: 1.10, shellSpeed: 106, lead: 1.0, heliBurst: 1.6, heliAim: 1, balloon: 0.40, drones: 0.5, mines: 0.4 },
];

const WEIGHT_KINDS = ['ship', 'heli', 'jet', 'tank'];

/** Row of the table for a 1-based sector (game.sector), clamped at both ends. */
export function difficultyFor(sector) {
  return DIFFICULTY[clamp(sector - 1, 0, DIFFICULTY.length - 1)];
}

function pickKind(weights, roll) {
  let total = 0;
  for (let i = 0; i < weights.length; i++) total += weights[i];
  let acc = 0;
  for (let i = 0; i < weights.length; i++) {
    acc += weights[i] / total;
    if (roll < acc) return WEIGHT_KINDS[i];
  }
  return WEIGHT_KINDS[0];
}

// The prow rock stands this far past the start of a double channel, where the
// strip of land has reached about half its width.
const PROW_ROCK_AT = 15;
// Inside a double channel hostiles keep to the middle of their chunk, so two
// in the same arm from neighbouring chunks are never nose to tail — the
// "narrow channel, and two of them in it" the playtest objected to.
const ARM_Z_INSET = 0.2;

// --- Tank ---
// Turret slew rate. A plane passing abreast at 30 units sweeps ~2.7 rad/s, so
// the turret can just keep up; watching it come round is the player's tell.
const TURRET_RATE = 3.0;
const TURRET_ALIGNED = 0.15;
// Muzzle relative to the tank origin: barrel length along the aim, and height.
const TANK_MUZZLE_LEN = 5.6;
const TANK_MUZZLE_Y = 2.9;
// In early sectors every tank within one of these bands takes the same bank,
// so no stretch is ever bracketed from both sides at once.
const TANK_BAND = 240;
const TANK_BRACKET_FROM_SECTOR = 5;
// How far up the bank the battery is dug in. Close enough to the water that a
// shot fired on the diagonal reaches it before it reaches the cliff behind.
const TANK_SETBACK = 3.5;
// Moving the battery down to the water also moved it sixteen units closer to
// its target, and beside an island the lane is narrow enough that a plane is
// never more than twenty units from the bank. The autopilot died seven times
// running to one such gun: a shell with 0.15 s to impact is not a hazard, it
// is a wall. So: no battery beside an island, and no shot at a plane this
// close — a shell must have at least half a second of flight to be read.
const TANK_ISLAND_CLEAR = 60;
const TANK_MIN_RANGE = 55;
const TANK_MIN_AHEAD = 25;
const TANK_TURN = 1.0;

// A ship is twelve units long and sails beam-on to the bank it is heading for.
const SHIP_MARGIN = 8;
// Aircraft keep this far from the banks of their own arm.
const AIR_MARGIN = 5;

// Written by armBounds(): the water an entity at (x, z) has to itself — the
// whole river, or one arm of it when a strip of land runs down the middle.
let _lo = 0, _hi = 0;
function armBounds(x, z) {
  const cx = riverCenterX(z);
  const hw = riverHalfWidth(z);
  _lo = cx - hw;
  _hi = cx + hw;
  const isl = islandAt(z);
  if (isl.amt > 0) {
    const icx = cx + isl.off;
    const ihw = isl.hw * isl.amt;
    if (x < icx) _hi = icx - ihw; else _lo = icx + ihw;
  }
}

// --- Heli ---
const HELI_TELL = 0.45;
// One shot per tell, always. It used to be a burst of three, each one led
// onto the plane's predicted position — "triplo direcionado é covardia", in
// the words of the player who met it in sector 10, and they were right: a
// burst cannot be read, only survived.
const HELI_BURST_N = 1;
const HELI_BURST_GAP = 0.1;
const HELI_SHOT_SPEED = 150;
const HELI_GUN_Y = -0.9;
const HELI_GUN_Z = -2.6;
const HELI_FIRE_NEAR = 130;
// Floor under every shot of a burst, and the distance the plane closes during
// the tell (~0.45 s at cruise plus the first gap) so the tell only starts when
// the whole burst can still be fired from a fair range.
// Both floors are really a time: shot and plane close at ~210 units/s, so 130
// units is about 0.6 s to impact. The first floor was 70 — a third of a
// second, under human reaction time — and the harness died four times running
// to one sector-6 helicopter before it was raised.
const HELI_MIN_SHOT_DZ = 130;
const HELI_CLOSE_DURING_TELL = 75;
const HELI_FIRE_FAR = 340;
const HELI_WARMUP = 400;
const HELI_TURN = 1.1;

// --- Balloon ---
const BALLOON_SWAY_X = 1.2;
const BALLOON_SWAY_Y = 0.5;
// Never hang a balloon inside a bridge truss or over a fuel depot: the first
// is invisible until it kills, the second turns refuelling into a collision.
const BALLOON_BRIDGE_CLEAR = 40;
const BALLOON_FUEL_CLEAR = 90;
// A balloon closes an arm; with a hostile right beside it that is a pair.
const BALLOON_HOSTILE_CLEAR = 70;

// Scratch for muzzle flashes: fx.muzzle copies the coordinates, so one
// module-level vector serves every gun in the game with no per-frame allocation.
const _muzzle = new THREE.Vector3();
// Lead solution, written by leadTarget() and read straight after.
let _tx = 0, _ty = 0, _tz = 0;

function makeEntity(kind, x, y, z) {
  return {
    kind,
    pos: new THREE.Vector3(x, y, z),
    prevPos: new THREE.Vector3(x, y, z),
    vx: 0,
    vz: 0,
    r: SPEC[kind].r,
    alive: true,
    phase: 0,
    halfWidth: 0,
    mesh: null,
    // Cached named child (heli rotor, tank turret): a tree search per frame
    // is not an allocation, but it is a walk we need not repeat.
    part: null,
    // Gunnery. Shared by tank and heli; zero and inert on everything else.
    cool: 0,
    fireInterval: 0,
    range: 0,
    cone: 0,
    shellSpeed: 0,
    lead: 0,
    aimed: 0,
    flashT: 0,
    // Tank: which bank (-1 left, +1 right), turret yaw, and the hull's fit to
    // the slope it parked on.
    side: 0,
    aim: 0,
    hullYaw: 0,
    pitch: 0,
    roll: 0,
    // Heli burst state machine.
    fireT: 0,
    tellT: 0,
    burstN: 0,
    burstT: 0,
    burstInterval: 0,
    dip: 0,
    // Balloon: the anchor it sways around.
    baseX: x,
    // Fuel depot: rafts still afloat, and the grace period after one goes.
    segs: 0,
    shield: 0,
    // Bosses.
    hp: 0,
    hpMax: 0,
    gun: 0,
    gap: 0,
    zEnd: 0,
    lap: 0,
    active: false,
    // Drones: place in the flight.
    slot: 0,
    // Crates: what is inside, an index into GIFTS.
    gift: 0,
    // Already flown past: a near miss is counted once.
    passed: false,
  };
}

/**
 * Populate one chunk. Seeded by chunk index alone, so the contents of any
 * stretch of river are identical on every run and on every replay.
 */
export function spawnChunk(game, ci) {
  const z0 = ci * CHUNK_LEN;
  const z1 = z0 + CHUNK_LEN;
  if (z1 <= 0) return;

  const rnd = mulberry32((Math.imul(ci, 2654435761) ^ 0xc0ffee ^ Math.imul(WORLD_SEED - HOME_SEED, 0x9e3779b1)) >>> 0);

  // --- Bridges: hard section gates. One per BRIDGE_SPACING, must be shot. ---
  for (let k = Math.ceil(z0 / BRIDGE_SPACING); k * BRIDGE_SPACING < z1; k++) {
    if (k <= 0) continue;
    if (game.bridgesDown.has(k)) continue;
    const bz = k * BRIDGE_SPACING;
    const e = makeEntity('bridge', riverCenterX(bz), SPEC.bridge.y, bz);
    e.halfWidth = riverHalfWidth(bz) + 26;
    e.sector = k;
    game.add(e);
  }

  // --- Fuel: placed on a fixed cadence, never left to the dice. Starving the
  // player of fuel by bad luck is not difficulty, it is a bug. ---
  // A depot belongs to the chunk its centre falls in, wherever its index says
  // it nominally is — the jitter can carry it across a chunk boundary.
  for (let k = Math.max(1, Math.floor(z0 / FUEL_SPACING)); (k - 1) * FUEL_SPACING < z1; k++) {
    const fz = depotZ(k);
    if (fz < z0 || fz >= z1) continue;
    const fx = placeDepot(fz, rnd);
    if (fx === null) continue;
    const e = makeEntity('fuel', fx, SPEC.fuel.y, fz);
    e.segs = FUEL_SEGS;
    game.add(e);
  }
  // Empty water at a start and after every death: the first thing a new plane
  // meets must not be a helicopter already in its face.
  const clearUntil = game.clearUntil ?? -Infinity;
  const blocked = (z) => z < clearUntil || nearDepot(z);

  // --- Island prows: one tall rock at the head of every island, so the split
  // is announced from a distance instead of discovered underfoot. Scenery
  // only — the land it stands on is what kills. ---
  const stretch = doubleChannel(Math.floor(z0 / BRIDGE_SPACING));
  if (stretch) {
    const hz = stretch.from + PROW_ROCK_AT;
    if (hz >= z0 && hz < z1) {
      game.add(makeEntity('rock', riverCenterX(hz) + islandAt(hz).off, SPEC.rock.y, hz));
    }
  }

  // --- Hostiles: everything below reads the sector's row of the table. The
  // sector is 1-based here to match game.sector. ---
  const sector = Math.floor(z0 / BRIDGE_SPACING) + 1;
  const climax = climaxOf(sector - 1);
  spawnCrate(game, sector - 1, climax, z0, z1);
  if (climax && climax.type !== 'storm') {
    // The boss has this stretch to itself, apart from the fuel.
    const bz = climax.k * BRIDGE_SPACING + BOSS_AT;
    if (bz >= z0 && bz < z1 && !game.climaxDone?.has(climax.k)) {
      const e = makeEntity(climax.type, riverCenterX(bz), SPEC[climax.type].y, bz);
      armBoss(e, climax, game);
      game.add(e);
    }
    return;
  }
  // Past the first lap a storm's row is the storm's own; every other stretch
  // beyond the table repeats its last row.
  const D = climax?.type === 'storm' ? DIFFICULTY[8] : difficultyFor(sector);
  // Error diffusion instead of a coin flip per chunk. The same average, but
  // evenly paced: a coin flip at these densities produced long empty runs
  // followed by clumps, and a clump is exactly the "too many at once" the
  // playtest objected to. The die is still rolled so the stream stays aligned.
  rnd();
  const n = Math.floor(D.density * (ci + 1) + 0.5) - Math.floor(D.density * ci + 0.5);

  const placed = [];
  for (let i = 0; i < n; i++) {
    let z = z0 + rnd() * CHUNK_LEN;
    let kind = pickKind(D.weights, rnd());
    // In a double channel: one hostile per arm per chunk, alternating arms
    // from chunk to chunk, and kept off the chunk's ends.
    const split = islandAt(z).amt > 0;
    if (split) z = z0 + CHUNK_LEN * (ARM_Z_INSET + (1 - 2 * ARM_Z_INSET) * ((z - z0) / CHUNK_LEN));
    const arm = split ? (ci + i) & 1 : -1;
    // The dice are rolled either way, so clearing a stretch does not reshuffle
    // everything downstream of it.
    if (blocked(z)) continue;

    if (kind === 'tank') {
      if (spawnTank(game, z, sector, D, rnd)) { placed.push(z); continue; }
      // No room for a battery here (it does not stand beside a double
      // channel). The slot is not wasted: something that flies or floats
      // takes it, so the sector keeps the density its row asks for.
      kind = pickKind([D.weights[0], D.weights[1], D.weights[2], 0], rnd());
    }

    const x = pickChannelX(z, rnd, kind === 'ship' ? 8 : 5, arm);
    if (x === null) continue;
    placed.push(z);

    const e = makeEntity(kind, x, SPEC[kind].y, z);
    if (kind === 'ship') e.vx = (rnd() < 0.5 ? -1 : 1) * lerp(7, 17, rnd());
    if (kind === 'heli') {
      e.vx = lerp(5, 12, rnd());
      e.phase = rnd() * Math.PI * 2;
      e.burstInterval = D.heliBurst;
      e.aimed = D.heliAim;
      e.shellSpeed = HELI_SHOT_SPEED;
      // Stagger the first burst so a pair of helis never fire in unison.
      e.fireT = D.heliBurst * lerp(0.5, 1.2, rnd());
    }
    if (kind === 'jet') e.vz = -lerp(D.jetSpeed[0], D.jetSpeed[1], rnd());
    game.add(e);
  }

  // --- Balloons: hung where the routing already matters — an island split or
  // a narrow gorge — so blocking one lane is a real choice, not a nuisance.
  // Open water gets them at a reduced rate. ---
  spawnBalloon(game, z0, z1, D, rnd, (z) => blocked(z) || placed.some((pz) => Math.abs(pz - z) < BALLOON_HOSTILE_CLEAR));

  // Not in the first moments past a gate: a formation needs to be seen coming.
  const early = (z) => blocked(z) || z - (sector - 1) * BRIDGE_SPACING < FORMATION_CLEAR;
  if (D.drones && rnd() < D.drones) spawnDrones(game, z0 + CHUNK_LEN * (0.3 + 0.4 * rnd()), rnd, early);
  if (D.mines && rnd() < D.mines) spawnMineBarrier(game, z0 + CHUNK_LEN * (0.3 + 0.4 * rnd()), rnd, early);
}

/**
 * One crate per stretch from the second on, always the same one in the same
 * place: twin guns just before a boss, armour just before a storm, and the
 * three in turn elsewhere. It has its own dice, so it moves nothing else.
 */
export const GIFTS = ['twin', 'shield', 'fuel'];
function spawnCrate(game, k, climax, z0, z1) {
  if (k < 1 || game.cratesTaken?.has(k)) return;
  const from = k * BRIDGE_SPACING;
  const z = (climax ? [130, 210, 260] : [600, 520, 690, 760]).map((d) => from + d).find((q) => !nearDepot(q));
  if (z === undefined || z < z0 || z >= z1) return;
  const x = pickChannelX(z, mulberry32((k * 7919 + WORLD_SEED) >>> 0), 9);
  if (x === null) return;
  const e = makeEntity('crate', x, SPEC.crate.y, z);
  e.sector = k;
  e.gift = climax ? (climax.type === 'storm' ? 1 : 0) : (k - Math.floor((k + 1) / 3)) % GIFTS.length; // climaxes do not use up a turn
  game.add(e);
}

const FORMATION_CLEAR = 330;
const DRONE_GAP_X = 6.5;
const DRONE_GAP_Z = 9;
export const DRONE_WEAVE = 5;
const DRONE_SPEED = 34;
const DRONE_MIN_HALF_W = 24;

/** Three in a V, sharing one phase so the flight moves as a body. */
export const DRONE_TURN = 1.9;
function spawnDrones(game, z, rnd, blocked) {
  // Hugging one bank, so the other side is open however they weave. Down the
  // middle of a narrow reach the flight filled it from shore to shore.
  // Neighbouring flights share the bank, or two of them would close it again.
  rnd();
  const side = hash1(Math.floor(z / 500), WORLD_SEED ^ 0xd20) < 0.5 ? -1 : 1;
  const phase = rnd() * Math.PI * 2;
  const hw = riverHalfWidth(z);
  if (blocked(z) || islandAt(z).amt > 0 || islandAt(z - 60).amt > 0 || hw < DRONE_MIN_HALF_W) return;
  const x = riverCenterX(z) + side * (hw - DRONE_GAP_X - DRONE_WEAVE - 3);
  for (const slot of [0, -1, 1]) {
    const e = makeEntity('drone', x + slot * DRONE_GAP_X, SPEC.drone.y, z + Math.abs(slot) * DRONE_GAP_Z);
    e.baseX = x;
    e.slot = slot;
    e.phase = phase;
    game.add(e);
  }
}

const MINE_PITCH = 10.5;
/** Clear water in a barrier, bank to nearest mine: two and a half planes. */
export const MINE_GAP = 30;

/** A row across open river with one gap. Fly the gap, or shoot a wider one. */
function spawnMineBarrier(game, z, rnd, blocked) {
  const roll = rnd();
  if (blocked(z) || islandAt(z).amt > 0) return;
  if (Math.abs(z - Math.round(z / BRIDGE_SPACING) * BRIDGE_SPACING) < 90) return;
  const cx = riverCenterX(z);
  const span = riverHalfWidth(z) - 5;
  const gapAt = cx + (roll * 2 - 1) * Math.max(0, span - MINE_GAP / 2);
  for (let x = cx - span; x <= cx + span; x += MINE_PITCH) {
    if (Math.abs(x - gapAt) < MINE_GAP / 2) continue;
    spawnMine(game, x, SPEC.mine.y, z + Math.sin(x) * 3);
  }
}

function spawnMine(game, x, y, z) {
  const e = makeEntity('mine', x, y, z);
  e.baseX = x;
  e.phase = x * 0.7 + z;
  game.add(e);
}

/**
 * Where depot k sits along the river. A pure function of k — not of any
 * chunk's dice — so the clearance around a depot can be honoured by the
 * chunks either side of it, which never see it spawn.
 */
function depotZ(k) {
  let fz = k * FUEL_SPACING + (hash1(k, WORLD_SEED ^ 0xf0e1) - 0.5) * 120;
  const kb = Math.round(fz / BRIDGE_SPACING);
  if (kb > 0 && Math.abs(fz - kb * BRIDGE_SPACING) < FUEL_BRIDGE_CLEAR) {
    fz = kb * BRIDGE_SPACING - FUEL_BRIDGE_CLEAR;
  }
  return fz;
}

function nearDepot(z) {
  const k = Math.round(z / FUEL_SPACING);
  for (let j = Math.max(1, k - 1); j <= k + 1; j++) {
    if (Math.abs(z - depotZ(j)) < FUEL_CLEAR) return true;
  }
  return false;
}

/**
 * A depot is 44 units of river long, so one x has to be over water — with room
 * for a wing either side — along its whole length, bends and island noses
 * included. A few tries with the chunk's own dice, then give up on this one.
 */
function placeDepot(fz, rnd) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const x = pickChannelX(fz, rnd, 10);
    if (x === null) continue;
    let clear = true;
    for (let k = -1; k <= 1 && clear; k++) {
      const z = fz + k * FUEL_HALF_LEN;
      if (shoreSDF(x - FUEL_HALF_W - 5, z) > -1 || shoreSDF(x + FUEL_HALF_W + 5, z) > -1) clear = false;
    }
    if (clear) return x;
  }
  return null;
}

/**
 * Shore battery, dug in at the waterline on a concrete footing.
 *
 * It began life on the crest of the bank — the slope is a cliff, and a hull
 * parked on it is half buried — but up there it was fifteen units above every
 * gun in the game. Down here the angled shot reaches it, and the footing in
 * the model is what makes a level gun on a steep bank look built rather than
 * misplaced.
 */
function spawnTank(game, z, sector, D, rnd) {
  const bracket = sector >= TANK_BRACKET_FROM_SECTOR;
  const side = bracket
    ? (rnd() < 0.5 ? -1 : 1)
    : (hash1(Math.floor(z / TANK_BAND), WORLD_SEED ^ 0x7a9) < 0.5 ? -1 : 1);

  for (let d = -TANK_ISLAND_CLEAR; d <= TANK_ISLAND_CLEAR; d += 20) {
    if (islandAt(z + d).amt > 0) return false;
  }
  const x = riverCenterX(z) + side * (riverHalfWidth(z) + TANK_SETBACK);
  // By construction this is the outer shore, but the SDF is the one truth
  // about land here, so it gets the final say.
  const sd = shoreSDF(x, z);
  if (sd < 2 || sd > 6) return false;

  const e = makeEntity('tank', x, SPEC.tank.y, z);
  e.side = side;
  e.hullYaw = -side * Math.PI / 2; // hull faces straight across the water
  e.aim = e.hullYaw;

  e.fireInterval = D.tankFire;
  e.range = D.tankRange;
  e.cone = D.tankCone;
  e.shellSpeed = D.shellSpeed;
  e.lead = D.lead;
  // Never fires the instant the player enters the cone: the turret has to
  // come round first, and the cooldown starts part-spent so no two tanks in
  // a chunk share a rhythm.
  e.cool = D.tankFire * lerp(0.15, 0.5, rnd());
  game.add(e);
  return true;
}

function spawnBalloon(game, z0, z1, D, rnd, blocked) {
  // Find the tightest lane in the chunk: an island channel or a narrow gorge.
  let bestZ = z0 + CHUNK_LEN * 0.5;
  let bestW = Infinity;
  const inSplit = islandAt(z0 + CHUNK_LEN * 0.5).amt > 0;
  for (let i = inSplit ? 1 : 0; i < (inSplit ? 3 : 4); i++) {
    const z = z0 + ((i + 0.5) / 4) * CHUNK_LEN;
    const hw = riverHalfWidth(z);
    const isl = islandAt(z);
    let w = 2 * hw;
    if (isl.amt > 0) {
      const ihw = isl.hw * isl.amt;
      w = Math.min(isl.off - ihw + hw, hw - isl.off - ihw);
    }
    if (w < bestW) { bestW = w; bestZ = z; }
  }
  const tight = bestW < 56;
  if (rnd() >= D.balloon * (tight ? 1 : 0.4)) return;

  const kb = Math.round(bestZ / BRIDGE_SPACING);
  if (kb > 0 && Math.abs(bestZ - kb * BRIDGE_SPACING) < BALLOON_BRIDGE_CLEAR) return;
  const kf = Math.round(bestZ / FUEL_SPACING);
  if (kf > 0 && Math.abs(bestZ - kf * FUEL_SPACING) < BALLOON_FUEL_CLEAR) return;

  const x = pickChannelX(bestZ, rnd, 6);
  if (x === null || blocked(bestZ)) return;
  const e = makeEntity('balloon', x, SPEC.balloon.y, bestZ);
  e.baseX = x;
  e.phase = rnd() * Math.PI * 2;
  game.add(e);
}

// ------------------------------------------------------------------ gunnery

/**
 * Where to aim so a shot of `speed` from (mx, my, mz) meets a player who
 * keeps flying as they are now. Two fixed-point passes on the time of flight
 * land within a unit of the true intercept at these speeds. `lead` scales the
 * player's velocity: below 1 the gunner aims short, on purpose.
 */
function leadTarget(mx, my, mz, player, speed, lead) {
  const px = player.pos.x, py = player.pos.y, pz = player.pos.z;
  const vx = player.vx * lead;
  const vz = player.speed * lead;
  let t = Math.hypot(px - mx, py - my, pz - mz) / speed;
  let tx = px + vx * t;
  let tz = pz + vz * t;
  t = Math.hypot(tx - mx, py - my, tz - mz) / speed;
  _tx = px + vx * t;
  _ty = py;
  _tz = pz + vz * t;
}

/** Shoot from (mx, my, mz) at the current lead solution. */
function fireAtLead(game, mx, my, mz, speed, by) {
  const dx = _tx - mx, dy = _ty - my, dz = _tz - mz;
  const k = speed / Math.max(1e-3, Math.hypot(dx, dy, dz));
  _muzzle.set(mx, my, mz);
  game.fx.muzzle(_muzzle);
  game.hostileFire(mx, my, mz, dx * k, dy * k, dz * k, by);
}

function stepTank(e, dt, player, game) {
  e.flashT = Math.max(0, e.flashT - dt);
  e.cool = Math.max(0, e.cool - dt);

  const mx = e.pos.x + Math.sin(e.aim) * TANK_MUZZLE_LEN;
  const my = e.pos.y + TANK_MUZZLE_Y;
  const mz = e.pos.z + Math.cos(e.aim) * TANK_MUZZLE_LEN;
  leadTarget(mx, my, mz, player, e.shellSpeed, e.lead);

  // Slew the turret toward the lead point at a limited rate; the wrap keeps
  // it turning the short way round.
  const want = Math.atan2(_tx - e.pos.x, _tz - e.pos.z);
  let d = want - e.aim;
  d = Math.atan2(Math.sin(d), Math.cos(d));
  const maxStep = TURRET_RATE * dt;
  e.aim += clamp(d, -maxStep, maxStep);

  if (!game || !game.hostileFire) return;
  if (e.cool > 0) return;

  const dx = player.pos.x - e.pos.x;
  const dz = player.pos.z - e.pos.z;
  const dist = Math.hypot(dx, dz);
  if (dist > e.range || dist < TANK_MIN_RANGE) return;
  // Fire comes from the front or not at all. The cone below is symmetric
  // about "straight across", so a battery used to keep firing after the plane
  // had gone by — a shell in the back, from a gun the player had already
  // beaten. The plane must still be short of the battery, and so must the
  // point the shell is aimed at, so every shell travels down-river.
  if (dz > -TANK_MIN_AHEAD || _tz > e.pos.z - 5) return;

  // Forward cone, centred straight across the river: the gun engages only
  // once the plane is roughly abreast, which is when a slow shell can be seen
  // coming and still be avoided.
  const cosA = (dx * -e.side) / dist;
  if (cosA < Math.cos(e.cone)) return;
  if (Math.abs(d) > TURRET_ALIGNED) return;
  // Batteries take turns too: a pair facing each other across the river, both
  // firing at once, is a crossfire with no way out of it.
  if (game.time < game.tankTurn) return;
  game.tankTurn = game.time + TANK_TURN;

  fireAtLead(game, mx, my, mz, e.shellSpeed, 'tank');
  e.cool = e.fireInterval;
  e.flashT = 0.18;
}

function stepHeli(e, dt, player, game) {
  // The tell: the sway stops for a beat before the burst. Freezing the phase
  // freezes the whole weave, so the silhouette that was rocking goes still.
  const telling = e.tellT > 0 || e.burstN > 0;
  if (!telling) {
    e.phase += dt * 1.3;
    e.pos.x += Math.cos(e.phase) * e.vx * dt;
    e.pos.y = SPEC.heli.y + Math.sin(e.phase * 0.7) * 0.9;
    armBounds(e.prevPos.x, e.pos.z);
    e.pos.x = clamp(e.pos.x, _lo + AIR_MARGIN, Math.max(_lo + AIR_MARGIN, _hi - AIR_MARGIN));
  }
  e.pos.z -= 9 * dt;
  e.dip = damp(e.dip, telling ? 1 : 0, 10, dt);

  if (e.mesh) {
    if (!e.part) e.part = e.mesh.getObjectByName('rotor');
    if (e.part) e.part.rotation.y += dt * 31;
  }

  if (e.burstInterval <= 0 || !game || !game.hostileFire) return;

  const dz = e.pos.z - player.pos.z;
  if (e.burstN > 0) {
    // The tell plus the burst gaps last most of a second, and the plane closes
    // sixty-odd units in that time. Without a floor, a burst that began at a
    // fair range ends point-blank — 0.08 s to impact, undodgeable by anyone.
    // Past the floor the burst is simply abandoned; the heli reloads.
    if (dz < HELI_MIN_SHOT_DZ) {
      e.burstN = 0;
      e.fireT = e.burstInterval * 0.6;
      return;
    }
    e.burstT -= dt;
    if (e.burstT <= 0) {
      const mx = e.pos.x, my = e.pos.y + HELI_GUN_Y, mz = e.pos.z + HELI_GUN_Z;
      // Straight: down the heli's own line, sinking to the plane's altitude
      // by the time it gets there — it only ever hits a plane flying right at
      // the helicopter, which is a rule a player can learn. Aimed: at where
      // the plane is, not where it will be, so moving is always the answer.
      _tx = e.aimed ? player.pos.x : mx;
      _ty = player.pos.y;
      _tz = player.pos.z;
      fireAtLead(game, mx, my, mz, e.shellSpeed, 'heli');
      e.burstT = HELI_BURST_GAP;
      e.burstN--;
      if (e.burstN === 0) e.fireT = e.burstInterval;
    }
  } else if (e.tellT > 0) {
    e.tellT -= dt;
    if (e.tellT <= 0) {
      e.burstN = HELI_BURST_N;
      e.burstT = 0;
    }
  } else if (dz < HELI_FIRE_FAR + HELI_WARMUP) {
    // The clock runs from the moment the helicopter is in sight; the tell may
    // only begin inside the firing window. Run only inside the window, as it
    // first was, the clock never ran out: the plane crosses the window in a
    // second and a half, so early-sector helicopters never fired at all.
    e.fireT -= dt;
    if (e.fireT <= 0 && dz > HELI_FIRE_NEAR + HELI_CLOSE_DURING_TELL && dz < HELI_FIRE_FAR && !(game.time < game.heliTurn)) {
      e.tellT = HELI_TELL;
      // They take turns. Two shots at once, one from each side, at the mouth
      // of a double channel left nowhere to go: the test pilot died there
      // twenty-two times running.
      game.heliTurn = game.time + HELI_TURN;
    }
  }
}

/**
 * A closed gate is closed to them too. Jets used to fly down through it from
 * the next stretch and arrive from behind whatever boss was in front of it.
 */
function behindGate(e, player, game) {
  const k = Math.floor(e.pos.z / BRIDGE_SPACING);
  return k > Math.floor(player.pos.z / BRIDGE_SPACING) && !!game?.bridgesDown && !game.bridgesDown.has(k);
}

export function stepEntity(e, dt, player, game) {
  e.prevPos.copy(e.pos);

  switch (e.kind) {
    case 'ship': {
      // Patrol the channel it was launched in. It used to turn at the outer
      // banks only, and so sailed straight through any island in between.
      armBounds(e.pos.x, e.pos.z);
      const lo = _lo + SHIP_MARGIN;
      const hi = _hi - SHIP_MARGIN;
      if (hi <= lo) {
        // No room to patrol: hold station mid-channel.
        e.pos.x = (lo + hi) / 2;
        break;
      }
      e.pos.x += e.vx * dt;
      if (e.pos.x < lo) { e.pos.x = lo; e.vx = Math.abs(e.vx); }
      if (e.pos.x > hi) { e.pos.x = hi; e.vx = -Math.abs(e.vx); }
      break;
    }
    case 'fuel':
      e.shield = Math.max(0, e.shield - dt);
      break;
    case 'heli':
      stepHeli(e, dt, player, game);
      break;
    case 'jet': {
      if (behindGate(e, player, game)) break;
      e.pos.z += e.vz * dt;
      // Drifts toward the player's lane without ever fully locking on — but
      // stays in its own arm of a double channel rather than cutting across
      // the land between.
      e.pos.x += clamp(player.pos.x - e.pos.x, -12, 12) * dt * 0.8;
      armBounds(e.prevPos.x, e.pos.z);
      e.pos.x = clamp(e.pos.x, _lo + AIR_MARGIN, Math.max(_lo + AIR_MARGIN, _hi - AIR_MARGIN));
      break;
    }
    case 'tank':
      stepTank(e, dt, player, game);
      break;
    case 'drone': {
      if (behindGate(e, player, game)) break;
      e.phase += dt * DRONE_TURN;
      e.pos.z -= DRONE_SPEED * dt;
      e.pos.x = e.baseX + Math.sin(e.phase) * DRONE_WEAVE + e.slot * DRONE_GAP_X;
      armBounds(e.prevPos.x, e.pos.z);
      e.pos.x = clamp(e.pos.x, _lo + 4, Math.max(_lo + 4, _hi - 4));
      break;
    }
    case 'crate':
      e.phase += dt;
      e.pos.y = SPEC.crate.y + Math.sin(e.phase * 2) * 0.5;
      break;
    case 'mine':
      // Laid by the airship it falls to the water; then it only bobs.
      e.phase += dt * 1.6;
      e.pos.y = e.pos.y > SPEC.mine.y + 0.4 ? e.pos.y - 14 * dt : SPEC.mine.y + Math.sin(e.phase) * 0.25;
      break;
    case 'monitor':
      stepMonitor(e, dt, player, game);
      break;
    case 'airship':
      stepAirship(e, dt, player, game, spawnMine);
      break;
    case 'balloon': {
      // Slow sway on a tether. Small on purpose: the balloon marks a lane, and
      // a lane that wanders is a hazard the player cannot plan around.
      e.phase += dt * 0.9;
      e.pos.x = e.baseX + Math.sin(e.phase) * BALLOON_SWAY_X;
      e.pos.y = SPEC.balloon.y + Math.sin(e.phase * 0.61 + 1.7) * BALLOON_SWAY_Y;
      break;
    }
    default:
      break;
  }
}

/**
 * Machines are drawn larger the further off they are: true size inside
 * GROW_NEAR, so what the player dodges is exactly what kills, and up to
 * GROW_MAX beyond GROW_FAR, where the honest projection is a few pixels.
 */
const DRAW_AHEAD = 780;
const GROW_NEAR = 170;
const GROW_FAR = 620;
const GROW_MAX = 1.75;
const GROWS = { ship: 1, heli: 1, jet: 1, tank: 1, balloon: 1, drone: 1, mine: 1 };

/** Render transform for an entity, given the sim interpolation factor. */
export function syncEntityMesh(e, alpha, playerZ = e.pos.z) {
  if (!e.mesh) return;
  e.mesh.position.lerpVectors(e.prevPos, e.pos, alpha);
  // Past this the haze has it, and each one is still three or four draw calls.
  if (e.kind !== 'bridge') e.mesh.visible = e.pos.z - playerZ < DRAW_AHEAD;
  if (GROWS[e.kind]) {
    const t = clamp((e.pos.z - playerZ - GROW_NEAR) / (GROW_FAR - GROW_NEAR), 0, 1);
    e.mesh.scale.setScalar(1 + (GROW_MAX - 1) * t);
  }
  switch (e.kind) {
    case 'ship':
      e.mesh.rotation.y = e.vx > 0 ? -Math.PI / 2 : Math.PI / 2;
      break;
    case 'bridge':
      e.mesh.scale.x = e.halfWidth * 2;
      if (!e.part) e.part = e.mesh.getObjectByName('wheel');
      if (e.part) e.part.scale.x = 1 / (e.halfWidth * 2);
      break;
    case 'heli':
      // Nose dips as it settles to fire: the second half of the tell.
      e.mesh.rotation.x = -e.dip * 0.16;
      break;
    case 'tank': {
      // Yaw outermost so pitch and roll stay in the hull's own frame.
      e.mesh.rotation.set(e.pitch, e.hullYaw, e.roll, 'YXZ');
      if (!e.part) e.part = e.mesh.getObjectByName('turret');
      if (e.part) {
        e.part.rotation.y = e.aim - e.hullYaw;
        // Recoil: the turret rocks back on its ring for a few frames.
        e.part.position.z = -0.4 - (e.flashT / 0.18) * 0.35;
      }
      break;
    }
    case 'fuel':
      // Children are seg0..seg3, near end first; the spent ones are gone.
      for (let i = 0; i < FUEL_SEGS; i++) e.mesh.children[i].visible = i >= FUEL_SEGS - e.segs;
      break;
    case 'crate':
      e.mesh.rotation.y = e.phase * 1.2;
      for (let i = 0; i < GIFTS.length; i++) e.mesh.getObjectByName(`gift${i}`).visible = i === e.gift;
      break;
    case 'drone':
      e.mesh.rotation.z = -Math.cos(e.phase) * 0.3;
      break;
    case 'monitor':
    case 'airship': {
      // Children named by what they show: the lamp of the gun about to fire
      // swells, and damage takes pieces off.
      if (!e.part) {
        e.part = Object.fromEntries(e.mesh.children.map((c) => [c.name, c]));
        e.mesh.scale.setScalar(SPEC[e.kind].scale);
      }
      const { lamp0, lamp1, keep0, keep1, smoke } = e.part;
      const s = 0.6 + e.tellT * 1.1;
      if (lamp1) { lamp0.scale.setScalar(e.gun === 0 ? s : 0.6); lamp1.scale.setScalar(e.gun === 1 ? s : 0.6); } else lamp0.scale.setScalar(s);
      const hp01 = e.hp / e.hpMax;
      if (keep0) keep0.visible = hp01 > 0.66;
      if (keep1) keep1.visible = hp01 > 0.33;
      if (smoke) smoke.visible = hp01 <= 0.33;
      // A hit shoves it: the one cue that reads at any distance.
      e.mesh.rotation.z = Math.sin(e.flashT * 60) * e.flashT * 0.35;
      break;
    }
    case 'balloon':
      e.mesh.rotation.y = Math.sin(e.phase * 0.5) * 0.12;
      e.mesh.rotation.z = Math.sin(e.phase) * 0.06;
      break;
    default:
      break;
  }
}

export { makeEntity, makeEntityMesh };
