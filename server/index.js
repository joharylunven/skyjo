// Serveur de la salle de jeux : fichiers statiques, API JSON et WebSocket temps réel.
// Variables d'environnement : PORT (8080), DATA_DIR (./data), INVITE_CODE (obligatoire pour créer
// un profil), HUB_NAME, PUBLIC_URL (adresse publique, sert de contact pour les notifications push).

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Store } from './store.js';
import { Auth, AuthError, AVATARS } from './auth.js';
import { Matches, MatchError } from './matches.js';
import { loadGames, describeGame } from './games/index.js';
import { Push } from './push.js';
import { Reactions } from './reactions.js';
import { LiveRoom } from './live.js';
import { InkRelay } from './ink.js';
import { BOTS, botInfo, ensureBotProfiles, BotRunner } from './bots.js';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
};

export async function startServer({ port = 8080, dataDir, inviteCode, hubName = 'Jojo Arcade', publicDir, pushSubject, pushSend, botDelay = 1500, liveGrace, inviteTtl } = {}) {
  publicDir = resolve(publicDir ?? fileURLToPath(new URL('../public/', import.meta.url)));
  dataDir ??= fileURLToPath(new URL('../data/', import.meta.url));
  const store = new Store(dataDir);
  const reactions = new Reactions(dataDir);
  const auth = new Auth(store, { inviteCode });
  const games = await loadGames({ dataDir });
  const matches = new Matches(store, auth, games);
  const push = new Push(store, { subject: pushSubject, send: pushSend });
  ensureBotProfiles(store);
  const bots = new BotRunner(matches, { delay: botDelay });

  // ------------------------------------------------------------------ HTTP

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
    res.end(body);
  };
  const json = (res, status, data) => send(res, status, JSON.stringify(data), { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store' });

  const readBody = (req) =>
    new Promise((ok, ko) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > 32_000) {
          ko(new AuthError(413, 'Requête trop grosse.'));
          req.destroy();
        } else chunks.push(c);
      });
      req.on('end', () => {
        try {
          ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {});
        } catch {
          ko(new AuthError(400, 'JSON invalide.'));
        }
      });
      req.on('error', ko);
    });

  const clientIp = (req) => String(req.headers['x-forwarded-for'] ?? req.socket.remoteAddress ?? '').split(',')[0].trim();
  const bearer = (req) => (req.headers.authorization ?? '').replace(/^Bearer\s+/i, '') || null;

  async function api(req, res, url) {
    const path = url.pathname.replace(/\/+$/, '');
    const method = req.method;
    const me = auth.authenticate(bearer(req));
    const needMe = () => {
      if (!me) throw new AuthError(401, 'Connectez-vous.');
      return me;
    };

    if (path === '/api/hub' && method === 'GET') {
      return json(res, 200, { name: hubName, avatars: AVATARS, profiles: auth.listProfiles(), games: [...games.values()].map((g) => ({ ...describeGame(g), bots: BOTS.filter((b) => b.game === g.id).map(botInfo) })), me });
    }
    if (path === '/api/profiles' && method === 'POST') return json(res, 201, auth.createProfile(await readBody(req), clientIp(req)));
    if (path === '/api/login' && method === 'POST') return json(res, 200, auth.login(await readBody(req), clientIp(req)));
    if (path === '/api/logout' && method === 'POST') {
      auth.logout(bearer(req));
      return json(res, 200, { ok: true });
    }
    if (path === '/api/matches' && method === 'GET') return json(res, 200, matches.listFor(needMe().id));
    if (path === '/api/matches' && method === 'POST') {
      const m = matches.create(await readBody(req), needMe().id);
      return json(res, 201, matches.summary(m, me.id));
    }
    const abandon = path.match(/^\/api\/matches\/([a-f0-9]+)\/abandon$/);
    if (abandon && method === 'POST') return json(res, 200, matches.summary(matches.abandon(abandon[1], needMe().id), me.id));
    const join = path.match(/^\/api\/matches\/([a-f0-9]+)\/join$/);
    if (join && method === 'POST') return json(res, 200, matches.summary(matches.join(join[1], needMe().id), me.id));
    const stickers = path.match(/^\/api\/matches\/([a-f0-9]+)\/reactions$/);
    if (stickers && method === 'GET') {
      const { id } = needMe();
      const m = matches.get(stickers[1]);
      return json(res, 200, { photos: m ? await reactions.forMatch(m, id) : [] });
    }
    const drawing = path.match(/^\/api\/matches\/([a-f0-9]+)\/ink\/(\d{1,2})$/);
    if (drawing && method === 'GET') {
      const { id } = needMe();
      const m = matches.get(drawing[1]);
      const strokes = m?.players.includes(id) && m.state ? games.get(m.game).ink?.(m.state, Number(drawing[2])) : null;
      return strokes ? json(res, 200, { strokes }) : json(res, 404, { error: 'Dessin introuvable.' });
    }
    const sticker = path.match(/^\/api\/reactions\/([a-z0-9-]+)$/);
    if (sticker && method === 'GET') {
      const image = await reactions.image(sticker[1], needMe().id);
      if (!image) return json(res, 404, { error: 'Route inconnue.' });
      // jamais gardée par le navigateur : un autre profil peut se connecter ensuite sur le même téléphone
      return send(res, 200, image, { 'Content-Type': 'image/webp', 'Cache-Control': 'no-store' });
    }
    const one = path.match(/^\/api\/matches\/([a-f0-9]+)$/);
    if (one && method === 'GET') {
      const m = matches.get(one[1]);
      if (!m) throw new MatchError(404, 'not_found', 'Partie introuvable.');
      matches.view(m.id, needMe().id);
      return json(res, 200, matches.summary(m, me.id));
    }
    if (path === '/api/stats' && method === 'GET') return json(res, 200, matches.stats(needMe().id));
    if (path === '/api/push' && method === 'GET') {
      const { id } = needMe();
      return json(res, 200, { publicKey: push.publicKey, devices: push.subs.filter((s) => s.profileId === id).length });
    }
    if (path === '/api/push/subscribe' && method === 'POST') {
      const ok = push.subscribe(needMe().id, (await readBody(req)).subscription);
      return json(res, ok ? 200 : 400, ok ? { ok } : { error: 'Abonnement invalide.' });
    }
    if (path === '/api/push/unsubscribe' && method === 'POST') {
      push.unsubscribe(String((await readBody(req)).endpoint ?? ''), needMe().id);
      return json(res, 200, { ok: true });
    }
    if (path === '/api/push/test' && method === 'POST') {
      await push.notify(needMe().id, { title: '🔔 Notifications activées', body: 'Tu seras prévenu·e quand ce sera ton tour de jouer.', url: '/', tag: 'test' });
      return json(res, 200, { ok: true });
    }
    return json(res, 404, { error: 'Route inconnue.' });
  }

  async function serveStatic(req, res, url) {
    let rel = decodeURIComponent(url.pathname);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = normalize(join(publicDir, rel));
    if (!file.startsWith(publicDir)) return send(res, 403, 'Interdit');
    try {
      const info = await stat(file);
      if (info.isDirectory()) {
        res.writeHead(301, { Location: `${url.pathname}/` });
        return res.end();
      }
      const body = await readFile(file);
      const ext = extname(file);
      send(res, 200, body, {
        'Content-Type': MIME[ext] ?? 'application/octet-stream',
        // le service worker gère le hors-ligne ; le navigateur revalide toujours
        'Cache-Control': ext === '.png' ? 'public, max-age=86400' : 'no-cache',
        ...(rel === '/sw.js' ? { 'Service-Worker-Allowed': '/' } : {}),
      });
    } catch {
      send(res, 404, 'Introuvable', { 'Content-Type': 'text/plain; charset=utf-8' });
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      if (url.pathname.startsWith('/api/')) return await api(req, res, url);
      if (url.pathname === '/healthz') return json(res, 200, { ok: true });
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Méthode non autorisée');
      return await serveStatic(req, res, url);
    } catch (e) {
      if (e instanceof AuthError || e instanceof MatchError) return json(res, e.status, { error: e.message, code: e.code });
      console.error(e);
      return json(res, 500, { error: 'Erreur interne.' });
    }
  });

  // ------------------------------------------------------------------ WebSocket
  //   client -> { t: 'hello', token } | { t: 'watch', match } | { t: 'action', match, action, id }
  //             | { t: 'visible', visible } | { t: 'live', match } | { t: 'answer', match, from, ok } (voir live.js)
  //             | { t: 'ink', match, turn, ops } (dessin en direct, voir ink.js)
  //   serveur -> { t: 'welcome', me } | { t: 'match', summary, view, events } | { t: 'matches' }
  //              | { t: 'presence', match, online } | { t: 'error', code, message, id }

  const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64_000 });
  const clients = new Set();

  const sendWs = (ws, msg) => ws.readyState === ws.OPEN && ws.send(JSON.stringify(msg));

  const room = new LiveRoom({ clients, matches, auth, push, send: sendWs, grace: liveGrace, ttl: inviteTtl });

  const ink = new InkRelay({ clients, games, send: sendWs });

  function pushMatch(ws, match, events) {
    sendWs(ws, { t: 'match', summary: matches.summary(match, ws.me.id), view: matches.view(match.id, ws.me.id), events });
  }

  /** Joueurs de la partie qui ont son écran ouvert en ce moment. */
  const onlineIn = (match) => match.players.filter((id) => [...clients].some((c) => c.watching === match.id && c.me.id === id && !c.hidden));

  function presence(matchId) {
    const match = matches.get(matchId);
    if (!match) return;
    const online = onlineIn(match);
    for (const c of clients) if (c.watching === matchId) sendWs(c, { t: 'presence', match: matchId, online });
  }

  matches.onChange((match, events, meta) => {
    notifyPlayers(match, meta);
    if (match.status !== 'active') room.closeMatch(match.id);
    ink.check(match);
    bots.check(match);
    for (const c of clients) {
      if (!c.me) continue;
      if (!match.players.includes(c.me.id)) {
        // quelqu'un regarde le salon avec le lien, sans avoir (encore) pris de place
        if (c.watching !== match.id) continue;
        if (match.status === 'lobby') pushMatch(c, match, events);
        else {
          c.watching = null;
          sendWs(c, { t: 'error', code: 'forbidden', message: match.status === 'active' ? 'Trop tard : la partie est complète.' : 'Ce salon a été annulé.' });
        }
        continue;
      }
      if (c.watching === match.id) pushMatch(c, match, events);
      else sendWs(c, { t: 'matches' });
    }
    if (meta.joined) presence(match.id); // le nouveau venu compte tout de suite comme présent
  });

  // ------------------------------------------------------------------ notifications

  /** Un joueur a-t-il l'appli ouverte et visible (accueil ou partie) ? Alors pas de notification. */
  const isLooking = (profileId) => [...clients].some((c) => c.me?.id === profileId && !c.hidden && c.readyState === c.OPEN);

  function notifyPlayers(match, { actor, awaitingBefore = [], created = false, joined = false } = {}) {
    const game = games.get(match.game);
    const awaiting = matches.awaiting(match);
    const actorName = auth.getProfile(actor)?.name ?? 'Ton adversaire';
    const label = match.status === 'active' ? game.status(match.state).label : '';
    for (const pid of match.players) {
      if (pid === actor || !push.hasDevice(pid) || isLooking(pid)) continue;
      let body = null;
      if (created) body = match.status === 'lobby' ? `${actorName} t’invite à une partie à ${match.seats}.` : `${actorName} te lance une partie${match.players.length > 2 ? ' à 3' : ''}. À toi de jouer !`;
      else if (joined) body = match.status === 'active' ? `${actorName} a rejoint : la partie commence !` : null;
      else if (match.status === 'finished') {
        const w = match.result?.winners ?? [];
        if (match.result?.coop) body = w.length ? 'Gagné, tous ensemble ! 🎉' : 'Perdu cette fois… On retente ?';
        else if (match.players.length > 2) {
          const names = w.map((id) => auth.getProfile(id)?.name).join(' et ');
          body = !w.includes(pid) ? `${names} ${w.length > 1 ? 'ont' : 'a'} gagné cette fois… Revanche ?` : w.length > 1 ? 'Égalité en tête !' : 'Tu as gagné la partie à 3 ! 🎉';
        } else body = w.length !== 1 ? `Égalité avec ${actorName} !` : w[0] === pid ? `Tu as gagné contre ${actorName} ! 🎉` : `${actorName} a gagné cette fois… Revanche ?`;
      } else if (match.status === 'abandoned') body = `${actorName} a abandonné la partie.`;
      else if (awaiting.includes(pid) && !awaitingBefore.includes(pid)) body = `${actorName} a joué : à toi ! · ${label}`;
      if (!body) continue;
      const badge = matches.listFor(pid).filter((m) => m.status === 'active' && m.yourTurn).length;
      push.notify(pid, { title: `${game.emoji} ${game.name}`, body, url: `${game.path}?match=${match.id}`, tag: match.id, badge }).catch((e) => console.warn(e));
    }
  }

  wss.on('connection', (ws) => {
    ws.alive = true;
    ws.on('pong', () => (ws.alive = true));
    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      try {
        if (msg.t === 'hello') {
          ws.me = auth.authenticate(msg.token);
          if (!ws.me) return sendWs(ws, { t: 'error', code: 'auth', message: 'Session expirée : reconnectez-vous.' });
          clients.add(ws);
          sendWs(ws, { t: 'welcome', me: ws.me });
          return room.welcome(ws);
        }
        if (!ws.me) return sendWs(ws, { t: 'error', code: 'auth', message: 'Connectez-vous.' });
        if (msg.t === 'visible') {
          ws.hidden = !msg.visible; // appli en arrière-plan : les notifications reprennent
          room.update(ws.me.id);
          if (ws.watching) presence(ws.watching);
          return;
        }
        if (msg.t === 'watch') {
          const match = matches.get(String(msg.match));
          if (!match) throw new MatchError(404, 'not_found', 'Partie introuvable.');
          matches.view(match.id, ws.me.id); // vérifie que le joueur en fait partie
          const before = ws.watching;
          ws.watching = match.id;
          pushMatch(ws, match, [{ type: 'resync' }]);
          ink.welcome(ws, match);
          if (before && before !== match.id) presence(before);
          room.update(ws.me.id);
          room.arrived(match.id, ws.me.id);
          return presence(match.id);
        }
        if (msg.t === 'live') {
          const match = matches.get(String(msg.match));
          if (!match?.players.includes(ws.me.id) || match.status !== 'active') throw new MatchError(409, 'over', 'Cette partie n’est plus en cours.');
          return room.propose(match, ws.me.id);
        }
        if (msg.t === 'answer') return room.answer(String(msg.match), String(msg.from), ws.me.id, msg.ok === true);
        if (msg.t === 'ink') {
          const match = matches.get(String(msg.match));
          if (match?.players.includes(ws.me.id)) ink.receive(ws, match, msg);
          return;
        }
        if (msg.t === 'action') {
          matches.act(String(msg.match), ws.me.id, msg.action);
          return;
        }
      } catch (e) {
        if (e instanceof MatchError || e instanceof AuthError) return sendWs(ws, { t: 'error', code: e.code ?? 'error', message: e.message, id: msg.id });
        console.error(e);
        sendWs(ws, { t: 'error', code: 'internal', message: 'Erreur interne.', id: msg.id });
      }
    });
    ws.on('close', () => {
      clients.delete(ws);
      if (ws.watching) presence(ws.watching);
      if (ws.me) room.update(ws.me.id);
    });
  });

  // Battement de cœur : les connexions mobiles mortes sont fermées (le client se reconnecte).
  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) {
        ws.terminate();
        continue;
      }
      ws.alive = false;
      ws.ping();
    }
  }, 25_000);

  await new Promise((ok) => server.listen(port, ok));
  bots.scanAll(); // parties contre un robot interrompues par un redémarrage
  const close = async () => {
    clearInterval(heartbeat);
    room.close();
    bots.closed = true;
    for (const ws of wss.clients) ws.terminate();
    await new Promise((ok) => server.close(ok));
    store.flush();
  };
  return { server, store, auth, matches, push, port: server.address().port, close };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const inviteCode = process.env.INVITE_CODE;
  if (!inviteCode) console.warn('⚠ INVITE_CODE non défini : impossible de créer des profils.');
  const app = await startServer({
    port: Number(process.env.PORT ?? 8080),
    dataDir: process.env.DATA_DIR,
    inviteCode,
    hubName: process.env.HUB_NAME,
    pushSubject: process.env.PUSH_SUBJECT || process.env.PUBLIC_URL,
  });
  console.log(`Salle de jeux sur http://localhost:${app.port}`);
  const stop = async () => {
    await app.close();
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
}
