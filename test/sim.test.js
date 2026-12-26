import test from 'node:test';
import assert from 'node:assert/strict';
import { performance } from 'node:perf_hooks';
import { createGame } from '../src/sim/game.js';
import { CONFIG } from '../src/core/config.js';
import { run, scenario } from './sim-helpers.js';
import { playMatch } from './sim-balance.helper.js';

const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

test('infantaria anda devagar e chega ao destino', () => {
  const game = createGame({ seed: 2 });
  const [u] = scenario(game, [['blue', 'infantry', 0, 60], ['red', 'infantry', 0, -80]]);
  game.command('blue', { type: 'move', unitIds: [u.id], x: 0, z: 30 });
  const start = { x: u.x, z: u.z };
  run(game, 5);
  assert.ok(dist(u, start) <= CONFIG.infantry.speed * CONFIG.roadSpeed * 5 + 0.1);
  assert.ok(dist(u, start) > 4);
  run(game, 30);
  assert.equal(u.order, null);
  assert.ok(dist(u, { x: 0, z: 30 }) < 3);
});

test('tanque acelera aos poucos, gira o casco devagar e freia no destino', () => {
  const game = createGame({ seed: 2 });
  const [tank] = scenario(game, [['blue', 'tank', 0, 50], ['red', 'infantry', 0, -80]]);
  game.command('blue', { type: 'move', unitIds: [tank.id], x: 0, z: 10 });
  run(game, 1);
  assert.ok(tank.speedNow <= CONFIG.tank.accel * 1.01, `velocidade ${tank.speedNow}`);
  let heading = tank.heading;
  let speed = tank.speedNow;
  for (let i = 0; i < 600 && tank.order; i++) {
    game.step(0.05);
    const turned = Math.abs(Math.atan2(Math.sin(tank.heading - heading), Math.cos(tank.heading - heading)));
    assert.ok(turned <= CONFIG.tank.turnRate * 0.05 + 1e-9);
    assert.ok(tank.speedNow - speed <= CONFIG.tank.accel * 0.05 + 1e-9);
    assert.ok(speed - tank.speedNow <= CONFIG.tank.brake * 0.05 + 1e-9);
    heading = tank.heading;
    speed = tank.speedNow;
  }
  assert.equal(tank.order, null);
  assert.ok(dist(tank, { x: 0, z: 10 }) < 4);
});

test('canhão só dispara com a torre alinhada e respeita a recarga', () => {
  const game = createGame({ seed: 2 });
  // Inimigo atrás do tanque azul (que começa virado para -z).
  const [blue, red] = scenario(game, [['blue', 'tank', 0, 0], ['red', 'tank', 0, 25]]);
  red.hp = red.maxHp = 1e6;
  const shots = [];
  let time = 0;
  for (let i = 0; i < 600; i++) {
    game.step(0.05);
    time += 0.05;
    for (const e of game.drainEvents()) {
      if (e.type !== 'shot' || e.shooterId !== blue.id) continue;
      const aim = Math.atan2(e.to.x - e.from.x, e.to.z - e.from.z);
      if (e.hit) assert.ok(Math.abs(Math.atan2(Math.sin(aim - blue.turretHeading), Math.cos(aim - blue.turretHeading))) < 0.06);
      shots.push(time);
    }
  }
  assert.ok(shots[0] > 2.5, `meia-volta da torre leva tempo (${shots[0]})`);
  for (let i = 1; i < shots.length; i++) assert.ok(shots[i] - shots[i - 1] >= CONFIG.tank.reload - 0.06);
  assert.ok(shots.length >= 3);
});

test('metralhadora contra infantaria e infantaria danifica tanque só de perto', () => {
  const game = createGame({ seed: 2 });
  const [tank, soldier] = scenario(game, [['blue', 'tank', 0, 5], ['red', 'infantry', 0, -12]]);
  soldier.hp = soldier.maxHp = 1e6;
  let events = run(game, 10);
  assert.ok(events.some((e) => e.type === 'shot' && e.weapon === 'mg' && e.shooterId === tank.id));
  assert.ok(!events.some((e) => e.type === 'shot' && e.shooterId === soldier.id), 'longe demais para o foguete');
  soldier.z = -3;
  events = run(game, 10);
  assert.ok(events.some((e) => e.type === 'shot' && e.shooterId === soldier.id && e.targetId === tank.id));
});

test('atacar persegue até ter alcance', () => {
  const game = createGame({ seed: 2 });
  const [blue, spotter, red] = scenario(game, [
    ['blue', 'infantry', 0, 30],
    ['blue', 'tank', 6, 14],
    ['red', 'infantry', 0, -5],
  ]);
  red.hp = red.maxHp = 1e6;
  spotter.hp = 1e6;
  game.command('blue', { type: 'attack', unitIds: [blue.id], targetId: red.id });
  assert.equal(blue.order?.targetId, red.id);
  run(game, 15);
  assert.ok(dist(blue, red) <= CONFIG.infantry.range);
});

test('grupo se espalha em formação, sem empilhar', () => {
  const game = createGame({ seed: 4 });
  const ids = game.state.units.filter((u) => u.team === 'blue').map((u) => u.id);
  game.command('blue', { type: 'move', unitIds: ids, x: 10, z: 40 });
  run(game, 90);
  const units = game.state.units.filter((u) => u.team === 'blue' && ids.includes(u.id));
  for (let i = 0; i < units.length; i++) {
    for (let j = i + 1; j < units.length; j++) assert.ok(dist(units[i], units[j]) > 1.2);
    assert.ok(dist(units[i], { x: 10, z: 40 }) < 22);
    assert.equal(units[i].order, null);
  }
});

test('comando ignora unidades do outro time', () => {
  const game = createGame({ seed: 2 });
  const red = game.state.units.find((u) => u.team === 'red');
  game.command('blue', { type: 'move', unitIds: [red.id], x: 0, z: 0 });
  assert.equal(red.order, null);
});

test('controle do objetivo, pontuação e vitória', () => {
  const game = createGame({ seed: 2 });
  const [blue, red] = scenario(game, [['blue', 'infantry', 0, 0], ['red', 'infantry', 0, -60]]);
  run(game, 10);
  assert.equal(game.state.control, 'blue');
  assert.ok(game.state.score.blue >= 9.9 * CONFIG.pointsPerSecond);
  assert.equal(game.state.score.red, 0);
  blue.hp = red.hp = 1e6;
  Object.assign(red, { x: 2, z: 0 });
  game.step(0.05);
  const before = game.state.score.blue;
  run(game, 3);
  assert.equal(game.state.control, 'contested');
  assert.equal(game.state.score.blue, before);
  Object.assign(red, { x: 0, z: -60 });
  Object.assign(blue, { x: 0, z: 60 });
  run(game, 1);
  assert.equal(game.state.control, 'neutral');
  Object.assign(blue, { x: 0, z: 0 });
  game.state.score.blue = game.state.goal - 1;
  const events = run(game, 3);
  assert.equal(game.state.winner, 'blue');
  assert.ok(events.some((e) => e.type === 'win' && e.team === 'blue'));
  const time = game.state.time;
  run(game, 1);
  assert.equal(game.state.time, time);
});

test('reforços chegam em ondas pelas bases, até o limite', () => {
  const game = createGame({ seed: 2 });
  game.state.goal = 1e9;
  const count = (team, type) => game.state.units.filter((u) => u.team === team && u.type === type).length;
  game.drainEvents();
  const events = run(game, CONFIG.reinforceEvery + 0.1);
  const spawn = events.find((e) => e.type === 'spawn' && e.team === 'blue');
  assert.equal(spawn.ids.length, CONFIG.wave.infantry);
  for (const id of spawn.ids) {
    assert.ok(dist(game.state.units.find((u) => u.id === id), game.state.terrain.bases.blue) < 16);
  }
  run(game, CONFIG.reinforceEvery * CONFIG.tankEveryWaves * CONFIG.cap.tank);
  for (const team of ['blue', 'red']) {
    assert.equal(count(team, 'infantry'), CONFIG.cap.infantry);
    assert.equal(count(team, 'tank'), CONFIG.cap.tank);
  }
});

test('determinismo: mesma semente e mesmos comandos, mesmo resultado, qualquer que seja o dt', () => {
  const play = (dt) => {
    const game = createGame({ seed: 11 });
    for (const team of ['blue', 'red']) {
      game.command(team, { type: 'move', unitIds: game.getView(team).own.map((u) => u.id), x: 0, z: 0 });
    }
    for (let i = 0; i < Math.round(120 / dt); i++) game.step(dt);
    return JSON.stringify([game.state.units, game.state.score, game.drainEvents()]);
  };
  const a = play(0.05);
  assert.equal(a, play(0.05));
  assert.equal(a, play(0.1));
});

test('partida completa termina entre 10 e 20 minutos e o passo é barato', () => {
  const results = [1, 2, 3, 4, 5].map((seed) => playMatch({ seed }));
  const minutes = results.map((r) => r.minutes).sort((a, b) => a - b);
  assert.ok(results.every((r) => r.winner));
  assert.ok(minutes[2] >= 10 && minutes[2] <= 20, `mediana ${minutes[2]}`);
  assert.ok(results.every((r) => r.msPerStep < 2));
});

test('desempenho com cerca de 70 unidades em movimento e combate', () => {
  const game = createGame({ seed: 9 });
  game.state.goal = 1e9;
  for (const u of game.state.units) u.hp = u.maxHp = 1e6;
  run(game, 200);
  for (const u of game.state.units) u.hp = 1e6;
  assert.ok(game.state.units.length >= 60);
  for (const team of ['blue', 'red']) {
    game.command(team, { type: 'move', unitIds: game.getView(team).own.map((u) => u.id), x: 0, z: 0 });
  }
  const start = performance.now();
  for (let i = 0; i < 2400; i++) game.step(0.05);
  const ms = (performance.now() - start) / 2400;
  console.log(`# ${game.state.units.length} unidades: ${ms.toFixed(3)} ms por passo`);
  assert.ok(ms < 2);
});
