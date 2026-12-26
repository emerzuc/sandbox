/** What brought the plane down, and what to do about it next time. */
const HIT_BY = {
  heli: ['Tiro de helicóptero', 'Ele fica parado um instante antes de atirar: saia da frente.'],
  tank: ['Tiro de bateria', 'O tiro diagonal mira nela sozinho: acerte antes de passar.'],
  monitor: ['Tiro do couraçado', 'A luz da torre acende antes do tiro.'],
  airship: ['Tiro do dirigível', 'Ele atira a cada duas minas.'],
};
const CAUSE = {
  terrain: ['Bateu na margem', 'Só a ponta da asa pode raspar.'],
  bridge: ['Bateu na comporta', 'Ela só abre com tiro.'],
  fuel: ['Acabou o combustível', 'Voe por cima das balsas verdes; devagar, abastece mais.'],
  lightning: ['Atingido por um raio', 'O círculo na água mostra onde ele vai cair.'],
  ship: ['Bateu numa lancha', 'Ela vai de uma margem à outra: passe por trás.'],
  heli: ['Bateu num helicóptero', 'Derrube de longe ou dê a volta.'],
  jet: ['Bateu num caça', 'Ele vem na sua direção: atire ou mude de lado cedo.'],
  balloon: ['Bateu num balão', 'Ele não sai do lugar: escolha o outro lado.'],
  drone: ['Bateu num drone', 'Vêm em três e balançam juntos.'],
  mine: ['Bateu numa mina', 'Toda barreira tem uma passagem.'],
  monitor: ['Bateu no couraçado', 'No fim ele encalha numa margem: passe pela outra.'],
};
export function explain(death) {
  if (!death) return ['', ''];
  return (death.cause === 'shot' ? HIT_BY[death.by] : CAUSE[death.cause]) ?? ['Avião perdido', ''];
}
