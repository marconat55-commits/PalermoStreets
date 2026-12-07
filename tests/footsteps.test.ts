import assert from 'node:assert/strict';
import test from 'node:test';
import { crossedFootContact } from '../src/game/animation/footsteps.ts';

test('foot contacts follow the two planted poses of a side-facing gait', () => {
  assert.equal(crossedFootContact('walk', 2, 'walk', 3, 6), true);
  assert.equal(crossedFootContact('walk', 5, 'walk', 0, 6), true);
  assert.equal(crossedFootContact('run', 1, 'run', 4, 6), true);
  assert.equal(crossedFootContact('walk', 0, 'walk', 1, 6), false);
  assert.equal(crossedFootContact('idle', 0, 'walk', 0, 6), false);
  assert.equal(crossedFootContact('walk', 2, 'run', 3, 6), false);
});
