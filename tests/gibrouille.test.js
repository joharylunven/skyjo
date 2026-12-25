// Gibrouille : mots reconnus, secret, tours à 2 et 3, points, et dessin en direct par le serveur.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { createGame, applyAction, viewFor, awaiting, taskOf, scoresOf, judge, maskOf, pointsFor, applyInk, validStrokes, replayOf, DRAW_MS, GUESS_MS, MAX_NUMBERS } from '../public/gibrouille/engine.js';
import { parseWords } from '../server/games/gibrouille.js';
import { CLASSIC } from '../server/games/gibrouille-mots.js';
import { startServer } from '../server/index.js';

const classic = parseWords(CLASSIC);
const INK = [{ c: 0, s: 1, p: [10, 10, 0, 50, 60, 40, 200, 300, 900] }];
const newGame = (n = 2, opts = {}) => createGame({ players: ['a', 'b', 'c'].slice(0, n).map((id) => ({ id, name: id.toUpperCase() })), rounds: 1, bank: { own: [], classic }, seed: 'x', ...opts });
const ok = (s, action, id) => {
  const r = applyAction(s, action, id);
  assert.equal(r.error, undefined, JSON.stringify(r.error));
  return r.state;
};
const err = (s, action, id) => applyAction(s, action, id).error?.code;
const drawerOf = (s, i) => s.players[s.turns[i].drawer].id;
const paintTurn = (s, i, choice = 0) => ok(ok(s, { type: 'pick', turn: i, choice }, drawerOf(s, i)), { type: 'draw', turn: i, strokes: INK }, drawerOf(s, i));

test('mots : liste classique saine, et assez de choix', () => {
  for (const d of [1, 2, 3]) assert.ok(classic.filter((w) => w.d === d).length >= 35);
  assert.equal(new Set(classic.map((w) => w.w)).size, classic.length);
  for (const w of classic) for (const ref of [w.w, ...w.alt]) assert.equal(judge(ref, w).result, 'found', ref);
  assert.deepEqual(parseWords({ T: { 1: ['Un|deux | trois', ' '], 2: 'nope' } }), [{ w: 'Un', alt: ['deux', 'trois'], d: 1, th: 'T' }]);
  assert.deepEqual(parseWords(null), []);
});

test('réponses : accents, pluriels, fautes, morceaux', () => {
  const r = (text, w, alt = [], open) => judge(text, { w, alt }, open).result;
  assert.equal(r('telesiege', 'Télésiège'), 'found');
  assert.equal(r('le télésièges', 'Télésiège'), 'found');
  assert.equal(r('tartiflete', 'Tartiflette'), 'found');
  assert.equal(r('tire fesse', 'Tire-fesses'), 'found');
  assert.equal(r('kouignamann', 'Kouign-amann'), 'found');
  assert.equal(r('téléski', 'Tire-fesses', ['téléski']), 'found');
  assert.equal(r('oeuf plat', 'Œuf au plat'), 'found');
  assert.equal(r('maki', 'Lémurien'), 'miss');
  assert.equal(r('phase', 'Phare'), 'near');
  assert.equal(r('chat', 'Chaton'), 'miss');
  assert.equal(r('de la', 'Mer de Glace'), 'miss');
  assert.equal(r('!!', 'Mer'), 'miss');
  // les morceaux s'additionnent d'un essai à l'autre
  const w = { w: 'Coincé sur le télésiège', alt: [] };
  const one = judge('un télésiège', w);
  assert.equal(one.result, 'part');
  assert.equal(maskOf(w, one.open), '______ sur le télésiège');
  assert.equal(judge('coincé', w, one.open).result, 'found');
  assert.equal(maskOf({ w: 'Lac d’Annecy' }, []), '___ d’______');
  assert.equal(maskOf({ w: 'Phare' }, [], 1), 'P____');
  assert.equal(maskOf({ w: 'Phare' }, [], 2), 'P_a_e');
});

test('partie à 2 : secret, points, fin', () => {
  let s = newGame();
  const [d, g] = [drawerOf(s, 0), drawerOf(s, 1)];
  assert.deepEqual(awaiting(s), [d]);
  assert.equal(viewFor(s, d).turns[0].options.length, 3);
  assert.equal(viewFor(s, g).turns[0].options, undefined);
  assert.equal(err(s, { type: 'pick', turn: 0, choice: 0 }, g), 'not_your_turn');
  assert.equal(err(s, { type: 'pick', turn: 1, choice: 0 }, g), 'wrong_phase');
  s = ok(s, { type: 'reroll', turn: 0 }, d);
  assert.equal(err(s, { type: 'reroll', turn: 0 }, d), 'rerolled');
  s = ok(s, { type: 'pick', turn: 0, choice: 2 }, d);
  const { w } = s.turns[0].word;
  // rien ne trahit le mot côté devineur, ni dans la vue ni dans les événements
  const leak = (x) => JSON.stringify(x).includes(JSON.stringify(w).slice(1, -1));
  assert.ok(leak(viewFor(s, d)) && !leak(viewFor(s, g)));
  assert.equal(taskOf(s, g === 'a' ? 0 : 1).kind, 'watch');
  assert.equal(err(s, { type: 'draw', turn: 0, strokes: [] }, d), 'empty');
  assert.equal(err(s, { type: 'draw', turn: 0, strokes: [{ c: 0, s: 0, p: [1, 2] }] }, d), 'bad_ink');
  assert.equal(err(s, { type: 'giveup', turn: 0 }, g), 'wrong_phase');
  const drawn = applyAction(s, { type: 'draw', turn: 0, strokes: INK }, d);
  assert.ok(!leak(drawn.events));
  s = drawn.state;
  assert.deepEqual(awaiting(s), [g]);
  s = ok(s, { type: 'guess', turn: 0, text: 'zzz', at: 30_000 }, g);
  assert.deepEqual(viewFor(s, d).turns[0].guesses.find(Boolean).tries, [{ text: 'zzz', r: 'miss' }]);
  s = ok(s, { type: 'hint', turn: 0, at: 1000 }, g); // le temps ne recule pas
  s = ok(s, { type: 'guess', turn: 0, text: w, at: 45_000 }, g);
  assert.equal(viewFor(s, g).turns[0].word, w);
  assert.equal(s.turns[0].stage, 'done');
  assert.equal(s.turns[0].points, 20);
  assert.equal(s.turns[0].guesses.find(Boolean).points, pointsFor(3, 45_000, 1));
  assert.equal(pointsFor(3, 45_000, 1), 10);
  assert.equal(pointsFor(1, 0), 10);
  assert.equal(pointsFor(1, GUESS_MS * 9, 2), 2);

  assert.deepEqual(awaiting(s), [g]); // il enchaîne avec son dessin
  s = paintTurn(s, 1);
  s = ok(s, { type: 'giveup', turn: 1, at: 5 }, d);
  assert.equal(s.phase, 'over');
  assert.deepEqual(s.winners, [d]);
  assert.deepEqual([...scoresOf(s)].sort((a, b) => a - b), [10, 20]);
  assert.deepEqual(awaiting(s), []);
  assert.equal(err(s, { type: 'guess', turn: 1, text: 'x' }, d), 'bad_turn');
});

test('partie à 3 : un retardataire ne bloque pas, et ne voit pas les réponses des autres', () => {
  let s = newGame(3, { rounds: 2 });
  const [x, y, z] = [0, 1, 2].map((i) => drawerOf(s, i));
  s = paintTurn(s, 0);
  assert.deepEqual(awaiting(s).sort(), [y, z].sort());
  const word = (i) => s.turns[i].word.w;
  s = ok(s, { type: 'guess', turn: 0, text: 'presque', at: 0 }, y);
  s = ok(s, { type: 'guess', turn: 0, text: word(0), at: 0 }, y);
  const spy = viewFor(s, z).turns[0];
  assert.equal(spy.word, null);
  assert.ok(!JSON.stringify(spy).includes('presque'));
  s = paintTurn(s, 1); // y dessine alors que z n'a toujours pas deviné
  assert.deepEqual(taskOf(s, s.players.findIndex((p) => p.id === z)), { kind: 'guess', turn: 0 });
  s = ok(s, { type: 'guess', turn: 1, text: word(1), at: 0 }, x);
  assert.equal(taskOf(s, s.players.findIndex((p) => p.id === x)).kind, 'wait'); // z doit rattraper avant de dessiner
  assert.deepEqual(awaiting(s), [z]);
  s = ok(s, { type: 'giveup', turn: 0 }, z);
  assert.equal(s.turns[0].points, 5); // une personne sur deux a trouvé un mot à 10
  s = ok(s, { type: 'giveup', turn: 1 }, z);
  assert.equal(s.turns[2].stage, 'pick');
  for (let i = 2; i < 6; i++) {
    s = paintTurn(s, i);
    for (const p of s.players) if (p.id !== drawerOf(s, i)) s = ok(s, { type: 'guess', turn: i, text: word(i), at: 0 }, p.id);
  }
  assert.equal(s.phase, 'over');
});

test('mots à nous : utilisés selon le choix, sans répétition', () => {
  const own = parseWords({ Test: { 1: ['Zorglub', 'Zorglab'], 2: ['Bim'], 3: ['Bam'] } });
  const words = (mode) => newGame(2, { mode, bank: { own, classic } }).turns.flatMap((t) => t.options.flat());
  assert.equal(words('nous').filter((w) => w.th === 'Test').length, 4);
  assert.equal(words('classique').filter((w) => w.th === 'Test').length, 0);
  const all = newGame(3, { rounds: 5, mode: 'melange', bank: { own, classic } }).turns.flatMap((t) => t.options.flat().map((w) => w.w));
  assert.equal(new Set(all).size, all.length);
});

test('encre : gestes validés, relecture sans temps morts', () => {
  const ink = [];
  assert.ok(applyInk(ink, { i: 0, c: 1, s: 0, p: [1, 1, 0] }));
  assert.ok(applyInk(ink, { i: 0, c: 1, s: 0, p: [5, 5, 20] }));
  assert.ok(!applyInk(ink, { i: 0, c: 1, s: 0, p: [5, 5, 10] })); // le temps recule
  assert.ok(!applyInk(ink, { i: 3, c: 1, s: 0, p: [5, 5, 30] }));
  assert.ok(!applyInk(ink, { i: 1, c: 99, s: 0, p: [5, 5, 30] }));
  assert.ok(applyInk(ink, { i: 1, c: 2, s: 2, p: [9, 9, 9000] }));
  assert.ok(validStrokes(ink));
  assert.equal(replayOf(ink).duration, 20 + 450);
  assert.ok(applyInk(ink, { undo: true }) && ink.length === 1);
  assert.ok(applyInk(ink, { clear: true }) && ink.length === 0);
  assert.ok(!validStrokes([{ c: 0, s: 0, p: [0, 0, DRAW_MS * 2] }]));
  assert.ok(!validStrokes([{ c: 0, s: 0, p: Array(MAX_NUMBERS + 3).fill(0) }]));
  // le plus gros dessin permis tient dans un message WebSocket (64 000 octets)
  const big = Array.from({ length: 400 }, () => ({ i: 399, c: 13, s: 2, p: Array(MAX_NUMBERS / 400).fill(0).map((_, i) => (i % 3 === 2 ? 59999 : 999)) }));
  assert.ok(validStrokes(big));
  assert.ok(JSON.stringify({ t: 'ink', match: 'x'.repeat(10), turn: 14, ops: big }).length < 64_000);
});

test('serveur : liste privée, dessin en direct, traits réservés aux joueurs', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'gib-'));
  mkdirSync(join(dir, 'gibrouille'));
  writeFileSync(join(dir, 'gibrouille', 'mots.json'), JSON.stringify({ Privé: { 1: Array.from({ length: 9 }, (_, i) => `Secret${'abcdefghi'[i]}`), 2: [], 3: [] } }));
  const app = await startServer({ port: 0, dataDir: dir, inviteCode: 'x' });
  const socks = [];
  try {
    const call = async (path, token, body) => {
      const r = await fetch(`http://localhost:${app.port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
      return { status: r.status, data: await r.json() };
    };
    const users = [];
    for (const name of ['Ana', 'Bob', 'Cleo']) {
      const { data } = await call('/api/profiles', null, { name, pin: '1234', invite: 'x' });
      users.push({ ...data.profile, token: data.token });
    }
    const { data: m } = await call('/api/matches', users[0].token, { game: 'gibrouille', opponent: users[1].id, options: { rounds: 1, mode: 'nous' } });
    const connect = async (u) => {
      const ws = new WebSocket(`ws://localhost:${app.port}/ws`);
      socks.push(ws);
      ws.log = [];
      ws.on('message', (raw) => ws.log.push(JSON.parse(raw)));
      ws.say = (x) => ws.send(JSON.stringify({ match: m.id, ...x }));
      ws.wait = async (f) => {
        for (let i = 0; i < 300; i++, await new Promise((r) => setTimeout(r, 5))) {
          const x = ws.log.find(f);
          if (x) return x;
        }
        assert.fail(`rien reçu : ${f}`);
      };
      await new Promise((r) => ws.on('open', r));
      ws.say({ t: 'hello', token: u.token });
      await ws.wait((x) => x.t === 'welcome');
      ws.say({ t: 'watch' });
      await ws.wait((x) => x.t === 'match' || x.t === 'error');
      return ws;
    };
    const a = await connect(users[0]);
    const { view } = await a.wait((x) => x.t === 'match');
    const [du, gu] = view.task.kind === 'pick' ? users : [users[1], users[0]];
    const D = du === users[0] ? a : await connect(du);
    const G = gu === users[0] ? a : await connect(gu);
    const C = await connect(users[2]);
    const mine = (await D.wait((x) => x.t === 'match')).view.turns[0].options;
    assert.equal(mine[0].th, 'Privé');
    D.say({ t: 'action', action: { type: 'pick', turn: 0, choice: 0 } });
    await G.wait((x) => x.t === 'match' && x.view.turns[0].stage === 'draw');
    G.say({ t: 'ink', turn: 0, ops: [{ i: 0, c: 0, s: 0, p: [1, 1, 1] }] }); // pas son dessin : ignoré
    D.say({ t: 'ink', turn: 0, ops: [{ i: 0, c: 3, s: 0, p: [5, 5, 0] }, { i: 9, c: 3, s: 0, p: [5, 5, 0] }] });
    const seen = await G.wait((x) => x.t === 'ink');
    assert.deepEqual(seen.ops, [{ i: 0, c: 3, s: 0, p: [5, 5, 0] }]);
    const late = await connect(gu); // arrive au milieu
    assert.deepEqual((await late.wait((x) => x.t === 'ink')).all, [{ c: 3, s: 0, p: [5, 5, 0] }]);
    assert.equal((await call(`/api/matches/${m.id}/ink/0`, gu.token)).status, 404); // pas encore fini
    D.say({ t: 'action', action: { type: 'draw', turn: 0, strokes: INK } });
    await G.wait((x) => x.t === 'match' && x.view.turns[0].ink);
    assert.deepEqual((await call(`/api/matches/${m.id}/ink/0`, gu.token)).data.strokes, INK);
    assert.equal((await call(`/api/matches/${m.id}/ink/0`, users[2].token)).status, 404);
    assert.equal((await call(`/api/matches/${m.id}/ink/0`)).status, 401);
    assert.ok(!JSON.stringify(G.log).includes(mine[0].w));
    assert.ok(!C.log.some((x) => x.t === 'ink'));
    G.say({ t: 'action', action: { type: 'guess', turn: 0, text: mine[0].w, at: 100 } });
    await G.wait((x) => x.t === 'match' && x.view.turns[0].word === mine[0].w);
  } finally {
    for (const ws of socks) ws.terminate();
    await app.close();
    rmSync(dir, { recursive: true, force: true });
  }
});
