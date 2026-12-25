// Jeu par défaut : cartes -4, Œil (coup d'œil) et Étoile (joker de colonne à 20 points).
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyAction, registerAddon, clearAddons, scorePlayer, viewFor, buildDeck, normalizeDeckSpec } from '../public/skyjojo/engine/index.js';
import etoile from '../public/skyjojo/addons/etoile.js';
import coupOeil from '../public/skyjojo/addons/coup-oeil.js';
import joker from '../public/skyjojo/addons/joker.js';
import { newGame, act, setGrid, toPlay } from './helpers.js';

const readJson = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url)));
const cards = readJson('../public/skyjojo/config/cards.json');
const addonsCfg = readJson('../public/skyjojo/config/addons.json');
const STAR = { kind: 'star', value: 20 };
const EYE = { kind: 'eye', value: 10 };
const THIRTEEN = { kind: 'number', value: 13 };

beforeEach(() => {
  clearAddons();
  [etoile, coupOeil, joker].forEach(registerAddon);
});

const defaultGame = () =>
  newGame({ deck: cards.deck, addons: addonsCfg.enabled, addonOptions: addonsCfg.options });
/** Partie commencée avant l'arrivée de l'Œil : dix cartes 13 dans le paquet, option sans `count`. */
const legacyGame = () => newGame({ deck: [...cards.deck, { value: 13, count: 10 }], addons: ['etoile', 'coup-oeil'], addonOptions: { etoile: { count: 2, value: 20 }, 'coup-oeil': { value: 13 } } });

test('paquet par défaut : base 150 + un -4 + quatre Œils + deux Étoiles, plus aucun 13', () => {
  const deck = buildDeck(normalizeDeckSpec(cards.deck));
  assert.equal(deck.length, 151);
  assert.equal(deck.filter((c) => c.value === -4).length, 1);
  assert.equal(deck.filter((c) => c.value === 13).length, 0);
  assert.deepEqual(addonsCfg.enabled, ['etoile', 'coup-oeil']);
  const s = defaultGame();
  const all = [...s.deck, ...s.discard, ...s.players.flatMap((p) => p.grid.map((x) => x.card))];
  assert.equal(all.length, 157);
  assert.equal(all.filter((c) => c.kind === 'eye' && c.value === 10).length, 4);
  assert.equal(all.filter((c) => c.kind === 'star').length, 2);
});

test('Étoile : complète une colonne de n’importe quelle valeur', () => {
  let s = toPlay(defaultGame(), 0);
  // colonne 0 = index 0, 4, 8 : 5, ★, (5 à venir)
  setGrid(s, 0, [5, 1, 2, 3, STAR, 2, 3, 1, 9, 3, 1, 2], [true, ...Array(3).fill(false), true, ...Array(7).fill(false)]);
  s.discard.push({ id: 7777, kind: 'number', value: 5 });
  s = act(s, { type: 'takeDiscard' }, 'p0');
  s = act(s, { type: 'swap', index: 8 }, 'p0');
  assert.equal(s.players[0].grid[0], null);
  assert.equal(s.players[0].grid[4], null);
  assert.equal(s.players[0].grid[8], null);
  assert.equal(s.log.find((e) => e.t === 'column').card.value, 5);
});

test('Étoile : deux Étoiles + une carte, ou trois Étoiles, complètent aussi la colonne', () => {
  let s = toPlay(defaultGame(), 0);
  setGrid(s, 0, [STAR, 1, 2, 3, STAR, 2, 3, 1, 9, 3, 1, 2], [true, false, false, false, true, ...Array(7).fill(false)]);
  s = act(s, { type: 'drawDeck' }, 'p0');
  s = act(s, { type: 'discardDrawn' }, 'p0');
  s = act(s, { type: 'flip', index: 8 }, 'p0');
  assert.equal(s.players[0].grid[8], null);
});

test('Étoile : vaut 20 points si elle reste dans la grille', () => {
  const s = toPlay(defaultGame(), 0);
  setGrid(s, 0, [STAR, 1, 2, 3, 0, 2, 3, 1, -4, 3, 1, 2], true);
  assert.equal(scorePlayer(s, 0), 20 + 1 + 2 + 3 + 0 + 2 + 3 + 1 - 4 + 3 + 1 + 2); // 34
});

for (const [label, TRIGGER, game, extra] of [
  ['Œil', EYE, defaultGame, {}],
  ['13 (parties déjà commencées)', THIRTEEN, legacyGame, { legacy: true }],
]) {
  test(`${label} : poser un 13 donne un coup d’œil secret sur une carte cachée`, () => {
    let s = toPlay(game(), 0);
    s.discard.push({ id: 8888, ...TRIGGER });
    s = act(s, { type: 'takeDiscard' }, 'p0');
    s = act(s, { type: 'swap', index: 0 }, 'p0');
    assert.equal(s.turn, 1); // le tour passe, le coup d'œil peut se faire pendant le tour adverse
    assert.equal(viewFor(s, 'p0').addonState['coup-oeil'].pending, 1);
    assert.equal(viewFor(s, 'p1').addonState['coup-oeil'].pending, 0);

    assert.match(applyAction(s, { type: 'coup-oeil:look', index: 0 }, 'p0').error.message, /cachées/);
    assert.match(applyAction(s, { type: 'coup-oeil:look', index: 3 }, 'p1').error.message, /Aucun/);
    s = act(s, { type: 'coup-oeil:look', index: 5 }, 'p0');

    const secret = s.players[0].grid[5].card;
    const mine = viewFor(s, 'p0');
    assert.deepEqual(mine.addonState['coup-oeil'].known, [{ index: 5, card: secret }]);
    assert.equal(mine.addonState['coup-oeil'].pending, 0);
    // l'adversaire ne reçoit rien : ni la carte, ni son identifiant
    const theirs = viewFor(s, 'p1');
    assert.deepEqual(theirs.addonState['coup-oeil'], { pending: 0, known: [], ...extra });
    assert.ok(!JSON.stringify(theirs).includes(`"id":${secret.id},`));
    assert.equal(s.log.at(-1).t, 'coup-oeil:look');
    assert.equal(s.log.at(-1).card, undefined);
  });

  test(`${label} : la connaissance disparaît quand la carte regardée est retournée ou remplacée`, () => {
    let s = toPlay(game(), 0);
    s.addonState['coup-oeil'] = { pending: [1, 0], known: [[], []] };
    s = act(s, { type: 'coup-oeil:look', index: 7 }, 'p0');
    assert.equal(viewFor(s, 'p0').addonState['coup-oeil'].known.length, 1);
    s = act(s, { type: 'drawDeck' }, 'p0');
    s = act(s, { type: 'swap', index: 7 }, 'p0');
    assert.equal(viewFor(s, 'p0').addonState['coup-oeil'].known.length, 0);
  });

  test(`${label} : le retourner aussi déclenche le coup d’œil ; pas de coup d’œil sans carte cachée`, () => {
    let s = toPlay(game(), 0);
    setGrid(s, 0, [TRIGGER, 1, 2, 3, 0, 2, 3, 1, 4, 3, 1, 2], [false, ...Array(11).fill(true)]);
    s = act(s, { type: 'drawDeck' }, 'p0');
    s = act(s, { type: 'discardDrawn' }, 'p0');
    s = act(s, { type: 'flip', index: 0 }, 'p0');
    assert.equal(s.addonState['coup-oeil'].pending[0], 0); // plus aucune carte cachée

    let t = toPlay(game(), 0);
    setGrid(t, 0, [TRIGGER, 1, 2, 3, 0, 2, 3, 1, 4, 3, 1, 2], false);
    t = act(t, { type: 'drawDeck' }, 'p0');
    t = act(t, { type: 'discardDrawn' }, 'p0');
    t = act(t, { type: 'flip', index: 0 }, 'p0');
    assert.equal(t.addonState['coup-oeil'].pending[0], 1);
  });

  test(`${label} : pas de coup d’œil (ni de blocage) quand toutes les cartes cachées sont déjà connues`, () => {
    let s = toPlay(game(), 0);
    // deux cartes cachées (index 0 et 1), déjà regardées toutes les deux
    setGrid(s, 0, [4, 5, 2, 3, 0, 2, 3, 1, 4, 3, 1, 2], [false, false, ...Array(10).fill(true)]);
    s.addonState['coup-oeil'].pending[0] = 2;
    s = act(s, { type: 'coup-oeil:look', index: 0 }, 'p0');
    assert.equal(applyAction(s, { type: 'coup-oeil:look', index: 0 }, 'p0').error.code !== undefined, true); // déjà connue
    s = act(s, { type: 'coup-oeil:look', index: 1 }, 'p0');
    assert.equal(viewFor(s, 'p0').addonState['coup-oeil'].pending, 0);

    // on pioche un 13 et on le pose à la place d'une carte visible : rien à regarder, la partie continue
    s.deck.push({ id: 5000, ...TRIGGER });
    s = act(s, { type: 'drawDeck' }, 'p0');
    s = act(s, { type: 'swap', index: 5 }, 'p0');
    assert.equal(s.addonState['coup-oeil'].pending[0], 0);
    assert.equal(viewFor(s, 'p0').addonState['coup-oeil'].pending, 0);
    assert.equal(s.turn, 1);

    // un coup d'œil en attente devient caduc si la dernière carte inconnue est retournée entre-temps
    let t = toPlay(game(), 0);
    setGrid(t, 0, [4, 5, 2, 3, 0, 2, 3, 1, 4, 3, 1, 2], [false, ...Array(11).fill(true)]);
    t.addonState['coup-oeil'].pending[0] = 1;
    t = act(t, { type: 'drawDeck' }, 'p0');
    t = act(t, { type: 'discardDrawn' }, 'p0');
    t = act(t, { type: 'flip', index: 0 }, 'p0');
    assert.equal(viewFor(t, 'p0').addonState['coup-oeil'].pending, 0);
  });
}

test('Œil : trois Œils visibles éliminent la colonne, et ne se confondent pas avec un 10', () => {
  let s = toPlay(defaultGame(), 0);
  setGrid(s, 0, [EYE, 10, 1, 2, EYE, EYE, 3, 4, 5, 10, 6, 7], [true, true, false, false, true, true, false, false, false, true, false, false]);
  s.discard.push({ id: 7000, ...EYE });
  s = act(s, { type: 'takeDiscard' }, 'p0');
  s = act(s, { type: 'swap', index: 8 }, 'p0');
  assert.deepEqual([0, 4, 8].map((i) => s.players[0].grid[i]), [null, null, null]);
  assert.ok(s.players[0].grid[1] && s.players[0].grid[5]);
});

test('Œil : une partie commencée avec les 13 garde son paquet aux manches suivantes', () => {
  const s = legacyGame();
  s.phase = 'roundOver';
  const n = act(s, { type: 'nextRound' }, 'p0');
  const all = [...n.deck, ...n.discard, ...n.players.flatMap((p) => p.grid.map((x) => x.card))];
  assert.equal(all.length, 163);
  assert.equal(all.filter((c) => c.kind === 'eye').length, 0);
});

test('Œil + Joker : la carte regardée reste connue quand le Joker la déplace', () => {
  let s = toPlay(newGame({ deck: cards.deck, addons: ['coup-oeil', 'joker'], addonOptions: addonsCfg.options }), 0);
  setGrid(s, 0, [{ kind: 'joker', value: 0 }, 9, 2, 3, 4, 5, 6, 7, 8, 1, 2, 3], [true, ...Array(11).fill(false)]);
  s.addonState['coup-oeil'].pending[0] = 1;
  s = act(s, { type: 'coup-oeil:look', index: 1 }, 'p0');
  s = act(s, { type: 'joker:move', from: 0, to: 1 }, 'p0');
  const { known } = viewFor(s, 'p0').addonState['coup-oeil'];
  assert.deepEqual(known.map((k) => [k.index, k.card.value]), [[0, 9]]);
  assert.deepEqual(viewFor(s, 'p1').addonState['coup-oeil'].known, []);
});

test('Étoile : dévoilée au décompte final, elle complète encore sa colonne ; seule, elle coûte 20', () => {
  let s = toPlay(defaultGame(), 0);
  setGrid(s, 0, [1, 2, 3, 4, 2, 3, 4, 1, 3, 4, 1, 2], [...Array(11).fill(true), false]);
  setGrid(s, 1, [STAR, STAR, 0, 0, 5, 6, 1, 2, 5, 7, 2, 1], false);
  s = act(s, { type: 'drawDeck' }, 'p0');
  s = act(s, { type: 'discardDrawn' }, 'p0');
  s = act(s, { type: 'flip', index: 11 }, 'p0');
  s = act(s, { type: 'drawDeck' }, 'p1');
  s = act(s, { type: 'discardDrawn' }, 'p1');
  s = act(s, { type: 'flip', index: 11 }, 'p1');
  assert.equal(s.players[1].grid[0], null);
  assert.equal(s.lastRound.raw[1], 20 + 6 + 7 + 0 + 1 + 2 + 0 + 2 + 1);
});
