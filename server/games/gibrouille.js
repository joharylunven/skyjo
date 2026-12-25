// Gibrouille côté serveur : dessins à deviner, moteur dans public/gibrouille/engine.js.
//
// Les mots « classiques » sont dans gibrouille-mots.js. Une liste personnelle, privée, peut être posée
// dans data/gibrouille/mots.json (hors de Git et de l'image Docker), même format ; elle est relue à
// chaque nouvelle partie : pas besoin de redémarrer pour ajouter un mot.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createGame, applyAction, viewFor, awaiting, scoresOf, inkOf, canInk, tokens, ROUNDS, MODES } from '../../public/gibrouille/engine.js';
import { CLASSIC } from './gibrouille-mots.js';

/** { "Thème": { "1": ["Mot", "Mot|autre réponse"], "2": […], "3": […] } } -> liste de mots */
export function parseWords(themes) {
  const out = [];
  for (const [th, levels] of Object.entries(themes ?? {})) {
    for (const d of [1, 2, 3]) {
      for (const line of Array.isArray(levels?.[d]) ? levels[d] : []) {
        const [w, ...alt] = String(line).split('|').map((x) => x.trim()).filter(Boolean);
        if (w && w.length <= 48 && tokens(w).length) out.push({ w, alt, d, th: th || null });
      }
    }
  }
  return out;
}

let ownFile = null;
export function ownWords() {
  if (!ownFile) return [];
  try {
    return parseWords(JSON.parse(readFileSync(ownFile, 'utf8')));
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn('Gibrouille : liste de mots personnelle illisible :', e.message);
    return [];
  }
}

const plural = (n) => (n > 1 ? 's' : '');

export default {
  id: 'gibrouille',
  name: 'Gibrouille',
  description: 'Dessine au doigt en 60 secondes, les autres devinent.',
  emoji: '🎨',
  color: '#ff8fb8',
  path: '/gibrouille/',
  maxPlayers: 3,
  options: [
    { key: 'rounds', label: 'Dessins par personne', type: 'select', default: 3, choices: ROUNDS.map((value) => ({ value, label: `${value} dessin${plural(value)} chacun` })) },
    {
      key: 'mode',
      label: 'Mots',
      type: 'select',
      default: 'melange',
      choices: [
        { value: 'melange', label: 'Mélange' },
        { value: 'nous', label: 'Spécial nous' },
        { value: 'classique', label: 'Classiques' },
      ],
    },
  ],

  init({ dataDir } = {}) {
    ownFile = dataDir ? join(dataDir, 'gibrouille', 'mots.json') : null;
  },
  cleanOptions: (options = {}) => ({ rounds: ROUNDS.includes(Number(options?.rounds)) ? Number(options.rounds) : 3, mode: MODES.includes(options?.mode) ? options.mode : 'melange' }),
  create: ({ players, options, seed }) => createGame({ players, ...options, bank: { own: ownWords(), classic: parseWords(CLASSIC) }, seed }),
  act: (state, action, playerId) => applyAction(state, action, playerId),
  view: (state, playerId) => viewFor(state, playerId),
  ink: inkOf,
  canInk,

  status(state) {
    const scores = scoresOf(state);
    if (state.phase === 'over') return { over: true, awaiting: [], label: scores.join(' – '), result: { winners: state.winners, scores: Object.fromEntries(state.players.map((p, i) => [p.id, scores[i]])) } };
    const done = state.turns.filter((t) => t.stage === 'done').length;
    return { over: false, awaiting: awaiting(state), label: `Dessin ${Math.min(done + 1, state.turns.length)}/${state.turns.length} · ${scores.join(' – ')}` };
  },
};
