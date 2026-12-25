// Autocollants-photos qui surgissent aux moments forts. Le serveur ne fournit des photos que pour les
// parties des deux profils concernés (server/reactions.js) : pour tous les autres, la liste est vide
// et rien ne s'affiche. Quand les faire apparaître : voir moments.js.

import { api, session } from './api.js';
import { h } from './dom.js';

const SHOW_MS = 2600;
const DUO_MS = 5200;
const QUIET_MS = 9000; // entre deux petits moments
const NUDGE_MS = 35000; // toujours pas joué : l'autre s'impatiente

const pick = (list) => list[Math.floor(Math.random() * list.length)];
// si personne n'a de photo pour cette humeur, la plus proche
const NEAR = { miam: 'fier', touche: 'choc', choc: 'rate', rate: 'defaite', mefiant: 'attente', attente: 'moquerie', moquerie: 'attaque', attaque: 'victoire', fier: 'victoire' };
const BITS = { attaque: '😈🔥💥', moquerie: '😏😜👅', victoire: '🎉🏆✨', fier: '✨😎👏', defaite: '😭💧🫠', rate: '💨🙈💦', touche: '💥🩹😵', choc: '😱❗⚡', miam: '🍣🥢😋', mefiant: '🤨❓👀', attente: '💤⏳😴', egalite: '❤️🤝✨' };
const HELLO = ['Alors, on a peur ? 😏', 'Je t’attendais…', 'Prépare-toi à souffrir 😇', 'À toi de jouer 😈', 'Fais-toi plaisir, ça va pas durer.'];

const readAsDataUrl = (blob) =>
  new Promise((ok, ko) => {
    const r = new FileReader();
    r.onload = () => ok(r.result);
    r.onerror = ko;
    r.readAsDataURL(blob);
  });

export class Stickers {
  constructor(matchId) {
    this.matchId = matchId;
    this.photos = [];
    this.summary = null;
    this.queue = [];
    this.current = null;
    this.lastAt = 0;
    this.lastId = {};
    this.ready = null;
    // toucher l'écran renvoie l'autocollant : il ne doit jamais gêner un coup
    addEventListener('pointerdown', () => (this.dismiss(), this.nudgeLater()), { capture: true, passive: true });
  }

  async load() {
    if (!session.token) return;
    const { photos } = await api(`/api/matches/${this.matchId}/reactions`);
    await Promise.all(
      photos.map(async (p) => {
        const res = await fetch(`/api/reactions/${p.id}`, { headers: { Authorization: `Bearer ${session.token}` } });
        if (res.ok) this.photos.push({ ...p, src: await readAsDataUrl(await res.blob()) });
      }),
    );
  }

  /** À chaque nouvelle de la partie. `last` : moments du dernier coup adverse, montrés en arrivant. */
  async update(summary, last = () => []) {
    const first = !this.summary;
    this.summary = summary;
    this.nudgeLater();
    if (!first) return;
    // au premier affichage de la partie (pas dans le salon : on ne sait pas encore qui joue)
    this.ready = this.load().catch(() => {}); // jamais bloquant pour le jeu
    await this.ready;
    if (!this.photos.length) return;
    if (summary.status === 'finished') return; // le bilan suffit : pas de rediffusion à chaque visite
    if (summary.status !== 'active' || !summary.yourTurn) return;
    const moments = last();
    this.play(moments.length ? moments : [{ who: this.other(), mood: 'moquerie', text: HELLO }]);
  }

  me() {
    return this.summary.players.findIndex((p) => p?.id !== this.summary.opponent?.id);
  }
  other() {
    return 1 - this.me();
  }

  nudgeLater() {
    clearTimeout(this.nudge);
    if (!this.summary?.yourTurn || this.summary.status !== 'active') return;
    this.nudge = setTimeout(() => {
      if (!document.hidden) this.play([{ who: this.other(), mood: 'attente', text: ['Zzz… c’est à toi 😴', 'Tu joues ou bien ?', 'Allô ?'] }]);
    }, NUDGE_MS);
  }

  photo(who, mood) {
    const id = this.summary.players[who]?.id;
    for (let k = mood, n = 0; k && n < 10; k = NEAR[k], n++) {
      const all = this.photos.filter((p) => p.who === id && p.moods.includes(k));
      if (!all.length) continue;
      const fresh = all.filter((p) => p.id !== this.lastId[who]);
      const p = pick(fresh.length ? fresh : all);
      this.lastId[who] = p.id;
      return p;
    }
    return null;
  }

  async play(moments = [], delay = 0) {
    if (!moments.length) return;
    await this.ready;
    if (!this.photos.length || !this.summary) return;
    if (delay) await new Promise((r) => setTimeout(r, delay));
    for (const x of moments) {
      if (x.minor && (this.current || this.queue.length || Date.now() - this.lastAt < QUIET_MS)) continue;
      const scene = this.scene(x);
      if (!scene) continue;
      if (x.duo || x.both) {
        // la fin de partie passe devant tout le reste
        this.queue = [];
        this.dismiss();
      }
      this.queue.push(scene);
    }
    this.queue.splice(0, Math.max(0, this.queue.length - 3)); // jamais en retard sur la partie
    this.next();
  }

  scene(x) {
    const one = (who, mood, text) => {
      const photo = this.photo(who, mood);
      return photo && { photo, mood, text: pick(text), side: who === this.me() ? 'right' : 'left' };
    };
    if (x.duo) {
      const [w, l] = x.duo;
      const cast = [one(w, 'victoire', ['Yes ! 🏆', 'Et c’est gagné !', 'Trop facile 😎']), one(l, 'defaite', ['Revanche. Tout de suite.', 'C’est de la triche…', 'J’avais la lumière dans les yeux.'])];
      return { cast: cast.filter(Boolean), ms: DUO_MS };
    }
    if (x.both) {
      const together = x.both === 'egalite' && this.photos.filter((p) => p.who === 'both');
      if (together?.length) return { cast: [{ photo: pick(together), mood: 'egalite', text: pick(x.text ?? ['Égalité ! On est faits pour jouer ensemble ❤️']), side: 'center' }], ms: DUO_MS };
      return { cast: [0, 1].map((i) => one(i, x.both === 'egalite' ? 'fier' : x.both, x.text ?? ['Oups…', 'On refait ?'])).filter(Boolean), ms: DUO_MS };
    }
    const c = one(x.who, x.mood, x.text);
    return c && { cast: [c], ms: SHOW_MS };
  }

  next() {
    if (this.current || !this.queue.length) return;
    const { cast, ms } = this.queue.shift();
    if (!cast.length) return this.next();
    const el = h('div.rx', { 'aria-hidden': 'true', class: cast.length > 1 ? 'duo' : '' }, cast.map((c) => this.figure(c)));
    document.body.append(el);
    this.lastAt = Date.now();
    this.current = { el, timer: setTimeout(() => this.dismiss(), ms) };
  }

  figure({ photo, mood, text, side }) {
    const bits = [...new Intl.Segmenter('fr', { granularity: 'grapheme' }).segment(BITS[mood] ?? '✨')].map((s) => s.segment);
    return h(
      'div.rx-fig',
      { class: `${side} ${photo.from === 'top' ? 'top' : ''} m-${mood}` },
      h('img', { src: photo.src, alt: '' }),
      h('span.rx-say', {}, photo.say ?? text),
      Array.from({ length: 7 }, (_, i) => h('i', { style: { '--x': `${(Math.random() * 2 - 1).toFixed(2)}`, '--d': `${(i * 0.09).toFixed(2)}s`, '--r': `${Math.round(Math.random() * 80 - 40)}deg` } }, bits[i % bits.length])),
    );
  }

  dismiss() {
    const { current } = this;
    if (!current) return;
    this.current = null;
    clearTimeout(current.timer);
    current.el.classList.add('out');
    setTimeout(() => (current.el.remove(), this.next()), 260);
  }
}
