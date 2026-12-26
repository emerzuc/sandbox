/**
 * Small goals for a run, three at a time, in a fixed order. Each reads the
 * run's own tallies (Game.stats), so progress starts over with every run and
 * only *finishing* one is remembered (core/profile.js).
 */
export const MISSIONS = [
  { id: 'gates2', text: 'Abra 2 comportas', goal: 2, of: (s) => s.gates },
  { id: 'near5', text: 'Passe raspando 5 vezes', goal: 5, of: (s) => s.near },
  { id: 'combo3', text: 'Chegue ao combo x3', goal: 3, of: (s) => s.mult },
  { id: 'battery2', text: 'Destrua 2 baterias da margem', goal: 2, of: (s) => s.kills.tank || 0 },
  { id: 'monitor', text: 'Destrua o couraçado', goal: 1, of: (s) => s.kills.monitor || 0 },
  { id: 'crates3', text: 'Recolha 3 caixas', goal: 3, of: (s) => s.crates },
  { id: 'clean4', text: 'Abra 4 comportas sem perder avião', goal: 4, of: (s) => s.clean },
  { id: 'jets6', text: 'Derrube 6 caças', goal: 6, of: (s) => s.kills.jet || 0 },
  { id: 'airship', text: 'Abata o dirigível', goal: 1, of: (s) => s.kills.airship || 0 },
  { id: 'combo5', text: 'Chegue ao combo x5', goal: 5, of: (s) => s.mult },
  { id: 'storm', text: 'Atravesse a tempestade', goal: 1, of: (s) => s.storms },
  { id: 'reach12', text: 'Chegue ao trecho 12', goal: 12, of: (s) => s.sector },
];
export const MISSION_PRIZE = 500;

/** Title earned by the number of missions finished. */
export const RANKS = [[0, 'Aprendiz'], [3, 'Piloto'], [6, 'Comandante'], [9, 'Ás do rio'], [12, 'Lenda do rio']];
export const rankFor = (n) => RANKS.filter(([at]) => n >= at).at(-1)[1];

export const newStats = () => ({ gates: 0, clean: 0, near: 0, mult: 1, crates: 0, storms: 0, sector: 1, kills: {} });
