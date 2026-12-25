// Présence en ligne et propositions « on joue en live ? ».
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { startServer } from '../server/index.js';

let app;
let dir;
const pushed = [];
const P = {};
const open = [];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, token, body) {
  const res = await fetch(`http://localhost:${app.port}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body && JSON.stringify(body),
  });
  return res.json();
}

/** Un téléphone connecté ; `visible: false` = appli en arrière-plan. */
async function phone(who, { visible = true, watch } = {}) {
  const ws = new WebSocket(`ws://localhost:${app.port}/ws`);
  open.push(ws);
  ws.inbox = [];
  ws.on('message', (raw) => ws.inbox.push(JSON.parse(raw)));
  ws.say = (m) => ws.send(JSON.stringify(m));
  ws.take = async (pred, ms = 1500) => {
    for (const end = Date.now() + ms; Date.now() < end; await sleep(5)) {
      const i = ws.inbox.findIndex(pred);
      if (i >= 0) return ws.inbox.splice(0, i + 1).at(-1);
    }
    throw new Error(`rien reçu : ${pred}`);
  };
  await new Promise((r) => ws.on('open', r));
  ws.say({ t: 'hello', token: P[who].token });
  await ws.take((m) => m.t === 'online');
  ws.say({ t: 'visible', visible });
  if (watch) ws.say({ t: 'watch', match: watch });
  return ws;
}
const sees = (who, check = () => true) => (m) => m.t === 'online' && m.players.some((p) => p.id === P[who].id && check(p));
const blind = (who) => (m) => m.t === 'online' && !m.players.some((p) => p.id === P[who].id);
const newMatch = (a, b, game = 'bataille') => call('/api/matches', P[a].token, { game, opponent: P[b].id });

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'arcade-'));
  app = await startServer({ port: 0, dataDir: dir, inviteCode: 'x', liveGrace: 80, inviteTtl: 400, pushSend: async (s, payload) => pushed.push({ to: s.endpoint, ...JSON.parse(payload) }) });
  for (const name of ['Ana', 'Bob', 'Cleo']) {
    const r = await call('/api/profiles', null, { name, pin: '1234', invite: 'x' });
    P[name] = { ...r.profile, token: r.token };
  }
});
after(async () => {
  await app.close();
  rmSync(dir, { recursive: true, force: true });
});
const hangUp = async () => {
  for (const ws of open.splice(0)) ws.terminate();
  await sleep(150);
};

test('présence : appli visible seulement, sans clignoter en changeant de page', async () => {
  const m = await newMatch('Ana', 'Bob');
  const a = await phone('Ana');
  const c = await phone('Cleo');
  let b = await phone('Bob');
  await a.take(sees('Bob', (p) => p.match === null && !p.playing));
  b.close(); // accueil -> partie : la connexion se ferme puis revient
  b = await phone('Bob', { watch: m.id });
  await a.take(sees('Bob', (p) => p.match === m.id));
  assert.ok(!a.inbox.some(blind('Bob')));
  // une personne étrangère à la partie sait qu'il joue, pas à quoi
  await c.take(sees('Bob', (p) => p.playing && p.match === null));
  assert.ok(!JSON.stringify(c.inbox).includes(m.id));
  b.say({ t: 'visible', visible: false });
  await a.take(blind('Bob'));
  b.say({ t: 'visible', visible: true });
  await a.take(sees('Bob'));
  b.close();
  await a.take(blind('Bob'));
  await phone('Bob', { visible: false });
  await sleep(120);
  assert.ok(!a.inbox.some(sees('Bob')));
  await hangUp();
});

test('proposition : acceptée, refusée, croisée, expirée', async () => {
  const m = await newMatch('Ana', 'Bob');
  const other = await newMatch('Bob', 'Cleo', 'petanque');
  const a = await phone('Ana');
  const c = await phone('Cleo');
  const b = await phone('Bob', { watch: other.id }); // en pleine partie d'un autre jeu
  await a.take(sees('Bob'));
  const ask = async () => {
    a.say({ t: 'live', match: m.id });
    assert.deepEqual((await a.take((x) => x.t === 'invited')).to, [P.Bob.id]);
    return b.take((x) => x.t === 'invite');
  };
  const inv = await ask();
  assert.equal(inv.match, m.id);
  assert.equal(inv.from.name, 'Ana');
  assert.equal(inv.game.path, '/bataille/');
  a.say({ t: 'live', match: m.id }); // deuxième appui : pas de deuxième carte
  await a.take((x) => x.t === 'invited');
  assert.ok(!b.inbox.some((x) => x.t === 'invite'));
  c.say({ t: 'answer', match: m.id, from: P.Ana.id, ok: true }); // pas invitée : ignorée
  b.say({ t: 'answer', match: m.id, from: P.Ana.id, ok: false });
  const no = await a.take((x) => x.t === 'answer');
  assert.equal(no.ok, false);
  assert.equal(no.by.name, 'Bob');

  await ask();
  b.say({ t: 'answer', match: m.id, from: P.Ana.id, ok: true });
  assert.equal((await a.take((x) => x.t === 'answer')).ok, true);

  await ask(); // les deux proposent en même temps : c'est d'accord des deux côtés
  b.say({ t: 'live', match: m.id });
  assert.equal((await a.take((x) => x.t === 'answer')).ok, true);
  assert.equal((await b.take((x) => x.t === 'answer')).ok, true);

  await ask();
  assert.equal((await a.take((x) => x.t === 'invite-end')).reason, 'timeout');
  await b.take((x) => x.t === 'invite-end');

  await ask(); // ouvrir la partie soi-même vaut oui
  b.say({ t: 'watch', match: m.id });
  assert.equal((await a.take((x) => x.t === 'answer')).ok, true);
  a.say({ t: 'live', match: m.id }); // déjà sur place : réponse immédiate
  assert.equal((await a.take((x) => x.t === 'answer')).ok, true);

  // Cleo n'a rien vu passer, et ne peut rien proposer sur une partie qui n'est pas la sienne
  assert.ok(!c.inbox.some((x) => ['invite', 'answer', 'invited', 'invite-end'].includes(x.t)));
  c.say({ t: 'live', match: m.id });
  assert.equal((await c.take((x) => x.t === 'error')).code, 'over');
  await hangUp();
});

test('proposition : gardée au changement de page, close avec la partie ou le départ de son auteur', async () => {
  const m = await newMatch('Ana', 'Bob');
  let a = await phone('Ana');
  let b = await phone('Bob');
  await a.take(sees('Bob'));
  a.say({ t: 'live', match: m.id });
  await b.take((x) => x.t === 'invite');
  b.close();
  b = await phone('Bob');
  await b.take((x) => x.t === 'invite');
  await call(`/api/matches/${m.id}/abandon`, P.Ana.token, {});
  await b.take((x) => x.t === 'invite-end');

  const n = await newMatch('Ana', 'Bob');
  a.say({ t: 'live', match: n.id });
  await b.take((x) => x.t === 'invite');
  a.close();
  await b.take((x) => x.t === 'invite-end', 300);
  await hangUp();
});

test('proposition : notification seulement si l’appli n’est pas à l’écran', async () => {
  const m = await newMatch('Ana', 'Bob');
  for (const who of ['Ana', 'Bob']) await call('/api/push/subscribe', P[who].token, { subscription: { endpoint: `https://push.test/${who}`, keys: { p256dh: 'k', auth: 'a' } } });
  const a = await phone('Ana');
  const b = await phone('Bob');
  await a.take(sees('Bob'));
  pushed.length = 0;
  a.say({ t: 'live', match: m.id });
  await b.take((x) => x.t === 'invite');
  assert.equal(pushed.length, 0);
  b.say({ t: 'answer', match: m.id, from: P.Ana.id, ok: false });
  await a.take((x) => x.t === 'answer');
  b.say({ t: 'visible', visible: false });
  a.say({ t: 'live', match: m.id });
  await b.take((x) => x.t === 'invite');
  assert.equal(pushed.length, 1);
  assert.equal(pushed[0].to, 'https://push.test/Bob');
  assert.equal(pushed[0].url, `/bataille/?match=${m.id}`);
  await hangUp();
});
