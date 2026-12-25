// Photos-réactions privées : des autocollants qui surgissent dans les parties entre DEUX profils précis.
//
// Rien n'est public : les images et leur liste vivent dans data/reactions/ (hors de Git et de l'image
// Docker). La liste n'est donnée que pour une partie jouée par ces deux personnes et personne d'autre,
// et chaque image exige la session de l'une d'elles. Pour les autres, tout se passe comme s'il n'y
// avait rien. En cas de doute (fichier absent ou mal formé), on ne montre rien.
//
// data/reactions/reactions.json :
//   { "members": ["u_a", "u_b"],
//     "photos": [{ "id": "nom-du-fichier-sans-.webp", "who": "u_a" | "both", "moods": ["fier"], "from": "top"?, "say": "…"? }] }
// `from: "top"` : l'autocollant pend du haut de l'écran ; `say` : toujours cette phrase dans la bulle.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export class Reactions {
  constructor(dataDir) {
    this.dir = join(dataDir, 'reactions');
  }

  /** Relu à chaque demande : ajouter une photo ne demande pas de redémarrage. */
  async load() {
    try {
      const { members, photos } = JSON.parse(await readFile(join(this.dir, 'reactions.json'), 'utf8'));
      if (!Array.isArray(members) || members.length !== 2 || members[0] === members[1] || !members.every((m) => typeof m === 'string' && m)) return null;
      if (!Array.isArray(photos)) return null;
      return { members, photos: photos.filter((p) => /^[a-z0-9-]+$/.test(p?.id) && (p.who === 'both' || members.includes(p.who)) && Array.isArray(p.moods)) };
    } catch {
      return null;
    }
  }

  /** Autocollants utilisables dans cette partie par ce joueur (souvent aucun). */
  async forMatch(match, profileId) {
    const set = await this.load();
    const ok = set && set.members.includes(profileId) && match.players.length === 2 && set.members.every((m) => match.players.includes(m));
    return ok ? set.photos.map(({ id, who, moods, from, say }) => ({ id, who, moods, ...(from === 'top' ? { from } : {}), ...(say ? { say: String(say) } : {}) })) : [];
  }

  /** Le contenu d'une image, ou null si elle n'existe pas ou n'est pas pour ce profil. */
  async image(id, profileId) {
    const set = await this.load();
    if (!set?.members.includes(profileId) || !set.photos.some((p) => p.id === id)) return null;
    return readFile(join(this.dir, `${id}.webp`)).catch(() => null);
  }
}
