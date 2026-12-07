import assert from 'node:assert/strict';
import test from 'node:test';
import { Input } from '../src/game/input/Input.ts';
import { touchDirection } from '../src/game/input/touchDirection.ts';
import { resolveArcadeAction, resolveGrabAction } from '../src/game/input/arcadeControls.ts';

function fixture() {
  const win = new EventTarget();
  const doc = Object.assign(new EventTarget(), { hidden: false });
  Object.assign(globalThis, { window: win, document: doc });
  const input = new Input();
  const key = (type: string, code: string) => win.dispatchEvent(Object.assign(new Event(type), { code }));
  return { input, win, doc, key };
}

test('touch movement supports eight directions, neutral center and lateral facing inputs', () => {
  assert.deepEqual(touchDirection(0.1, 0.1), []);
  assert.deepEqual(touchDirection(1, 0.1), ['KeyD']);
  assert.deepEqual(touchDirection(-1, -1), ['KeyA', 'KeyW']);
  assert.deepEqual(touchDirection(0, 1), ['KeyS']);
  assert.deepEqual(touchDirection(1, 1), ['KeyD', 'KeyS']);
});

test('movement and action pointers stay independent of each other and of the keyboard', () => {
  const { input, key } = fixture();
  input.setVirtual('stick', ['KeyD']);
  input.setVirtual('finger-a', ['KeyJ']);
  input.endFrame();
  input.setVirtual('finger-a', []);
  assert.equal(input.isDown('KeyD'), true);
  assert.equal(input.isDown('KeyJ'), false);
  key('keydown', 'KeyD');
  input.setVirtual('stick', []);
  assert.equal(input.isDown('KeyD'), true);
  key('keyup', 'KeyD');
  assert.equal(input.isDown('KeyD'), false);
});

test('short A+B taps survive a render interval and use special/throw priority', () => {
  const { input } = fixture();
  input.setVirtual('special', ['KeyJ', 'KeyK']);
  input.setVirtual('special', []);
  const buttons = {
    attackPressed: input.wasPressed('KeyJ'), jumpPressed: input.wasPressed('KeyK'),
    attackHeld: input.isDown('KeyJ'), jumpHeld: input.isDown('KeyK'),
  };
  assert.equal(resolveArcadeAction(buttons), 'special');
  assert.equal(resolveGrabAction(buttons), 'throw');
  input.endFrame();
  assert.equal(input.isDown('KeyJ', 'KeyK'), false);
  assert.equal(input.wasPressed('KeyJ', 'KeyK'), false);
});

test('releasing special does not release a separately held attack finger', () => {
  const { input } = fixture();
  input.setVirtual('attack', ['KeyJ']);
  input.setVirtual('special', ['KeyJ', 'KeyK']);
  input.endFrame();
  input.setVirtual('special', []);
  assert.equal(input.isDown('KeyJ'), true);
  assert.equal(input.isDown('KeyK'), false);
});

test('repeat taps create edges for run gesture; holding does not repeat attacks', () => {
  const { input } = fixture();
  input.setVirtual('stick', ['KeyD']);
  assert.equal(input.wasPressed('KeyD'), true);
  input.endFrame();
  input.setVirtual('stick', ['KeyD']);
  assert.equal(input.wasPressed('KeyD'), false);
  input.setVirtual('stick', []);
  input.endFrame();
  input.setVirtual('stick', ['KeyD']);
  assert.equal(input.wasPressed('KeyD'), true);
});

test('blur and hidden page discard held and buffered input', () => {
  const { input, win, doc, key } = fixture();
  key('keydown', 'ArrowLeft');
  input.setVirtual('attack', ['KeyJ']);
  win.dispatchEvent(new Event('blur'));
  assert.equal(input.isDown('KeyA', 'KeyJ'), false);
  assert.equal(input.wasPressed('KeyJ'), false);
  input.setVirtual('jump', ['KeyK']);
  doc.hidden = true;
  doc.dispatchEvent(new Event('visibilitychange'));
  assert.equal(input.isDown('KeyK'), false);
});
