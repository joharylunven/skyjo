// Parties à 3 sur le serveur : salon, lien commun, tours sans être ensemble, reconnexion, secret, statistiques.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';

let app;
let dir;
const sent = [];
const users = [];
const INVITE = 'code';

async function call(path, token, body) {
  const res = await fetch(`http://localhost:${app.port}${path}`, { method: body ? 'POST' : 'GET', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body && JSON.stringify(body) });
  return { status: res.status, data: await res.json() };
}

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'arcade-trio-'));
  app = await startServer({ port: 0, dataDir: dir, inviteCode: INVITE, pushSend: async (sub, payload) => sent.push({ to: sub.endpoint.split('/').at(-1), ...JSON.parse(payload) }) });
  for (const name of ['Ana', 'Ben', 'Cleo', 'Dan']) {
    const { data } = await call('/api/profiles', null, { name, pin: '1234', invite: INVITE });
    users.push({ ...data.profile, token: data.token });
    await call('/api/push/subscribe', data.token, { subscription: { endpoint: `https://push.example/${name}`, keys: { p256dh: 'p', auth: 'a' } } });
  }
});
after(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});

/** Client WebSocket minimal qui garde le dernier message de chaque sorte. */
function client(user, matchId) {
  return new Promise((ok) => {
    const ws = new WebSocket(`ws://localhost:${app.port}/ws`);
    const c = { ws, last: {}, all: [], send: (m) => ws.send(JSON.stringify(m)), act: (action) => c.send({ t: 'action', match: matchId, action }) };
    ws.on('open', () => c.send({ t: 'hello', token: user.token }));
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      c.last[m.t] = m;
      c.all.push(m);
      if (m.t === 'welcome') c.send({ t: 'watch', match: matchId });
      if (m.t === 'match' || m.t === 'error') ok(c);
    });
  });
}
async function until(cond, what = 'condition') {
  for (let i = 0; i < 200; i++) {
    if (cond()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail(`attente dépassée : ${what}`);
}
const idle = () => new Promise((r) => setTimeout(r, 40));

test('création : nombre de joueurs contrôlé, les autres jeux restent à 2', async () => {
  const [a, b, c] = users;
  const make = (body) => call('/api/matches', a.token, body);
  assert.equal((await make({ game: 'petanque', seats: 3, opponents: [b.id, c.id] })).status, 400);
  assert.equal((await make({ game: 'skyjojo', seats: 4, opponents: [b.id, c.id] })).status, 400);
  assert.equal((await make({ game: 'skyjojo', seats: 3, opponents: [b.id, b.id] })).status, 400);
  assert.equal((await make({ game: 'skyjojo', seats: 3, opponents: [a.id] })).status, 400);
  assert.equal((await make({ game: 'skyjojo', seats: 2, opponents: [] })).status, 400);
  assert.equal((await make({ game: 'skyjojo' })).status, 400);
  const hub = (await call('/api/hub')).data.games;
  assert.deepEqual(hub.filter((g) => g.maxPlayers === 3).map((g) => g.id), ['skyjojo', 'chavanames', 'gibrouille']);
  const direct = await make({ game: 'skyjojo', seats: 3, opponents: [b.id, c.id] });
  assert.equal(direct.data.status, 'active');
  await call(`/api/matches/${direct.data.id}/abandon`, a.token, {});
});

test('salon à 3 : même lien pour tous, démarrage au troisième, complet ensuite', async () => {
  const [a, b, c, d] = users;
  sent.length = 0;
  const { data: m } = await call('/api/matches', a.token, { game: 'skyjojo', seats: 3, opponents: [b.id] });
  assert.equal(m.status, 'lobby');
  assert.match(sent.find((x) => x.to === 'Ben').body, /invite à une partie à 3/);
  const wa = await client(a, m.id);
  const wc = await client(c, m.id); // arrive par le lien, sans être dans la partie
  const wd = await client(d, m.id);
  assert.equal(wc.last.match.view, null);
  assert.equal(wc.last.match.summary.status, 'lobby');
  wa.act({ type: 'reveal', index: 0 });
  await until(() => wa.last.error?.code === 'lobby');
  // Ben libère sa place, puis revient
  await call(`/api/matches/${m.id}/abandon`, b.token, {});
  assert.equal(app.matches.get(m.id).players.length, 1);
  await call(`/api/matches/${m.id}/join`, b.token, {});
  const joined = await call(`/api/matches/${m.id}/join`, c.token, {});
  assert.equal(joined.data.status, 'active');
  assert.deepEqual(app.matches.get(m.id).state.players.map((p) => p.name), ['Ana', 'Ben', 'Cleo']);
  await until(() => wa.last.match.view && wc.last.match.view, 'les vues arrivent');
  await until(() => wd.last.error?.code === 'forbidden', 'le quatrième est prévenu');
  assert.ok(!wd.all.some((x) => x.view));
  assert.equal((await call(`/api/matches/${m.id}/join`, d.token, {})).status, 409);
  assert.equal((await call(`/api/matches/${m.id}`, d.token)).status, 403);
  for (const w of [wa, wc, wd]) w.ws.close();
});

test('à 3, chacun joue quand il veut : tours successifs sans les autres, notifications, reconnexion', async () => {
  const [a, b, c] = users;
  const { data: m } = await call('/api/matches', a.token, { game: 'skyjojo', seats: 3, opponents: [b.id, c.id] });
  const state = () => app.matches.get(m.id).state;
  // chacun retourne ses 2 cartes seul en ligne, puis s'en va
  for (const u of users.slice(0, 3)) {
    const w = await client(u, m.id);
    w.act({ type: 'reveal', index: 0 });
    w.act({ type: 'reveal', index: 1 });
    const i = state().players.findIndex((p) => p.id === u.id);
    await until(() => state().players[i].grid[1].up);
    w.ws.terminate();
    await idle();
  }
  assert.equal(state().phase, 'play');
  // deux tours de table, un seul joueur connecté à la fois
  const order = [];
  for (let k = 0; k < 6; k++) {
    const i = state().turn;
    const u = users.find((x) => x.id === state().players[i].id);
    order.push(i);
    const w = await client(u, m.id);
    await until(() => w.last.match?.view);
    const view = w.last.match.view;
    assert.equal(view.me, i);
    assert.deepEqual(view.players[i].grid.map((x) => x?.up), state().players[i].grid.map((x) => x?.up), 'il retrouve sa grille');
    sent.length = 0;
    w.act({ type: 'takeDiscard' });
    w.act({ type: 'swap', index: 2 + Math.floor(k / 3) });
    await until(() => state().turn !== i, 'le tour passe');
    assert.equal(w.last.error, undefined);
    const next = users.find((x) => x.id === state().players[state().turn].id);
    await until(() => sent.some((n) => n.to === next.name && /à toi/.test(n.body)), 'le suivant est prévenu');
    assert.ok(!sent.some((n) => n.to !== next.name), 'et lui seul');
    w.ws.terminate();
    await idle();
  }
  assert.deepEqual(order.slice(1), order.slice(0, -1).map((i) => (i + 1) % 3));
  await call(`/api/matches/${m.id}/abandon`, a.token, {});
});

test('statistiques : les parties à 3 et en équipe ne faussent pas les face à face', async () => {
  const [a, b, c] = users;
  const finish = async (body, result) => {
    const { data } = await call('/api/matches', a.token, body);
    Object.assign(app.matches.get(data.id), { status: 'finished', result, finishedAt: Date.now() });
  };
  await finish({ game: 'skyjojo', seats: 3, opponents: [b.id, c.id] }, { winners: [b.id], scores: {} });
  await finish({ game: 'skyjojo', opponent: b.id }, { winners: [a.id], scores: {} });
  await finish({ game: 'chavanames', opponent: b.id }, { coop: true, winners: [a.id, b.id], scores: {} });
  const { rivals, groups, history } = (await call('/api/stats', a.token)).data;
  assert.deepEqual(rivals.map((r) => [r.played, r.wins, r.losses]), [[1, 1, 0]]);
  assert.deepEqual(groups.map((g) => [g.game, g.players, g.played, g.wins]).sort(), [['chavanames', 2, 1, 1], ['skyjojo', 3, 1, 0]]);
  assert.equal(history.length, 3);
});

test('« Rejouer » par plusieurs joueurs : une seule nouvelle partie', async () => {
  const { rematchBody } = await import('../public/shared/lobby.js');
  const summary = async (id, u) => (await call(`/api/matches/${id}`, u.token)).data;
  const replay = async (id, u) => (await call('/api/matches', u.token, rematchBody(await summary(id, u)))).data.id;
  for (const game of ['chavanames', 'skyjojo', 'gibrouille', 'bataille', 'petanque', 'minigolf']) {
    const team = ['chavanames', 'skyjojo', 'gibrouille'].includes(game) ? users.slice(0, 3) : users.slice(0, 2);
    const [a, ...others] = team;
    const opponents = others.map((u) => u.id);
    const first = (await call('/api/matches', a.token, { game, seats: team.length, opponents })).data.id;
    const end = (id) => call(`/api/matches/${id}/abandon`, a.token, {});
    await end(first);

    const second = await Promise.all(team.map((u) => replay(first, u)));
    assert.equal(new Set(second).size, 1, `${game} : tous dans la même partie`);
    assert.notEqual(second[0], first);

    // la revanche est finie, quelqu'un traîne encore sur l'écran de fin d'avant : toujours une seule partie
    await end(second[0]);
    const third = [await replay(first, others[0]), await replay(second[0], a)];
    assert.equal(third[0], third[1], game);
    assert.ok(!second.includes(third[0]));

    // une partie lancée depuis l'accueil reste une nouvelle partie
    const fresh = (await call('/api/matches', a.token, { game, seats: team.length, opponents })).data.id;
    assert.notEqual(fresh, third[0]);
  }
});
