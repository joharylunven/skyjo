// Photos-réactions : privées entre deux profils, et déclenchées aux bons moments.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer } from '../server/index.js';
import { ending, skyjo, bataille, petanque, minigolf, chavanames } from '../public/shared/moments.js';

let app;
let dir;
const u = [];
const get = (path, user) => fetch(`http://localhost:${app.port}${path}`, { headers: user ? { Authorization: `Bearer ${user.token}` } : {} });
const post = async (path, user, body) => (await fetch(`http://localhost:${app.port}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(user ? { Authorization: `Bearer ${user.token}` } : {}) }, body: JSON.stringify(body) })).json();
const photosOf = async (m, user) => (await (await get(`/api/matches/${m.id}/reactions`, user)).json()).photos;
const write = (data) => writeFileSync(join(dir, 'reactions', 'reactions.json'), typeof data === 'string' ? data : JSON.stringify(data));

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'arcade-reac-'));
  mkdirSync(join(dir, 'reactions'));
  writeFileSync(join(dir, 'reactions', 'a-rit.webp'), 'IMAGE');
  writeFileSync(join(dir, 'reactions', 'oubliee.webp'), 'IMAGE');
  app = await startServer({ port: 0, dataDir: dir, inviteCode: 'x' });
  for (const name of ['Ana', 'Ben', 'Cleo']) {
    const d = await post('/api/profiles', null, { name, pin: '1234', invite: 'x' });
    u.push({ ...d.profile, token: d.token });
  }
  write({ members: [u[0].id, u[1].id], photos: [{ id: 'a-rit', who: u[0].id, moods: ['attaque'] }, { id: '../db', who: u[0].id, moods: ['x'] }] });
});
after(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

test('photos : seulement pour les deux profils, seulement dans leurs parties à deux', async () => {
  const [a, b, c] = u;
  const duo = await post('/api/matches', a, { game: 'petanque', opponent: b.id });
  const withC = await post('/api/matches', a, { game: 'petanque', opponent: c.id });
  const trio = await post('/api/matches', a, { game: 'skyjojo', seats: 3, opponents: [b.id, c.id] });
  assert.deepEqual((await photosOf(duo, a)).map((p) => p.id), ['a-rit']);
  assert.deepEqual((await photosOf(duo, b)).map((p) => p.id), ['a-rit']);
  for (const [m, who] of [[duo, c], [withC, a], [withC, c], [trio, a], [trio, b], [trio, c]]) assert.deepEqual(await photosOf(m, who), []);
  assert.equal((await get(`/api/matches/${duo.id}/reactions`)).status, 401);
  // l'image elle-même
  const ok = await get('/api/reactions/a-rit', b);
  assert.equal(ok.status, 200);
  assert.equal(ok.headers.get('cache-control'), 'no-store');
  assert.equal(await ok.text(), 'IMAGE');
  assert.equal((await get('/api/reactions/a-rit')).status, 401);
  assert.equal((await get('/api/reactions/a-rit', c)).status, 404);
  assert.equal((await get('/api/reactions/oubliee', a)).status, 404, 'pas dans la liste');
  assert.equal((await get('/api/reactions/..%2fdb', a)).status, 404);
  for (const p of ['/data/reactions/a-rit.webp', '/reactions/a-rit.webp', '/../data/reactions/a-rit.webp']) assert.equal((await get(p, a)).status, 404);
});

test('photos : liste absente, abîmée ou douteuse = rien du tout', async () => {
  const [a, b] = u;
  const duo = await post('/api/matches', a, { game: 'petanque', opponent: b.id });
  for (const bad of ['{', '{}', { members: [a.id], photos: [] }, { members: [a.id, a.id], photos: [{ id: 'a-rit', who: a.id, moods: [] }] }, { members: [a.id, b.id, u[2].id], photos: [{ id: 'a-rit', who: a.id, moods: [] }] }]) {
    write(bad);
    assert.deepEqual(await photosOf(duo, a), []);
    assert.equal((await get('/api/reactions/a-rit', a)).status, 404);
  }
});

test('moments : fin de partie, sale coup, égalité, et rien quand il ne se passe rien', () => {
  const players = [{ id: 'a' }, { id: 'b' }];
  assert.deepEqual(ending(['b'], players), [{ duo: [1, 0] }]);
  assert.deepEqual(ending(['a', 'b'], players), [{ both: 'egalite' }]);
  assert.deepEqual(ending(['a'], [...players, { id: 'c' }]), []);
  const moods = (list) => list.map((x) => (x.duo ? `duo${x.duo}` : x.both ?? `${x.who}:${x.mood}`));

  const n = (value) => ({ kind: 'number', value });
  assert.deepEqual(moods(skyjo([{ type: 'swap', player: 1, card: n(4), old: n(-2), wasUp: false }], { players })), ['1:choc']);
  assert.deepEqual(moods(skyjo([{ type: 'column', player: 0 }, { type: 'finish', player: 0 }], { players })), ['0:fier', '0:attaque']);
  assert.deepEqual(moods(skyjo([{ type: 'flip', player: 0, card: { kind: 'eye', value: 10 } }, { type: 'turn', player: 1 }], { players })), []);
  const round = (r, phase, winners) => skyjo([{ type: 'roundEnd', result: r }], { players, phase, winners });
  assert.deepEqual(moods(round({ scores: [20, 12], doubled: [true, false], finisher: 0 }, 'roundOver')), ['0:defaite']);
  assert.deepEqual(moods(round({ scores: [3, 12], doubled: [false, false], finisher: 0 }, 'roundOver')), ['0:moquerie']);
  assert.deepEqual(moods(round({ scores: [3, 12], doubled: [false, false], finisher: 0 }, 'gameOver', ['a'])), ['duo0,1']);

  assert.deepEqual(moods(bataille([{ type: 'shot', by: 1, result: 'sunk' }], { players })), ['1:attaque', '0:touche']);
  assert.deepEqual(moods(bataille([{ type: 'shot', by: 1, result: 'sunk' }, { type: 'over' }], { players, winner: 1 })), ['duo1,0']);
  assert.deepEqual(moods(petanque({ player: 0, result: 'carreau' }, [{ type: 'throw' }], { players })), ['0:attaque', '1:choc']);
  assert.deepEqual(moods(petanque({ player: 0, result: 'boule' }, [], { players })), []);
  assert.deepEqual(moods(petanque({ player: 0, result: 'point' }, [{ type: 'meneDone', winner: 1, points: 3 }], { players })), ['1:moquerie']);
  const golf = { players, pars: [3], phase: 'play', winners: ['a'] };
  assert.deepEqual(moods(minigolf({ player: 1, hole: 0, strokes: 1, result: 'hole' }, golf)), ['1:fier']);
  assert.deepEqual(moods(minigolf({ player: 1, hole: 0, strokes: 2, result: 'water' }, golf)), ['1:rate']);
  assert.deepEqual(moods(minigolf({ player: 1, hole: 0, strokes: 3, result: 'hole' }, { ...golf, phase: 'over' })), ['duo0,1']);
  assert.deepEqual(moods(chavanames([{ type: 'guess', result: 'x' }, { type: 'over', won: false, reason: 'trap' }], { players }, 0)), ['1:choc', '0:defaite']);
  assert.deepEqual(moods(chavanames([{ type: 'guess', result: 'n' }], { players }, 0)), ['0:mefiant']);
  assert.deepEqual(chavanames([{ type: 'guess', result: 'x' }], { players: [...players, { id: 'c' }] }, 0), []);
});
