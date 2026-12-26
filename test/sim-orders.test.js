// Comandos novos, fila de pontos de passagem, economia e compra.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame } from '../src/sim/game.js';
import { CONFIG } from '../src/core/config.js';
import { run, scenario } from './sim-helpers.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const setup = () => {
  const game = createGame({ seed: 2 });
  const [u, foe] = scenario(game, [['blue', 'infantry', 0, 30], ['red', 'infantry', 0, -110]]);
  u.hp = u.maxHp = foe.hp = foe.maxHp = 1e6;
  const order = (type, extra = {}) => game.command('blue', { type, unitIds: [u.id], ...extra });
  return { game, u, foe, order };
};
// roda até a condição valer; devolve false se estourar o tempo
const until = (game, seconds, ok) => {
  for (let i = 0; i < seconds * 20; i++) {
    game.step(0.05);
    if (ok()) return true;
  }
  return false;
};

test('fila: pontos de passagem são cumpridos em ordem', () => {
  const { game, u, order } = setup();
  assert.equal(order('move', { x: 0, z: 20 }), true);
  assert.equal(order('move', { x: 10, z: 20, queue: true }), true);
  assert.equal(order('attackMove', { x: 10, z: 30, queue: true }), true);
  assert.deepEqual(u.order.queue.map((p) => p.type), ['move', 'attackMove']);
  assert.ok(until(game, 30, () => u.order.queue.length === 1));
  assert.ok(dist(u, { x: 0, z: 20 }) < 3);
  assert.ok(until(game, 30, () => u.order.type === 'attackMove'));
  assert.ok(dist(u, { x: 10, z: 20 }) < 3);
  assert.ok(until(game, 30, () => u.order === null));
  assert.ok(dist(u, { x: 10, z: 30 }) < 3);
});

test('fila: no máximo CONFIG.maxQueue pontos, e sem queue a ordem é substituída', () => {
  const { u, order } = setup();
  order('move', { x: 0, z: 20 });
  for (let i = 0; i < CONFIG.maxQueue; i++) assert.equal(order('move', { x: i, z: 10, queue: true }), true);
  assert.equal(order('move', { x: 9, z: 9, queue: true }), false);
  assert.equal(u.order.queue.length, CONFIG.maxQueue);
  order('move', { x: 5, z: 25 });
  assert.equal(u.order.queue.length, 0);
});

test('a View copia a fila e não mostra ordens nem cessar fogo do inimigo', () => {
  const { game, u, foe, order } = setup();
  order('move', { x: 0, z: 20 });
  order('move', { x: 0, z: 10, queue: true });
  const view = game.getView('blue');
  view.own[0].order.queue[0].x = 99;
  view.own[0].order.queue.push({});
  assert.equal(u.order.queue.length, 1);
  assert.notEqual(u.order.queue[0].x, 99);
  assert.equal(view.own[0].holdFire, false);
  Object.assign(foe, { x: 0, z: 10 });
  run(game, 0.4);
  const seen = game.getView('blue').enemies[0];
  assert.ok(seen && !('order' in seen) && !('holdFire' in seen));
});

test('patrulha repete o ciclo origem -> pontos, inclusive pontos acrescentados', () => {
  const { game, u, order } = setup();
  order('patrol', { x: 10, z: 30 });
  order('patrol', { x: 10, z: 20, queue: true });
  const visited = [];
  let last = `${u.order.x},${u.order.z}`;
  until(game, 80, () => {
    const now = `${u.order.x},${u.order.z}`;
    if (now !== last) visited.push(last);
    last = now;
    return visited.length >= 6;
  });
  assert.deepEqual(visited, ['10,30', '10,20', '0,30', '10,30', '10,20', '0,30']);
  assert.equal(u.order.type, 'patrol');
});

test('patrulha na fila depois de um movimento volta ao fim do movimento', () => {
  const { game, u, order } = setup();
  order('move', { x: 0, z: 22 });
  order('patrol', { x: 10, z: 22, queue: true });
  assert.ok(until(game, 30, () => u.order.type === 'patrol'));
  assert.ok(until(game, 30, () => u.order.x !== 10));
  assert.ok(dist(u.order, { x: 0, z: 22 }) < 2);
});

test('avançar atacando para para atirar e depois segue; mover não para', () => {
  for (const [type, stops] of [['attackMove', true], ['move', false]]) {
    const { game, u, foe, order } = setup();
    Object.assign(foe, { x: 6, z: 5 });
    game.command('red', { type: 'holdFire', unitIds: [foe.id], value: true });
    run(game, 0.6);
    order(type, { x: 0, z: -10 });
    run(game, 12);
    assert.equal(u.z > 20, stops, `${type}: z=${u.z}`);
    foe.hp = 0;
    assert.ok(until(game, 60, () => u.order === null), type);
    assert.ok(dist(u, { x: 0, z: -10 }) < 3);
  }
});

test('manter posição, cessar fogo, parar e recuar', () => {
  const { game, u, foe, order } = setup();
  Object.assign(foe, { x: 0, z: 14 });
  assert.equal(order('holdFire', { value: true }), true);
  assert.equal(order('hold'), true);
  assert.equal(u.order.type, 'hold');
  const shotBy = (events) => events.some((e) => e.type === 'shot' && e.shooterId === u.id);
  assert.equal(shotBy(run(game, 6)), false);
  assert.ok(dist(u, { x: 0, z: 30 }) < 1);
  order('holdFire', { value: false });
  assert.equal(shotBy(run(game, 6)), true);
  order('holdFire', { value: true });
  order('attack', { targetId: foe.id });
  assert.equal(shotBy(run(game, 6)), true, 'ordem de ataque explícita atira');
  assert.equal(order('stop'), true);
  assert.equal(u.order, null);
  foe.z = -110;
  assert.equal(order('retreat'), true);
  assert.equal(u.order.type, 'retreat');
  assert.ok(until(game, 120, () => u.order === null));
  assert.ok(dist(u, game.state.terrain.bases.blue) < 12);
});

test('comandos inválidos devolvem false', () => {
  const { game, u, foe, order } = setup();
  assert.equal(order('move', { x: NaN, z: 0 }), false);
  assert.equal(order('voar'), false);
  assert.equal(order('holdFire'), false);
  assert.equal(game.command('blue', { type: 'stop', unitIds: [foe.id] }), false);
  assert.equal(game.command('blue', { type: 'move', x: 0, z: 0 }), false);
  assert.equal(game.command('blue', { type: 'buy', item: 'aviao' }), false);
  assert.equal(game.command('blue', { type: 'buy', item: 'toString' }), false);
  assert.equal(u.order, null);
});

test('economia: renda base, extra no ponto A, compra e limites', () => {
  const game = createGame({ seed: 2 });
  let view = game.getView('blue');
  assert.equal(view.money, CONFIG.startMoney);
  assert.equal(view.income, CONFIG.income.base);
  assert.deepEqual(view.shop.map((s) => s.id), ['squad', 'tank']);
  assert.equal(view.shop[1].reason, 'Sem recursos');
  assert.equal(view.shop[0].available, true);
  const before = view.own.length;
  game.drainEvents();
  assert.equal(game.command('blue', { type: 'buy', item: 'squad' }), true);
  const spawn = game.drainEvents().find((e) => e.type === 'spawn');
  assert.equal(spawn.team, 'blue');
  assert.equal(spawn.ids.length, CONFIG.shop.squad.count);
  view = game.getView('blue');
  assert.equal(view.own.length, before + 4);
  assert.equal(view.money, CONFIG.startMoney - CONFIG.shop.squad.cost);
  assert.equal(game.command('blue', { type: 'buy', item: 'squad' }), false, 'sem dinheiro');
  for (const id of spawn.ids) {
    assert.ok(dist(view.own.find((u) => u.id === id), view.terrain.bases.blue) < 20);
  }

  run(game, 10);
  assert.equal(game.getView('blue').money, CONFIG.startMoney - CONFIG.shop.squad.cost + 10 * CONFIG.income.base);

  const [holder] = scenario(game, [['blue', 'infantry', 0, 0], ['red', 'infantry', 0, -110]]);
  run(game, 1);
  assert.ok(holder.hp > 0);
  assert.equal(game.getView('blue').income, CONFIG.income.base + CONFIG.income.objective);
  assert.equal(game.getView('red').income, CONFIG.income.base);

  // compra até bater no limite
  game.state.goal = 1e9;
  run(game, 2000);
  while (game.command('blue', { type: 'buy', item: 'tank' })) run(game, 0.05);
  while (game.command('blue', { type: 'buy', item: 'squad' })) run(game, 0.05);
  view = game.getView('blue');
  assert.equal(view.own.filter((u) => u.type === 'tank').length, CONFIG.cap.tank);
  assert.ok(view.own.filter((u) => u.type === 'infantry').length > CONFIG.cap.infantry - 4);
  assert.deepEqual(view.shop.map((s) => s.reason), ['Limite de tropas', 'Limite de tropas']);
});

test('determinismo com compras, fila e patrulha', () => {
  const play = (dt) => {
    const game = createGame({ seed: 7 });
    const ids = game.getView('blue').own.map((u) => u.id);
    game.command('blue', { type: 'patrol', unitIds: ids, x: 0, z: 20 });
    game.command('blue', { type: 'patrol', unitIds: ids, x: 20, z: 0, queue: true });
    game.command('red', { type: 'attackMove', unitIds: game.getView('red').own.map((u) => u.id), x: 0, z: 0 });
    game.command('red', { type: 'buy', item: 'squad' });
    for (let i = 0; i < Math.round(150 / dt); i++) game.step(dt);
    return JSON.stringify([game.state.units, game.state.score, game.getView('red').money, game.drainEvents()]);
  };
  assert.equal(play(0.05), play(0.1));
});

test('prorrogação: em disputa, a maioria no ponto A pontua', () => {
  const game = createGame({ seed: 2 });
  const units = scenario(game, [['blue', 'infantry', 0, 0], ['blue', 'infantry', 4, 0], ['red', 'infantry', -4, 0]]);
  for (const u of units) u.hp = u.maxHp = 1e6;
  run(game, 2);
  assert.equal(game.state.score.blue, 0);
  // adianta o relógio para depois da prorrogação
  run(game, CONFIG.overtime);
  assert.equal(game.state.control, 'contested');
  assert.ok(game.state.score.blue > 0);
  assert.equal(game.state.score.red, 0);
});
