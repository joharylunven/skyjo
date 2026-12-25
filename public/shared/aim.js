// Annuler un tir au lance-pierre (minigolf, pétanque) : ramener le doigt sur la balle et relâcher.
// Un petit cercle rouge apparaît autour de la balle quand le doigt s'en rapproche.

export const CANCEL_PX = 22; // rayon de la zone, en pixels d'écran (44 px de large : la taille d'un doigt)

/**
 * État de la zone d'annulation pour une position du doigt. `prev` : état précédent (null au toucher).
 * La zone ne s'arme qu'une fois le doigt sorti de ses abords : on peut donc poser le doigt sur la
 * balle et tirer un tout petit coup sans l'annuler.
 * @returns {{ armed: boolean, inside: boolean, near: number }} near : 0 (loin) à 1 (au bord ou dedans)
 */
export function cancelZone(prev, finger, ball, radius) {
  const d = Math.hypot(finger.x - ball.x, finger.y - ball.y);
  const armed = !!prev?.armed || d > radius * 1.6;
  if (!armed) return { armed, inside: false, near: 0 };
  return { armed, inside: d <= radius, near: Math.max(0, Math.min(1, (radius * 3 - d) / (radius * 2))) };
}

/** Dessine la zone ; `c` est à l'échelle du plateau. */
export function drawCancelZone(c, { x, y, radius, near, inside }) {
  if (!near) return;
  c.save();
  c.globalAlpha = inside ? 1 : 0.25 + near * 0.55;
  c.fillStyle = inside ? 'rgba(226, 48, 48, 0.5)' : 'rgba(226, 48, 48, 0.2)';
  c.strokeStyle = inside ? '#ffffff' : 'rgba(255, 90, 90, 0.95)';
  c.lineWidth = radius * (inside ? 0.11 : 0.07);
  c.beginPath();
  c.arc(x, y, radius * (inside ? 1.12 : 1), 0, Math.PI * 2);
  c.fill();
  c.stroke();
  if (inside) {
    // croix au-dessus de la zone : le doigt cache le centre
    const cy = y - radius * 1.75;
    const s = radius * 0.24;
    c.fillStyle = '#e23030';
    c.beginPath();
    c.arc(x, cy, radius * 0.46, 0, Math.PI * 2);
    c.fill();
    c.beginPath();
    c.moveTo(x - s, cy - s);
    c.lineTo(x + s, cy + s);
    c.moveTo(x + s, cy - s);
    c.lineTo(x - s, cy + s);
    c.stroke();
  }
  c.restore();
}
