// Le papier : affiche des traits (en entier, ou jusqu'à un instant de la relecture) et capte le doigt.

import { SIZE, COLORS, BRUSHES } from './engine.js';

export function paint(canvas, strokes, until = Infinity) {
  const ctx = canvas.getContext('2d');
  const k = canvas.width / SIZE;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.setTransform(k, 0, 0, k, 0, 0);
  ctx.lineCap = ctx.lineJoin = 'round';
  let tip = null;
  for (const { c, s, p } of strokes) {
    if (p[2] > until) break;
    ctx.strokeStyle = ctx.fillStyle = COLORS[c];
    ctx.lineWidth = BRUSHES[s];
    ctx.beginPath();
    ctx.moveTo(p[0], p[1]);
    let i = 3;
    // courbe passant par les milieux : pas d'angles, même avec peu de points
    for (; i < p.length && p[i + 2] <= until; i += 3) ctx.quadraticCurveTo(p[i - 3], p[i - 2], (p[i - 3] + p[i]) / 2, (p[i - 2] + p[i + 1]) / 2);
    ctx.lineTo(p[i - 3], p[i - 2]);
    if (i === 3) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], BRUSHES[s] / 2, 0, 7);
      ctx.fill();
    } else ctx.stroke();
    tip = { x: p[i - 3], y: p[i - 2], c, s, more: i < p.length };
  }
  return tip;
}

/** Miniature fixe. */
export function thumb(canvas, strokes, px = 300) {
  canvas.width = canvas.height = px;
  paint(canvas, strokes);
  return canvas;
}

/** Papier affiché en grand ; ne redessine que si quelque chose a changé. */
export class Paper {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'paper';
    this.strokes = [];
    this.until = Infinity; // instant de la relecture
    this.dirty = true;
    this.onframe = null;
    new ResizeObserver(() => this.fit()).observe(this.canvas);
    const loop = (now) => {
      const here = this.canvas.isConnected;
      if (this.used && !here) return; // écran quitté : on arrête l'horloge
      this.used ||= here;
      requestAnimationFrame(loop);
      const dt = Math.min(100, now - (this.last ?? now)); // appli en pause : le temps ne file pas
      this.last = now;
      if (!here || document.hidden) return;
      this.onframe?.(dt);
      if (this.dirty) {
        this.dirty = false;
        paint(this.canvas, this.strokes, this.until);
      }
    };
    requestAnimationFrame(loop);
  }

  /** Temps écoulé depuis la dernière image, plafonné comme l'horloge. */
  sinceFrame() {
    return this.last === undefined ? 0 : Math.max(0, Math.min(100, performance.now() - this.last));
  }

  fit() {
    const px = Math.round(this.canvas.clientWidth * Math.min(3, devicePixelRatio || 1));
    if (px && px !== this.canvas.width) {
      this.canvas.width = this.canvas.height = px;
      this.dirty = true;
    }
  }

  show(strokes, until = Infinity) {
    this.strokes = strokes;
    this.until = until;
    this.dirty = true;
  }
}

/** Dessiner au doigt ou à la souris. `tool()` -> { c, s, t } ou null si on ne peut pas ; `emit(op)` pour chaque ajout. */
export function pen(paper, { tool, emit }) {
  const { canvas } = paper;
  let id = null; // un seul doigt à la fois
  let stroke = null;
  const at = (e) => {
    const r = canvas.getBoundingClientRect();
    const clamp = (v) => Math.max(0, Math.min(SIZE, Math.round(v * SIZE)));
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)];
  };
  const add = (e, force = false) => {
    const now = tool();
    if (!now || paper.strokes.at(-1) !== stroke) return end(); // trait annulé entre-temps
    const [x, y] = at(e);
    const { p } = stroke;
    const far = Math.hypot(x - p.at(-3), y - p.at(-2));
    // assez de points pour suivre la main, pas plus (un dessin doit tenir dans un message)
    if (far < 2 || (!force && (far < 6 || (far < 30 && now.t - p.at(-1) < 14)))) return;
    const op = { i: paper.strokes.length - 1, c: stroke.c, s: stroke.s, p: [x, y, now.t] };
    if (emit(op) === false) return end();
  };
  const end = () => {
    id = stroke = null;
  };
  canvas.addEventListener('pointerdown', (e) => {
    if (id !== null) return;
    const now = tool(true);
    if (!now) return;
    e.preventDefault();
    id = e.pointerId;
    canvas.setPointerCapture?.(id);
    stroke = { c: now.c, s: now.s, p: [] };
    const [x, y] = at(e);
    if (emit({ i: paper.strokes.length, c: now.c, s: now.s, p: [x, y, now.t] }) === false) return end();
    stroke = paper.strokes.at(-1);
  });
  canvas.addEventListener('pointermove', (e) => {
    if (e.pointerId !== id) return;
    e.preventDefault();
    add(e);
  });
  canvas.addEventListener('pointerup', (e) => {
    if (e.pointerId !== id) return;
    add(e, true); // le trait va jusqu'au point où le doigt se lève
    end();
  });
  for (const type of ['pointercancel', 'lostpointercapture']) canvas.addEventListener(type, (e) => e.pointerId === id && end());
  // sur iPhone, empêche le défilement et la loupe pendant qu'on dessine
  for (const type of ['touchstart', 'touchmove']) canvas.addEventListener(type, (e) => tool() && e.preventDefault(), { passive: false });
}
