// Skyjojo à 3 : départ, dernier tour, doublement, égalités, classement ; et parties aléatoires
// complètes à 2 et à 3 pour vérifier que les cartes spéciales ne cassent rien.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createGame, applyAction, viewFor, ranking, clearAddons, registerAddon, getAddon, THREE_PLAYER_RULES } from '../public/skyjojo/engine/index.js';
import skyjojo from '../server/games/skyjojo.js';
import { act, setGrid, toPlay } from './helpers.js';

const P3 = [
  { id: 'p0', name: 'Alice' },
  { id: 'p1', name: 'Bob' },
  { id: 'p2', name: 'Chloé' },
];
const newGame3 = (opts = {}) => createGame({ players: P3, seed: 's3', rules: { ...THREE_PLAYER_RULES }, ...opts });

const reveal2 = (s, sums) => {
  sums.forEach(([a, b], p) => {
    setGrid(s, p, [a, b, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
  sums.forEach((_, p) => {
    s = act(s, { type: 'reveal', index: 0 }, `p${p}`);
    s = act(s, { type: 'reveal', index: 1 }, `p${p}`);
  });
  return s;
};

/** Joue un tour neutre : piocher un 0, le défausser, retourner la première carte cachée. */
function pass(s) {
  const id = s.players[s.turn].id;
  s.deck.push({ id: 90000 + s.turnCount, kind: 'number', value: 0 });
  s = act(s, { type: 'drawDeck' }, id);
  const p = s.turn;
  s = act(s, { type: 'discardDrawn' }, id);
  if (s.step === 'flip') s = act(s, { type: 'flip', index: s.players[p].grid.findIndex((x) => x && !x.up) }, id);
  return s;
}

/** Fin de manche où `closer` ferme ; `rows` : 12 valeurs par joueur. */
function closeRound(rows, closer, opts) {
  let s = toPlay(newGame3(opts), closer);
  rows.forEach((values, p) => setGrid(s, p, values, values.map((_, i) => (p === closer ? i !== 11 : false))));
  s = pass(s);
  assert.equal(s.finisher, closer);
  return s;
}
const A = [1, 2, 3, 4, 2, 3, 4, 1, 3, 4, 1, 2]; // 30, aucune colonne identique
const B = [5, 6, 7, 8, 9, 10, 11, 12, 5, 6, 7, 8]; // 94
const C = [1, 2, 3, 4, 2, 3, 4, 1, 3, 4, 1, 3]; // 31

test('à 3 : 12 cartes chacun, 2 retournées, la plus haute somme commence, puis 1 → 2 → 3', () => {
  let s = newGame3();
  assert.deepEqual(s.players.map((p) => p.grid.length), [12, 12, 12]);
  s = reveal2(s, [[5, 6], [12, 1], [4, 4]]);
  const order = [s.turn];
  for (let i = 0; i < 5; i++) {
    s = pass(s);
    order.push(s.turn);
  }
  assert.deepEqual(order, [1, 2, 0, 1, 2, 0]);
});

test('à 3 : égalité au départ = tirage au sort entre les ex æquo seulement', () => {
  const starters = new Set();
  for (let i = 0; i < 60; i++) {
    const s = reveal2(newGame3({ seed: `tie${i}` }), [[12, 0], [6, 6], [1, 1]]);
    assert.notEqual(s.turn, 2);
    assert.equal(s.log.at(-1).why, 'tie');
    starters.add(s.turn);
  }
  assert.deepEqual([...starters].sort(), [0, 1]); // la plus haute carte ne départage pas
});

test('à 2 : départ inchangé, la plus haute carte départage et chaque manche se rejoue à la somme', () => {
  let s = createGame({ players: P3.slice(0, 2), seed: 'x' });
  s = reveal2(s, [[6, 6], [12, 0]]);
  assert.equal(s.turn, 1);
  s.phase = 'roundOver';
  s.finisher = 1;
  s = act(s, { type: 'nextRound' }, 'p0');
  s = reveal2(s, [[9, 9], [1, 1]]);
  assert.equal(s.turn, 0);
});

for (const closer of [0, 1, 2]) {
  test(`dernier tour à 3 : le joueur ${closer + 1} ferme, les deux autres jouent une fois, puis tout est révélé`, () => {
    let s = closeRound([A, A, A].map((r, p) => (p === closer ? A : B)), closer);
    const next = (closer + 1) % 3;
    const last = (closer + 2) % 3;
    assert.deepEqual([s.phase, s.turn, s.lastTurns], ['play', next, 2]);
    s = pass(s);
    assert.deepEqual([s.phase, s.turn, s.lastTurns], ['play', last, 1]);
    s = pass(s);
    assert.equal(s.phase, 'roundOver');
    assert.ok(s.players.every((p) => p.grid.every((x) => !x || x.up)));
    assert.deepEqual(s.lastRound.doubled, [false, false, false]);
    // celui qui a fermé commence la manche suivante, quelle que soit la somme
    s = act(s, { type: 'nextRound' }, 'p1');
    s = reveal2(s, [0, 1, 2].map((p) => (p === closer ? [0, 0] : [12, 12])));
    assert.equal(s.turn, closer);
    assert.equal(s.log.at(-1).why, 'finisher');
  });
}

test('dernier tour : un deuxième joueur qui finit ne relance pas un tour', () => {
  let s = toPlay(newGame3(), 0);
  for (const p of [0, 1, 2]) setGrid(s, p, A, A.map((_, i) => i !== 11));
  s = pass(pass(pass(s)));
  assert.equal(s.phase, 'roundOver');
  assert.equal(s.finisher, 0);
});

test('doublement à 3 : strictement le plus petit, sinon doublé si positif', () => {
  const end = (rows, closer = 0) => pass(pass(closeRound(rows, closer))).lastRound;
  assert.deepEqual(end([A, B, C]).scores, [30, 94, 31]); // le plus petit : pas doublé
  assert.deepEqual(end([C, B, A]).scores, [62, 94, 30]); // battu par un seul des deux : doublé
  assert.deepEqual(end([A, B, A]).scores, [60, 94, 30]); // égalité avec un seul : doublé
  const neg = [-2, -1, 0, 1, -1, 0, 1, 0, 0, 1, 0, -1]; // -2
  const lower = [-2, -2, 0, 0, -1, -1, 1, 1, 0, 0, 0, -1]; // -5
  assert.deepEqual(end([neg, B, lower]).scores, [-2, 94, -5]); // négatif : jamais doublé
  const zero = [-2, -1, 0, 1, -1, 0, 1, 0, 0, 1, 2, -1]; // 0
  assert.deepEqual(end([zero, B, zero]).scores, [0, 94, 0]);
});

test('fin à 100 : le plus petit total gagne, ex æquo compris ; classement 1, 1, 3', () => {
  let s = closeRound([A, B, A], 0);
  s.players[1].total = 10;
  s.players[2].total = 30; // finira à 60, comme le joueur 1 (30 doublé)
  s = pass(pass(s));
  assert.equal(s.phase, 'gameOver');
  assert.deepEqual(s.players.map((p) => p.total), [60, 104, 60]);
  assert.deepEqual(s.winners, ['p0', 'p2']);
  assert.deepEqual(ranking(s.players).map((r) => [r.id, r.rank]), [['p0', 1], ['p2', 1], ['p1', 3]]);
  let t = closeRound([A, B, C], 0);
  t.players[1].total = 5; // 99 : on continue
  t = pass(pass(t));
  assert.equal(t.phase, 'roundOver');
});

test('à 3 : pioche vide, la défausse est remélangée sauf la carte du dessus', () => {
  let s = toPlay(newGame3(), 2);
  const moved = s.deck.splice(0);
  const top = s.discard.at(-1);
  s.discard = [...moved, top];
  s = act(s, { type: 'drawDeck' }, 'p2');
  assert.equal(s.deck.length, moved.length - 1);
  assert.deepEqual(s.discard, [top]);
});

// ---------------------------------------------------------------- parties aléatoires

before(async () => {
  clearAddons();
  await skyjojo.init();
});

/** Actions qu'un joueur peut tenter dans l'état présent ; le moteur fait le tri. */
function candidates(s, p) {
  const idx = [...Array(12).keys()];
  const out = [];
  if (s.phase === 'roundOver') return [{ type: 'nextRound' }];
  if (s.phase === 'setup') out.push(...idx.map((index) => ({ type: 'reveal', index })));
  const grid = s.players[p].grid;
  if (s.addonState['coup-oeil']?.pending?.[p]) out.push(...idx.map((index) => ({ type: 'coup-oeil:look', index })));
  if (s.turn === p) {
    if (s.step === 'draw') out.push({ type: 'drawDeck' }, { type: 'takeDiscard' }, ...idx.filter((i) => grid[i]?.card.kind === 'joker').flatMap((from) => idx.map((to) => ({ type: 'joker:move', from, to }))));
    if (s.step === 'decide') out.push({ type: 'discardDrawn' }, ...idx.map((index) => ({ type: 'swap', index })), ...(s.drawn.card.kind !== 'spy' ? [] : s.players).flatMap((_, target) => idx.map((index) => ({ type: 'spy:play', target, index }))));
    if (s.step === 'flip') out.push(...idx.map((index) => ({ type: 'flip', index })));
  }
  return out;
}

/** Aucune carte cachée (ni pioche) ne doit apparaître dans ce qui part sur le réseau. */
function assertNoLeak(s, events) {
  const secret = new Map(s.deck.map((c) => [c.id, 'pioche']));
  s.players.forEach((pl, p) => pl.grid.forEach((x) => x && !x.up && secret.set(x.card.id, p)));
  s.players.forEach((pl, p) => {
    const v = viewFor(s, pl.id);
    for (const other of v.players) for (const slot of other.grid) if (slot && !slot.up) assert.deepEqual(slot, { up: false });
    for (const hidden of ['deck', 'discard', 'seed', 'rng', 'opener', 'deckSpec']) assert.equal(v[hidden], undefined);
    const known = v.addonState['coup-oeil']?.known ?? [];
    for (const k of known) assert.equal(secret.get(k.card.id), p, 'coup d’œil sur une carte d’un autre');
    // les identifiants des cartes cachées (hors historique, où ils datent d'autres manches)
    const { log, lastRound, addonState, ...open } = v;
    const ids = new Set([...JSON.stringify([open, events]).matchAll(/"id":(\d+)/g)].map((m) => Number(m[1])));
    for (const id of ids) assert.ok(!secret.has(id), `carte ${id} divulguée`);
  });
}

function randomGame({ n, seed, addons, legacy = false }) {
  const cfg = JSON.parse(readFileSync(new URL('../public/skyjojo/config/addons.json', import.meta.url)));
  let s = skyjojo.create({ players: P3.slice(0, n), options: { endThreshold: 100, addons }, seed });
  if (legacy) {
    const cards = JSON.parse(readFileSync(new URL('../public/skyjojo/config/cards.json', import.meta.url)));
    s = createGame({ players: P3.slice(0, n), deck: [...cards.deck, { value: 13, count: 10 }], addons, addonOptions: { ...cfg.options, 'coup-oeil': { value: 13 } }, seed });
  }
  const size = () => s.deck.length + s.discard.length + (s.drawn ? 1 : 0) + s.players.reduce((a, p) => a + p.grid.filter(Boolean).length, 0);
  const total = size();
  let x = [...seed].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7) || 1;
  const rnd = (k) => ((x = (Math.imul(x, 48271) >>> 0) % 2147483647 || 1), x % k);
  const used = {};
  let steps = 0;
  while (s.phase !== 'gameOver') {
    assert.ok(steps++ < 6000, 'partie interminable');
    // ceux qui sont attendus peuvent toujours jouer ; les autres peuvent finir un coup d'œil
    const waited = skyjojo.status(s).awaiting;
    assert.ok(waited.length, 'personne n’est attendu');
    const who = rnd(5) ? waited[rnd(waited.length)] : s.players[rnd(n)].id;
    const p = s.players.findIndex((pl) => pl.id === who);
    const all = candidates(s, p).map((a) => ({ a, r: applyAction(s, a, who) }));
    for (const { r } of all) if (r.error) assert.notEqual(r.error.code, 'internal', r.error.message);
    const valid = all.filter(({ r }) => !r.error);
    if (!valid.length) {
      assert.ok(!waited.includes(who), `blocage : ${s.phase}/${s.step}`);
      continue;
    }
    // choisir d'abord le type d'action, pour ne pas noyer les cartes spéciales
    const types = [...new Set(valid.map(({ a }) => a.type))];
    const special = types.filter((t) => t.includes(':'));
    const type = special.length && rnd(3) ? special[rnd(special.length)] : types[rnd(types.length)];
    const pool = valid.filter(({ a }) => a.type === type);
    const { r } = pool[rnd(pool.length)];
    used[type] = (used[type] ?? 0) + 1;
    s = r.state;
    if (s.phase !== 'gameOver') assert.equal(size(), total, 'une carte a disparu ou s’est dédoublée');
    if (steps % 5 === 0) assertNoLeak(s, r.events);
  }
  const min = Math.min(...s.players.map((p) => p.total));
  assert.deepEqual(s.winners, s.players.filter((p) => p.total === min).map((p) => p.id));
  for (const p of s.players) assert.equal(p.total, p.rounds.reduce((a, r) => a + r.score, 0));
  return used;
}

// 8 parties par cas pour rester rapide ; PARTIES=50 pour une vérification poussée
const GAMES = Number(process.env.PARTIES ?? 8);
for (const [name, addons, legacy] of [
  ['sans carte spéciale', []],
  ['Étoile + Œil', ['etoile', 'coup-oeil']],
  ['Étoile + Œil + Joker', ['etoile', 'coup-oeil', 'joker']],
  ['anciennes parties avec 13, Double et Espion', ['etoile', 'coup-oeil', 'joker', 'double', 'spy'], true],
]) {
  for (const n of legacy ? [2] : [2, 3]) {
    test(`parties aléatoires à ${n}, ${name} : jamais bloquées, aucune fuite, aucune carte perdue`, () => {
      const used = {};
      for (let i = 0; i < GAMES; i++) for (const [t, k] of Object.entries(randomGame({ n, seed: `${name}-${n}-${i}`, addons, legacy }))) used[t] = (used[t] ?? 0) + k;
      if (process.env.PARTIES) console.log(name, n, JSON.stringify(used));
      if (addons.includes('coup-oeil')) assert.ok(used['coup-oeil:look'] > 0, 'coup d’œil jamais utilisé');
      if (addons.includes('joker')) assert.ok(used['joker:move'] > 0, 'Joker jamais déplacé');
      if (legacy) assert.ok(used['spy:play'] > 0);
    });
  }
}
