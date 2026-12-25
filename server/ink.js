// Dessin en direct : relaie les traits pendant qu'on dessine. Rien n'est enregistré ici ; le dessin
// final passe par un coup normal, validé par le jeu. On garde seulement en mémoire le dessin en cours,
// pour qui arrive au milieu.
//   client -> { t: 'ink', match, turn, ops } ; serveur -> { t: 'ink', match, turn, ops } | { …, all }

import { applyInk } from '../public/gibrouille/engine.js';

export class InkRelay {
  constructor({ clients, games, send }) {
    Object.assign(this, { clients, games, send });
    this.live = new Map(); // partie -> { turn, strokes }
  }

  receive(ws, match, { turn, ops }) {
    const game = this.games.get(match.game);
    if (match.status !== 'active' || !game.canInk?.(match.state, ws.me.id, turn) || !Array.isArray(ops) || ops.length > 700) return;
    let cur = this.live.get(match.id);
    if (cur?.turn !== turn) this.live.set(match.id, (cur = { turn, strokes: [] }));
    const good = ops.filter((op) => applyInk(cur.strokes, op));
    if (!good.length) return;
    for (const c of this.clients) if (c.watching === match.id && c.me.id !== ws.me.id && match.players.includes(c.me.id)) this.send(c, { t: 'ink', match: match.id, turn, ops: good });
  }

  welcome(ws, match) {
    const cur = this.live.get(match.id);
    if (cur && match.players.includes(ws.me.id)) this.send(ws, { t: 'ink', match: match.id, turn: cur.turn, all: cur.strokes });
  }

  /** Après chaque coup : le dessin en cours est-il terminé ? */
  check(match) {
    const cur = this.live.get(match.id);
    if (cur && (match.status !== 'active' || !match.players.some((id) => this.games.get(match.game).canInk?.(match.state, id, cur.turn)))) this.live.delete(match.id);
  }
}
