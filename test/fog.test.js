import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { createGrid } from '../src/sim/grid.js';
import { createSnapshot, visibleEnemies } from '../src/sim/sight.js';
import { run, scenario } from './sim-helpers.js';

// Terreno artificial: plano, com um morro no centro.
const hillTerrain = {
  width: 120,
  length: 120,
  cover: [{ x: 40, z: 30, r: 8, kind: 'forest' }],
  roads: [],
  heightAt: (x, z) => 8 * Math.max(0, 1 - (x * x + z * z) / 144) ** 2,
};
const unit = (id, team, x, z) => ({ id, team, type: 'infantry', x, z });

test('morro bloqueia a linha de visão; contornando, o inimigo aparece', () => {
  const grid = createGrid(hillTerrain);
  const look = (units) => visibleEnemies(hillTerrain, grid, units, 'blue', createSnapshot(hillTerrain, grid, units, 'blue'));
  assert.equal(look([unit(1, 'blue', 0, 15), unit(2, 'red', 0, -15)]).has(2), false);
  assert.equal(look([unit(1, 'blue', 20, 15), unit(2, 'red', 20, -15)]).has(2), true);
  const snap = createSnapshot(hillTerrain, grid, [unit(1, 'blue', 0, 15)], 'blue');
  assert.equal(snap.isVisible(0, -15), false);
  assert.equal(snap.isVisible(14, 15), true);
  assert.equal(snap.isVisible(-55, -55), false, 'fora do alcance');
  assert.equal(snap.isVisible(500, 0), false, 'fora do mapa');
});

test('floresta esconde quem está longe', () => {
  const grid = createGrid(hillTerrain);
  const look = (x) => {
    const units = [unit(1, 'blue', x, 30), unit(2, 'red', 40, 30)];
    return visibleEnemies(hillTerrain, grid, units, 'blue', createSnapshot(hillTerrain, grid, units, 'blue')).has(2);
  };
  assert.equal(look(12), false); // 28 u: dentro da visão, mas escondido
  assert.equal(look(25), true);
});

test('View não vaza inimigos invisíveis nem ordens inimigas', () => {
  const game = createGame({ seed: 5 });
  assert.equal(game.getView('blue').enemies.length, 0);
  assert.equal(game.getView('red').enemies.length, 0);
  const [, red] = scenario(game, [['blue', 'infantry', 0, 10], ['red', 'infantry', 0, -5]]);
  game.command('red', { type: 'move', unitIds: [red.id], x: 0, z: -60 });
  const view = game.getView('blue');
  assert.equal(view.enemies.length, 1);
  assert.equal('order' in view.enemies[0], false);
});

test('View entrega cópias e terreno imutável', () => {
  const game = createGame({ seed: 5 });
  const view = game.getView('blue');
  view.own[0].x = 999;
  view.score.blue = 999;
  assert.notEqual(game.state.units[0].x, 999);
  assert.equal(game.state.score.blue, 0);
  assert.throws(() => (view.terrain.hills[0].h = 100), TypeError);
});

test('atacar alvo invisível é ignorado; alvo que some não continua rastreado', () => {
  const game = createGame({ seed: 5 });
  const [blue, red] = scenario(game, [['blue', 'infantry', 0, 40], ['red', 'infantry', 0, -70]]);
  game.command('blue', { type: 'attack', unitIds: [blue.id], targetId: red.id });
  assert.equal(blue.order, null);

  Object.assign(red, { x: blue.x, z: blue.z - 26 });
  blue.hp = red.hp = 1e6;
  run(game, 0.4);
  game.command('blue', { type: 'attack', unitIds: [blue.id], targetId: red.id });
  assert.equal(blue.order?.type, 'attack');
  const last = { x: red.x, z: red.z };
  Object.assign(red, { x: -40, z: -70 });
  run(game, 0.4);
  const order = game.getView('blue').own[0].order;
  assert.ok(Math.hypot(order.x - last.x, order.z - last.z) < 1, 'guarda a última posição vista');
  run(game, 25);
  assert.equal(blue.order, null);
  assert.ok(Math.hypot(blue.x - last.x, blue.z - last.z) < 4);
});

test('quem não é visto pelo time não leva tiro', () => {
  const game = createGame({ seed: 5 });
  scenario(game, [['blue', 'infantry', 0, 70], ['red', 'infantry', 0, -70]]);
  assert.ok(!run(game, 10).some((e) => e.type === 'shot'));
});
