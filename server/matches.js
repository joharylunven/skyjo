// Parties : création, coups validés par le module du jeu, résumé pour l'accueil, statistiques.

import { randomBytes } from 'node:crypto';

export class MatchError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export class Matches {
  constructor(store, auth, games) {
    this.store = store;
    this.auth = auth;
    this.games = games;
    this.listeners = new Set(); // (match, events, { actor, awaitingBefore }) => void
  }

  get all() {
    return this.store.data.matches;
  }

  onChange(cb) {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  _changed(match, events = [], meta = {}) {
    match.updatedAt = Date.now();
    match.rev = (match.rev ?? 0) + 1;
    this.store.save();
    for (const cb of this.listeners) cb(match, events, meta);
  }

  /** Joueurs attendus en ce moment (vide si la partie n'est plus en cours). */
  awaiting(match) {
    return match.status === 'active' ? this.games.get(match.game).status(match.state).awaiting : [];
  }

  get(id) {
    return this.all.find((m) => m.id === id) ?? null;
  }

  _require(id, profileId) {
    const m = this.get(id);
    if (!m) throw new MatchError(404, 'not_found', 'Partie introuvable.');
    if (!m.players.includes(profileId)) throw new MatchError(403, 'forbidden', 'Vous ne jouez pas dans cette partie.');
    return m;
  }

  /** Distribue la partie : tous les joueurs sont là. */
  _deal(match) {
    const game = this.games.get(match.game);
    const players = match.players.map((id) => ({ id, name: this.auth.getProfile(id).name }));
    match.state = game.create({ players, options: match.options, seed: randomBytes(12).toString('hex') });
    match.status = 'active';
  }

  /**
   * Nouvelle partie. À 2 : `opponent`. À 3 : `seats: 3` et `opponents` (0 à 2 profils) ; s'il reste
   * des places libres, la partie attend dans un salon que quelqu'un la rejoigne avec le lien.
   * `rematchOf` : partie que l'on rejoue ; si un autre joueur l'a déjà relancée, on le rejoint.
   */
  create({ game: gameId, opponent, opponents, seats, options, rematchOf }, creatorId) {
    const game = this.games.get(gameId);
    if (!game) throw new MatchError(400, 'unknown_game', 'Jeu inconnu.');
    const ids = Array.isArray(opponents) ? opponents : [opponent];
    const size = seats === undefined ? ids.length + 1 : Number(seats);
    if (!Number.isInteger(size) || size < 2 || size > (game.maxPlayers ?? 2)) throw new MatchError(400, 'bad_seats', 'Ce jeu ne se joue pas à ce nombre de joueurs.');
    const others = ids.map((id) => this.auth.getProfile(id));
    if (others.some((p) => !p || p.id === creatorId) || new Set(ids).size !== ids.length || ids.length > size - 1 || (size === 2 && !ids.length))
      throw new MatchError(400, 'bad_opponent', 'Choisissez un adversaire.');
    if (others.some((p) => p.bot && p.game !== game.id)) throw new MatchError(400, 'bad_opponent', 'Ce robot ne joue pas à ce jeu.');
    const previous = this._lastRematch(rematchOf, game.id, [creatorId, ...ids]);
    if (previous && ['active', 'lobby'].includes(previous.status)) return previous;
    const clean = game.cleanOptions ? game.cleanOptions(options) : options ?? {};
    const match = {
      id: randomBytes(5).toString('hex'),
      game: game.id,
      players: [creatorId, ...ids],
      seats: size,
      options: clean,
      state: null,
      status: 'lobby',
      result: null,
      createdBy: creatorId,
      ...(previous ? { rematchOf: previous.id } : {}),
      createdAt: Date.now(),
      updatedAt: Date.now(),
      rev: 0,
    };
    if (match.players.length === size) this._deal(match);
    this.all.push(match);
    this._changed(match, [{ type: 'deal', round: 1 }], { actor: creatorId, awaitingBefore: [], created: true });
    return match;
  }

  /**
   * Dernière partie de la suite de revanches qui passe par `id` (elle-même si personne ne l'a relancée) ;
   * null si ce n'est pas une partie de ce jeu entre exactement ces joueurs.
   */
  _lastRematch(id, gameId, players) {
    let m = typeof id === 'string' ? this.get(id) : null;
    if (!m || m.game !== gameId || m.players.length !== players.length || !players.every((p) => m.players.includes(p))) return null;
    for (let next = m; next; next = this.all.find((x) => x.rematchOf === m.id)) m = next;
    return m;
  }

  /** Prend une place libre du salon ; la partie commence dès que tout le monde est là. */
  join(id, profileId) {
    const match = this.get(id);
    if (!match) throw new MatchError(404, 'not_found', 'Partie introuvable.');
    if (match.players.includes(profileId)) return match;
    if (match.status !== 'lobby') throw new MatchError(409, 'full', 'Trop tard : la partie est complète.');
    match.players.push(profileId);
    if (match.players.length === match.seats) this._deal(match);
    this._changed(match, [{ type: 'deal', round: 1 }], { actor: profileId, awaitingBefore: [], joined: true });
    return match;
  }

  act(id, profileId, action) {
    const match = this._require(id, profileId);
    if (match.status === 'lobby') throw new MatchError(409, 'lobby', 'La partie n’a pas encore commencé.');
    if (match.status !== 'active') throw new MatchError(409, 'over', 'Cette partie est terminée.');
    const game = this.games.get(match.game);
    const awaitingBefore = this.awaiting(match);
    const res = game.act(match.state, action, profileId);
    if (res.error) throw new MatchError(400, res.error.code, res.error.message);
    match.state = res.state;
    const st = game.status(match.state);
    if (st.over) {
      match.status = 'finished';
      match.result = st.result;
      match.finishedAt = Date.now();
    }
    this._changed(match, res.events, { actor: profileId, awaitingBefore });
    return match;
  }

  abandon(id, profileId) {
    const match = this._require(id, profileId);
    if (match.status === 'lobby' && profileId !== match.createdBy) {
      // un invité libère simplement sa place
      match.players = match.players.filter((p) => p !== profileId);
      this._changed(match, [], { actor: profileId });
      return match;
    }
    if (!['active', 'lobby'].includes(match.status)) return match;
    const awaitingBefore = this.awaiting(match);
    match.status = 'abandoned';
    match.abandonedBy = profileId;
    match.finishedAt = Date.now();
    this._changed(match, [{ type: 'abandon', player: profileId }], { actor: profileId, awaitingBefore });
    return match;
  }

  /** Vue filtrée du joueur ; null tant que la partie attend dans son salon (ouvert à qui a le lien). */
  view(id, profileId) {
    if (this.get(id)?.status === 'lobby') return null;
    const match = this._require(id, profileId);
    if (!match.state) return null; // salon annulé
    return this.games.get(match.game).view(match.state, profileId);
  }

  /** Résumé d'une partie vu par un joueur (pour l'accueil et l'en-tête du jeu). */
  summary(match, profileId) {
    const game = this.games.get(match.game);
    const seats = match.seats ?? match.players.length;
    const labels = { lobby: `Salon · ${match.players.length}/${seats} joueurs`, abandoned: 'Abandonnée' };
    const st = match.status === 'active' ? game.status(match.state) : { awaiting: [], label: labels[match.status] ?? 'Terminée' };
    const opponentIds = match.players.filter((p) => p !== profileId);
    const opponentId = opponentIds[0];
    return {
      id: match.id,
      game: match.game,
      gameName: game.name,
      path: game.path,
      emoji: game.emoji,
      coop: !!game.coop,
      status: match.status,
      players: match.players.map((p) => this.auth.publicProfile(this.auth.getProfile(p))),
      opponent: this.auth.publicProfile(this.auth.getProfile(opponentId)),
      opponents: opponentIds.map((p) => this.auth.publicProfile(this.auth.getProfile(p))),
      seats,
      createdBy: match.createdBy,
      awaiting: st.awaiting,
      yourTurn: st.awaiting.includes(profileId),
      theirTurn: st.awaiting.includes(opponentId),
      label: st.label,
      options: match.options,
      result: match.result,
      abandonedBy: match.abandonedBy ?? null,
      createdAt: match.createdAt,
      updatedAt: match.updatedAt,
      finishedAt: match.finishedAt ?? null,
    };
  }

  listFor(profileId) {
    return this.all
      .filter((m) => m.players.includes(profileId))
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .map((m) => this.summary(m, profileId));
  }

  /**
   * Bilan face à chaque adversaire, par jeu, et historique des parties terminées. Les parties à 3 et
   * les jeux en équipe n'ont pas de face à face : ils sont comptés à part (`groups`).
   */
  stats(profileId) {
    const finished = this.all.filter((m) => m.status === 'finished' && m.players.includes(profileId));
    const rivals = new Map();
    const groups = new Map();
    for (const m of finished) {
      if (m.players.length > 2 || m.result?.coop) {
        const key = `${m.game}:${m.players.length}`;
        const g = groups.get(key) ?? { game: m.game, gameName: this.games.get(m.game)?.name ?? m.game, players: m.players.length, coop: !!m.result?.coop, played: 0, wins: 0 };
        g.played += 1;
        if (m.result?.winners?.includes(profileId)) g.wins += 1;
        groups.set(key, g);
        continue;
      }
      const opp = m.players.find((p) => p !== profileId);
      const r = rivals.get(opp) ?? { opponent: this.auth.publicProfile(this.auth.getProfile(opp)), played: 0, wins: 0, losses: 0, draws: 0, byGame: {} };
      const g = (r.byGame[m.game] ??= { game: m.game, gameName: this.games.get(m.game)?.name ?? m.game, played: 0, wins: 0, losses: 0, draws: 0 });
      const winners = m.result?.winners ?? [];
      const outcome = winners.length !== 1 ? 'draws' : winners[0] === profileId ? 'wins' : 'losses';
      for (const x of [r, g]) {
        x.played += 1;
        x[outcome] += 1;
      }
      rivals.set(opp, r);
    }
    const history = finished
      .sort((a, b) => b.finishedAt - a.finishedAt)
      .slice(0, 50)
      .map((m) => this.summary(m, profileId));
    return { rivals: [...rivals.values()].map((r) => ({ ...r, byGame: Object.values(r.byGame) })), groups: [...groups.values()], history };
  }
}
