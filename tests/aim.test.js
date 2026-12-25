// Zone d'annulation du tir (minigolf et pétanque).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cancelZone } from '../public/shared/aim.js';

const ball = { x: 50, y: 100 };
const R = 6;
const at = (d) => ({ x: 50, y: 100 + d });

test('tirer puis revenir sur la balle annule ; le cercle apparaît en s’approchant', () => {
  let z = cancelZone(null, at(40), ball, R);
  assert.deepEqual(z, { armed: true, inside: false, near: 0 }); // loin : rien à l'écran
  z = cancelZone(z, at(12), ball, R);
  assert.ok(z.near > 0 && z.near < 1 && !z.inside);
  z = cancelZone(z, at(5), ball, R);
  assert.deepEqual(z, { armed: true, inside: true, near: 1 });
  z = cancelZone(z, at(20), ball, R);
  assert.equal(z.inside, false); // on ressort : le tir est de nouveau possible
});

test('poser le doigt sur la balle et tirer tout doucement n’annule pas', () => {
  let z = cancelZone(null, at(0), ball, R);
  z = cancelZone(z, at(4), ball, R);
  assert.deepEqual(z, { armed: false, inside: false, near: 0 });
  z = cancelZone(z, at(15), ball, R); // vrai tir, puis retour sur la balle
  z = cancelZone(z, at(2), ball, R);
  assert.equal(z.inside, true);
});
