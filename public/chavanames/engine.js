// Chavanames : jeu d'indices coopératif à 2 ou 3. Logique pure, sans DOM ni réseau ; l'état est un
// objet JSON, applyAction() renvoie un nouvel état. Le serveur est l'arbitre.
//
// Chacun a sa clé secrète sur les mêmes 20 mots : verts à faire deviner, pièges, neutres. À tour de
// rôle, on donne un indice (un mot + un nombre) pour SA clé ; les autres devinent. Il faut trouver
// tous les verts de tout le monde avant de manquer d'indices, sans jamais toucher un piège.

import { createRng, hashSeed, shuffle } from '../skyjojo/engine/rng.js';
import { WORDS } from './words.js';

export const COLS = 4;
export const SIZE = 20;
export const TARGET = 12; // mots verts à trouver, toutes clés confondues
export const LEVELS = { cool: { label: 'Tranquille · 9 indices', turns: 9 }, normal: { label: 'Normal · 8 indices', turns: 8 }, expert: { label: 'Corsé · 6 indices', turns: 6 } };
export const GREEN = 'g';
export const NEUTRAL = 'n';
export const TRAP = 'x';

// Une lettre par joueur pour chaque mot. Le piège de l'un peut être le vert d'un autre : même avec un
// œil sur sa propre clé, on ne peut jamais être sûr.
const DEALS = {
  2: { gg: 2, gn: 4, gx: 1, ng: 4, xg: 1, xx: 1, nn: 7 },
  3: { ggn: 1, gng: 1, ngg: 1, gnn: 2, gxn: 1, ngn: 2, ngx: 1, nng: 2, xng: 1, xxx: 1, nnn: 7 },
};

const fail = (code, message) => ({ error: { code, message } });

export function createGame({ players, level = 'normal', seed = Date.now() }) {
  const deal = DEALS[players.length];
  if (!deal) throw new Error('Chavanames se joue à 2 ou 3');
  const rng = createRng(hashSeed(seed));
  const combos = shuffle(Object.entries(deal).flatMap(([c, n]) => Array(n).fill(c)), rng);
  return {
    v: 1,
    players: players.map((p) => ({ id: String(p.id), name: String(p.name ?? p.id) })),
    words: shuffle([...WORDS], rng).slice(0, SIZE),
    keys: players.map((_, p) => combos.map((c) => c[p])),
    found: Array(SIZE).fill(false),
    misses: Array.from({ length: SIZE }, () => []), // joueurs dont la clé dit « neutre », déjà tenté
    level: LEVELS[level] ? level : 'normal',
    turnsLeft: (LEVELS[level] ?? LEVELS.normal).turns,
    phase: 'clue', // clue | guess | over
    giver: rng.int(players.length),
    clue: null, // { word, count }
    hits: 0, // mots trouvés avec l'indice en cours
    votes: players.map(() => null), // index du mot proposé, ou 'stop'
    history: [], // { giver, word, count, guesses: [{ index, result }] }
    won: null,
    reason: null, // 'found' | 'trap' | 'turns'
  };
}

const foundCount = (s) => s.found.filter(Boolean).length;
/** Reste-t-il des mots à faire deviner sur la clé de p ? */
const hasGreens = (s, p) => s.keys[p].some((k, i) => k === GREEN && !s.found[i]);
const guessersOf = (s) => s.players.map((_, i) => i).filter((i) => i !== s.giver);

export const normalize = (w) =>
  String(w)
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const singular = (w) => w.replace(/[sx]$/, '');

/** Message d'erreur si l'indice n'est pas permis, sinon null. `board` : mots encore en jeu. */
export function clueError(word, board) {
  const clean = String(word ?? '').trim();
  if (!clean) return 'Écris un indice.';
  if (/\s/.test(clean)) return 'Un seul mot !';
  if (clean.length > 20 || !/^\p{L}+(?:[-'’]\p{L}+)*$/u.test(clean)) return 'Un seul mot, avec des lettres uniquement.';
  const n = normalize(clean);
  for (const w of board) {
    const m = normalize(w);
    const family = (m.length >= 4 && n.includes(m)) || (n.length >= 4 && m.includes(n));
    if (singular(n) === singular(m) || family) return `Trop proche de « ${w} », qui est sur la grille.`;
  }
  return null;
}

function endTurn(s, events) {
  s.turnsLeft -= 1;
  s.clue = null;
  s.hits = 0;
  s.votes = s.players.map(() => null);
  if (s.turnsLeft <= 0) return finish(s, false, 'turns', events);
  // le suivant qui a encore des mots à faire deviner
  do s.giver = (s.giver + 1) % s.players.length;
  while (!hasGreens(s, s.giver));
  s.phase = 'clue';
  events.push({ type: 'turn', giver: s.giver });
}

function finish(s, won, reason, events) {
  Object.assign(s, { phase: 'over', won, reason, clue: null, votes: s.players.map(() => null) });
  events.push({ type: 'over', won, reason });
}

function resolve(s, index, events) {
  const result = s.keys[s.giver][index];
  s.history.at(-1).guesses.push({ index, result });
  s.votes = s.players.map(() => null);
  events.push({ type: 'guess', index, word: s.words[index], result });
  if (result === TRAP) return finish(s, false, 'trap', events);
  if (result === NEUTRAL) {
    s.misses[index].push(s.giver);
    return endTurn(s, events);
  }
  s.found[index] = true;
  s.hits += 1;
  if (foundCount(s) === TARGET) return finish(s, true, 'found', events);
  if (!hasGreens(s, s.giver)) endTurn(s, events); // plus rien à deviner sur cette clé
}

export function applyAction(state, action, playerId) {
  const p = state.players.findIndex((x) => x.id === playerId);
  if (p < 0) return fail('unknown_player', 'Joueur inconnu.');
  const s = structuredClone(state);
  const events = [];
  switch (action?.type) {
    case 'clue': {
      if (s.phase !== 'clue') return fail('wrong_phase', 'Un indice est déjà en cours.');
      if (s.giver !== p) return fail('not_your_turn', 'Ce n’est pas à toi de donner l’indice.');
      const count = action.count;
      if (!Number.isInteger(count) || count < 1 || count > 9) return fail('bad_count', 'Choisis un nombre entre 1 et 9.');
      const err = clueError(action.word, s.words.filter((_, i) => !s.found[i]));
      if (err) return fail('bad_clue', err);
      s.clue = { word: String(action.word).trim(), count };
      s.phase = 'guess';
      s.history.push({ giver: p, ...s.clue, guesses: [] });
      events.push({ type: 'clue', giver: p, ...s.clue });
      break;
    }
    case 'vote': {
      if (s.phase !== 'guess') return fail('wrong_phase', 'Attends l’indice.');
      if (s.giver === p) return fail('not_your_turn', 'C’est ton indice : aux autres de deviner.');
      const { index } = action;
      if (index === 'stop') {
        if (!s.hits) return fail('must_guess', 'Tentez au moins un mot avant de vous arrêter.');
      } else if (index !== null) {
        if (!Number.isInteger(index) || index < 0 || index >= SIZE) return fail('bad_index', 'Mot invalide.');
        if (s.found[index]) return fail('already_found', 'Ce mot est déjà trouvé.');
        if (s.misses[index].includes(s.giver)) return fail('already_missed', 'Déjà tenté : il est neutre sur cette clé.');
      }
      s.votes[p] = index;
      const votes = guessersOf(s).map((g) => s.votes[g]);
      if (votes.every((x) => x !== null && x === votes[0])) {
        if (index === 'stop') endTurn(s, events);
        else resolve(s, index, events);
      }
      break;
    }
    default:
      return fail('unknown_action', 'Action inconnue.');
  }
  return { state: s, events };
}

/** Joueurs attendus : le donneur d'indice, ou les devineurs qui ne se sont pas encore prononcés. */
export function awaiting(s) {
  if (s.phase === 'over') return [];
  if (s.phase === 'clue') return [s.players[s.giver].id];
  const guessers = guessersOf(s);
  const silent = guessers.filter((g) => s.votes[g] === null);
  return (silent.length ? silent : guessers).map((g) => s.players[g].id); // pas d'accord : à eux de trancher
}

/** Ce qu'un joueur a le droit de voir : sa clé seulement, sauf une fois la partie finie. */
export function viewFor(s, playerId) {
  const me = s.players.findIndex((p) => p.id === playerId);
  const { keys, ...open } = structuredClone(s);
  return { ...open, me, key: keys[me] ?? null, keys: s.phase === 'over' ? keys : null, foundCount: foundCount(s), target: TARGET };
}
