// Chavanames côté serveur : jeu d'indices coopératif, moteur dans public/chavanames/engine.js.

import { createGame, applyAction, viewFor, awaiting, LEVELS, TARGET } from '../../public/chavanames/engine.js';

export default {
  id: 'chavanames',
  name: 'Chavanames',
  description: 'Un mot, un nombre : faites deviner vos mots secrets. Tous ensemble.',
  emoji: '🕵️',
  color: '#b48cff',
  path: '/chavanames/',
  maxPlayers: 3,
  coop: true,
  options: [
    {
      key: 'level',
      label: 'Difficulté',
      type: 'select',
      default: 'normal',
      choices: Object.entries(LEVELS).map(([value, l]) => ({ value, label: l.label })),
    },
  ],

  cleanOptions: (options = {}) => ({ level: Object.hasOwn(LEVELS, String(options.level)) ? options.level : 'normal' }),
  create: ({ players, options, seed }) => createGame({ players, level: options.level, seed }),
  act: (state, action, playerId) => applyAction(state, action, playerId),
  view: (state, playerId) => viewFor(state, playerId),

  status(state) {
    const found = state.found.filter(Boolean).length;
    if (state.phase === 'over') {
      const summary = `${found}/${TARGET} mots`;
      return { over: true, awaiting: [], label: summary, result: { coop: true, winners: state.won ? state.players.map((p) => p.id) : [], scores: {}, summary } };
    }
    return { over: false, awaiting: awaiting(state), label: `${found}/${TARGET} mots · ${state.turnsLeft} indice${state.turnsLeft > 1 ? 's' : ''}` };
  },
};
