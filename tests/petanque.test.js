// Pétanque à Quiberon : physique, règles des mènes, robot.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, applyAction, viewFor, pointInfo, simulateThrow, scatterDebris, terrainDrift, inBounds, BOULES } from '../public/petanque/engine.js';
import { TERRAINS, terrainById } from '../public/petanque/terrains.js';
import petanque from '../server/games/petanque.js';
import { chooseThrow } from '../server/petanque-ai.js';

const PLAYERS = [
  { id: 'a', name: 'Ana' },
  { id: 'b', name: 'Ben' },
];
const UP = -Math.PI / 2;
const ok = (s, action, who = s.players[s.thrower].id) => {
  const r = applyAction(s, action, who);
  if (r.error) throw new Error(r.error.message);
  return r;
};
const seeded = (n) => {
  let x = n;
  return () => ((x = (x * 16807) % 2147483647) - 1) / 2147483646;
};

test('terrains : cercle et zone du cochonnet dans les limites', () => {
  for (const t of TERRAINS) {
    const [x, y] = t.circle;
    assert.ok(x > t.bounds.x0 && x < t.bounds.x1 && y > t.bounds.y0 && y < t.bounds.y1, t.id);
  }
});

test('physique : déterministe ; plus fort = plus loin ; tir sur une boule = elle part', () => {
  const t = terrainById('grande-plage');
  const a = simulateThrow(t, [], { id: 'c', kind: 'cochonnet' }, { angle: UP, power: 0.4, mode: 'cochonnet' });
  assert.deepEqual(a, simulateThrow(t, [], { id: 'c', kind: 'cochonnet' }, { angle: UP, power: 0.4, mode: 'cochonnet' }));
  const b = simulateThrow(t, [], { id: 'c', kind: 'cochonnet' }, { angle: UP, power: 0.5, mode: 'cochonnet' });
  assert.ok(b.balls[0].y < a.balls[0].y);
  const target = { id: '1-0', kind: 'boule', owner: 1, x: 50, y: 80 };
  const shot = simulateThrow(t, [target], { id: '0-0', kind: 'boule', owner: 0 }, { angle: UP, power: 0.44, mode: 'tirer' });
  const hit = shot.balls.find((x) => x.id === '1-0');
  assert.ok(!hit || hit.y < 70, 'la boule tirée doit partir');
  assert.deepEqual(shot.hits, ['1-0']);
  // une boule qui sort du terrain est morte
  const out = simulateThrow(t, [], { id: '0-0', kind: 'boule', owner: 0 }, { angle: 0, power: 0.5, mode: 'pointer' });
  assert.equal(out.balls.length, 0);
  assert.equal(out.dead[0].why, 'out');
});

test('mène : cochonnet hors zone relancé, puis joue celui qui n’a pas le point', () => {
  let s = createGame({ players: PLAYERS, terrain: 'grande-plage', seed: 'm' });
  const first = s.thrower;
  assert.equal(applyAction(s, { type: 'throw', angle: UP, power: 0.4 }, PLAYERS[1 - first].id).error.code, 'not_your_turn');
  let r = ok(s, { type: 'throw', angle: UP, power: 0.03 }); // trop court
  assert.equal(r.events[0].ok, false);
  assert.equal(r.state.phase, 'cochonnet');
  assert.equal(r.state.thrower, first);
  s = ok(r.state, { type: 'throw', angle: UP, power: 0.4 }).state;
  assert.equal(s.phase, 'boules');
  assert.equal(s.thrower, first); // il joue aussi la première boule
  const c = s.balls.find((b) => b.kind === 'cochonnet');
  // première boule juste devant le cochonnet : l'autre doit jouer
  s = ok(s, { type: 'throw', angle: Math.atan2(c.y + 6 - 145, c.x - 50), power: (145 - c.y - 6 - 12) / 128 }).state;
  assert.equal(pointInfo(s).holder, first);
  assert.equal(s.thrower, 1 - first);
  // l'autre envoie ses boules dehors : il les joue toutes, puis la mène est finie
  let last;
  for (let i = 0; i < BOULES; i++) {
    last = ok(s, { type: 'throw', angle: 0, power: 0.6 });
    s = last.state;
  }
  assert.equal(last.events[0].result, 'out');
  assert.equal(s.thrower, first);
  assert.equal(s.left[1 - first], 0);
  while (s.mene === 1) {
    last = ok(s, { type: 'throw', angle: Math.atan2(c.y + 8 - 145, c.x - 50), power: (145 - c.y - 8 - 12) / 128 });
    s = last.state;
  }
  const done = last.events.find((e) => e.type === 'meneDone');
  assert.equal(done.winner, first);
  assert.ok(done.points >= 1);
  assert.equal(s.scores[first], done.points);
  assert.equal(s.phase, 'cochonnet');
  assert.equal(s.thrower, first); // le gagnant relance le cochonnet
  assert.deepEqual(s.left, [BOULES, BOULES]);
  assert.equal(viewFor(s, 'b').me, 1);
});

test('compte des points : chaque boule mieux placée que la meilleure adverse', () => {
  const balls = [
    { id: 'c', kind: 'cochonnet', x: 50, y: 60 },
    { id: '0-0', kind: 'boule', owner: 0, x: 50, y: 64 },
    { id: '0-1', kind: 'boule', owner: 0, x: 54, y: 62 },
    { id: '1-0', kind: 'boule', owner: 1, x: 50, y: 70 },
    { id: '0-2', kind: 'boule', owner: 0, x: 50, y: 80 },
  ];
  assert.deepEqual([pointInfo({ balls }).holder, pointInfo({ balls }).points], [0, 2]);
  assert.equal(pointInfo({ balls: balls.filter((b) => b.owner !== 1) }).points, 3);
});

test('robot : partie complète robot contre robot jusqu’à 13 ; options du module', () => {
  let s = petanque.create({ players: PLAYERS, options: petanque.cleanOptions({ target: '7', terrain: 'nope' }), seed: 'r' });
  assert.equal(s.target, 7);
  assert.equal(s.terrains.length, TERRAINS.length);
  const rand = seeded(7);
  let n = 0;
  while (s.phase !== 'over' && n++ < 300) {
    const { expected, ...move } = chooseThrow({ state: s, rand });
    s = ok(s, move).state;
  }
  assert.equal(s.phase, 'over');
  assert.ok(Math.max(...s.scores) >= 7);
  const st = petanque.status(s);
  assert.equal(st.over, true);
  assert.equal(st.result.winners.length, 1);
  assert.match(petanque.status(petanque.create({ players: PLAYERS, options: { target: 13, terrain: 'port-maria' }, seed: 1 })).label, /Mène 1 · 0–0 · Le quai de Port Maria/);
});

test('gravillons et brindilles : dans le terrain, différents à chaque mène, visibles des deux joueurs', () => {
  for (const t of TERRAINS)
    for (let mene = 1; mene <= 20; mene++) {
      const d = scatterDebris(t, 's', mene);
      assert.ok(d.length >= 12 && d.length <= 45, `${t.id} : ${d.length}`);
      assert.deepEqual(d, scatterDebris(t, 's', mene));
      assert.notDeepEqual(d, scatterDebris(t, 's', mene + 1));
      for (const x of d) assert.ok(inBounds(t, x.x, x.y) && Math.hypot(x.x - t.circle[0], x.y - t.circle[1]) > 15);
    }
  const s = createGame({ players: PLAYERS, seed: 'v' });
  assert.deepEqual(viewFor(s, 'a').debris, viewFor(s, 'b').debris);
  assert.ok(!JSON.stringify(viewFor(s, 'a')).includes('"seed"'), 'la graine ne sort pas du serveur');
});

test('effets : un gravier dévie, une brindille retient, la boule en l’air passe au-dessus', () => {
  const t = terrainById('grande-plage');
  const roll = (debris, mode = 'pointer') => simulateThrow(t, [], { id: '0-0', kind: 'boule', owner: 0 }, { angle: UP, power: 0.4, mode, debris });
  const flat = roll([]).balls[0];
  assert.equal(flat.x, 50);
  // elle retombe vers y = 110 et s'arrête vers y = 82
  const right = roll([{ k: 'gravier', x: 50.8, y: 96, r: 0.7 }]);
  assert.ok(right.balls[0].x < 49.5, 'caillou à droite : elle part à gauche');
  assert.ok(roll([{ k: 'gravier', x: 49.2, y: 96, r: 0.7 }]).balls[0].x > 50.5);
  assert.equal(right.bumps.length, 1);
  const twig = roll([{ k: 'brindille', x: 50, y: 90, a: 0, l: 6 }]);
  assert.ok(twig.balls[0].y > flat.y + 2, 'la brindille la freine');
  assert.deepEqual(roll([{ k: 'gravier', x: 50, y: 125, r: 0.8 }]).balls, roll([]).balls);
});

test('incertitude : viser juste paie toujours, mais le même geste ne donne jamais deux fois pareil', () => {
  for (const t of TERRAINS) {
    const ends = [];
    let hit = 0;
    const n = 300;
    for (let i = 0; i < n; i++) {
      const o = { angle: UP, power: 0.45, drift: terrainDrift('i', i), debris: scatterDebris(t, 'i', i) };
      const b = simulateThrow(t, [], { id: '0-0', kind: 'boule', owner: 0 }, { ...o, mode: 'pointer' }).balls[0];
      if (b) ends.push(b);
      const target = { id: '1-0', kind: 'boule', owner: 1, x: t.circle[0], y: t.circle[1] - 12 - 128 * 0.45 };
      if (simulateThrow(t, [target], { id: '0-0', kind: 'boule', owner: 0 }, { ...o, mode: 'tirer' }).hits.includes('1-0')) hit++;
    }
    const sd = (k) => {
      const m = ends.reduce((a, b) => a + b[k], 0) / ends.length;
      return Math.sqrt(ends.reduce((a, b) => a + (b[k] - m) ** 2, 0) / ends.length);
    };
    assert.ok(sd('x') > 1.5 && sd('x') < 5, `${t.id} : écart de côté ${sd('x')}`);
    assert.ok(sd('y') > 2.5 && sd('y') < 8, `${t.id} : écart en longueur ${sd('y')}`);
    assert.ok(hit / n > 0.8, `${t.id} : un tir bien visé touche (${hit}/${n})`);
  }
});

test('partie commencée avant les gravillons : elle continue, le sol se garnit à la mène suivante', () => {
  let s = createGame({ players: PLAYERS, target: 7, seed: 'vieux' });
  delete s.debris;
  const rand = seeded(3);
  while (s.mene === 1) {
    const { expected, ...move } = chooseThrow({ state: s, rand });
    s = ok(s, move).state;
  }
  assert.ok(s.debris.length >= 12);
});
