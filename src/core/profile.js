import { MISSIONS, MISSION_PRIZE, rankFor } from '../game/missions.js';

/**
 * What is remembered between runs, on this device: missions finished, the five
 * best runs, and the best of today's challenge. Storage can be missing or
 * throw (private window, sandboxed frame); then it all simply lasts as long as
 * the page does.
 */
const KEY = 'rio-acima.perfil';
const RANKING_SIZE = 5;

/** Today by the player's own calendar, as YYYY-MM-DD. */
export function today(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** The river of a given day: the same number for everyone who plays that date. */
export function dailySeed(day) {
  let h = 0x811c9dc5;
  for (const c of day) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193);
  return (h >>> 0) % 1_000_000 + 2000; // never the everyday river's own seed
}

export class Profile {
  constructor(storage) {
    this.storage = storage;
    this.done = [];
    this.runs = [];
    this.daily = { day: '', best: 0 };
    try {
      const d = JSON.parse(storage?.getItem(KEY) || '{}');
      if (Array.isArray(d.done)) this.done = d.done.filter((id) => MISSIONS.some((m) => m.id === id));
      if (Array.isArray(d.runs)) this.runs = d.runs.filter((r) => r && r.score > 0).slice(0, RANKING_SIZE);
      if (d.daily && typeof d.daily.day === 'string') this.daily = { day: d.daily.day, best: +d.daily.best || 0 };
    } catch { /* unreadable: start fresh */ }
  }

  save() {
    try { this.storage?.setItem(KEY, JSON.stringify({ done: this.done, runs: this.runs, daily: this.daily })); } catch { /* no storage */ }
  }

  get rank() { return rankFor(this.done.length); }

  get active() { return MISSIONS.filter((m) => !this.done.includes(m.id)).slice(0, 3); }

  bestOfDay(day) { return this.daily.day === day ? this.daily.best : 0; }

  /** Hand out whatever this run has just finished. */
  check(game) {
    // Only the three on show at the time count, so the list cannot be cleared
    // out of order by a run that never saw it.
    for (const m of this.active) {
      if (m.of(game.stats) < m.goal) continue;
      const before = this.rank;
      this.done.push(m.id);
      game.award(MISSION_PRIZE, `Missão: ${m.text}`, { link: false });
      if (this.rank !== before) game.note(`Patente: ${this.rank}`, 0, 'combo');
      this.save();
    }
  }

  /** File a finished run. @returns {number} its place, 1-based, or 0 */
  finish(game, day) {
    const run = { score: game.score, sector: game.sector, day: today(), daily: !!day };
    if (day) this.daily = { day, best: Math.max(this.bestOfDay(day), game.score) };
    let place = 0;
    if (run.score > 0) {
      this.runs.push(run);
      this.runs.sort((a, b) => b.score - a.score);
      this.runs.length = Math.min(this.runs.length, RANKING_SIZE);
      place = this.runs.indexOf(run) + 1;
    }
    this.save();
    return place;
  }
}
