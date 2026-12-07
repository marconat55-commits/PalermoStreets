import assert from 'node:assert/strict';
import test from 'node:test';
import { thrownBodyCrosses } from '../src/game/combat/throwCollision.ts';

test('a fast thrown enemy hits a target crossed between frames', () => {
  assert.equal(thrownBodyCrosses({ x: 100, y: 500 }, { x: 260, y: 500 }, { x: 180, y: 510 }, 90), true);
});

test('a body outside the combat lane or already on the ground does not hit', () => {
  const from = { x: 100, y: 500 };
  const to = { x: 260, y: 500 };
  assert.equal(thrownBodyCrosses(from, to, { x: 180, y: 580 }, 90), false);
  assert.equal(thrownBodyCrosses(from, to, { x: 180, y: 500 }, 0), false);
  assert.equal(thrownBodyCrosses(from, to, { x: 180, y: 500 }, 210), false);
});
