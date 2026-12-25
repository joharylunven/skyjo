// Chavanames : clés, indices, votes, fin de partie, secret des clés.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, awaiting, clueError, SIZE, TARGET } from '../public/chavanames/engine.js';
import { WORDS } from '../public/chavanames/words.js';

const P = ['a', 'b', 'c'].map((id) => ({ id, name: id.toUpperCase() }));
const game = (n, seed = 1, level) => createGame({ players: P.slice(0, n), seed, level });
const ok = (s, action, who) => {
  const r = applyAction(s, action, who);
  assert.equal(r.error, undefined, r.error?.message);
  return r.state;
};
const err = (s, action, who) => applyAction(s, action, who).error?.code;
const giverId = (s) => s.players[s.giver].id;
const guessersOf = (s) => s.players.filter((_, i) => i !== s.giver).map((p) => p.id);
const clue = (s, count = 2) => ok(s, { type: 'clue', word: 'zzyzx', count }, giverId(s));
const guess = (s, index) => guessersOf(s).reduce((st, id) => ok(st, { type: 'vote', index }, id), s);
const pick = (s, k) => s.keys[s.giver].findIndex((x, i) => x === k && !s.found[i] && !s.misses[i].includes(s.giver));

test('mots : assez nombreux, uniques, courts et en un seul mot', () => {
  assert.ok(WORDS.length > 400);
  assert.equal(new Set(WORDS).size, WORDS.length);
  for (const w of WORDS) assert.match(w, /^\p{L}{2,10}$/u);
});

for (const n of [2, 3]) {
  test(`clés à ${n} : 20 mots, 12 verts en tout, 2 pièges chacun dont 1 commun`, () => {
    for (let seed = 0; seed < 30; seed++) {
      const s = game(n, seed);
      assert.equal(new Set(s.words).size, SIZE);
      assert.equal(s.words.filter((_, i) => s.keys.some((k) => k[i] === 'g')).length, TARGET);
      for (const k of s.keys) {
        assert.equal(k.filter((x) => x === 'g').length, n === 2 ? 7 : 5);
        assert.equal(k.filter((x) => x === 'x').length, 2);
      }
      assert.equal(s.words.filter((_, i) => s.keys.every((k) => k[i] === 'x')).length, 1);
    }
  });

  test(`partie gagnée à ${n} : on ne voit que sa clé jusqu’à la fin`, () => {
    let s = game(n, 5, 'cool');
    let guard = 0;
    while (s.phase !== 'over' && guard++ < 50) {
      for (const p of s.players) {
        const v = viewFor(s, p.id);
        assert.equal(v.keys, null);
        assert.deepEqual(v.key, s.keys[v.me]);
      }
      if (s.phase === 'clue') {
        assert.deepEqual(awaiting(s), [giverId(s)]);
        s = clue(s, 3);
      }
      const i = pick(s, 'g');
      s = guess(s, i);
    }
    assert.equal(s.won, true);
    assert.equal(viewFor(s, 'a').foundCount, TARGET);
    assert.equal(viewFor(s, 'a').keys.length, n);
  });
}

test('piège = perdu ; neutre = tour suivant et mot bloqué pour cette clé seulement', () => {
  let s = clue(game(2, 3));
  const giver = s.giver;
  assert.equal(guess(s, pick(s, 'x')).reason, 'trap');
  const i = pick(s, 'n');
  const before = s.turnsLeft;
  s = guess(s, i);
  assert.deepEqual([s.phase, s.turnsLeft, s.giver, s.misses[i]], ['clue', before - 1, 1 - giver, [giver]]);
  s = clue(s);
  assert.equal(err(s, { type: 'vote', index: i }, guessersOf(s)[0]), undefined); // sur l'autre clé : permis
  s = guess(s, pick(s, 'n'));
  s = clue(s);
  assert.equal(err(s, { type: 'vote', index: i }, guessersOf(s)[0]), 'already_missed');
});

test('à 3 : il faut l’accord des deux devineurs ; on peut changer d’avis', () => {
  let s = clue(game(3, 8));
  const [g1, g2] = guessersOf(s);
  const good = pick(s, 'g');
  const trap = pick(s, 'x');
  assert.equal(err(s, { type: 'vote', index: good }, giverId(s)), 'not_your_turn');
  s = ok(s, { type: 'vote', index: trap }, g1);
  assert.deepEqual(awaiting(s), [g2]);
  s = ok(s, { type: 'vote', index: good }, g2);
  assert.equal(s.hits, 0); // désaccord : rien n'est révélé
  assert.deepEqual(awaiting(s).sort(), [g1, g2].sort());
  s = ok(s, { type: 'vote', index: good }, g1);
  assert.ok(s.found[good]);
  assert.deepEqual(s.votes, [null, null, null]);
  s = ok(s, { type: 'vote', index: 'stop' }, g1);
  assert.equal(s.phase, 'guess');
  s = ok(s, { type: 'vote', index: 'stop' }, g2);
  assert.equal(s.phase, 'clue');
});

test('s’arrêter seulement après un mot tenté ; plus d’indices = perdu', () => {
  let s = game(2, 4, 'expert');
  for (let t = 0; t < 6; t++) {
    s = clue(s);
    assert.equal(err(s, { type: 'vote', index: 'stop' }, guessersOf(s)[0]), 'must_guess');
    s = guess(s, pick(s, 'g'));
    if (s.phase === 'guess') s = guess(s, 'stop');
  }
  assert.deepEqual([s.phase, s.won, s.reason], ['over', false, 'turns']);
});

test('indices : un seul mot, ni un mot de la grille ni sa famille', () => {
  const board = ['château', 'œil', 'port', 'or', 'chat'];
  for (const bad of ['', 'deux mots', 'chateau', 'Châteaux', 'OEIL', 'portuaire', 'x2', 'or', 'ors', 'a'.repeat(21)]) assert.ok(clueError(bad, board), bad);
  for (const good of ['trésor', 'arc-en-ciel', "aujourd'hui", 'regard', 'Noël']) assert.equal(clueError(good, board), null, good);
  const s = game(2);
  assert.equal(err(s, { type: 'clue', word: s.words[0], count: 1 }, giverId(s)), 'bad_clue');
  assert.equal(err(s, { type: 'clue', word: 'zzyzx', count: 0 }, giverId(s)), 'bad_count');
});
