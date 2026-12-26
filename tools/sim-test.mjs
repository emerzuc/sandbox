import * as THREE from 'three';
import { Game, FUEL_MAX } from '../src/game/game.js';
import { spawnChunk, stepEntity, makeEntity, SPEC, RUNWAY, BRIDGE_SPACING, FUEL_HALF_LEN, FUEL_HALF_W } from '../src/game/entities.js';
import { pickChannelX, doubleChannel } from '../src/world/river.js';
import { mulberry32 } from '../src/core/rng.js';
import { STRIKE_WARN } from '../src/game/climax.js';
import { Profile, dailySeed, today } from '../src/core/profile.js';
import { MISSIONS } from '../src/game/missions.js';
import { setWorldSeed, HOME_SEED } from '../src/world/river.js';
import { explain } from '../src/view/causes.js';
import { Autopilot } from '../src/core/autopilot.js';
import { shoreSDF, riverCenterX, riverHalfWidth, islandAt } from '../src/world/river.js';
import { CHUNK_LEN } from '../src/world/terrain.js';

/**
 * Simulation gate. Pure Node, no browser, no pixels: the world and the rules
 * are plain functions and a fixed-step sim, so the things the second playtest
 * complained about — ships inside islands, a helicopter in your face at the
 * start, too much too soon, batteries with no answer, depots that die by
 * accident — can each be pinned down as an assertion and kept that way.
 */
const DT = 1 / 120;
const HOSTILE = new Set(['ship', 'heli', 'jet', 'tank', 'balloon']);
const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
};
const input = (o = {}) => ({
  lateral: 0, throttle: 0, firing: false, firingAlt: false, autoFire: false,
  consumeFire: () => false, consumeFireAlt: () => false, consumeRestart: () => false, ...o,
});

// ------------------------------------------------------------------- world
const world = { bridgesDown: new Set(), clearUntil: RUNWAY, ents: [], add(e) { this.ents.push(e); } };
const LAST_CHUNK = Math.ceil(8000 / CHUNK_LEN);
for (let ci = -1; ci <= LAST_CHUNK; ci++) spawnChunk(world, ci);
const hostiles = world.ents.filter((e) => HOSTILE.has(e.kind));
const sectorOf = (e) => Math.floor(e.pos.z / BRIDGE_SPACING) + 1;

check('runway: no hostile in the first 350 units',
  hostiles.every((e) => e.pos.z >= RUNWAY), `nearest at z=${Math.min(...hostiles.map((e) => e.pos.z)).toFixed(0)}`);

const s1 = hostiles.filter((e) => sectorOf(e) === 1);
check('sector 1 is ships and helicopters only', s1.every((e) => e.kind === 'ship' || e.kind === 'heli'),
  [...new Set(s1.map((e) => e.kind))].join(', '));
check('nothing shoots back before sector 3',
  hostiles.filter((e) => sectorOf(e) <= 2).every((e) => e.kind !== 'tank' && !(e.kind === 'heli' && e.burstInterval > 0)));

const perSector = [1, 2, 3, 4, 5, 6].map((s) => hostiles.filter((e) => sectorOf(e) === s).length);
check('the curve climbs, starts gently, and leaves boss stretches to the boss', perSector[0] <= 5 && perSector[4] > perSector[0] * 3 && perSector[4] <= 24 && perSector[2] === 0 && perSector[5] === 0,
  `hostiles per sector: ${perSector.join(' ')}`);

const tanks = hostiles.filter((e) => e.kind === 'tank');
check('batteries are dug in at the waterline', tanks.length >= 3 && tanks.every((e) => {
  const sd = shoreSDF(e.pos.x, e.pos.z); return sd >= 2 && sd <= 6;
}), `${tanks.length} batteries`);

check('no battery stands beside an island', tanks.every((e) =>
  [-60, -40, -20, 0, 20, 40, 60].every((d) => islandAt(e.pos.z + d).amt === 0)));
// A battery fires only at a plane that is still coming, and never point-blank.
{
  const t = tanks[0];
  const count = (dx, dz) => {
    let shots = 0;
    const range = { fx: { muzzle() {} }, hostileFire() { shots++; } };
    const plane = { pos: new THREE.Vector3(t.pos.x - t.side * dx, 6, t.pos.z + dz), vx: 0, speed: 0 };
    t.cool = 0;
    for (let i = 0; i < 10 * 120; i++) stepEntity(t, DT, plane, range);
    return shots;
  };
  const coming = count(55, -40); const close = count(24, -10); const abreast = count(55, 0); const gone = count(55, 40);
  check('a battery fires at a plane still coming — not point-blank, not abreast, not after it has passed',
    coming >= 2 && close === 0 && abreast === 0 && gone === 0,
    `in 10 s — coming: ${coming}, point-blank: ${close}, abreast: ${abreast}, already past: ${gone}`);
}

// A helicopter, met head-on: one shot per tell, straight early, aimed later.
{
  const meet = (h, offsetX) => {
    const e = makeEntity('heli', 0, 9, 600);
    Object.assign(e, { vx: 8, burstInterval: h.burstInterval, aimed: h.aimed, shellSpeed: h.shellSpeed, fireT: h.burstInterval * 0.8 });
    const log = [];
    const g = { fx: { muzzle() {} }, hostileFire(x, y, z, vx, vy, vz) { log.push({ t: log.t, vx, vz, dx: plane.pos.x - x, dz: z - plane.pos.z }); } };
    const plane = { pos: new THREE.Vector3(offsetX, 6, 0), vx: 0, speed: 80 };
    for (let i = 0; i < 8 * 120 && e.pos.z > plane.pos.z; i++) { log.t = i * DT; plane.pos.z += 80 * DT; stepEntity(e, DT, plane, g); }
    return log;
  };
  const sample = (sector, aimed) => world.ents.find((e) => e.kind === 'heli' && sectorOf(e) === sector && e.aimed === aimed && e.burstInterval > 0);
  const hEarly = sample(3, 0) || sample(4, 0);
  const hLate = sample(5, 1) || sample(7, 1) || sample(8, 1);
  const a = meet(hEarly, 18); const b = meet(hLate, 18);
  const gap = (l) => Math.min(Infinity, ...l.slice(1).map((q, i) => q.t - l[i].t));
  check('an early helicopter fires single shots, straight down its own line', a.length >= 1 && a.every((q) => q.vx === 0) && gap(a) >= 1.2,
    `${a.length} shot(s), sideways speed ${Math.max(...a.map((q) => Math.abs(q.vx)))}, from ${a.map((q) => q.dz.toFixed(0)).join('/')} units ahead`);
  check('a late helicopter fires single shots at where the plane is', b.length >= 1 && gap(b) >= 1.2 &&
    b.every((q) => Math.abs(q.vx / -q.vz - q.dx / q.dz) < 0.02), `${b.length} shot(s), from ${b.map((q) => q.dz.toFixed(0)).join('/')} units ahead`);
  check('no helicopter fires from closer than 130 units', [...a, ...b].every((q) => q.dz >= 130));
}

const depots = world.ents.filter((e) => e.kind === 'fuel');
check('every depot lies in open water end to end', depots.length >= 8 && depots.every((e) =>
  [-1, 0, 1].every((k) => shoreSDF(e.pos.x - FUEL_HALF_W - 5, e.pos.z + k * FUEL_HALF_LEN) < -1 &&
    shoreSDF(e.pos.x + FUEL_HALF_W + 5, e.pos.z + k * FUEL_HALF_LEN) < -1)), `${depots.length} depots`);
let closest = Infinity;
for (const d of depots) for (const h of hostiles) closest = Math.min(closest, Math.abs(h.pos.z - d.pos.z));
check('no hostile is placed within 70 units of a depot', closest >= 70, `closest ${closest.toFixed(0)}`);
check('no depot sits under a bridge', depots.every((d) => {
  const kb = Math.round(d.pos.z / BRIDGE_SPACING); return kb < 1 || Math.abs(d.pos.z - kb * BRIDGE_SPACING) >= 100;
}));

// Ships: sail each one for 40 s and require water under the whole hull, always.
const ships = hostiles.filter((e) => e.kind === 'ship');
// The world's own ships rarely land beside an island, and that is the case the
// bug lived in — so launch one into both channels of every island as well.
const dice = mulberry32(7);
const islandZs = [];
for (let z = 0; z < 12000; z += 20) if (islandAt(z).amt > 0.9) { islandZs.push(z); z += 300; }
for (const z of islandZs) {
  for (let k = 0; k < 6; k++) {
    const x = pickChannelX(z, dice, 8);
    if (x === null) continue;
    const e = makeEntity('ship', x, 0, z + k * 12);
    e.vx = (k % 2 ? -1 : 1) * (8 + k * 2);
    ships.push(e);
  }
}
let aground = 0;
const fakePlayer = { pos: new THREE.Vector3(0, 6, -1e6), vx: 0, speed: 80 };
for (const e of ships) {
  for (let i = 0; i < 40 * 120; i++) {
    stepEntity(e, DT, fakePlayer, null);
    if (shoreSDF(e.pos.x - 5.5, e.pos.z) > -0.5 || shoreSDF(e.pos.x + 5.5, e.pos.z) > -0.5) { aground++; break; }
  }
}
const inIslandBand = ships.filter((e) => islandAt(e.pos.z).amt > 0).length;
check('no ship ever leaves the water', aground === 0 && inIslandBand >= 12, `${ships.length} ships, ${inIslandBand} beside an island, ${aground} aground`);

// Where a plane is put down, the centreline is open water for a good while.
const gates = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((k) => (k === 0 ? 0 : k * BRIDGE_SPACING + 45));
const landings = gates.map((gz) => {
  for (let d = 0; d <= 200; d += 2) if (shoreSDF(riverCenterX(gz + d), gz + d) > -8) return d;
  return Infinity;
});
check('start and every checkpoint open on clear centreline water', landings.every((d) => d === Infinity),
  `first land on the centreline after: ${landings.map((d) => (d === Infinity ? '-' : d)).join(' ')}`);

// --- double channels: long, straight, parallel -----------------------
const stretches = [];
for (let k = 0; k < 12; k++) { const d = doubleChannel(k); if (d) stretches.push({ k, ...d }); }
check('even sectors have one long double channel, odd ones and climaxes are open river',
  stretches.map((d) => d.k + 1).join(' ') === '2 4 8 10' && stretches.every((d) => d.to - d.from >= 500),
  `sectors ${stretches.map((d) => d.k + 1).join(' ')}; ${stretches[0].to - stretches[0].from} units each`);

const arms = (z) => {
  const cx = riverCenterX(z), hw = riverHalfWidth(z), isl = islandAt(z);
  const icx = cx + isl.off, ihw = isl.hw * isl.amt;
  return { cx, left: icx - ihw - (cx - hw), right: cx + hw - (icx + ihw) };
};
let drift = 0; let narrowest = Infinity; let breathing = 0;
for (const d of stretches) {
  // The body of the stretch: past the prow, short of the tail.
  const ref = arms((d.from + d.to) / 2);
  for (let z = d.from + 40; z <= d.to - 100; z += 10) {
    const a = arms(z);
    drift = Math.max(drift, Math.abs(a.cx - ref.cx));
    narrowest = Math.min(narrowest, a.left, a.right);
    breathing = Math.max(breathing, Math.abs(a.left - ref.left), Math.abs(a.right - ref.right));
  }
}
check('through a double channel the river runs straight', drift < 6, `centreline moves at most ${drift.toFixed(1)} units over ~400`);
check('both arms are wide enough and hold their width', narrowest >= 28 - 1e-6 && breathing < 1,
  `narrowest arm ${narrowest.toFixed(1)}, width varies by ${breathing.toFixed(2)}`);

// "Narrow channel, and two of them in it": inside a double channel, no two
// hostiles share an arm at close quarters.
let tightest = Infinity;
const inArm = hostiles.filter((e) => e.kind !== 'tank' && islandAt(e.pos.z).amt > 0);
for (const a of inArm) for (const b of inArm) {
  if (a === b) continue;
  const sameArm = (a.pos.x < riverCenterX(a.pos.z) + islandAt(a.pos.z).off) === (b.pos.x < riverCenterX(b.pos.z) + islandAt(b.pos.z).off);
  if (sameArm) tightest = Math.min(tightest, Math.abs(a.pos.z - b.pos.z));
}
check('no two hostiles share an arm at close quarters', inArm.length >= 6 && tightest >= 45,
  `${inArm.length} hostiles in double channels, closest pair in one arm ${tightest.toFixed(0)} apart`);

// -------------------------------------------------------------------- game
const scene = new THREE.Scene();
const game = new Game(scene, null);
// An island-free reach long enough for any test here, found once.
let OPEN = 0;
for (let z = 400; z < 60000; z += 20) {
  let clear = true;
  for (let d = -40; d <= 1100 && clear; d += 20) if (islandAt(z + d).amt > 0) clear = false;
  if (clear) { OPEN = z; break; }
}
/** Empty world, plane parked mid-channel in open water, untouchable. */
const freeze = () => {
  game.clearEntities(); game.nextChunk = 1e9; game.score = 0;
  const p = game.player;
  p.pos.set(riverCenterX(OPEN), 6, OPEN); p.prevPos.copy(p.pos); p.vx = 0; p.invuln = 1e9;
};
/** Step the sim; `follow` keeps the plane on the centreline round the bends. */
const run = (seconds, inp, each, follow = true) => {
  for (let i = 0; i < seconds * 120; i++) {
    game.step(DT, inp);
    if (follow && !inp.lateral) game.player.pos.x = riverCenterX(game.player.pos.z);
    if (each && each() === false) break;
  }
};
const addDepot = (z) => {
  const tmp = { bridgesDown: new Set(), ents: [], add(e) { this.ents.push(e); } };
  spawnChunk(tmp, Math.floor(700 / CHUNK_LEN)); spawnChunk(tmp, Math.floor(700 / CHUNK_LEN) - 1); spawnChunk(tmp, Math.floor(700 / CHUNK_LEN) + 1);
  const d = tmp.ents.find((e) => e.kind === 'fuel');
  d.pos.set(riverCenterX(z), 0, z); d.prevPos.copy(d.pos); d.segs = 4; d.shield = 0;
  game.add(d); return d;
};

check('a new game opens on empty water', game.ents.filter((e) => HOSTILE.has(e.kind)).every((e) => e.pos.z >= RUNWAY));
run(3, input(), null, false);
check('a player who touches nothing survives the first three seconds', game.state === 'playing' && game.deaths.length === 0,
  JSON.stringify(game.deaths));
game.checkpointZ = 1045; game.player.invuln = 0; game.die('test');
run(3, input(), () => game.state !== 'playing', false);
check('a respawn opens on empty water too', game.state === 'playing' && Math.abs(game.player.pos.z - 1045) < 30 &&
  game.ents.filter((e) => HOSTILE.has(e.kind)).every((e) => e.pos.z >= 1045 + RUNWAY));
run(3, input(), null, false);
check('and a player who touches nothing survives three seconds of it', game.state === 'playing' && game.deaths.length === 1, JSON.stringify(game.deaths));

// --- depot: one pad per shot, nearest first, with a grace period --------
game.reset(); freeze();
let depot = addDepot(game.player.pos.z + 130);
const losses = [];
let last = 4;
run(6, input({ firing: true }), () => { if (depot.segs !== last) { losses.push(game.time); last = depot.segs; } });
const gaps = losses.slice(1).map((t, i) => t - losses[i]);
check('holding fire takes the depot one raft at a time', losses.length === 4 && gaps.every((g) => g >= 0.35 - 1e-6),
  `gaps ${gaps.map((g) => g.toFixed(2)).join(' ')} s`);
check('each pad scores 20; the depot is gone after the fourth', game.score === 80 && !game.ents.includes(depot));

game.reset(); freeze();
depot = addDepot(game.player.pos.z + 130);
run(6, input({ firing: true }), () => depot.segs === 4);
const after = depot.segs;
run(0.5, input());
check('letting go after the first pad keeps the other three', after === 3 && depot.segs === 3);

// --- refuelling: long enough to matter, and slower is better ---------------
const drink = (throttle) => {
  game.reset(); freeze(); game.fuel = 15;
  addDepot(game.player.pos.z + 200);
  let gained = 0; let prev = game.fuel;
  run(6, input({ throttle }), () => { const f = game.fuel; if (f > prev) gained += f - prev; prev = f; });
  return gained;
};
const cruise = drink(0); const slow = drink(-1); const fast = drink(1);
check('a full pass at cruise is worth about half a tank', cruise > 42 && cruise < 62, `${cruise.toFixed(0)}`);
check('throttling back drinks more, flat out less', slow > cruise + 12 && fast < cruise - 12,
  `slow ${slow.toFixed(0)}, cruise ${cruise.toFixed(0)}, fast ${fast.toFixed(0)}`);

game.reset(); freeze(); game.fuel = 45;
depot = addDepot(game.player.pos.z + 300); depot.segs = 2;
let g2 = 0; let pv = game.fuel;
run(6, input(), () => { if (game.fuel > pv) g2 += game.fuel - pv; pv = game.fuel; });
check('two pads left give about half the fuel', g2 > cruise * 0.38 && g2 < cruise * 0.68, `${g2.toFixed(0)} vs ${cruise.toFixed(0)}`);

// --- auto-fire spares the depot --------------------------------------------
game.reset(); freeze();
depot = addDepot(game.player.pos.z + 300);
run(6, input({ firing: true, autoFire: true }));
check('auto-fire holds while a depot is next down the barrel', depot.segs === 4 && game.player.pos.z > depot.pos.z);

// --- the angled shot --------------------------------------------------------
const angle = (throttle) => {
  game.reset(); freeze();
  run(2.5, input({ throttle }));
  let a = null;
  run(0.3, input({ throttle, lateral: 1, firingAlt: true }), () => {
    if (a) return false;
    // The newest shot: the first ones leave before the plane has any sideways speed.
    const b = game.bullets.at(-1);
    if (b && Math.abs(b.vx) > 100 && Math.abs(game.player.vx) > 47) { a = { deg: Math.atan2(Math.abs(b.vx), b.vz) * 180 / Math.PI, sameSide: Math.sign(b.vx) === Math.sign(game.player.vx) }; return false; }
  });
  return a;
};
const aFast = angle(1); const aCruise = angle(0); const aSlow = angle(-1);
check('X fires on the diagonal, toward the side the plane is moving', !!aCruise && aCruise.sameSide && aCruise.deg > 24 && aCruise.deg < 40,
  aCruise ? `${aCruise.deg.toFixed(0)}° at cruise` : 'no angled bullet');
check('the slower the plane, the wider the angle', !!(aSlow && aCruise && aFast) && aSlow.deg > aCruise.deg + 2 && aCruise.deg > aFast.deg + 2,
  aSlow && aCruise && aFast ? `fast ${aFast.deg.toFixed(0)}°, cruise ${aCruise.deg.toFixed(0)}°, slow ${aSlow.deg.toFixed(0)}°` : 'missing');

// --- shots stop at the bank -------------------------------------------------
game.reset(); game.clearEntities(); game.nextChunk = 1e9; game.player.invuln = 1e9;
let through = 0;
let stopped = 0;
const impact = game.fx.impact.bind(game.fx);
game.fx.impact = (p) => { stopped++; impact(p); };
// Straight down the start of the river, no steering: every shot must end on a bank.
run(8, input({ firing: true }), () => { for (const b of game.bullets) if (shoreSDF(b.pos.x, b.pos.z) > 8) through++; });
game.fx.impact = impact;
check('shots stop at the bank instead of flying through it', through === 0 && stopped > 5, `${stopped} stopped`);

// --- the battery has an answer ---------------------------------------------
// The way a person does it: flying up the lane 22 units off the battery's
// bank, swing toward it and hold X for under half a second. Tried from a
// spread of distances, because "possible from exactly one spot" is not an
// answer to a threat.
const tryKill = (tank, lead) => {
  game.reset(); game.clearEntities(); game.clearUntil = -Infinity;
  spawnChunk(game, Math.floor(tank.pos.z / CHUNK_LEN));
  game.nextChunk = 1e9; game.score = 0; game.player.invuln = 1e9;
  for (let i = game.ents.length - 1; i >= 0; i--) if (game.ents[i].kind !== 'tank') { game.remove(game.ents[i]); game.ents.splice(i, 1); }
  const t = game.ents.find((e) => Math.abs(e.pos.z - tank.pos.z) < 1);
  if (!t) return false;
  const p = game.player;
  p.pos.set(t.pos.x - t.side * 22, 6, t.pos.z - lead); p.prevPos.copy(p.pos); p.vx = 0; game.altCooldown = 0;
  run(0.45, input({ lateral: -t.side, firingAlt: true }), () => game.ents.includes(t), false);
  run(1.2, input(), () => game.ents.includes(t), false);
  return !game.ents.includes(t) && game.score === SPEC.tank.score;
};
// Sampled every 2 units: the window is the stretch of approach, in world
// units, over which starting the swing ends in a kill. At cruise the plane
// covers 80 units a second.
const leads = [];
for (let l = 10; l <= 150; l += 2) leads.push(l);
const windows = tanks.slice(0, 6).map((t) => leads.filter((l) => tryKill(t, l)));
const widths = windows.map((w) => (w.length ? w.at(-1) - w[0] + 2 : 0));
check('a swing-and-fire destroys a shore battery from a usable window', Math.min(...widths) >= 30,
  `worth ${SPEC.tank.score}; window per battery: ${windows.map((w, i) => (w.length ? `${w[0]}-${w.at(-1)} (${widths[i]}u, ${(widths[i] / 80).toFixed(2)}s)` : 'none')).join(' | ')}`);

// --- hostile fire: one at a time, from the front, never predictive ---------
// A whole flight through seven sectors with every enemy shot logged at the
// moment it leaves the gun. "Tomei tiro vindo de trás" must be impossible by
// construction, not just rare.
{
  const g = new Game(new THREE.Scene(), null, { lives: 999 });
  const pilot = new Autopilot(g);
  const shotsLog = [];
  const fire = g.hostileFire.bind(g);
  g.hostileFire = (x, y, z, vx, vy, vz) => {
    const pl = g.player;
    // Whoever is nearest the muzzle fired it.
    let who = null; let best = Infinity;
    for (const e of g.ents) {
      if (e.kind !== 'heli' && e.kind !== 'tank' && !e.hpMax) continue;
      const d = Math.hypot(e.pos.x - x, e.pos.z - z);
      if (d < best) { best = d; who = e; }
    }
    shotsLog.push({ t: g.time, kind: who?.kind, who, ahead: z - pl.pos.z, vx, vz, sector: g.sector,
      toPlayerX: pl.pos.x - x, playerVx: pl.vx });
    fire(x, y, z, vx, vy, vz);
  };
  for (let i = 0; i < 120 * 140 && g.player.pos.z < 7900; i++) { pilot.update(); g.step(DT, pilot); }

  const heli = shotsLog.filter((q) => q.kind === 'heli');
  const tank = shotsLog.filter((q) => q.kind === 'tank');
  check('the flight met both kinds of gun', heli.length >= 2 && tank.length >= 1,
    `${heli.length} helicopter shots, ${tank.length} battery shells, reached sector ${g.sector}`);

  const fromBehind = shotsLog.filter((q) => q.ahead < 20 || q.vz >= 0);
  check('every shot is fired from ahead and flies toward the plane', fromBehind.length === 0,
    fromBehind.length ? `${fromBehind.length} offenders, e.g. ${fromBehind[0].kind} ${fromBehind[0].ahead.toFixed(0)} ahead, vz ${fromBehind[0].vz.toFixed(0)}`
      : `nearest muzzle ${Math.min(...shotsLog.map((q) => q.ahead)).toFixed(0)} units ahead`);

  // Same helicopter, consecutive shots: never a burst.
  let quickest = Infinity;
  for (const a of heli) for (const b of heli) if (a.who === b.who && b.t > a.t) quickest = Math.min(quickest, b.t - a.t);
  check('a helicopter fires one shot at a time', quickest >= 1.2,
    quickest === Infinity ? 'no helicopter fired twice' : `shortest gap between two shots from one helicopter: ${quickest.toFixed(2)} s`);

  const early = heli.filter((q) => q.sector <= 4);
  check('in sectors 3 and 4 helicopters fire straight ahead only', early.every((q) => Math.abs(q.vx) < 1e-6),
    `${early.length} shots, largest sideways speed ${Math.max(0, ...early.map((q) => Math.abs(q.vx))).toFixed(2)}`);

  // Aimed, later on — but at where the plane is, with no allowance for where
  // it is heading: the sideways aim must match the plane's present offset.
  const late = heli.filter((q) => q.sector >= 5);
  const aimErr = late.map((q) => Math.abs(q.vx / -q.vz - q.toPlayerX / q.ahead));
  check('from sector 5 they aim at where the plane is, not where it is going', late.length >= 2 && Math.max(...aimErr) < 0.03,
    `${late.length} shots, worst aim error ${Math.max(0, ...aimErr).toFixed(3)}`);
  check('nothing shoots back before sector 3, in flight either', shotsLog.every((q) => q.sector >= 3));
}

// --- climaxes, formations and the chain -------------------------------------
{
  // Fly a stretch with a pilot that aims at the boss, and one that ignores it.
  const fight = (sector, shoot) => {
    const g = new Game(new THREE.Scene(), null, { lives: 999 });
    const z = (sector - 1) * BRIDGE_SPACING + 45;
    for (let k = 1; k < sector; k++) g.bridgesDown.add(k);
    g.clearEntities(); g.checkpointZ = z; g.nextChunk = Math.floor(z / CHUNK_LEN) - 1;
    g.player.reset(riverCenterX(z), z); g.spawnAhead();
    const log = []; const fire = g.hostileFire.bind(g);
    g.hostileFire = (x, y, zz, vx, vy, vz) => { log.push({ t: g.time, ahead: zz - g.player.pos.z, vx, vz }); fire(x, y, zz, vx, vy, vz); };
    let mines = 0; const add = g.add.bind(g);
    g.add = (e) => { if (e.kind === 'mine') mines++; add(e); };
    let min = Infinity; let met = null; let near = Infinity;
    const pilot = new Autopilot(g);
    for (let i = 0; i < 120 * 40 && g.player.pos.z < sector * BRIDGE_SPACING + 30; i++) {
      pilot.update();
      const b = g.boss;
      const inp = input({ lateral: pilot.lateral, firing: true, throttle: shoot ? -1 : 0 });
      if (b) {
        met = b; min = Math.min(min, b.hp); near = Math.min(near, b.zEnd - b.pos.z);
        const err = b.pos.x - g.player.pos.x;
        if (shoot) inp.lateral = -Math.max(-1, Math.min(1, err / 6)); else inp.firing = g.player.pos.z > b.zEnd;
      }
      g.step(DT, inp);
    }
    return { g, log, mines, min, met, near, past: g.player.pos.z > sector * BRIDGE_SPACING };
  };
  for (const [sector, kind] of [[3, 'monitor'], [6, 'airship']]) {
    const w = fight(sector, true);
    check(`sector ${sector}: a player who aims at the ${kind} beats it in one pass`, w.met?.kind === kind && w.g.climaxDone.has(sector - 1),
      `${w.met?.hpMax} hits, finished with ${w.g.deaths.length} deaths`);
    const i = fight(sector, false);
    check(`sector ${sector}: one who ignores it can still get past`, i.past && i.near >= 0, `${i.g.deaths.length} deaths: ${i.g.deaths.map((d) => d.cause).join(' ') || '-'}`);
    const all = [...w.log, ...i.log];
    const gaps = i.log.slice(1).map((q, k) => q.t - i.log[k].t);
    check(`sector ${sector}: it fires one shot at a time, from well ahead`, all.length >= 3 && all.every((q) => q.ahead >= 115 && q.vz < 0) && Math.min(...gaps) >= 0.8,
      `${all.length} shots, nearest ${Math.min(...all.map((q) => q.ahead)).toFixed(0)}, shortest gap ${Math.min(...gaps).toFixed(2)} s`);
    if (kind === 'monitor') check('sector 3: and straight ahead only', all.every((q) => Math.abs(q.vx) < 1e-6));
    else check('sector 6: the airship lays mines', i.mines >= 3, `${i.mines}`);
  }

  const s = fight(9, false);
  check('sector 9: the storm is flyable, and surviving it pays', s.past && s.g.climaxDone.has(8) && s.g.deaths.filter((d) => d.cause === 'lightning').length <= 1,
    `${s.g.deaths.length} deaths: ${s.g.deaths.map((d) => `${d.cause}@${d.z}`).join(' ') || '-'}; at z=${s.g.player.pos.z.toFixed(0)}, ${s.g.state}, done ${[...s.g.climaxDone]}`);
  check('a bolt gives more than a second of warning', STRIKE_WARN > 1);

  // Formations, over sectors 7 to 14.
  const far = { bridgesDown: new Set(), clearUntil: 0, ents: [], add(e) { this.ents.push(e); } };
  for (let ci = Math.ceil(6000 / CHUNK_LEN); ci * CHUNK_LEN < 20000; ci++) spawnChunk(far, ci);
  const drones = far.ents.filter((e) => e.kind === 'drone'); const mines = far.ents.filter((e) => e.kind === 'mine');
  check('drones come in threes', drones.length >= 9 && drones.length % 3 === 0, `${drones.length / 3} flights`);
  const rows = Map.groupBy(mines, (m) => Math.round(m.pos.z / 12));
  let worst = Infinity;
  for (const row of new Set(mines.map((m) => Math.floor(m.pos.z / CHUNK_LEN)))) {
    const ms = mines.filter((m) => Math.floor(m.pos.z / CHUNK_LEN) === row).map((m) => m.pos.x).sort((a, b) => a - b);
    const z = mines.find((m) => Math.floor(m.pos.z / CHUNK_LEN) === row).pos.z;
    const edges = [riverCenterX(z) - riverHalfWidth(z), ...ms, riverCenterX(z) + riverHalfWidth(z)];
    worst = Math.min(worst, Math.max(...edges.slice(1).map((x, k) => x - edges[k])));
  }
  check('every mine barrier leaves a gap a plane fits through', rows.size >= 3 && worst >= 22, `${mines.length} mines, tightest opening ${worst.toFixed(0)}`);

  // The chain.
  game.reset(); freeze();
  const kill = () => { const e = makeEntity('ship', game.player.pos.x, 0, game.player.pos.z + 300); game.add(e); const before = game.score; game.destroy(e, game.ents.indexOf(e)); return game.score - before; };
  const pays = [kill(), kill(), kill(), kill()];
  check('the third in a row starts paying double', pays.join(' ') === '30 30 60 60', pays.join(' '));
  run(5.2, input());
  check('five quiet seconds end the chain', game.chain === 0 && kill() === 30);
  run(2.5, input({ throttle: 1 }));
  game.chain = 0;
  check('a kill at full speed pays half as much again', kill() === 45);
}

// --- the long flight --------------------------------------------------------
// Sixteen stretches, past where the difficulty table ends and well into the
// second lap. A spot that kills the pilot three times is a spot nobody passes.
{
  const g = new Game(new THREE.Scene(), null, { lives: 999 });
  const pilot = new Autopilot(g);
  let last = -9; let together = 0; let lastTank = -9; let pairs = 0;
  const fire = g.hostileFire.bind(g);
  g.hostileFire = (x, y, z, vx, vy, vz, by) => {
    if (by === 'tank') { if (g.time - lastTank < 0.9) pairs++; lastTank = g.time; }
    if (g.ents.some((e) => e.kind === 'heli' && Math.abs(e.pos.x - x) < 1 && Math.abs(e.pos.z - z) < 6)) {
      if (g.time - last < 0.9) together++;
      last = g.time;
    }
    fire(x, y, z, vx, vy, vz, by);
  };
  for (let i = 0; i < 120 * 300 && g.player.pos.z < 16100; i++) { pilot.update(); g.step(DT, pilot); }
  const spots = new Map();
  for (const d of g.deaths) { const k = `${d.cause}@${Math.round(d.z / 40) * 40}`; spots.set(k, (spots.get(k) || 0) + 1); }
  const worst = [...spots].sort((a, b) => b[1] - a[1])[0];
  check('sixteen stretches, and no spot kills three times', g.player.pos.z >= 16100 && (!worst || worst[1] < 3),
    `${g.deaths.length} deaths in ${g.time.toFixed(0)} s, score ${g.score}: ${[...spots].map(([k, n]) => k + (n > 1 ? ` x${n}` : '')).join(', ')}`);
  check('helicopters never fire together', together === 0);
  check('nor do two batteries', pairs === 0);
}

// --- package 3: aim, crates, lives, missions, the day's river ---------------
{
  // Flying straight up the middle, never touching the stick, X alone.
  const straight = tanks.slice(0, 5).map((tank) => {
    game.reset(); freeze();
    const t = makeEntity('tank', tank.pos.x, SPEC.tank.y, tank.pos.z); t.side = tank.side; game.add(t);
    const p = game.player;
    p.pos.set(tank.pos.x - tank.side * 30, 6, tank.pos.z - 170); p.prevPos.copy(p.pos);
    run(2.2, input({ firingAlt: true }), () => game.ents.includes(t), false);
    return !game.ents.includes(t);
  });
  check('X finds a battery by itself, without a swerve', straight.every(Boolean), `${straight.filter(Boolean).length} of ${straight.length}`);

  const gift = (i) => { const e = makeEntity('crate', game.player.pos.x, 6, game.player.pos.z + 40); e.gift = i; e.sector = 99; game.add(e); run(0.8, input()); };
  game.reset(); freeze(); gift(0);
  const n0 = game.bullets.length; run(0.05, input({ firing: true }));
  check('twin guns fire two at a time, for a while', game.bullets.length - n0 === 2 && game.twinT > 10);
  game.reset(); freeze(); gift(1); game.player.invuln = 0;
  game.die('shot', { by: 'heli' });
  const saved = game.state === 'playing' && !game.shield && game.player.invuln > 1;
  game.player.invuln = 0; game.shield = true; game.die('terrain');
  check('armour takes one hit, but not a cliff', saved && game.state === 'dying');
  game.reset(); freeze(); game.fuel = 30; gift(2);
  check('the reserve fills 40', game.fuel > 65 && game.fuel < 71, game.fuel.toFixed(0));
  const crates = world.ents.filter((e) => e.kind === 'crate');
  check('one crate per stretch, over water', crates.length === 8 && [0, 1, 2].every((g) => crates.some((e) => e.gift === g)) && crates.every((e) => shoreSDF(e.pos.x, e.pos.z) < -8),
    crates.map((e) => 'TBC'[e.gift]).join(' '));

  game.reset(); freeze(); game.score = 9990; const l0 = game.lives; game.award(30, '', {}); run(0.1, input());
  const l1 = game.lives; run(0.5, input());
  check('ten thousand points earn a plane, once', l1 === l0 + 1 && game.lives === l1);

  const box = new Map(); const storage = { getItem: (k) => box.get(k) ?? null, setItem: (k, v) => box.set(k, v) };
  const pr = new Profile(storage);
  game.reset(); game.stats.gates = 2; game.stats.jets = 9; pr.check(game);
  const again = new Profile(storage);
  check('a finished mission pays, is remembered, and brings the next', game.score === 500 && again.done.join() === 'gates2' && again.active.length === 3 && !again.active.some((m) => m.id === 'gates2'));
  for (const score of [500, 3000, 100, 9000, 700, 4000]) { game.score = score; again.finish(game, null); }
  check('the ranking keeps the best five, in order', again.runs.map((q) => q.score).join() === '9000,4000,3000,700,500');
  check('broken storage does not break the game', (() => {
    const bad = new Profile({ getItem() { throw new Error(); }, setItem() { throw new Error(); } }); bad.finish(game, null);
    return new Profile({ getItem: () => '{oops' }).active.length === 3 && new Profile(null).active.length === 3;
  })());
  check('every way to go down has words for it', ['terrain', 'bridge', 'fuel', 'lightning', 'ship', 'heli', 'jet', 'balloon', 'drone', 'mine', 'monitor'].every((cause) => explain({ cause })[1]) &&
    ['heli', 'tank', 'monitor', 'airship'].every((by) => explain({ cause: 'shot', by })[1]));
  check('missions have distinct ids', new Set(MISSIONS.map((m) => m.id)).size === MISSIONS.length);

  // The day's river: same date, same river; and a week of them can be flown.
  check('a date always gives the same river, and not the everyday one', dailySeed('2026-12-26') === dailySeed('2026-12-26') && dailySeed('2026-12-26') !== dailySeed('2026-12-27') && /^\d{4}-\d\d-\d\d$/.test(today()));
  const bad = [];
  for (let d = 0; d < 7; d++) {
    const day = `2027-0${1 + (d % 3)}-1${d}`;
    setWorldSeed(dailySeed(day));
    const g = new Game(new THREE.Scene(), null, { lives: 999 }); const pilot = new Autopilot(g);
    for (let i = 0; i < 120 * 130 && g.player.pos.z < 7050; i++) { pilot.update(); g.step(DT, pilot); }
    const spots = new Map();
    for (const q of g.deaths) { const k = `${q.cause}@${Math.round(q.z / 40) * 40}`; spots.set(k, (spots.get(k) || 0) + 1); }
    const worst = Math.max(0, ...spots.values());
    if (g.player.pos.z < 7050 || worst >= 3 || g.deaths.some((q) => q.cause === 'terrain')) bad.push(`${day}: z ${g.player.pos.z.toFixed(0)} ${[...spots].map(([k, n]) => `${k}x${n}`).join(' ')}`);
  }
  setWorldSeed(HOME_SEED);
  check('seven different days, all flyable for seven stretches', bad.length === 0, bad.join(' | '));
}

const failed = results.filter((r) => !r).length;
console.log(failed ? `\n${failed} of ${results.length} FAILED` : `\nall ${results.length} simulation checks passed`);
process.exit(failed ? 1 : 0);
