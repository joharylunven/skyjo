// Add-on « Œil » (activé par défaut) : une carte Œil posée ou retournée face visible dans sa
// grille permet de regarder secrètement une de ses cartes cachées. L'information n'est envoyée
// qu'au joueur concerné (viewState filtre par joueur).
//
// Les parties commencées avant l'arrivée de l'Œil n'ont pas d'option `count` : leur paquet contient
// encore dix cartes 13, qui gardent leur pouvoir jusqu'à la fin de la partie.

const isLegacy = (options) => options?.count === undefined;
const isTrigger = (card, options) => card.kind === 'eye' || (isLegacy(options) && card.kind === 'number' && card.value === (options?.value ?? 13));

/** Coups d'œil déjà faits et toujours valables : on suit la carte, même si un Joker l'a déplacée. */
function knownOf(state, store, p) {
  const grid = state.players[p].grid;
  return (store.known?.[p] ?? [])
    .map(({ id }) => ({ id, index: grid.findIndex((slot) => slot && !slot.up && slot.card.id === id) }))
    .filter((k) => k.index >= 0);
}

/** Cartes cachées qu'on ne connaît pas encore : s'il n'y en a plus, un coup d'œil ne sert à rien. */
function unknownHidden(state, store, p) {
  const known = knownOf(state, store, p);
  return state.players[p].grid.filter((slot, i) => slot && !slot.up && !known.some((k) => k.index === i)).length;
}

/** Coups d'œil réellement utilisables (jamais plus que de cartes à découvrir). */
const usable = (state, store, p) => Math.min(store.pending?.[p] ?? 0, unknownHidden(state, store, p));

function grant(state, ctx, p) {
  if (unknownHidden(state, ctx.store, p) > ctx.store.pending[p]) ctx.store.pending[p] += 1;
}

/** Remet les compteurs d'équerre : plus de coup d'œil en attente qu'il n'y a de cartes inconnues. */
function tidy(state, store) {
  state.players.forEach((_, p) => {
    store.known[p] = knownOf(state, store, p);
    store.pending[p] = usable(state, store, p);
  });
}

function init(state, store) {
  store.pending ??= state.players.map(() => 0);
  store.known ??= state.players.map(() => []);
}

export default {
  id: 'coup-oeil',
  name: 'Œil 👁',
  description:
    'Quand vous posez ou retournez un Œil dans votre grille, vous regardez secrètement une de vos cartes cachées. L’Œil vaut 10 points s’il reste en jeu ; trois Œils dans une colonne l’éliminent.',

  modifyDeck(deck, ctx) {
    for (let i = 0; i < (ctx.options.count ?? 0); i++) deck.push({ kind: 'eye', value: ctx.options.value ?? 10 });
    return deck;
  },

  onSetup(state, ctx) {
    ctx.store.pending = state.players.map(() => 0);
    ctx.store.known = state.players.map(() => []);
  },

  onSwap(state, ctx) {
    init(state, ctx.store);
    tidy(state, ctx.store);
    if (isTrigger(ctx.card, ctx.options)) grant(state, ctx, ctx.player);
  },

  onReveal(state, ctx) {
    init(state, ctx.store);
    tidy(state, ctx.store);
    if (isTrigger(ctx.card, ctx.options)) grant(state, ctx, ctx.player);
  },

  actions: {
    look: {
      phases: ['setup', 'play'],
      requireTurn: false,
      validate(state, action, ctx) {
        init(state, ctx.store);
        if (!(usable(state, ctx.store, ctx.player) > 0)) return 'Aucun coup d’œil disponible.';
        const slot = state.players[ctx.player].grid[action.index];
        if (!Number.isInteger(action.index) || !slot || slot.up) return 'Choisissez une de vos cartes cachées.';
        if (knownOf(state, ctx.store, ctx.player).some((k) => k.index === action.index)) return 'Vous connaissez déjà cette carte : choisissez-en une autre.';
        return null;
      },
      apply(state, action, ctx) {
        ctx.store.pending[ctx.player] -= 1;
        const card = state.players[ctx.player].grid[action.index].card;
        ctx.store.known[ctx.player].push({ index: action.index, id: card.id });
        tidy(state, ctx.store);
        ctx.log({ t: 'coup-oeil:look', p: ctx.player });
      },
    },
  },

  /** Chacun ne reçoit que ses propres coups d'œil, et seulement pour les cartes encore cachées. */
  viewState(store, { state, playerId }) {
    const p = state.players.findIndex((pl) => pl.id === playerId);
    const legacy = isLegacy(state.addonOptions?.['coup-oeil']) ? { legacy: true } : {};
    if (p < 0) return { pending: 0, known: [], ...legacy };
    const grid = state.players[p].grid;
    const known = knownOf(state, store, p).map((k) => ({ index: k.index, card: { ...grid[k.index].card } }));
    return { pending: usable(state, store, p), known, ...legacy };
  },

  ui: {
    faces: {
      eye: { label: '👁', name: 'Œil', emoji: '10 pts', bg: '#d65ad8', fg: '#14161b' },
    },
    /** Texte des règles pour une partie commencée avec les anciennes cartes 13. */
    rule: (view) =>
      view?.addonState['coup-oeil']?.legacy
        ? { name: 'Carte 13', text: 'Quand vous posez ou retournez un 13 dans votre grille, vous regardez secrètement une de vos cartes cachées. Il vaut 13 points s’il reste en jeu.' }
        : null,
    actions: [
      {
        id: 'look',
        auto: true,
        label: 'Coup d’œil',
        when: (view) => ['setup', 'play'].includes(view.phase) && view.addonState['coup-oeil']?.pending > 0,
        picks: [
          {
            prompt: 'Coup d’œil : touchez une de vos cartes cachées',
            filter: ({ slot, owner, index, view }) =>
              owner === view.me && slot && !slot.up && !view.addonState['coup-oeil'].known.some((k) => k.index === index),
          },
        ],
        build: ([pick]) => ({ type: 'coup-oeil:look', index: pick.index }),
      },
    ],
    decorate: ({ view, owner, index }) => {
      if (owner !== view.me) return null;
      const k = view.addonState['coup-oeil']?.known.find((x) => x.index === index);
      return k ? { badge: k.card } : null;
    },
    formatLog: (entry, name) => (entry.t === 'coup-oeil:look' ? `${name(entry.p)} jette un coup d’œil à une de ses cartes` : null),
  },
};
