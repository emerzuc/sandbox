/**
 * Who this game is. Every place the player reads a name reads it from here, so
 * choosing the final title is a one-line change (index.html carries a copy of
 * it for the browser tab; tools/interact.mjs checks that the two agree).
 *
 * The world: someone dammed the river. Machines built in the shape of river
 * animals guard the floodgates; you fly the Martim, a plane built in the shape
 * of a kingfisher, upstream, opening them one by one. It drinks nectar from
 * giant water lilies.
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
};
