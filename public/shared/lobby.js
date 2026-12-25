// Salon d'attente commun aux jeux à 3 : qui est là, le lien à partager, prendre ou libérer une place.

import { api, session } from './api.js';
import { h, toast } from './dom.js';

/** Page d'accueil ; sans session, on revient à la partie une fois connecté. */
export const homeUrl = (matchId) => (matchId && !session.token ? `/?next=${encodeURIComponent(location.pathname + location.search)}` : '/');

/** « Jo et Jadouille » */
export const joinNames = (names) => (names.length > 1 ? `${names.slice(0, -1).join(', ')} et ${names.at(-1)}` : names[0] ?? '');
export const opponentNames = (summary) => joinNames((summary?.opponents ?? []).map((p) => p?.name ?? '?'));

/** Corps de la requête « même partie, mêmes joueurs ». Si l'autre a déjà relancé, le serveur renvoie sa partie. */
export const rematchBody = (s) =>
  ({ game: s.game, options: s.options, rematchOf: s.id, ...(s.seats > 2 ? { seats: s.seats, opponents: s.opponents.map((p) => p.id) } : { opponent: s.opponent.id }) });

async function share(url, text) {
  if (navigator.share) {
    try {
      return await navigator.share({ title: 'Jojo Arcade', text, url });
    } catch (e) {
      if (e.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(url);
    toast('Lien copié : envoie-le aux autres joueurs.');
  } catch {
    prompt('Copie ce lien :', url);
  }
}

export function lobbyScreen({ summary, meId, onHome }) {
  const url = `${location.origin}${summary.path}?match=${summary.id}`;
  const member = summary.players.some((p) => p.id === meId);
  const mine = summary.createdBy === meId;
  const post = (path) => api(`/api/matches/${summary.id}/${path}`, { method: 'POST' });
  const join = () => post('join').catch((e) => toast(e.message, 'error')); // l'écran suit par le temps réel
  const leave = async () => {
    if (!confirm(mine ? 'Annuler ce salon ?' : 'Quitter ce salon ?')) return;
    try {
      await post('abandon');
      onHome();
    } catch (e) {
      toast(e.message, 'error');
    }
  };
  const free = summary.seats - summary.players.length;
  return h(
    'main.screen.lobby',
    {},
    h('div.lobby-title', {}, h('span.lobby-emoji', {}, summary.emoji), h('h1', {}, summary.gameName), h('p.tagline', {}, `Partie à ${summary.seats} · il manque ${free} joueur${free > 1 ? 's' : ''}`)),
    h(
      'div.lobby-seats',
      {},
      Array.from({ length: summary.seats }, (_, i) => {
        const p = summary.players[i];
        return h('div.lobby-seat', { class: p ? '' : 'free' }, h('span.lobby-avatar', {}, p?.avatar ?? '…'), h('span', {}, p ? p.name : 'Place libre'), p?.id === meId ? h('small', {}, 'toi') : null);
      }),
    ),
    member ? h('button.primary.big', { onClick: () => share(url, `Rejoins ma partie de ${summary.gameName} !`) }, 'Envoyer le lien de la partie') : h('button.primary.big', { onClick: join }, 'Rejoindre la partie'),
    h('p.small.lobby-note', {}, member ? 'Le même lien marche pour tout le monde. Un nouveau joueur a aussi besoin du code d’invitation pour créer son profil. La partie commence dès que tout le monde est là.' : 'La partie commence dès que toutes les places sont prises.'),
    h('div.row', {}, h('button', { style: { flex: 1 }, onClick: onHome }, 'Accueil'), member ? h('button.danger', { style: { flex: 1 }, onClick: leave }, mine ? 'Annuler le salon' : 'Quitter') : null),
  );
}
