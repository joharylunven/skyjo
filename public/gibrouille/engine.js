// Gibrouille : l'un dessine, les autres devinent. Logique pure, sans DOM ni réseau ; l'état est un
// objet JSON, applyAction() renvoie un nouvel état. Le serveur est l'arbitre.
//
// Un « tour » = un dessin. Le suivant s'ouvre dès que le dessin d'avant est fini et que son auteur a
// lui-même fini de deviner : à 3, un joueur en retard ne bloque personne, il rattrape ses dessins.

import { createRng, hashSeed, shuffle } from '../skyjojo/engine/rng.js';

export const SIZE = 1000; // le papier est un carré de 1000 × 1000
export const DRAW_MS = 60_000;
export const GUESS_MS = 90_000; // au-delà, un mot trouvé rapporte le minimum
export const MAX_HINTS = 2;
export const MAX_TRIES = 80;
export const MAX_NUMBERS = 3 * 3200; // x, y, t : un dessin tient dans un message
export const MAX_STROKES = 400;
export const COLORS = ['#1d1d22', '#8a8f98', '#8b5a2b', '#e03131', '#f76707', '#ffd43b', '#94d82d', '#2b8a3e', '#66d9e8', '#1971c2', '#7048e8', '#f783ac', '#ffd8b5', '#ffffff'];
export const ERASER = COLORS.length - 1;
export const BRUSHES = [9, 22, 60];
export const LEVELS = { 1: { label: 'Facile', points: 10 }, 2: { label: 'Moyen', points: 15 }, 3: { label: 'Tordu', points: 20 } };
export const ROUNDS = [1, 2, 3, 5];
export const MODES = ['melange', 'nous', 'classique'];

const fail = (code, message) => ({ error: { code, message } });

// ---------------------------------------------------------------------------- mots

const STOP = new Set('a au aux avec d dans de des du en et j l la le les m n ne on ou par pas pour qu que qui s sa se ses son sur t un une y'.split(' '));

export const normalize = (w) =>
  String(w)
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');

const singular = (w) => (w.length > 3 ? w.replace(/[sx]$/, '') : w);

/** Morceaux d'un mot ou d'une expression : [{ start, end, n, small }] ; small : « de », « la »… */
export function tokens(text) {
  const list = [...String(text).matchAll(/[\p{L}\p{M}\d]+/gu)].map((m) => ({ start: m.index, end: m.index + m[0].length, n: singular(normalize(m[0])) }));
  const big = list.some((t) => !STOP.has(t.n));
  return list.map((t) => ({ ...t, small: big && STOP.has(t.n) }));
}

function distance(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 9;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = row;
  }
  return prev[b.length];
}
// une faute de frappe est pardonnée dans les mots assez longs
const same = (a, b) => a === b || (Math.min(a.length, b.length) >= 6 && distance(a, b) <= 1);
const close = (a, b) => Math.min(a.length, b.length) >= 4 && distance(a, b) <= (Math.min(a.length, b.length) >= 7 ? 2 : 1);
const joined = (list) => list.filter((t) => !t.small).map((t) => t.n).join('');

/** `open` : morceaux déjà trouvés. -> { result: 'found' | 'part' | 'near' | 'miss', open } */
export function judge(text, word, open = []) {
  const said = tokens(text);
  const target = tokens(word.w);
  const all = target.map((_, i) => i);
  const has = (t) => said.some((x) => same(x.n, t.n));
  const whole = (ref) => ref.length && (ref.every((t) => t.small || has(t)) || same(joined(said), joined(ref)));
  if (!said.length) return { result: 'miss', open };
  if ([word.w, ...(word.alt ?? [])].some((ref) => whole(tokens(ref)))) return { result: 'found', open: all };
  const next = target.flatMap((t, i) => (!t.small && (open.includes(i) || has(t)) ? [i] : []));
  if (target.every((t, i) => t.small || next.includes(i))) return { result: 'found', open: all };
  if (next.length > open.length) return { result: 'part', open: next };
  const near = target.some((t, i) => !t.small && !open.includes(i) && said.some((x) => close(x.n, t.n)));
  return { result: near ? 'near' : 'miss', open: next };
}

/** « T__ E_____ » : ce que voit celui qui devine. */
export function maskOf(word, open = [], hints = 0) {
  const chars = word.w.split('');
  tokens(word.w).forEach((t, k) => {
    if (t.small || open.includes(k)) return;
    for (let i = t.start; i < t.end; i++) {
      const shown = (hints >= 1 && i === t.start) || (hints >= 2 && (i - t.start) % 2 === 0);
      if (!shown) chars[i] = '_';
    }
  });
  return chars.join('');
}

/** Points de celui qui devine : baisse avec le temps, puis à chaque lettre demandée. */
export function pointsFor(level, at, hints = 0) {
  const base = LEVELS[level].points;
  return Math.max(Math.ceil(base * 0.2), Math.round(base * (1 - 0.6 * Math.min(1, at / GUESS_MS) - 0.2 * hints)));
}

// ---------------------------------------------------------------------------- encre

const int = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;

function validPoints(p, from = 0) {
  if (!Array.isArray(p) || !p.length || p.length % 3) return false;
  let t = from;
  for (let i = 0; i < p.length; i += 3) {
    if (!int(p[i], 0, SIZE) || !int(p[i + 1], 0, SIZE) || !int(p[i + 2], t, DRAW_MS + 2000)) return false;
    t = p[i + 2];
  }
  return true;
}
const numbers = (strokes) => strokes.reduce((n, s) => n + s.p.length, 0);
const validStroke = (s) => int(s?.c, 0, COLORS.length - 1) && int(s?.s, 0, BRUSHES.length - 1) && validPoints(s.p);

export const validStrokes = (strokes) => Array.isArray(strokes) && strokes.length <= MAX_STROKES && strokes.every(validStroke) && numbers(strokes) <= MAX_NUMBERS;

/**
 * Applique un geste au dessin en cours (modifié sur place) ; false s'il est invalide.
 *   { i, c, s, p } : points ajoutés au trait n° i (créé si c'est le suivant) | { undo } | { clear }
 */
export function applyInk(strokes, op) {
  if (op?.clear) return (strokes.length = 0), true;
  if (op?.undo) return strokes.pop(), true;
  if (!int(op?.i, 0, strokes.length) || op.i >= MAX_STROKES || !validStroke(op) || numbers(strokes) + op.p.length > MAX_NUMBERS) return false;
  const s = strokes[op.i];
  if (!s) strokes.push({ c: op.c, s: op.s, p: [...op.p] });
  else if (op.p[2] >= s.p.at(-1)) s.p.push(...op.p);
  else return false;
  return true;
}

/** Même dessin, pauses raccourcies : on ne regarde pas l'autre réfléchir. -> { strokes, duration } */
export function replayOf(strokes, maxGap = 450) {
  let last = null;
  let clock = 0;
  const out = strokes.map((s) => {
    const p = [];
    for (let i = 0; i < s.p.length; i += 3) {
      if (last !== null) clock += Math.min(maxGap, Math.max(0, s.p[i + 2] - last));
      last = s.p[i + 2];
      p.push(s.p[i], s.p[i + 1], clock);
    }
    return { ...s, p };
  });
  return { strokes: out, duration: clock };
}

// ---------------------------------------------------------------------------- partie

/** `bank` : { own, classic }, listes de { w, alt, d: 1 | 2 | 3, th } ; `classic` couvre les trois niveaux. */
export function createGame({ players, rounds = 3, mode = 'melange', bank, seed = Date.now() }) {
  if (players.length < 2 || players.length > 3) throw new Error('Gibrouille se joue à 2 ou 3');
  const rng = createRng(hashSeed(seed));
  const piles = {};
  const fill = (kind, d) => (piles[kind + d] = shuffle(bank[kind].filter((x) => x.d === d), rng));
  for (const d of [1, 2, 3]) fill('own', d), fill('classic', d);
  const draw = (d) => {
    const own = mode === 'nous' || (mode === 'melange' && rng.int(100) < 65);
    for (const kind of own ? ['own', 'classic'] : ['classic']) if (piles[kind + d].length) return piles[kind + d].pop();
    return fill('classic', d).pop();
  };
  const first = rng.int(players.length);
  const state = {
    v: 1,
    players: players.map((p) => ({ id: String(p.id), name: String(p.name ?? p.id) })),
    rounds,
    mode: MODES.includes(mode) ? mode : 'melange',
    turns: Array.from({ length: rounds * players.length }, (_, i) => {
      const drawer = (first + i) % players.length;
      return {
        drawer,
        stage: 'closed', // closed | pick | draw | guess | done
        options: [0, 1].map(() => [1, 2, 3].map(draw)),
        rerolled: false,
        word: null,
        strokes: null,
        guesses: players.map((_, p) => (p === drawer ? null : { tries: [], open: [], hints: 0, at: 0, result: null, points: 0 })),
        points: 0, // pour l'auteur du dessin
      };
    }),
    phase: 'play', // play | over
    winners: null,
  };
  state.turns[0].stage = 'pick';
  return state;
}

const resolved = (turn) => turn.guesses.every((g) => !g || g.result);

/** Ce que p a à faire : { kind: 'pick' | 'draw' | 'guess' | 'watch' | 'wait', turn }. */
export function taskOf(s, p) {
  for (const [i, t] of s.turns.entries()) {
    if (t.drawer === p) {
      if (t.stage === 'pick' || t.stage === 'draw') return { kind: t.stage, turn: i };
    } else if (!t.guesses[p].result) {
      if (t.stage === 'guess') return { kind: 'guess', turn: i };
      if (t.stage === 'draw') return { kind: 'watch', turn: i }; // en direct : on peut déjà deviner
    }
  }
  return { kind: 'wait', turn: s.turns.findIndex((t) => t.stage !== 'done') };
}

export const awaiting = (s) => (s.phase === 'over' ? [] : s.players.filter((_, p) => ['pick', 'draw', 'guess'].includes(taskOf(s, p).kind)).map((x) => x.id));

export const scoresOf = (s) => s.players.map((_, p) => s.turns.reduce((n, t) => n + (t.drawer === p ? t.points : (t.guesses[p]?.points ?? 0)), 0));

function advance(s, events) {
  for (const t of s.turns) if (t.stage === 'guess' && resolved(t)) t.stage = 'done';
  const next = s.turns.findIndex((t) => t.stage === 'closed');
  if (next < 0) {
    if (s.turns.every((t) => t.stage === 'done')) {
      const scores = scoresOf(s);
      s.phase = 'over';
      s.winners = s.players.filter((_, p) => scores[p] === Math.max(...scores)).map((p) => p.id);
      events.push({ type: 'over' });
    }
    return;
  }
  const { drawer } = s.turns[next];
  const before = s.turns.slice(0, next);
  if (before.every((t) => ['guess', 'done'].includes(t.stage) && (t.drawer === drawer || t.guesses[drawer].result))) s.turns[next].stage = 'pick';
}

function settle(turn, i, p, result, events) {
  const g = turn.guesses[p];
  g.result = result;
  if (result === 'found') {
    g.open = tokens(turn.word.w).map((_, k) => k);
    g.points = pointsFor(turn.word.d, g.at, g.hints);
    const all = turn.guesses.filter(Boolean);
    turn.points = Math.round((LEVELS[turn.word.d].points * all.filter((x) => x.result === 'found').length) / all.length);
  }
  events.push({ type: result, player: p, drawer: turn.drawer, turn: i, at: g.at, points: g.points });
}

export function applyAction(state, action, playerId) {
  const p = state.players.findIndex((x) => x.id === playerId);
  if (p < 0) return fail('unknown_player', 'Joueur inconnu.');
  const s = structuredClone(state);
  const events = [];
  const i = action?.turn;
  const turn = Number.isInteger(i) ? s.turns[i] : null;
  if (!turn || s.phase === 'over') return fail('bad_turn', 'Dessin inconnu.');

  if (['pick', 'reroll', 'draw'].includes(action.type)) {
    if (turn.drawer !== p) return fail('not_your_turn', 'Ce n’est pas à toi de dessiner.');
    if (turn.stage !== (action.type === 'draw' ? 'draw' : 'pick')) return fail('wrong_phase', 'Trop tard pour ça.');
    if (action.type === 'reroll') {
      if (turn.rerolled) return fail('rerolled', 'Une seule fois par dessin !');
      turn.rerolled = true;
    } else if (action.type === 'pick') {
      if (![0, 1, 2].includes(action.choice)) return fail('bad_choice', 'Choisis un des trois mots.');
      turn.word = turn.options[turn.rerolled ? 1 : 0][action.choice];
      turn.stage = 'draw';
      events.push({ type: 'pick', player: p, turn: i });
    } else {
      if (!validStrokes(action.strokes)) return fail('bad_ink', 'Dessin illisible.');
      if (!action.strokes.length && !resolved(turn)) return fail('empty', 'La feuille est vide !');
      turn.strokes = action.strokes.map(({ c, s: size, p: pts }) => ({ c, s: size, p: pts }));
      turn.stage = 'guess';
      events.push({ type: 'drawn', player: p, turn: i });
      advance(s, events);
    }
    return { state: s, events };
  }

  if (['guess', 'hint', 'giveup'].includes(action.type)) {
    const g = turn.guesses[p];
    if (!g) return fail('not_your_turn', 'C’est ton dessin : aux autres de deviner.');
    if (!['draw', 'guess'].includes(turn.stage)) return fail('wrong_phase', 'Rien à deviner pour l’instant.');
    if (g.result) return fail('already_done', 'C’est déjà joué pour ce dessin.');
    // le temps est celui qu'affiche l'écran (pause si l'appli est cachée) ; il ne recule jamais
    if (Number.isFinite(action.at)) g.at = Math.max(g.at, Math.min(GUESS_MS, Math.round(action.at)));
    if (action.type === 'guess') {
      const text = String(action.text ?? '').trim().slice(0, 40);
      if (!text) return fail('empty', 'Écris une réponse.');
      if (g.tries.length >= MAX_TRIES) return fail('too_many', 'Assez cherché : demande la réponse !');
      const { result, open } = judge(text, turn.word, g.open);
      g.open = open;
      g.tries.push({ text, r: result });
      if (result === 'found') settle(turn, i, p, 'found', events);
      else events.push({ type: 'try', player: p, turn: i, result });
    } else if (action.type === 'hint') {
      if (g.hints >= MAX_HINTS) return fail('no_hint', 'Plus de lettres à donner.');
      g.hints += 1;
      events.push({ type: 'hint', player: p, turn: i });
    } else {
      if (turn.stage === 'draw') return fail('wrong_phase', 'Attends la fin du dessin !');
      settle(turn, i, p, 'giveup', events);
    }
    advance(s, events);
    return { state: s, events };
  }
  return fail('unknown_action', 'Action inconnue.');
}

/** Ce qu'un joueur a le droit de voir : jamais un mot qu'il doit encore trouver. */
export function viewFor(s, playerId) {
  const me = s.players.findIndex((p) => p.id === playerId);
  const turns = s.turns.map((t) => {
    const mine = t.drawer === me;
    const knows = !!t.word && (mine || t.stage === 'done' || !!t.guesses[me]?.result);
    return {
      drawer: t.drawer,
      stage: t.stage,
      ink: !!t.strokes,
      points: knows ? t.points : 0,
      ...(mine && t.stage === 'pick' ? { options: t.options[t.rerolled ? 1 : 0].map(({ w, d, th }) => ({ w, d, th })), rerolled: t.rerolled } : {}),
      ...(t.word ? { d: t.word.d, th: t.word.th ?? null, word: knows ? t.word.w : null } : {}),
      ...(t.word && !knows ? { mask: maskOf(t.word, t.guesses[me].open, t.guesses[me].hints) } : {}),
      // les essais des autres donneraient des idées : seulement quand on n'a plus à deviner
      guesses: t.guesses.map((g, p) => g && { hints: g.hints, result: g.result, points: g.points, at: g.at, tries: knows || p === me ? structuredClone(g.tries) : [] }),
    };
  });
  return { v: s.v, me, players: s.players, rounds: s.rounds, phase: s.phase, winners: s.winners, turns, scores: scoresOf(s), task: s.phase === 'over' ? null : taskOf(s, me) };
}

/** Les traits d'un dessin terminé (demandés à part : ils sont lourds) ; null si ce n'est pas encore visible. */
export const inkOf = (s, i) => s.turns[i]?.strokes ?? null;
/** p peut-il envoyer son dessin en direct pour ce tour ? */
export const canInk = (s, playerId, i) => s.turns[i]?.stage === 'draw' && s.players[s.turns[i].drawer].id === playerId;
