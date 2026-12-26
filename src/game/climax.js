import { clamp, damp } from '../core/math.js';
import { riverCenterX, riverHalfWidth, shoreSDF, GATE_SPACING } from '../world/river.js';

/**
 * Every third stretch ends in something that is not just another gate.
 *
 *   monitor   an armoured river ship that backs away upriver ahead of you,
 *             firing its two turrets in turn
 *   airship   a dirigible that lays mines across the channel
 *   storm     no enemy at all: lightning, announced by circles on the water
 *
 * They take turns, and each time round they are a little harder. Rules the
 * playtests set, which hold here too: one shot at a time, only ever from the
 * front, straight in the early stretches, never aimed at where the plane is
 * *going* to be.
 *
 * None of them can stop a run. A boss that is not beaten ends up against the
 * gate, and there is room to fly past it; what is lost is the prize. Damage is
 * kept between lives.
 */
const TYPES = ['monitor', 'airship', 'storm'];

/** The climax of 0-based sector k, or null. */
export function climaxOf(k) {
  if (k < 0 || (k + 1) % 3 !== 0) return null;
  const n = (k + 1) / 3 - 1;
  return { k, type: TYPES[n % TYPES.length], lap: Math.floor(n / TYPES.length) };
}

export const BOSS_AT = 420; // where in its stretch a boss waits
export const BOSS_NAME = { monitor: 'Couraçado', airship: 'Dirigível' };
const BOSS_WAKE = 330;
const BOSS_GAP = 190; // ~0.8 s of flight for its shots: enough to read one
const BOSS_HP = { monitor: 22, airship: 26 };
const BOSS_HP_LAP = 9;
const SHOT_SPEED = 150;
const TELL = 0.45;
const MIN_FIRE_DZ = 130;

export function armBoss(e, climax, game) {
  e.sector = climax.k;
  e.lap = climax.lap;
  e.hpMax = BOSS_HP[e.kind] + BOSS_HP_LAP * climax.lap;
  e.hp = Math.min(e.hpMax, game.bossHp?.get(climax.k) ?? e.hpMax);
  // It stops short of the gate, never under it.
  e.zEnd = (climax.k + 1) * GATE_SPACING - 80;
  e.gap = BOSS_WAKE;
  e.cool = 1.6;
  e.active = false;
}

/** Where across the river to be: a slow weave that keeps off the fuel rafts. */
function weave(e, dt, game, margin, rate) {
  const cx = riverCenterX(e.pos.z);
  const hw = riverHalfWidth(e.pos.z);
  let lo = cx - hw + margin;
  let hi = cx + hw - margin;
  if (e.kind === 'monitor') {
    for (const d of game.ents) {
      if (d.kind !== 'fuel' || Math.abs(d.pos.z + 20 - e.pos.z) > 75) continue;
      if (d.pos.x - lo > hi - d.pos.x) hi = d.pos.x - 14.5; else lo = d.pos.x + 14.5;
    }
  }
  if (hi < lo) lo = hi = (lo + hi) / 2;
  // Out of river, it runs aground on one bank: the way past has to be open,
  // not a matter of timing.
  if (e.pos.z >= e.zEnd - 60) {
    const side = cx + (Math.sin(e.phase) < 0 ? -1 : 1) * hw;
    e.pos.x = damp(e.pos.x, side, 2.2, dt);
    return;
  }
  e.phase += dt * rate;
  const want = (lo + hi) / 2 + Math.sin(e.phase) * (hi - lo) / 2;
  e.pos.x = damp(e.pos.x, want, 2.2, dt);
}

/** Shared by both: wake up, keep station ahead of the plane, stop at the gate. */
function keepStation(e, dt, player, game) {
  if (!e.active) {
    if (e.pos.z - player.pos.z > BOSS_WAKE) return false;
    e.active = true;
    game.boss = e;
    game.note?.(BOSS_NAME[e.kind], 0, 'alert');
  }
  e.gap = damp(e.gap, BOSS_GAP, 1.1, dt);
  e.pos.z = Math.max(e.pos.z, Math.min(player.pos.z + e.gap, e.zEnd));
  e.flashT = Math.max(0, e.flashT - dt);
  return true;
}

function shoot(game, x, y, z, player, aimed, by) {
  const dx = aimed ? player.pos.x - x : 0;
  const dy = player.pos.y - y;
  const dz = player.pos.z - z;
  const k = SHOT_SPEED / Math.hypot(dx, dy, dz);
  game.hostileFire(x, y, z, dx * k, dy * k, dz * k, by);
}

export function stepMonitor(e, dt, player, game) {
  if (!game || !keepStation(e, dt, player, game)) return;
  weave(e, dt, game, 11.5, 0.8 + 0.15 * e.lap);

  // Turrets in turn: the lamp on the one about to fire comes up first. At a
  // third of its hull left it hurries.
  const hurry = e.hp < e.hpMax / 3 ? 0.7 : 1;
  e.cool -= dt;
  e.tellT = e.cool < TELL ? 1 - Math.max(0, e.cool) / TELL : 0;
  if (e.cool > 0) return;
  e.cool = Math.max(0.8, 1.25 - 0.15 * e.lap) * hurry;
  if (e.pos.z - player.pos.z >= MIN_FIRE_DZ && e.pos.z < e.zEnd) {
    shoot(game, e.pos.x + (e.gun ? 5 : -5), 6.4, e.pos.z - 15, player, e.lap > 0, 'monitor');
  }
  e.gun = 1 - e.gun;
}

export function stepAirship(e, dt, player, game, spawnMine) {
  if (!game || !keepStation(e, dt, player, game)) return;
  weave(e, dt, game, 11, 1.05);
  // Out of river, it climbs away instead of filling the screen as you pass.
  if (e.pos.z >= e.zEnd - 60) e.pos.y = Math.min(90, e.pos.y + 26 * dt);
  else e.pos.y = 25 + Math.sin(e.phase * 1.7) * 0.8;

  const working = e.pos.z - player.pos.z >= MIN_FIRE_DZ && e.pos.z < e.zEnd;
  e.cool -= dt;
  e.tellT = e.gun === 2 && e.cool < TELL ? 1 - Math.max(0, e.cool) / TELL : 0;
  if (e.cool > 0) return;
  // Two mines, then one shot.
  if (working) {
    if (e.gun < 2) {
      if (shoreSDF(e.pos.x, e.pos.z - 4) < -7) spawnMine(game, e.pos.x, 12, e.pos.z - 4);
    } else shoot(game, e.pos.x, 11, e.pos.z - 12, player, true, 'airship');
  }
  e.gun = (e.gun + 1) % 3;
  e.cool = Math.max(0.6, 0.95 - 0.12 * e.lap);
}

// -------------------------------------------------------------------- storm

const STORM_FROM = 150;
const STORM_TO = 850;
/** Seconds between a circle appearing on the water and the bolt landing in it. */
export const STRIKE_WARN = 1.15;
export const STRIKE_R = 6;
const STRIKE_LEN = 14; // half-length along the river, so speed is no escape
const STRIKE_LIVE = 0.22;
const STORM_PRIZE = 1000;

/** @returns {boolean} true when a bolt has just killed the plane */
export function stepStorm(game, dt, rnd) {
  const p = game.player;
  const k = Math.floor(p.pos.z / GATE_SPACING);
  const c = climaxOf(k);
  const at = p.pos.z - k * GATE_SPACING;
  const inside = c?.type === 'storm' && at > STORM_FROM && at < STORM_TO;
  game.stormMix = damp(game.stormMix, inside ? 1 : 0, 1.4, dt);
  game.flash = damp(game.flash, 0, 7, dt);

  if (inside && game.stormOn !== k) {
    game.stormOn = k;
    game.strikeT = 1.2;
    game.note('Tempestade', 0, 'alert');
    game.note('Fuja dos círculos', 0, 'hint');
  }
  if (c?.type === 'storm' && at >= STORM_TO && game.stormOn === k && !game.climaxDone.has(k)) {
    game.climaxDone.add(k);
    game.stats.storms++;
    game.award(STORM_PRIZE, 'Tempestade vencida', { link: false });
  }

  if (inside) {
    game.strikeT -= dt;
    if (game.strikeT <= 0) {
      game.strikeT = Math.max(0.7, 1.2 - 0.18 * c.lap);
      const z = p.pos.z + p.speed * STRIKE_WARN;
      const room = riverHalfWidth(z) - 5;
      const cx = riverCenterX(z);
      // Most come down where the plane is heading if it does nothing; the rest
      // fall anywhere, so the safe side is never always the same one.
      const x = rnd() < 0.65 ? p.pos.x : cx + (rnd() * 2 - 1) * room;
      game.strikes.push({ x: clamp(x, cx - room, cx + room), z, t: STRIKE_WARN, live: 0 });
    }
  }

  let killed = false;
  for (let i = game.strikes.length - 1; i >= 0; i--) {
    const s = game.strikes[i];
    if (s.t > 0) {
      s.t -= dt;
      if (s.t <= 0) {
        s.live = STRIKE_LIVE;
        game.flash = 1;
        game.kick(0.3, 0);
        game.audio?.event('explosion', { pan: clamp((s.x - p.pos.x) / 40, -1, 1), gain: 1.3 });
      }
      continue;
    }
    if (p.invuln <= 0 && Math.abs(p.pos.x - s.x) < STRIKE_R && Math.abs(p.pos.z - s.z) < STRIKE_LEN) killed = true;
    s.live -= dt;
    if (s.live <= 0) game.strikes.splice(i, 1);
  }
  return killed;
}
