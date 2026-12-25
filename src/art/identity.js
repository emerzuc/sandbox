/**
 * Who this game is. Every place the player reads a name reads it from here, so
 * choosing the final title is a one-line change (index.html carries a copy of
 * it for the browser tab; tools/interact.mjs checks that the two agree).
 *
 * The world: someone dammed the river and posted a blockade to keep it that way
 * — gunboats, helicopters, fighters, moored balloons, shore guns. You fly a
 * twin-engined flying boat upstream and open the floodgates one by one,
 * refuelling over rafts the river people leave moored for you.
 */
export const GAME = {
  title: 'Rio Acima',
  tagline: 'Represaram o rio. Suba a correnteza e abra as comportas.',
  stretch: 'Trecho',
};

/** Banner line per biome, by the `name` used in direction.js. */
export const BIOME_LABEL = {
  chapada: 'Chapada',
  mata: 'Mata Funda',
  cidade: 'Cidade Afogada',
  dunas: 'Dunas Brancas',
  serra: 'Serra da Lua',
};
