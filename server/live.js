// Qui est là en ce moment, et propositions « on joue celle-là en live ? ».
//
// Rien n'est enregistré : tout vit en mémoire, le temps d'une connexion ou d'une proposition.
// « En ligne » = l'appli est ouverte ET visible à l'écran. On garde quelques secondes de battement,
// car passer de l'accueil à une partie coupe la connexion puis la rouvre.
//
//   serveur -> { t: 'online', players: [{ id, match, playing }] }   (les autres, robots exclus)
//              | { t: 'invited', match, to }                        ta proposition attend une réponse
//              | { t: 'invite', match, game, from, yourTurn }       on te propose de jouer
//              | { t: 'answer', match, game, by, ok }               réponse à ta proposition
//              | { t: 'invite-end', match, from }                   proposition close

export class LiveRoom {
  constructor({ clients, matches, auth, push, send, grace = 5000, ttl = 60_000 }) {
    Object.assign(this, { clients, matches, auth, push, send, grace, ttl });
    this.seen = new Map(); // profil -> { match, timer } ; timer : absence en cours de confirmation
    this.invites = new Map(); // « partie:auteur » -> { match, from, to: Set, timer }
  }

  /** Connexions du profil dont l'écran est visible (le client l'annonce juste après l'accueil). */
  _visible(profileId) {
    return [...this.clients].filter((c) => c.me.id === profileId && c.hidden === false && c.readyState === c.OPEN);
  }

  _to(profileId, msg) {
    for (const c of this.clients) if (c.me.id === profileId) this.send(c, msg);
  }

  // ---------------------------------------------------------------- présence

  /** À appeler dès qu'une connexion du profil change (ouverte, fermée, visible, autre partie). */
  update(profileId) {
    const here = this._visible(profileId);
    const known = this.seen.get(profileId);
    if (here.length) {
      const match = here.find((c) => c.watching)?.watching ?? null;
      clearTimeout(known?.timer);
      this.seen.set(profileId, { match, timer: null });
      if (!known || known.match !== match) this._broadcast();
    } else if (known && !known.timer) {
      known.timer = setTimeout(() => {
        this.seen.delete(profileId);
        for (const inv of [...this.invites.values()]) if (inv.from === profileId) this._end(inv); // plus personne à rejoindre
        this._broadcast();
      }, this.grace);
    }
  }

  /** Les autres joueurs en ligne. La partie n'est précisée qu'à ceux qui en font partie. */
  playersFor(profileId) {
    return [...this.seen]
      .filter(([id]) => id !== profileId)
      .map(([id, { match }]) => ({ id, match: this.matches.get(match)?.players.includes(profileId) ? match : null, playing: !!match }));
  }

  _broadcast() {
    for (const c of this.clients) this.send(c, { t: 'online', players: this.playersFor(c.me.id) });
  }

  /** Nouvelle connexion : qui est là, et les propositions encore ouvertes. */
  welcome(ws) {
    const me = ws.me.id;
    this.send(ws, { t: 'online', players: this.playersFor(me) });
    for (const inv of this.invites.values()) {
      if (inv.from === me) this.send(ws, { t: 'invited', match: inv.match, to: [...inv.to] });
      if (inv.to.has(me)) this.send(ws, this._card(inv, me));
    }
  }

  // ---------------------------------------------------------------- propositions

  _game(matchId) {
    const { game } = this.matches.get(matchId);
    const { name, emoji, path } = this.matches.games.get(game);
    return { name, emoji, path };
  }

  _card(inv, to) {
    return {
      t: 'invite',
      match: inv.match,
      game: this._game(inv.match),
      from: this.auth.publicProfile(this.auth.getProfile(inv.from)),
      yourTurn: this.matches.awaiting(this.matches.get(inv.match)).includes(to),
    };
  }

  /** `from` propose aux autres joueurs humains de la partie (déjà vérifiée en cours) d'y jouer maintenant. */
  propose(match, from) {
    const others = match.players.filter((id) => id !== from && !this.auth.getProfile(id)?.bot);
    // l'autre vient de proposer la même chose : c'est d'accord
    const mirror = others.map((id) => this.invites.get(`${match.id}:${id}`)).find((inv) => inv?.to.has(from));
    if (mirror) {
      this._to(from, { t: 'answer', match: match.id, game: this._game(match.id), by: this.auth.publicProfile(this.auth.getProfile(mirror.from)), ok: true });
      return this.answer(match.id, mirror.from, from, true);
    }
    const key = `${match.id}:${from}`;
    const pending = this.invites.get(key);
    if (pending) return this._to(from, { t: 'invited', match: match.id, to: [...pending.to] });

    const there = others.filter((id) => this._visible(id).some((c) => c.watching === match.id));
    if (there.length) this._to(from, { t: 'answer', match: match.id, game: this._game(match.id), by: this.auth.publicProfile(this.auth.getProfile(there[0])), ok: true });
    const to = others.filter((id) => !there.includes(id) && (this.seen.has(id) || this.push.hasDevice(id)));
    if (!to.length) return there.length ? undefined : this._to(from, { t: 'invite-end', match: match.id, from, reason: 'gone' });

    const inv = { match: match.id, from, to: new Set(to), timer: null };
    inv.timer = setTimeout(() => this._end(inv, 'timeout'), this.ttl);
    this.invites.set(key, inv);
    this._to(from, { t: 'invited', match: match.id, to });
    for (const id of to) {
      this._to(id, this._card(inv, id));
      this._notify(id, match.id, `${this.auth.getProfile(from).name} est en ligne et te propose de jouer maintenant.`);
    }
  }

  /** Réponse de `by` à la proposition de `from`. */
  answer(matchId, from, by, ok) {
    const inv = this.invites.get(`${matchId}:${from}`);
    if (!inv?.to.delete(by)) return;
    this._to(by, { t: 'invite-end', match: matchId, from }); // ferme la carte sur ses autres appareils
    const who = this.auth.publicProfile(this.auth.getProfile(by));
    this._to(from, { t: 'answer', match: matchId, game: this._game(matchId), by: who, ok });
    if (ok) this._notify(from, matchId, `${who.name} arrive : c’est parti !`);
    if (!inv.to.size) this._end(inv);
  }

  /** Arriver sur la partie par un autre chemin vaut réponse. */
  arrived(matchId, profileId) {
    for (const inv of [...this.invites.values()]) if (inv.match === matchId && inv.to.has(profileId)) this.answer(matchId, inv.from, profileId, true);
  }

  /** Partie terminée ou abandonnée : ses propositions n'ont plus de sens. */
  closeMatch(matchId) {
    for (const inv of [...this.invites.values()]) if (inv.match === matchId) this._end(inv);
  }

  _end(inv, reason) {
    clearTimeout(inv.timer);
    this.invites.delete(`${inv.match}:${inv.from}`);
    for (const id of [inv.from, ...inv.to]) this._to(id, { t: 'invite-end', match: inv.match, from: inv.from, ...(id === inv.from && reason ? { reason } : {}) });
  }

  /** Notification seulement si l'appli n'est pas sous les yeux. */
  _notify(profileId, matchId, body) {
    if (this._visible(profileId).length || !this.push.hasDevice(profileId)) return;
    const g = this._game(matchId);
    this.push.notify(profileId, { title: `⚡ ${g.name} en live`, body, url: `${g.path}?match=${matchId}`, tag: `live-${matchId}` }).catch((e) => console.warn(e));
  }

  close() {
    for (const s of this.seen.values()) clearTimeout(s.timer);
    for (const inv of this.invites.values()) clearTimeout(inv.timer);
  }
}
