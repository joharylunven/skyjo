// Règles du jeu.

import { h } from './dom.js';
import { cardEl } from './cards.js';

/** Cartes spéciales de la partie, avec leur dessin et leur effet. */
function specialCards(cfg, view) {
  return view.addons
    .map((id) => cfg.modules[id])
    .filter(Boolean)
    .map((mod) => {
      const own = mod.ui?.rule?.(view);
      const kind = Object.keys(mod.ui?.faces ?? {})[0];
      const card = own ? { kind: 'number', value: 13 } : { kind, value: 0 };
      return h('div.special', {}, cardEl(card), h('p', {}, h('strong', {}, own?.name ?? mod.name), ' : ', own?.text ?? mod.description));
    });
}

export function rulesDialog({ cfg, view, onClose }) {
  const trio = view.players.length > 2;
  const specials = specialCards(cfg, view);
  return h(
    'div.overlay',
    { onClick: (e) => e.target === e.currentTarget && onClose() },
    h(
      'div.sheet',
      {},
      h('h2', {}, `Règles de ${cfg.game.name}${trio ? ' à 3' : ''}`),
      h(
        'ul.rules',
        {},
        h(
          'li',
          {},
          'Chaque joueur a 12 cartes face cachée (4 colonnes × 3 lignes) et en retourne 2. La plus grande somme commence',
          trio ? ' ; en cas d’égalité, on tire au sort entre les ex æquo. Ensuite, celui qui a fermé une manche commence la suivante.' : '.',
        ),
        h('li', {}, 'Le but : avoir le moins de points possible. Les cartes vont de -4 à 12.'),
        h('li', {}, 'À votre tour : piochez une carte ou prenez celle de la défausse.'),
        h('li', {}, 'Carte de la pioche : échangez-la avec une de vos cartes, ou défaussez-la et retournez une carte cachée.'),
        h('li', {}, 'Carte de la défausse : vous devez l’échanger avec une de vos cartes.'),
        h('li', {}, '3 cartes identiques visibles dans une colonne ? La colonne est éliminée.'),
        h(
          'li',
          {},
          trio ? 'Dès qu’un joueur a tout retourné, les deux autres jouent encore un tour chacun, puis tout est révélé.' : 'Dès qu’un joueur a tout retourné, l’autre joue un dernier tour.',
          ' Si celui qui a fini n’a pas le score strictement le plus bas, son score (positif) est doublé.',
        ),
        h('li', {}, `La partie s’arrête quand un joueur atteint ${view.rules.endThreshold} points. Le plus petit total gagne.`),
        h('li', {}, 'Pas besoin d’être connectés en même temps : chacun joue quand c’est son tour et retrouve sa place et ses cartes en revenant.'),
      ),
      h('h3', {}, 'Cartes spéciales'),
      specials.length ? h('div.specials', {}, specials) : h('p.small', {}, 'Aucune dans cette partie.'),
      h('button.primary', { onClick: onClose }, 'Compris'),
    ),
  );
}
