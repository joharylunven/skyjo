// Quand faire surgir un autocollant ? Fonctions pures : ce qui vient de se passer -> liste de moments.
//   { who: n° du joueur, mood, text: [au choix], minor? }   minor : seulement si rien d'autre n'est affiché
//   { duo: [gagnant, perdant] } | { both: 'victoire' | 'defaite' | 'egalite' }
// `text` est ce que dit la personne sur la photo.

const m = (who, mood, ...text) => ({ who, mood, text });
const minor = (moment) => ({ ...moment, minor: true });

/** Fin d'une partie à deux. `winners` : identifiants ; `players` : [{ id }]. */
export function ending(winners, players) {
  if (players.length !== 2 || !winners) return [];
  if (winners.length !== 1) return [{ both: 'egalite' }];
  const w = players.findIndex((p) => p?.id === winners[0]);
  return w < 0 ? [] : [{ duo: [w, 1 - w] }];
}

const points = (card) => (card?.kind === 'number' ? card.value : null);

export function skyjo(events = [], view) {
  if (view.phase === 'gameOver' && events.some((e) => e.type === 'roundEnd')) return ending(view.winners, view.players);
  const out = [];
  for (const e of events) {
    if (e.type === 'column') out.push(m(e.player, 'fier', 'Et hop, une colonne !', 'Trois pareilles, merci !', 'Colonne ! Ça dégage 🧹'));
    if (e.type === 'finish') out.push(m(e.player, 'attaque', 'Je ferme ! Dernier tour 😈', 'C’est fini pour toi…', 'Tic tac… dernier tour !'));
    if (e.type === 'roundEnd') {
      const { doubled, finisher, scores } = e.result;
      if (doubled[finisher]) out.push(m(finisher, 'defaite', `Doublé… ${scores[finisher]} points 🫠`, 'J’ai fermé trop tôt…'));
      else if (scores.length === 2 && scores[0] !== scores[1]) {
        const w = scores[0] < scores[1] ? 0 : 1;
        out.push(m(w, 'moquerie', 'Manche pour moi 😏', 'Tu veux de l’aide ?', 'Trop facile !'));
      }
    }
    if (e.type === 'flip' && !e.final) {
      const v = points(e.card);
      if (v >= 11) out.push(minor(m(e.player, 'rate', `Un ${v}. Génial.`, `${v}… évidemment.`)));
      if (v !== null && v <= -1) out.push(minor(m(e.player, 'fier', `${v} ! Merci !`, `Oh, un ${v} 😇`)));
    }
    if (e.type === 'swap') {
      const [now, old] = [points(e.card), points(e.old)];
      if (!e.wasUp && old !== null && old <= 0 && now > old) out.push(m(e.player, 'choc', `J’ai jeté un ${old} ?!`, `Nooon, pas le ${old}…`));
      else if (!e.wasUp && old >= 11) out.push(minor(m(e.player, 'fier', `Adieu le ${old} 👋`)));
    }
  }
  return out;
}

export function bataille(events = [], view) {
  const shot = events.find((e) => e.type === 'shot');
  if (events.some((e) => e.type === 'over')) return ending([view.players[view.winner]?.id], view.players);
  if (!shot) return [];
  const { by, result } = shot;
  if (result === 'sunk') return [m(by, 'attaque', 'Englouti ! 😈', 'Et un de moins !', 'Itadakimasu !'), m(1 - by, 'touche', 'Mon sushi…', 'Aïe aïe aïe !', 'Ça, tu vas le payer.')];
  if (result === 'hit') return [minor(m(by, 'miam', 'Miam !', 'Délicieux.', 'J’en reprends !'))];
  return Math.random() < 0.3 ? [minor(m(by, 'rate', 'Raté…', 'Y’a rien à manger ici ?'))] : [];
}

export function petanque(lt, events = [], view) {
  if (events.some((e) => e.type === 'over')) return ending(view.winners, view.players);
  const p = lt.player;
  const by = {
    carreau: [m(p, 'attaque', 'CARREAU ! 💥', 'Et voilà le travail.'), m(1 - p, 'choc', 'Ma boule !!')],
    tir: [minor(m(p, 'attaque', 'Dégage ! 💥', 'Pardon, je passe.'))],
    biberon: [m(p, 'fier', 'Biberon ! 🍼', 'Collée. Parfait.')],
    trou: [m(p, 'rate', 'J’ai tiré dans le vide…', 'On n’a rien vu.')],
    casquette: [minor(m(p, 'rate', 'À peine touchée…'))],
    out: [m(p, 'rate', 'Trop fort…', 'Elle est partie se baigner.')],
    flaque: [m(p, 'rate', 'Plouf…', 'Elle sait nager ?')],
    'cochonnet-mort': [m(p, 'choc', 'Oups, le cochonnet…')],
  };
  const out = [...(by[lt.result] ?? [])];
  const done = events.find((e) => e.type === 'meneDone');
  if (done && done.winner !== null && done.points >= 2) out.push(m(done.winner, 'moquerie', `${done.points} points d’un coup 😏`, 'Tu notes ?'));
  return out;
}

export function minigolf(shot, view, isLast = true) {
  if (isLast && view.phase === 'over') return ending(view.winners, view.players);
  const p = shot.player;
  const d = shot.strokes - view.pars[shot.hole];
  if (shot.result === 'hole') {
    if (shot.strokes === 1) return [m(p, 'fier', 'TROU EN UN ! 🤯', 'Du premier coup. Normal.')];
    if (d < 0) return [m(p, 'fier', 'Sous le par 😎', 'Facile.')];
    if (d >= 2) return [m(p, 'defaite', 'Enfin…', `${shot.strokes} coups. No comment.`)];
    return [];
  }
  if (shot.result === 'water') return [m(p, 'rate', 'Plouf…', 'Le croco a gagné.')];
  if (['max', 'water-max'].includes(shot.result)) return [m(p, 'defaite', 'J’abandonne ce trou.', 'Balle ramassée. La honte.')];
  return [];
}

/** `giver` : celui qui avait donné l'indice avant ce coup (à deux, l'autre devine). */
export function chavanames(events = [], view, giver) {
  if (view.players.length !== 2) return [];
  const over = events.find((e) => e.type === 'over');
  const guess = events.find((e) => e.type === 'guess');
  if (over?.won) return [{ both: 'egalite', text: ['On est trop forts ! 💪'] }];
  if (over) return over.reason === 'trap' && Number.isInteger(giver) ? [m(1 - giver, 'choc', 'Le piège !!! 💀'), m(giver, 'defaite', 'Je t’avais prévenu…')] : [{ both: 'defaite' }];
  if (!guess || !Number.isInteger(giver)) return [];
  if (guess.result === 'n') return [m(giver, 'mefiant', 'C’était pourtant clair…', 'Euh… non.', 'On parle la même langue ?')];
  return [minor(m(1 - giver, 'fier', 'Bien sûr que oui.', 'On se comprend 😌'))];
}

export function gibrouille(events = [], view) {
  if (view.players.length !== 2) return [];
  if (events.some((e) => e.type === 'over')) return ending(view.winners, view.players);
  const out = [];
  for (const e of events) {
    if (e.type === 'found') out.push(e.at < 15000 ? m(e.player, 'fier', 'Direct ! 😎', 'Même pas eu besoin de réfléchir.') : minor(m(e.drawer, 'fier', 'Quel talent, je sais 🎨', 'Picasso, c’est moi.')));
    if (e.type === 'giveup') out.push(m(e.player, 'rate', 'C’était censé être QUOI ?!', 'Mes yeux…'), m(e.drawer, 'mefiant', 'C’était pourtant ressemblant…', 'Personne ne comprend mon art.'));
    if (e.type === 'hint') out.push(minor(m(e.drawer, 'moquerie', 'Déjà un indice ? 😏', 'Besoin d’aide ?')));
  }
  return out;
}
