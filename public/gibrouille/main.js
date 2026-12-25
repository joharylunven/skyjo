// Gibrouille dans la salle de jeux : le serveur arbitre, cette page affiche la vue du joueur.
// URL : /gibrouille/?match=<id>
//
// Le corps de l'écran n'est construit qu'au changement d'étape (`key`) : pendant qu'on dessine ou qu'on
// tape, seules les petites zones autour sont mises à jour, sans couper le trait ni fermer le clavier.

import { api, session as auth, Live, registerServiceWorker } from '/shared/api.js';
import { h, clear, toast } from '/shared/dom.js';
import { lobbyScreen, homeUrl, joinNames, opponentNames, rematchBody } from '/shared/lobby.js';
import { Stickers } from '/shared/reactions.js';
import { watchInvites } from '/shared/live.js';
import { gibrouille as momentsOf } from '/shared/moments.js';
import { DRAW_MS, GUESS_MS, MAX_HINTS, COLORS, ERASER, BRUSHES, LEVELS, applyInk, pointsFor, replayOf } from './engine.js';
import { Paper, pen, thumb } from './paper.js';

const root = document.getElementById('app');
const matchId = new URLSearchParams(location.search).get('match');
const goHome = () => (location.href = homeUrl(matchId));
let stickers; // photos-réactions privées (rien pour la plupart des parties)

const ICONS = {
  back: '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>',
  menu: '<svg viewBox="0 0 24 24"><circle cx="12" cy="5" r="1.4"/><circle cx="12" cy="12" r="1.4"/><circle cx="12" cy="19" r="1.4"/></svg>',
  undo: '<svg viewBox="0 0 24 24"><path d="M9 7L4 12l5 5M4 12h10a5 5 0 0 1 0 10h-2"/></svg>',
  bin: '<svg viewBox="0 0 24 24"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13"/></svg>',
  replay: '<svg viewBox="0 0 24 24"><path d="M5 12a7 7 0 1 0 2.2-5.1M5 4v4h4"/></svg>',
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
  key: null, // étape affichée
  body: null, // { el, update } de l'étape
  sheet: null, // 'menu' | 'rules' | { turn } (dessin de la galerie)
  gallery: false, // partie finie : bilan fermé, galerie visible
  seen: null, // dessins dont on a vu le résultat
};

// ---------------------------------------------------------------------------- mémoire de l'appareil

const memory = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem(`gib.${matchId}.${k}`));
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      v === null ? localStorage.removeItem(`gib.${matchId}.${k}`) : localStorage.setItem(`gib.${matchId}.${k}`, JSON.stringify(v));
    } catch {}
  },
};

// ---------------------------------------------------------------------------- encre

const finished = new Map(); // dessins terminés, une fois téléchargés
const liveInk = { turn: null, strokes: [] }; // dessin de l'autre, en direct

async function inkFor(turn) {
  if (!finished.has(turn)) finished.set(turn, api(`/api/matches/${matchId}/ink/${turn}`).then((r) => r.strokes));
  try {
    return await finished.get(turn);
  } catch (e) {
    finished.delete(turn);
    throw e;
  }
}

function onInk(msg) {
  if (msg.turn !== liveInk.turn) Object.assign(liveInk, { turn: msg.turn, strokes: [] });
  if (msg.all) liveInk.strokes = msg.all;
  for (const op of msg.ops ?? []) applyInk(liveInk.strokes, op);
  app.body?.ink?.(msg.turn);
}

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
      app.view = msg.view;
      app.summary = msg.summary;
      app.pending = false;
      document.title = `Gibrouille · ${opponentNames(msg.summary)}`;
      render();
      if (msg.view) {
        stickers.update(msg.summary);
        stickers.play(momentsOf(msg.events, msg.view), 500);
      }
    } else if (msg.t === 'ink' && msg.match === matchId) onInk(msg);
    else if (msg.t === 'presence' && msg.match === matchId) {
      app.online = msg.online;
      render();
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
  app.key = null;
  clear(root).append(h('main.screen.fatal', {}, h('h2', {}, 'Oups'), h('p', {}, message), h('button.primary', { onClick: goHome }, 'Retour à l’accueil')));
}

const set = (patch) => (Object.assign(app, patch), render());

function send(action) {
  if (app.pending) return false;
  if (!app.live.send({ t: 'action', match: matchId, action })) return toast('Hors connexion : rien n’est parti.', 'error'), false;
  app.pending = true;
  return true;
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
  if (!confirm('Abandonner cette partie ? Elle ne comptera pas dans les scores.')) return;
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
const active = () => app.summary?.status === 'active';
const isHere = (i) => app.online.includes(app.view.players[i].id);
const plural = (n, word) => `${n} ${word}${n > 1 ? 's' : ''}`;
const levelTag = (d) => h('span.level', { class: `d${d}` }, `${LEVELS[d].label} · ${LEVELS[d].points} pts`);
const themeTag = (th) => (th ? h('span.theme', {}, th) : null);

/** Dessins dont je peux voir le résultat : le mien quand tout le monde a joué, celui d'un autre quand j'ai fini. */
const ready = (v, t) => t.ink && (t.stage === 'done' || (t.drawer !== v.me && !!t.guesses[v.me].result));

/** Étape à afficher : d'abord un résultat pas encore vu, sinon ce que j'ai à faire. */
function stepOf(v) {
  // en train de dessiner ou de deviner : un résultat qui tombe attendra
  const [was, n] = (app.key ?? ':').split(':');
  const cur = v.turns[n];
  if (active() && was === 'draw' && cur.stage === 'draw') return { kind: 'draw', turn: +n };
  if (active() && was === 'guess' && (cur.stage === 'draw' || !cur.guesses[v.me].result)) return { kind: 'guess', turn: +n }; // trouvé en direct : on regarde la fin
  const results = v.turns.flatMap((t, i) => (ready(v, t) ? [i] : []));
  if (!app.seen) {
    // appareil qui découvre la partie : seulement le dernier résultat, et rien si elle est finie
    app.seen = memory.get('seen') ?? (active() ? results.slice(0, -1) : results);
    memory.set('seen', app.seen);
  }
  const unseen = results.find((i) => !app.seen.includes(i));
  if (unseen !== undefined && app.summary.status !== 'abandoned') return { kind: 'recap', turn: unseen };
  if (v.phase === 'over' || !active()) return { kind: 'gallery', turn: 0 };
  const { kind, turn } = v.task;
  return { kind: kind === 'watch' ? 'guess' : kind, turn };
}

// ---------------------------------------------------------------------------- choisir son mot

function pickStep(turn) {
  const list = h('div.choices');
  const again = h('button', { onClick: () => send({ type: 'reroll', turn }) }, '🎲 Trois autres mots (une seule fois)');
  return {
    el: h('div.gb-center', {}, h('h1.gb-title', {}, 'À toi de dessiner !'), h('p.notice', {}, 'Choisis ton mot. Plus il est tordu, plus il rapporte.'), list, again),
    update(v) {
      const t = v.turns[turn];
      again.hidden = t.rerolled;
      list.replaceChildren(...t.options.map((o, choice) => h('button.choice', { class: `d${o.d}`, onClick: () => send({ type: 'pick', turn, choice }) }, h('strong', {}, o.w), h('span.tags', {}, levelTag(o.d), themeTag(o.th)))));
    },
  };
}

// ---------------------------------------------------------------------------- dessiner

function drawStep(turn) {
  const saved = memory.get('ink');
  const mine = saved?.turn === turn ? saved : { strokes: [], clock: 0 };
  let clock = mine.clock; // ne tourne qu'à partir du premier trait, écran visible
  let started = mine.strokes.length > 0;
  let sent = false;
  let color = 0;
  let size = 0;
  let queue = []; // gestes à relayer en direct
  const paper = new Paper();
  paper.show(mine.strokes);

  const save = () => memory.set('ink', { turn, strokes: paper.strokes, clock: Math.round(clock) });
  const apply = (op) => {
    const blank = !paper.strokes.length;
    if (!applyInk(paper.strokes, op)) return toast('Plus d’encre ! Efface un peu ou termine.', 'error'), false;
    paper.dirty = true;
    const last = queue.at(-1);
    if (last?.p && op.p && last.i === op.i) last.p.push(...op.p);
    else queue.push(op.p ? { ...op, p: [...op.p] } : op);
    if (blank !== !paper.strokes.length) update(app.view); // « J’ai fini » n'a de sens qu'avec un trait
    return true;
  };
  const canDraw = () => !sent && clock < DRAW_MS;
  pen(paper, {
    tool(down) {
      if (!canDraw()) return null;
      if (down) started = true;
      // l'heure exacte, pas celle de la dernière image : sinon des points se perdent quand l'écran rame
      const last = paper.strokes.at(-1)?.p.at(-1) ?? 0;
      return { c: color, s: size, t: Math.max(last, Math.min(DRAW_MS, Math.round(clock + paper.sinceFrame()))) };
    },
    emit: apply,
  });
  paper.canvas.addEventListener('pointerup', save);

  // tout renvoyer après une coupure : le serveur a pu perdre le fil
  const resend = () => (queue = [{ clear: true }, ...paper.strokes.map((s, i) => ({ i, c: s.c, s: s.s, p: [...s.p] }))]);
  if (mine.strokes.length) resend();
  let sinceFlush = 0;
  const flush = () => {
    if (queue.length && app.live.send({ t: 'ink', match: matchId, turn, ops: queue })) queue = [];
  };

  const submit = () => {
    if (sent) return;
    save();
    sent = send({ type: 'draw', turn, strokes: paper.strokes });
    update(app.view);
  };

  const bar = h('i');
  const time = h('span.gb-time');
  const word = h('strong.gb-word');
  const tags = h('span.tags');
  const says = h('div.gb-says', { 'aria-live': 'polite' });
  const done = h('button.primary.big', { onClick: submit }, 'J’ai fini !');
  const swatches = COLORS.map((c, i) => h('button.swatch', { class: i === ERASER ? 'eraser' : '', style: { '--c': c }, 'aria-label': i === ERASER ? 'Gomme' : `Couleur ${i + 1}`, onClick: () => ((color = i), i === ERASER && size === 0 && (size = 1), tools()) }, i === ERASER ? '🧽' : ''));
  const brushes = BRUSHES.map((b, i) => h('button.brush', { 'aria-label': ['Trait fin', 'Trait moyen', 'Trait épais'][i], onClick: () => ((size = i), tools()) }, h('i', { style: { '--b': `${[5, 11, 22][i]}px` } })));
  const tools = () => {
    swatches.forEach((b, i) => b.setAttribute('aria-pressed', String(i === color)));
    brushes.forEach((b, i) => b.setAttribute('aria-pressed', String(i === size)));
  };
  tools();
  const wipe = () => paper.strokes.length && confirm('Effacer tout le dessin ? Le temps continue.') && apply({ clear: true }) && save();

  paper.onframe = (dt) => {
    if (started && canDraw()) {
      clock = Math.min(DRAW_MS, clock + dt);
      if (clock >= DRAW_MS) {
        toast('Temps écoulé ! ⏰');
        if (paper.strokes.length) submit();
      }
    }
    if (!sent && clock >= DRAW_MS && !paper.strokes.length) {
      clock -= 15_000; // tout effacé au dernier moment : on ne reste pas coincé
      toast('Feuille blanche : 15 secondes de rab !');
    }
    const left = Math.ceil((DRAW_MS - clock) / 1000);
    if (time.textContent !== `${left} s`) time.textContent = `${left} s`;
    bar.style.transform = `scaleX(${1 - clock / DRAW_MS})`;
    bar.classList.toggle('late', left <= 10);
    sinceFlush += dt;
    if (sinceFlush > 120) {
      sinceFlush = 0;
      flush();
    }
  };

  function update(v) {
    const t = v.turns[turn];
    word.textContent = t.word;
    tags.replaceChildren(...[levelTag(t.d), themeTag(t.th)].filter(Boolean));
    const guesses = t.guesses.flatMap((g, p) => (g ? [{ g, p }] : []));
    const lines = guesses.flatMap(({ g, p }) => (g.result === 'found' ? [`${avatarOf(p)} a trouvé ! 🎉`] : g.tries.slice(-3).map((x) => `${avatarOf(p)} « ${x.text} »${x.r === 'near' ? ' 🔥' : x.r === 'part' ? ' 👏' : ''}`)));
    const watching = guesses.filter(({ p }) => isHere(p)).map(({ p }) => nameOf(p));
    says.replaceChildren(...(lines.length ? lines.slice(-3).map((x) => h('span', {}, x)) : [h('small', {}, watching.length ? `👀 ${joinNames(watching)} regarde${watching.length > 1 ? 'nt' : ''} en direct` : started ? 'Dessine, sans écrire de lettres !' : 'Le temps démarre à ton premier trait.')]));
    done.disabled = sent || !paper.strokes.length;
    done.textContent = sent ? 'Envoi…' : clock >= DRAW_MS ? 'Envoyer mon dessin' : 'J’ai fini !';
    // trouvé en direct par tout le monde : inutile de finir
    if (!sent && guesses.every(({ g }) => g.result)) setTimeout(submit, 600);
  }

  return {
    el: h(
      'div.gb-step.drawing',
      {},
      h('div.gb-head', {}, h('div.gb-headline', {}, word, time), tags),
      h('div.gb-bar', {}, bar),
      h('div.gb-stage', {}, paper.canvas),
      says,
      h('div.swatches', {}, swatches),
      h('div.gb-tools', {}, brushes, iconButton('undo', 'Annuler le dernier trait', () => paper.strokes.length && canDraw() && apply({ undo: true }) && save()), iconButton('bin', 'Tout effacer', wipe), done),
    ),
    update,
    reconnected() {
      resend();
      if (paper.strokes.length && (sent || clock >= DRAW_MS)) (sent = false), submit();
    },
    refused() {
      sent = false;
    },
    leave() {
      paper.onframe = null;
      memory.set('ink', null);
    },
  };
}

// ---------------------------------------------------------------------------- deviner

function guessStep(turn) {
  const paper = new Paper();
  let clock = Math.max(memory.get(`clock.${turn}`) ?? 0, app.view.turns[turn].guesses[app.view.me].at);
  let mode = 'wait'; // wait (rien sur la feuille) | live | replay
  let head = 0; // position de la relecture
  let film = null; // { strokes, duration }
  let loading = false;
  let sinceSave = 0;

  const input = h('input.gb-input', { placeholder: 'Ta réponse…', maxlength: 40, autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'send', 'aria-label': 'Ta réponse' });
  const mask = h('div.mask');
  const tags = h('span.tags');
  const worth = h('span.gb-time');
  const bar = h('i');
  const says = h('div.gb-says', { 'aria-live': 'polite' });
  const veil = h('div.gb-veil');
  const hint = h('button.small', { onClick: () => send({ type: 'hint', turn, at: clock }) });
  const giveup = h('button.small.ghost', { onClick: () => confirm('Donner ta langue au chat ? Personne ne marque de points sur ta réponse.') && send({ type: 'giveup', turn, at: clock }) }, '🐱 Je sèche');
  const again = iconButton('replay', 'Revoir le dessin se faire', () => film && ((head = 0), (mode = 'replay')));
  const row = h('div.gb-answer', {}, input);
  const help = h('div.gb-help', {}, hint, giveup);
  const go = () => {
    const text = input.value.trim();
    if (!text) return input.focus();
    if (send({ type: 'guess', turn, text, at: clock })) input.value = '';
  };
  input.addEventListener('keydown', (e) => e.key === 'Enter' && (e.preventDefault(), go()));
  // le bouton ne doit pas fermer le clavier
  const ok = h('button.primary.send', { onClick: go }, 'OK');
  ok.addEventListener('pointerdown', (e) => document.activeElement === input && e.preventDefault());
  row.append(ok);

  async function load() {
    if (film || loading) return;
    loading = true;
    try {
      const strokes = await inkFor(turn);
      film = replayOf(strokes);
      if (mode === 'live') head = Infinity; // déjà suivi en direct
      else if (clock >= film.duration) head = Infinity;
      else head = clock;
      mode = 'replay';
      veil.hidden = true;
    } catch (e) {
      toast(e.message, 'error');
    } finally {
      loading = false;
    }
  }

  function showLive() {
    if (film || liveInk.turn !== turn || !liveInk.strokes.length) return;
    mode = 'live';
    veil.hidden = true;
    paper.show(liveInk.strokes);
    clock = Math.max(clock, Math.min(liveInk.strokes.at(-1).p[2], GUESS_MS));
  }

  paper.onframe = (dt) => {
    if (mode === 'wait') return;
    clock = Math.min(GUESS_MS, clock + dt);
    if (mode === 'replay' && (paper.strokes !== film.strokes || paper.until !== head || head < film.duration)) {
      head = head >= film.duration ? Infinity : head + dt;
      paper.show(film.strokes, head);
    }
    const { d, guesses } = app.view.turns[turn];
    const pts = `${pointsFor(d, clock, guesses[app.view.me].hints)} pts`;
    if (worth.textContent !== pts) worth.textContent = pts;
    bar.style.transform = `scaleX(${1 - clock / GUESS_MS})`;
    sinceSave += dt;
    if (sinceSave > 1000) {
      sinceSave = 0;
      memory.set(`clock.${turn}`, Math.round(clock));
    }
  };

  return {
    el: h(
      'div.gb-step.guessing',
      {},
      h('div.gb-head', {}, h('div.gb-headline', {}, mask, worth), tags),
      h('div.gb-bar', {}, bar),
      h('div.gb-stage', {}, h('div.gb-frame', {}, paper.canvas, veil, again)),
      says,
      row,
      help,
    ),
    update(v) {
      const t = v.turns[turn];
      const g = t.guesses[v.me];
      const artist = nameOf(t.drawer);
      mask.replaceChildren(...(t.mask ?? t.word ?? '').split(' ').map((w) => h('span.mask-word', {}, [...w].map((c) => h('b', { class: c === '_' ? 'blank' : '' }, c === '_' ? '' : c)))));
      mask.setAttribute('aria-label', `Mot à trouver : ${t.mask ?? t.word}`);
      tags.replaceChildren(...[levelTag(t.d), themeTag(t.th), h('span.by', {}, `par ${artist}`)].filter(Boolean));
      hint.textContent = g.hints ? '💡 Encore des lettres' : '💡 Une lettre par mot';
      hint.disabled = g.hints >= MAX_HINTS || !!g.result;
      giveup.hidden = t.stage === 'draw';
      again.hidden = t.stage === 'draw';
      row.hidden = help.hidden = !!g.result; // trouvé en direct : on regarde la fin
      if (g.result === 'found') says.replaceChildren(h('span.good', {}, `Trouvé ! +${g.points} 🎉 ${artist} termine son dessin…`));
      else if (!g.tries.length) says.replaceChildren(h('small', {}, t.stage === 'draw' ? `✏️ ${artist} dessine en direct` : 'Réponds quand tu veux : plus c’est tôt, plus ça rapporte.'));
      else {
        const say = { near: '🔥 Tout près !', part: '👏 Une partie est bonne !', miss: '✗' };
        says.replaceChildren(...g.tries.slice(-3).map((x) => h('span', { class: x.r }, x.r === 'miss' ? `✗ ${x.text}` : `« ${x.text} » ${say[x.r]}`)));
      }
      if (t.ink) load();
      else showLive();
      if (mode === 'wait') veil.replaceChildren(h('span.big-emoji', {}, '✏️'), h('p', {}, t.ink ? 'Le dessin arrive…' : isHere(t.drawer) ? `${artist} va dessiner : regarde bien !` : `${artist} n’a pas fini son dessin.`));
    },
    ink: (n) => n === turn && showLive(),
    reconnected() {},
    leave() {
      paper.onframe = null;
      memory.set(`clock.${turn}`, null);
    },
  };
}

// ---------------------------------------------------------------------------- résultat d'un dessin

/** Papier qui rejoue un dessin terminé ; toucher pour revoir. */
function player(turn) {
  const paper = new Paper();
  let film = null;
  let head = 0;
  inkFor(turn).then(
    (s) => (film = replayOf(s, 250)),
    (e) => toast(e.message, 'error'),
  );
  paper.onframe = (dt) => {
    if (!film || head === Infinity) return;
    head = head > film.duration ? Infinity : head + dt * 3; // en accéléré
    paper.show(film.strokes, head);
  };
  paper.canvas.addEventListener('click', () => film && (head = 0));
  return h('div.gb-frame', {}, paper.canvas, iconButton('replay', 'Revoir', () => film && (head = 0)));
}

function resultLines(v, t) {
  const line = (p, text, pts) => h('li', {}, h('span', {}, `${avatarOf(p)} ${nameOf(p)}`), h('small', {}, text), h('b', {}, `+${pts}`));
  return h(
    'ul.results',
    {},
    t.guesses.map((g, p) => {
      if (!g) return line(p, 'au crayon', t.points);
      if (!g.result) return h('li', {}, h('span', {}, `${avatarOf(p)} ${nameOf(p)}`), h('small', {}, 'cherche encore'), h('b', {}, '…'));
      return line(p, g.result === 'found' ? `trouvé en ${Math.max(1, Math.round(g.at / 1000))} s${g.hints ? ` · ${plural(g.hints, 'indice')}` : ''}` : 'langue au chat 🐱', g.points);
    }),
  );
}

/** Les réponses à côté de la plaque : souvent le meilleur moment. */
function wrongAnswers(t) {
  const wrong = t.guesses.flatMap((g, p) => (g?.tries ?? []).filter((x) => x.r !== 'found').map((x) => `${avatarOf(p)} ${x.text}`));
  return wrong.length ? h('div.wrongs', {}, wrong.slice(-14).map((x) => h('span', {}, x))) : null;
}

async function share(turn) {
  const t = app.view.turns[turn];
  const pic = thumb(document.createElement('canvas'), await inkFor(turn), 1000);
  const blob = await new Promise((ok) => pic.toBlob(ok, 'image/png'));
  const file = new File([blob], 'gibrouille.png', { type: 'image/png' });
  try {
    if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], text: `« ${t.word} », par ${app.view.players[t.drawer].name}` });
    const a = h('a', { href: URL.createObjectURL(blob), download: 'gibrouille.png' });
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) {
    if (e.name !== 'AbortError') toast('Partage impossible ici.', 'error');
  }
}

function recapStep(turn) {
  const info = h('div.recap-info');
  const next = h('button.primary.big', {
    onClick: () => {
      const seen = [...app.seen, turn];
      memory.set('seen', seen);
      set({ seen });
    },
  });
  return {
    el: h('div.gb-step.recap', {}, info, h('div.gb-stage', {}, player(turn)), h('div.recap-more'), next),
    update(v) {
      const t = v.turns[turn];
      const mine = t.drawer === v.me;
      const found = mine ? t.guesses.some((g) => g?.result === 'found') : t.guesses[v.me].result === 'found';
      info.replaceChildren(h('p.notice', {}, mine ? (found ? 'Ton dessin a été reconnu ! 🎨' : 'Personne n’a reconnu… 🙈') : found ? 'Bien vu ! 🎉' : 'C’était…'), h('h1.gb-title', {}, t.word), h('span.tags', {}, levelTag(t.d), themeTag(t.th)));
      this.el.querySelector('.recap-more').replaceChildren(...[resultLines(v, t), wrongAnswers(t)].filter(Boolean));
      const after = v.phase === 'over' ? 'Voir le résultat' : ['pick', 'draw'].includes(v.task.kind) ? 'À moi de dessiner' : v.task.kind === 'guess' ? 'Deviner le suivant' : 'Continuer';
      next.textContent = after;
    },
  };
}

// ---------------------------------------------------------------------------- attente et galerie

function gallery(v) {
  const shown = v.turns.flatMap((t, i) => (ready(v, t) && t.word ? [i] : []));
  if (!shown.length) return null;
  return h(
    'div.gallery',
    {},
    shown.reverse().map((i) => {
      const t = v.turns[i];
      const canvas = document.createElement('canvas');
      inkFor(i).then((s) => thumb(canvas, s), () => {});
      const found = t.guesses.some((g) => g?.result === 'found');
      return h('button.frame', { onClick: () => set({ sheet: { turn: i } }) }, canvas, h('strong', {}, t.word), h('small', {}, `${avatarOf(t.drawer)} ${found ? '✔' : '✗'}`));
    }),
  );
}

function waitStep() {
  const text = h('div.gb-wait');
  const wall = h('div');
  let drawn = -1;
  return {
    el: h('div.gb-step.scroll', {}, text, wall),
    update(v) {
      const names = joinNames(app.summary.awaiting.map((id) => v.players.find((p) => p.id === id)?.name ?? '…'));
      const t = v.turns[v.task.turn];
      text.replaceChildren(h('span.big-emoji', {}, t?.stage === 'pick' ? '🤔' : '⏳'), h('h2', {}, t?.stage === 'pick' ? `${nameOf(t.drawer)} choisit un mot` : `On attend ${names}`), h('p.notice', {}, 'Tu peux fermer : une notification te préviendra.'));
      const n = v.turns.filter((x) => ready(v, x)).length;
      if (n !== drawn) wall.replaceChildren(...[gallery(v)].filter(Boolean));
      drawn = n;
    },
  };
}

function galleryStep() {
  return {
    el: h('div.gb-step.scroll', {}, h('h1.gb-title', {}, 'La galerie 🖼️'), gallery(app.view) ?? h('p.notice', {}, 'Aucun dessin terminé.')),
    update() {},
  };
}

const STEPS = { pick: pickStep, draw: drawStep, guess: guessStep, recap: recapStep, wait: waitStep, gallery: galleryStep };

// ---------------------------------------------------------------------------- feuilles

function sheet(title, content, onClose, cls = '') {
  return h('div.overlay', { class: cls, onClick: (e) => e.target === e.currentTarget && onClose?.() }, h('div.sheet', {}, h('h2', {}, title), ...content.filter(Boolean)));
}
const close = () => set({ sheet: null });

function rulesSheet(v) {
  return sheet(
    'Règles de Gibrouille',
    [
      h(
        'ul.rules',
        {},
        h('li', {}, 'À ton tour, choisis un mot parmi trois, puis dessine-le au doigt en 60 secondes. Le temps démarre au premier trait.'),
        h('li', {}, 'Pas de lettres ni de chiffres sur la feuille, sinon c’est trop facile !'),
        h('li', {}, 'Les autres voient le dessin se faire trait par trait, en direct ou plus tard, et tapent leur réponse. On peut essayer autant qu’on veut.'),
        h('li', {}, `Trouver rapporte 10, 15 ou 20 points selon le mot. Ça baisse avec le temps (moins 60 % en ${GUESS_MS / 1000} s), et chaque indice coûte 20 %.`),
        h('li', {}, v.players.length > 2 ? 'Celui ou celle qui dessine gagne tous les points du mot si les deux autres trouvent, la moitié si une seule personne trouve.' : 'Celui ou celle qui dessine gagne tous les points du mot si l’autre trouve : dessine bien !'),
        h('li', {}, 'Dans une expression, un morceau juste reste affiché. Une petite faute de frappe est pardonnée.'),
      ),
      h('button.primary', { onClick: close }, 'Compris'),
    ],
    close,
  );
}

const menuSheet = () =>
  sheet('Menu', [h('button', { onClick: () => set({ sheet: 'rules' }) }, 'Règles'), h('button', { onClick: goHome }, 'Retour à l’accueil'), active() ? h('button.danger', { onClick: abandon }, 'Abandonner la partie') : null], close);

function drawingSheet(v, turn) {
  const t = v.turns[turn];
  return sheet(t.word, [h('span.tags', {}, levelTag(t.d), themeTag(t.th)), h('div.sheet-paper', {}, player(turn)), resultLines(v, t), wrongAnswers(t), h('div.row', {}, h('button', { style: { flex: 1 }, onClick: () => share(turn) }, 'Envoyer l’image'), h('button.primary', { style: { flex: 1 }, onClick: close }, 'Fermer'))], close);
}

function endSheet(v) {
  const s = app.summary;
  if (s.status === 'abandoned') {
    const who = s.players.find((p) => p?.id === s.abandonedBy)?.name ?? 'Un joueur';
    return sheet('Partie abandonnée', [h('p.notice', {}, `${who} a abandonné. Elle ne compte pas dans les scores.`), h('button.primary.big', { onClick: rematch }, 'Nouvelle partie'), h('button', { onClick: goHome }, 'Accueil')], null, 'round');
  }
  const meWon = v.winners.includes(v.players[v.me].id);
  const title = v.winners.length > 1 ? 'Égalité !' : meWon ? 'Gagné ! 🎉' : `${v.players.find((p) => p.id === v.winners[0]).name} gagne !`;
  const rank = v.scores.map((score, p) => ({ score, p })).sort((a, b) => b.score - a.score);
  return sheet(
    title,
    [
      h('ul.results.final', {}, rank.map(({ score, p }) => h('li', {}, h('span', {}, `${avatarOf(p)} ${nameOf(p)}`), h('small', {}), h('b', {}, `${score} pts`)))),
      h('button.primary.big', { onClick: rematch }, 'Revanche'),
      h('div.row', {}, h('button', { style: { flex: 1 }, onClick: () => set({ gallery: true }) }, 'La galerie 🖼️'), h('button', { style: { flex: 1 }, onClick: goHome }, 'Accueil')),
    ],
    null,
    'round',
  );
}

// ---------------------------------------------------------------------------- rendu

function banner() {
  if (!app.notice) return null;
  return h('div.banner', { class: app.status === 'closed' ? 'error' : 'warn', role: 'alert' }, h('span', {}, app.notice), app.status === 'closed' ? h('button.small', { onClick: goHome }, 'Accueil') : null);
}

const frame = { top: h('div.gb-top'), body: h('div.gb-body'), over: h('div') };
const screen = h('main.gb', {}, frame.top, frame.body);

function top(v) {
  const step = v.phase === 'over' ? v.turns.length : v.turns.filter((t) => t.stage === 'done').length + 1;
  return [
    h('header.topbar', {}, h('span.title', {}, iconButton('back', 'Accueil', goHome), h('span.who', {}, h('strong', {}, `Dessin ${Math.min(step, v.turns.length)}/${v.turns.length}`), h('small', {}, 'Gibrouille'))), iconButton('menu', 'Menu', () => set({ sheet: 'menu' }))),
    h(
      'div.team',
      {},
      v.players.map((p, i) => {
        const on = active() && app.summary.awaiting.includes(p.id);
        return h('div.mate', { class: on ? 'turn' : '' }, h('span.avatar', {}, avatarOf(i), i === v.me ? null : h('span.presence', { class: isHere(i) ? 'on' : '', title: isHere(i) ? 'En ligne' : 'Hors ligne' })), h('strong', {}, nameOf(i)), h('b', {}, v.scores[i]));
      }),
    ),
  ];
}

let wasOpen = false;
let overKey = null;

function render() {
  const v = app.view;
  if (!v) {
    const s = app.summary;
    if (s && s.status !== 'lobby') return fatal('Ce salon a été annulé.');
    clear(root).append(...[banner(), s ? lobbyScreen({ summary: s, meId: app.live.me?.id, onHome: goHome }) : h('div.splash', {}, 'Connexion à la partie…')].filter(Boolean));
    return;
  }
  document.body.dataset.screen = 'game';
  document.body.dataset.game = 'gibrouille';
  if (!screen.isConnected) clear(root).append(screen, frame.over);
  root.querySelector(':scope > .banner')?.remove();
  const note = banner();
  if (note) root.prepend(note);

  const { kind, turn } = stepOf(v);
  const key = `${kind}:${turn}`;
  frame.top.replaceChildren(...top(v));
  screen.dataset.step = kind;
  if (key !== app.key) {
    app.body?.leave?.();
    app.key = key;
    app.body = STEPS[kind](turn);
    frame.body.replaceChildren(app.body.el);
  }
  const open = app.status === 'open';
  if (open && !wasOpen) app.body.reconnected?.();
  if (open && !app.pending) app.body.refused?.();
  wasOpen = open;
  app.body.update(v);

  // les feuilles ne sont refaites que si elles changent (une relecture peut y tourner)
  const ended = kind === 'gallery' && !app.gallery;
  const nextOver = app.sheet ? JSON.stringify(app.sheet) : ended ? `end:${app.summary.status}` : kind === 'gallery' ? 'bilan' : null;
  if (nextOver !== overKey) {
    overKey = nextOver;
    const el = app.sheet === 'menu' ? menuSheet() : app.sheet === 'rules' ? rulesSheet(v) : app.sheet ? drawingSheet(v, app.sheet.turn) : ended ? endSheet(v) : kind === 'gallery' ? h('button.primary.floating', { onClick: () => set({ gallery: false }) }, 'Voir le bilan') : null;
    frame.over.replaceChildren(...[el].filter(Boolean));
  }
}

// Clavier de l'iPhone : l'écran se tasse au-dessus au lieu de glisser dessous.
function fitViewport() {
  const vv = window.visualViewport;
  if (!vv) return;
  document.body.style.setProperty('--vvh', `${Math.round(vv.height)}px`);
  document.body.style.setProperty('--vvt', `${Math.round(vv.offsetTop)}px`);
  document.body.classList.toggle('keyboard', window.innerHeight - vv.height > 140);
}
window.visualViewport?.addEventListener('resize', fitViewport);
window.visualViewport?.addEventListener('scroll', fitViewport);
fitViewport();

boot();
