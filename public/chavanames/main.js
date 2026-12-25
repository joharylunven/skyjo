// Chavanames dans la salle de jeux : le serveur arbitre, cette page affiche la vue du joueur.
// URL : /chavanames/?match=<id>

import { api, session as auth, Live, registerServiceWorker } from '/shared/api.js';
import { h, clear, toast } from '/shared/dom.js';
import { lobbyScreen, homeUrl, joinNames, opponentNames, rematchBody } from '/shared/lobby.js';
import { Stickers } from '/shared/reactions.js';
import { watchInvites } from '/shared/live.js';
import { chavanames as momentsOf } from '/shared/moments.js';
import { clueError, COLS, GREEN, NEUTRAL, TRAP } from './engine.js';

const root = document.getElementById('app');
const matchId = new URLSearchParams(location.search).get('match');
const goHome = () => (location.href = homeUrl(matchId));
let stickers; // photos-réactions privées (rien pour la plupart des parties)

const ICONS = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  history: '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h10"/></svg>',
  menu: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg>',
};
const iconButton = (name, label, onClick) => h('button.icon', { 'aria-label': label, title: label, onClick, innerHTML: ICONS[name] });

const app = {
  live: null,
  status: 'connecting',
  notice: null,
  view: null,
  summary: null,
  online: [],
  pending: false,
  picked: null, // mot touché, pas encore proposé
  count: 2,
  showKey: null, // null : automatique (visible quand c'est mon indice)
  sheet: null, // 'menu' | 'rules' | 'history'
  peek: false,
};

// Le champ de l'indice survit aux rendus : on ne perd ni le texte ni le clavier.
const clueInput = h('input.clue-input', { placeholder: 'Ton indice', maxlength: 20, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'send', 'aria-label': 'Ton indice, en un mot' });
clueInput.addEventListener('keydown', (e) => e.key === 'Enter' && sendClue());

// ---------------------------------------------------------------------------- connexion

function boot() {
  if (!auth.token || !matchId) return goHome();
  registerServiceWorker();
  const live = new Live();
  watchInvites(live, { matchId });
  app.live = live;
  stickers = new Stickers(matchId);
  live.on((ev) => {
    if (ev.type === 'status') {
      app.status = ev.status;
      app.notice = ev.status === 'reconnecting' ? 'Connexion perdue — reconnexion…' : ev.status === 'closed' ? 'Session expirée : reconnectez-vous depuis l’accueil.' : null;
      if (ev.status !== 'open') app.pending = false;
      return render();
    }
    const msg = ev.msg;
    if (msg.t === 'match' && msg.summary.id === matchId) {
      const before = app.view;
      app.view = msg.view;
      app.summary = msg.summary;
      app.pending = false;
      const v = msg.view;
      if (v && (before?.phase !== v.phase || before?.giver !== v.giver)) {
        app.showKey = null;
        app.picked = null;
        if (v.phase === 'clue' && v.giver === v.me && before) clueInput.value = '';
      }
      if (v && app.picked !== null && !canPick(v, app.picked)) app.picked = null;
      document.title = `Chavanames · ${opponentNames(msg.summary)}`;
      render();
      announce(msg.events ?? []);
      if (v) {
        stickers.update(msg.summary);
        stickers.play(momentsOf(msg.events, v, before?.giver), 700);
      }
    } else if (msg.t === 'presence' && msg.match === matchId) {
      app.online = msg.online;
      if (document.activeElement !== clueInput) render(); // ne pas fermer le clavier pour une pastille
    } else if (msg.t === 'error') {
      app.pending = false;
      if (['not_found', 'forbidden'].includes(msg.code)) return fatal(msg.message);
      if (msg.code !== 'auth') toast(msg.message, 'error');
      render();
    }
  });
  live.watch(matchId);
  render();
}

function fatal(message) {
  clear(root).append(h('main.screen.fatal', {}, h('h2', {}, 'Oups'), h('p', {}, message), h('button.primary', { onClick: goHome }, 'Retour à l’accueil')));
}

const set = (patch) => (Object.assign(app, patch), render());

function send(action) {
  if (app.pending) return;
  if (!app.live.send({ t: 'action', match: matchId, action })) return toast('Hors connexion : rien n’est parti.', 'error');
  app.pending = true;
  render();
}

function sendClue() {
  const v = app.view;
  const err = clueError(clueInput.value, v.words.filter((_, i) => !v.found[i]));
  if (err) return toast(err, 'error');
  clueInput.blur();
  send({ type: 'clue', word: clueInput.value.trim(), count: app.count });
}

async function rematch() {
  try {
    const m = await api('/api/matches', { method: 'POST', body: rematchBody(app.summary) });
    location.href = `${m.path}?match=${m.id}`;
  } catch (e) {
    toast(e.message, 'error');
  }
}

async function abandon() {
  if (!confirm('Abandonner cette partie pour tout le monde ?')) return;
  try {
    await api(`/api/matches/${matchId}/abandon`, { method: 'POST' });
    goHome();
  } catch (e) {
    toast(e.message, 'error');
  }
}

// ---------------------------------------------------------------------------- état lisible

const nameOf = (i) => (i === app.view.me ? 'Toi' : app.view.players[i].name);
const avatarOf = (i) => app.summary?.players?.find((p) => p?.id === app.view.players[i].id)?.avatar ?? '🙂';
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const guessers = (v) => v.players.map((_, i) => i).filter((i) => i !== v.giver);
const amGuessing = (v) => v.phase === 'guess' && v.giver !== v.me;
const canPick = (v, i) => amGuessing(v) && !v.found[i] && !v.misses[i].includes(v.giver);
const active = () => app.summary?.status === 'active';
const keyVisible = (v) => app.showKey ?? v.giver === v.me;

function announce(events) {
  const e = events.find((x) => x.type === 'guess');
  const clue = events.find((x) => x.type === 'clue');
  if (clue && clue.giver !== app.view.me) navigator.userActivation?.hasBeenActive && navigator.vibrate?.(30);
  if (!e) return;
  const text = { [GREEN]: `✔ ${e.word} : bien vu !`, [NEUTRAL]: `${e.word} : neutre, le tour passe`, [TRAP]: `💀 ${e.word} : c’était un piège !` }[e.result];
  document.querySelector('.cn-flash')?.remove();
  const el = h('div.cn-flash', { class: `r-${e.result}`, role: 'status' }, text);
  document.body.append(el);
  setTimeout(() => el.remove(), 2200);
}

// ---------------------------------------------------------------------------- morceaux d'écran

function clueZone(v) {
  if (v.phase === 'over') return h('div.clue-zone', {}, h('strong.clue-text', {}, v.won ? 'Tous les mots sont trouvés 🎉' : v.reason === 'trap' ? 'Perdu : un piège 💀' : 'Perdu : plus d’indices ⌛'));
  if (v.phase === 'guess')
    return h(
      'div.clue-zone',
      { class: amGuessing(v) ? 'mine' : '' },
      h('div.clue-line', {}, h('strong.clue-text', {}, v.clue.word), h('span.clue-count', {}, v.clue.count)),
      h('small', {}, `Indice de ${v.giver === v.me ? 'toi' : nameOf(v.giver)}${v.hits ? ` · ${plural(v.hits, 'trouvé')}` : ''}`),
    );
  if (v.giver !== v.me) return h('div.clue-zone', {}, h('strong', {}, `${nameOf(v.giver)} cherche un indice…`), h('small', {}, 'Tu devineras juste après.'));
  const number = h('b', { 'aria-live': 'polite' }, app.count);
  const step = (d) => () => {
    app.count = Math.max(1, Math.min(9, app.count + d));
    number.textContent = app.count;
  };
  // garder le clavier ouvert quand on règle le nombre
  const keep = (e) => e.preventDefault();
  const stepper = (label, d, text) => {
    const b = h('button.step', { 'aria-label': label, onClick: step(d) }, text);
    b.addEventListener('pointerdown', keep);
    b.addEventListener('mousedown', keep);
    return b;
  };
  return h(
    'div.clue-zone.mine',
    {},
    h('small', {}, 'À toi : un mot, et le nombre de mots verts visés'),
    h('div.clue-form', {}, clueInput, h('div.stepper', {}, stepper('Moins', -1, '−'), number, stepper('Plus', 1, '+')), h('button.primary.send', { disabled: app.pending || app.status !== 'open', onClick: sendClue }, 'OK')),
  );
}

function cell(v, i) {
  const showKey = keyVisible(v) && v.phase !== 'over';
  const pickable = active() && canPick(v, i);
  const missed = v.misses[i];
  const cls = [];
  if (v.found[i]) cls.push('found');
  else if (v.phase === 'over') {
    if (v.keys.some((k) => k[i] === GREEN)) cls.push('k-g');
    else if (v.keys.some((k) => k[i] === TRAP)) cls.push('k-x');
  } else if (showKey) cls.push(`k-${v.key[i]}`);
  else if (v.phase === 'guess' && missed.includes(v.giver)) cls.push('missed');
  if (v.phase === 'over' && v.reason === 'trap' && v.history.at(-1).guesses.at(-1).index === i) cls.push('boom');
  if (app.picked === i) cls.push('picked');
  if (pickable) cls.push('tap');
  const voters = v.votes.map((x, p) => (x === i ? p : -1)).filter((p) => p >= 0);
  const word = v.words[i];
  const state = v.found[i] ? 'trouvé' : showKey ? { g: 'vert', x: 'piège', n: 'neutre' }[v.key[i]] : '';
  return h(
    'button.cell',
    { class: cls.join(' '), style: { '--n': Math.max(5, word.length) }, dataset: { i }, 'aria-label': [word, state].filter(Boolean).join(', '), 'aria-pressed': pickable ? String(app.picked === i) : null, onClick: pickable ? () => set({ picked: app.picked === i ? null : i }) : null },
    h('span.word', {}, word),
    voters.length ? h('span.votes', {}, voters.map((p) => avatarOf(p))) : null,
    !v.found[i] && missed.length && !cls.includes('missed') ? h('span.miss-mark', { title: `Neutre pour ${joinNames(missed.map(nameOf))}` }, missed.map((p) => avatarOf(p))) : null,
    cls.includes('k-x') ? h('span.trap', {}, '💀') : null,
  );
}

function bottomBar(v) {
  if (v.phase === 'over' || !active()) return null;
  const locked = app.pending || app.status !== 'open';
  const toggle = h('button.key-toggle', { 'aria-pressed': String(keyVisible(v)), onClick: () => set({ showKey: !keyVisible(v) }) }, keyVisible(v) ? 'Cacher ma clé' : 'Voir ma clé');
  if (!amGuessing(v)) {
    const text = v.phase === 'guess' ? `${joinNames(guessers(v).map(nameOf))} ${guessers(v).length > 1 ? 'cherchent' : 'cherche'}…` : v.giver === v.me ? 'Verts : à faire deviner. 💀 : à éviter !' : `${plural(v.turnsLeft, 'indice')} avant la fin`;
    return h('div.bottom', {}, h('p.hint', {}, text), toggle);
  }
  const trio = v.players.length > 2;
  const partner = guessers(v).find((g) => g !== v.me);
  const theirs = trio ? v.votes[partner] : null;
  const mine = v.votes[v.me];
  const { picked } = app;
  let hint = 'Touche un mot, puis valide.';
  if (trio) {
    if (theirs === 'stop') hint = `${nameOf(partner)} propose d’arrêter là.`;
    else if (theirs !== null) hint = `${nameOf(partner)} propose « ${v.words[theirs]} ».`;
    else if (mine !== null) hint = `Ta proposition est partie : on attend ${nameOf(partner)}.`;
    else hint = `Mettez-vous d’accord : ${nameOf(partner)} et toi devez choisir le même mot.`;
  }
  const label = picked === null ? 'Choisis un mot' : !trio || theirs === picked ? `Révéler « ${v.words[picked]} »` : `Proposer « ${v.words[picked]} »`;
  return h(
    'div.bottom',
    {},
    h('p.hint', {}, hint),
    h(
      'div.row',
      {},
      h('button.primary.go', { disabled: locked || picked === null || (picked === mine && theirs !== picked), onClick: () => send({ type: 'vote', index: picked }) }, label),
      v.hits ? h('button.stop', { disabled: locked || mine === 'stop', onClick: () => send({ type: 'vote', index: 'stop' }) }, trio && theirs !== 'stop' ? 'Proposer d’arrêter' : 'On s’arrête') : null,
    ),
    toggle,
  );
}

function team(v) {
  return h(
    'div.team',
    {},
    v.players.map((p, i) => {
      const here = i === v.me || app.online.includes(p.id);
      const role = v.phase === 'over' ? '' : i === v.giver ? (v.phase === 'clue' ? 'réfléchit' : 'fait deviner') : v.phase === 'guess' ? 'devine' : '';
      const on = active() && app.summary.awaiting.includes(p.id);
      return h('div.mate', { class: on ? 'turn' : '' }, h('span.avatar', {}, avatarOf(i), i === v.me ? null : h('span.presence', { class: here ? 'on' : '', title: here ? 'En ligne' : 'Hors ligne' })), h('span.mate-text', {}, h('strong', {}, nameOf(i)), h('small', {}, role)));
    }),
  );
}

// ---------------------------------------------------------------------------- feuilles

function sheet(title, content, onClose, cls = '') {
  return h('div.overlay', { class: cls, onClick: (e) => e.target === e.currentTarget && onClose?.() }, h('div.sheet', {}, h('h2', {}, title), ...content));
}
const close = () => set({ sheet: null });

function historySheet(v) {
  const mark = { [GREEN]: '✔', [NEUTRAL]: '–', [TRAP]: '💀' };
  return sheet(
    'Indices donnés',
    [
      v.history.length
        ? h(
            'ol.clues',
            {},
            [...v.history].reverse().map((c) => h('li', {}, h('strong', {}, `${c.word} · ${c.count}`), h('small', {}, ` ${avatarOf(c.giver)} ${nameOf(c.giver)}`), h('p', {}, c.guesses.length ? c.guesses.map((g) => `${mark[g.result]} ${v.words[g.index]}`).join('   ') : 'en cours…'))),
          )
        : h('p.notice', {}, 'Aucun indice pour l’instant.'),
      h('button.primary', { onClick: close }, 'Fermer'),
    ],
    close,
  );
}

function rulesSheet(v) {
  const trio = v.players.length > 2;
  return sheet(
    'Règles de Chavanames',
    [
      h(
        'ul.rules',
        {},
        h('li', {}, `Vous jouez ensemble : trouvez les ${v.target} mots verts avant de manquer d’indices.`),
        h('li', {}, 'Chacun a sa clé secrète sur les mêmes 20 mots : des verts à faire deviner et deux pièges 💀. Les clés sont différentes !'),
        h('li', {}, 'À ton tour, donne un indice pour ta clé : un seul mot, et le nombre de mots visés. Pas de mot de la grille ni de la même famille.'),
        h('li', {}, trio ? 'Les deux autres devinent. Un mot n’est révélé que s’ils proposent tous les deux le même.' : 'L’autre touche un mot puis valide pour le révéler.'),
        h('li', {}, 'Vert : on peut continuer ou s’arrêter. Neutre : le tour passe. Piège 💀 : perdu tout de suite.'),
        h('li', {}, 'Un mot neutre pour l’un peut être vert pour un autre : l’avatar dans le coin rappelle la clé sur laquelle il a été tenté.'),
        h('li', {}, 'Pas besoin d’être là en même temps : chacun joue quand il peut, une notification prévient quand c’est à toi.'),
      ),
      h('button.primary', { onClick: close }, 'Compris'),
    ],
    close,
  );
}

function menuSheet() {
  return sheet(
    'Menu',
    [h('button', { onClick: () => set({ sheet: 'rules' }) }, 'Règles'), h('button', { onClick: goHome }, 'Retour à l’accueil'), active() ? h('button.danger', { onClick: abandon }, 'Abandonner la partie') : null].filter(Boolean),
    close,
  );
}

function endSheet(v) {
  const s = app.summary;
  if (s.status === 'abandoned') {
    const who = s.players.find((p) => p?.id === s.abandonedBy)?.name ?? 'Un joueur';
    return sheet('Partie abandonnée', [h('p.notice', {}, `${who} a abandonné.`), h('button.primary.big', { onClick: rematch }, 'Nouvelle partie'), h('button', { onClick: goHome }, 'Accueil')], null, 'round');
  }
  const text = v.won ? `Les ${v.target} mots trouvés, avec ${plural(v.turnsLeft, 'indice')} en réserve.` : `${v.reason === 'trap' ? 'Vous avez touché un piège.' : 'Plus d’indices.'} ${v.foundCount} mots trouvés sur ${v.target}.`;
  return sheet(
    v.won ? 'Gagné ! 🎉' : v.reason === 'trap' ? 'Aïe, un piège 💀' : 'Presque… ⌛',
    [h('p.notice', {}, text), h('button.primary.big', { onClick: rematch }, 'Rejouer'), h('div.row', {}, h('button', { style: { flex: 1 }, onClick: () => set({ peek: true }) }, 'Voir la grille'), h('button', { style: { flex: 1 }, onClick: goHome }, 'Accueil'))],
    null,
    'round',
  );
}

// ---------------------------------------------------------------------------- rendu

function banner() {
  if (!app.notice) return null;
  return h('div.banner', { class: app.status === 'closed' ? 'error' : 'warn', role: 'alert' }, h('span', {}, app.notice), app.status === 'closed' ? h('button.small', { onClick: goHome }, 'Accueil') : null);
}

function render() {
  const v = app.view;
  if (!v) {
    const s = app.summary;
    if (s && s.status !== 'lobby') return fatal('Ce salon a été annulé.');
    clear(root).append(...[banner(), s ? lobbyScreen({ summary: s, meId: app.live.me?.id, onHome: goHome }) : h('div.splash', {}, 'Connexion à la partie…')].filter(Boolean));
    return;
  }
  document.body.dataset.screen = 'game';
  document.body.dataset.game = 'chavanames';
  const typing = document.activeElement === clueInput;
  const nodes = [
    banner(),
    h(
      'main.screen.cn',
      {},
      h(
        'header.topbar',
        {},
        h('span.title', {}, iconButton('back', 'Accueil', goHome), h('span.who', {}, h('strong', {}, `${v.foundCount}/${v.target} mots`), h('small', {}, `${plural(v.turnsLeft, 'indice')} restant${v.turnsLeft > 1 ? 's' : ''}`))),
        h('span.tools', {}, iconButton('history', 'Indices donnés', () => set({ sheet: 'history' })), iconButton('menu', 'Menu', () => set({ sheet: 'menu' }))),
      ),
      team(v),
      clueZone(v),
      h('div.words', { style: { '--cols': COLS } }, v.words.map((_, i) => cell(v, i))),
      bottomBar(v),
    ),
  ];
  const ended = v.phase === 'over' || app.summary.status === 'abandoned';
  if (ended && !app.peek) nodes.push(endSheet(v));
  else if (ended) nodes.push(h('button.primary.floating', { onClick: () => set({ peek: false }) }, 'Voir le bilan'));
  if (app.sheet === 'menu') nodes.push(menuSheet());
  if (app.sheet === 'rules') nodes.push(rulesSheet(v));
  if (app.sheet === 'history') nodes.push(historySheet(v));
  clear(root).append(...nodes.filter(Boolean));
  if (typing && clueInput.isConnected) clueInput.focus({ preventScroll: true });
}

boot();
