import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGestures, createFingerTouch, projectPointer } from '../src/controls/gestures.js';

const unit = (id, x, z, type = 'infantry') => ({ id, x, z, type });
const view = () => ({ own: [unit(1, 0, 40), unit(2, 10, 40), unit(3, 50, 50, 'tank')], enemies: [unit(9, 0, -40)] });
const P = (pressed, x, z, extra = {}) => ({ id: 'right', pressed, field: x === null ? null : { x, z }, time: 0, ...extra });
const opts = { unitsPerMeter: 160 };
function tap(g, v, x, z, id = 'right') {
  g.update([P(false, x, z, { id })], v, opts);
  g.update([P(true, x, z, { id })], v, opts);
  return g.update([P(false, x, z, { id })], v, opts);
}

test('toque seleciona, move, ataca e desseleciona', () => {
  const g = createGestures(), v = view();
  assert.deepEqual(tap(g, v, -30, 0), []);
  assert.deepEqual(tap(g, v, 1, 42), [{ type: 'select', unitIds: [1] }]);
  assert.deepEqual(tap(g, v, -30, 0), [{ type: 'move', unitIds: [1], x: -30, z: 0 }]);
  assert.deepEqual(tap(g, v, 1, -39), [{ type: 'attack', unitIds: [1], targetId: 9 }]);
  assert.deepEqual(tap(g, v, 0, 40), [{ type: 'clear' }]);
  assert.equal(g.selectedIds.size, 0);
});

test('arrasto seleciona grupo, mesmo começando sobre uma unidade', () => {
  const g = createGestures(), v = view();
  g.update([P(false, 0, 40)], v, opts);
  g.update([P(true, 0, 40)], v, opts);
  g.update([P(true, 12, 40)], v, opts);
  assert.deepEqual(g.dragCircle, { x: 6, z: 40, radius: 6 });
  assert.deepEqual(g.update([P(false, 12, 40)], v, opts), [{ type: 'select', unitIds: [1, 2] }]);
  assert.equal(g.dragCircle, null);
});

test('mortas saem da seleção', () => {
  const g = createGestures(), v = view();
  tap(g, v, 0, 40);
  v.own.shift();
  g.update([P(false, 0, 0)], v, opts);
  assert.equal(g.selectedIds.size, 0);
});

test('segunda mão não interfere', () => {
  const g = createGestures(), v = view();
  tap(g, v, 0, 40);
  const L = (pr, x, z) => P(pr, x, z, { id: 'left' });
  g.update([L(false, -30, 0), P(false, 30, 0)], v, opts);
  g.update([L(true, -30, 0), P(false, 30, 0)], v, opts);
  assert.deepEqual(g.update([L(true, -30, 0), P(true, 30, 0)], v, opts), []);
  assert.deepEqual(g.update([L(true, -30, 0), P(false, 30, 0)], v, opts), []);
  assert.deepEqual(g.update([L(false, -30, 0), P(false, 30, 0)], v, opts), [{ type: 'move', unitIds: [1], x: -30, z: 0 }]);
});

test('perda de rastreamento, painel e reset não geram ordem', () => {
  const g = createGestures(), v = view();
  tap(g, v, 0, 40);
  g.update([P(true, -30, 0)], v, opts);
  assert.deepEqual(g.update([P(false, null, 0, { lost: true })], v, opts), []);
  assert.deepEqual(g.update([P(false, -30, 0)], v, opts), []);
  // pinça começada sobre painel continua ignorada ao sair dele
  g.update([P(true, -30, 0, { blocked: true })], v, opts);
  g.update([P(true, -30, 0)], v, opts);
  assert.deepEqual(g.update([P(false, -30, 0)], v, opts), []);
  g.reset();
  assert.deepEqual(g.update([P(true, -30, 0)], v, opts), []);
  assert.deepEqual(g.update([P(false, -30, 0)], v, opts), []);
  assert.deepEqual(g.update([P(false, null, 0, { secondary: true })], v, opts), [{ type: 'clear' }]);
});

test('projeção: toque vertical, raio, relevo e rotação', () => {
  const t = { position: { x: 1, y: 0.7, z: -1 }, yaw: Math.PI / 2, scale: 0.005 };
  const terrain = { width: 140, length: 180, heightAt: () => 0 };
  // yaw 90°: +z local aponta para +x do mundo
  const near = { kind: 'hand', position: { x: 1.2, y: 0.8, z: -1 }, rayOrigin: { x: 0, y: 2, z: 0 }, rayDir: { x: 0, y: 1, z: 0 } };
  let r = projectPointer(near, t, terrain);
  assert.equal(r.mode, 'touch');
  assert.ok(Math.abs(r.x) < 1e-9 && Math.abs(r.z - 40) < 1e-9);
  const far = { kind: 'controller', position: { x: 1, y: 1.7, z: 0 }, rayOrigin: { x: 1, y: 1.7, z: 0 }, rayDir: { x: 0, y: -1, z: -1 } };
  r = projectPointer(far, t, terrain);
  assert.equal(r.mode, 'ray');
  assert.ok(Math.abs(r.x) < 0.1 && Math.abs(r.z) < 0.1);
  const hill = { ...terrain, heightAt: (x, z) => (Math.hypot(x, z) < 20 ? 6 : 0) };
  const down = { kind: 'mouse', rayOrigin: { x: 1, y: 2, z: -1 }, rayDir: { x: 0, y: -1, z: 0 } };
  assert.ok(projectPointer(down, t, hill));
  assert.equal(projectPointer({ ...down, rayDir: { x: 0, y: 1, z: 0 } }, t, terrain), null);
  assert.equal(projectPointer({ ...down, rayOrigin: { x: 5, y: 2, z: -1 } }, t, terrain), null);
  assert.equal(projectPointer({ ...near, lost: true }, t, terrain), null);
});

test('arrasto a partir de unidade selecionada dá a ordem onde soltar (mover ou atacar)', () => {
  const g = createGestures(), v = view();
  const drag = (x, z) => {
    g.update([P(false, 0, 40)], v, opts);
    g.update([P(true, 0, 40)], v, opts);
    g.update([P(true, x, z)], v, opts);
    assert.equal(g.dragCircle, null, 'ordem direta não desenha círculo de seleção');
    return g.update([P(false, x, z)], v, opts);
  };
  tap(g, v, 0, 40);
  assert.deepEqual(drag(-30, 0), [{ type: 'move', unitIds: [1], x: -30, z: 0 }]);
  assert.deepEqual(drag(0, -40), [{ type: 'attack', unitIds: [1], targetId: 9 }]);
  assert.deepEqual([...g.selectedIds], [1]);
});

test('modo de ordem e pontos de passagem vão no comando', () => {
  const g = createGestures(), v = view();
  const o = { ...opts, orderType: 'attackMove', queue: true };
  g.select([1]);
  g.update([P(false, -30, 0)], v, o);
  g.update([P(true, -30, 0)], v, o);
  assert.deepEqual(g.update([P(false, -30, 0)], v, o), [{ type: 'attackMove', unitIds: [1], x: -30, z: 0, queue: true }]);
});

test('toque do dedo na mesa: só depois de levantar o dedo', () => {
  const finger = createFingerTouch();
  const transform = { position: { x: 0, y: 0.75, z: 0 }, yaw: 0, scale: 0.005 };
  const terrain = { width: 200, length: 200 };
  const hand = (y) => ({ id: 'right', kind: 'hand', pressed: false, tip: { x: 0.1, y, z: 0 } });
  assert.equal(finger.update(hand(0.755), transform, terrain).pressed, false, 'mão já apoiada não vale');
  assert.equal(finger.update(hand(0.82), transform, terrain).pressed, false);
  const touch = finger.update(hand(0.755), transform, terrain);
  assert.equal(touch.pressed, true);
  assert.equal(Math.round(touch.field.x), 20);
  assert.equal(finger.update(hand(0.8), transform, terrain).pressed, false);
  assert.equal(finger.update(hand(1.2), transform, terrain), null);
});
