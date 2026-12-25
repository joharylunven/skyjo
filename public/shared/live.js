// Propositions « on joue en live ? » : la carte qui surgit chez l'autre, et la réponse chez soi.
// Marche sur l'accueil comme au milieu d'une partie d'un autre jeu.

import { h, toast } from './dom.js';

export const matchUrl = (game, id) => `${game.path}?match=${id}`;

/**
 * `matchId` : la partie affichée (null sur l'accueil). `onAccepted(url)` : que faire quand l'autre
 * accepte ; par défaut une carte propose d'y aller, pour ne pas quitter un coup en cours.
 */
export function watchInvites(live, { matchId = null, onAccepted = null } = {}) {
  const cards = new Map(); // clé -> élément
  const drop = (key) => {
    cards.get(key)?.remove();
    cards.delete(key);
  };
  const show = (key, { emoji, title, text, yes, no, onYes, onNo }) => {
    drop(key);
    const el = h(
      'div.live-card',
      { role: 'alert' },
      h('span.live-card-emoji', {}, emoji),
      h('span.live-card-text', {}, h('strong', {}, title), h('small', {}, text)),
      h(
        'div.live-card-actions',
        {},
        h('button', { onClick: () => (drop(key), onNo?.()) }, no),
        h('button.primary', { onClick: () => (drop(key), onYes()) }, yes),
      ),
    );
    cards.set(key, el);
    // une seule pile : plusieurs propositions se suivent sans se recouvrir
    let box = document.querySelector('.live-cards');
    if (!box) document.body.append((box = h('div.live-cards')));
    box.append(el);
  };

  live.on((ev) => {
    // une proposition close pendant une coupure ne doit pas rester affichée : le serveur renvoie les ouvertes
    if (ev.type === 'status' && ev.status !== 'open') for (const key of [...cards.keys()]) if (key.startsWith('in:')) drop(key);
    if (ev.type !== 'message') return;
    const m = ev.msg;
    if (m.t === 'invite' && m.match !== matchId) {
      const answer = (ok) => live.send({ t: 'answer', match: m.match, from: m.from.id, ok });
      show(`in:${m.match}:${m.from.id}`, {
        emoji: m.game.emoji,
        title: `${m.from.name} te propose de jouer en live !`,
        text: `${m.game.name}${m.yourTurn ? ' · c’est à toi' : ''}`,
        yes: 'J’arrive !',
        no: 'Plus tard',
        onYes: () => {
          answer(true);
          location.href = matchUrl(m.game, m.match);
        },
        onNo: () => answer(false),
      });
    }
    if (m.t === 'invite-end') {
      drop(`in:${m.match}:${m.from}`);
      if (m.reason === 'timeout') toast('Pas de réponse cette fois.');
      if (m.reason === 'gone') toast('Trop tard : plus personne en ligne.');
    }
    if (m.t === 'answer') {
      if (!m.ok) return toast(`${m.by.name} : « Plus tard » pour ${m.game.name}.`);
      if (m.match === matchId) return toast(`${m.by.name} arrive !`);
      const url = matchUrl(m.game, m.match);
      if (onAccepted) return onAccepted(url);
      show(`go:${m.match}`, { emoji: m.game.emoji, title: `${m.by.name} t’attend !`, text: m.game.name, yes: 'J’y vais', no: 'Fermer', onYes: () => (location.href = url) });
    }
  });
}
