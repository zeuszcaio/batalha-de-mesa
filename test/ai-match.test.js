// Partidas IA x IA na simulação real. Pulado enquanto src/sim/game.js não existir.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createAI } from '../src/ai/ai.js';

const url = new URL('../src/sim/game.js', import.meta.url);
const createGame = existsSync(url) ? (await import(url)).createGame : null;
const skip = createGame ? false : 'src/sim/game.js ainda não existe';
const DT = 0.25;
const LIMIT = 40 * 60; // s de jogo

export function playMatch({ seed, blue, red, aspect = 1.3 }) {
  const game = createGame({ seed, aspect });
  const ais = {
    blue: createAI({ team: 'blue', difficulty: blue, seed }),
    red: createAI({ team: 'red', difficulty: red, seed: seed + 1000 }),
  };
  // alterna quem decide primeiro para não favorecer um lado
  const order = seed % 2 ? ['blue', 'red'] : ['red', 'blue'];
  while (!game.state.winner && game.state.time < LIMIT) {
    for (const team of order) {
      for (const cmd of ais[team].update(game.getView(team), DT)) game.command(team, cmd);
    }
    game.step(DT);
    game.drainEvents();
  }
  return { seed, blue, red, winner: game.state.winner, minutes: game.state.time / 60, score: { ...game.state.score } };
}

function series(strong, weak, seeds, t) {
  let wins = 0;
  const times = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const strongIsBlue = seed % 4 < 2;
    const r = playMatch({ seed, blue: strongIsBlue ? strong : weak, red: strongIsBlue ? weak : strong });
    assert.ok(r.winner, `semente ${seed} não terminou`);
    const won = (r.winner === 'blue') === strongIsBlue;
    if (won) wins++;
    times.push(r.minutes);
    t.diagnostic(`semente ${seed}: ${strong}=${strongIsBlue ? 'azul' : 'vermelho'} vencedor=${won ? strong : weak} ${r.minutes.toFixed(1)} min placar ${Math.floor(r.score.blue)}x${Math.floor(r.score.red)}`);
  }
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  t.diagnostic(`${strong} venceu ${wins}/${seeds}; duração média ${avg.toFixed(1)} min (mín ${Math.min(...times).toFixed(1)}, máx ${Math.max(...times).toFixed(1)}; meta 10-20)`);
  return { wins, avg };
}

test('Difícil vence Fácil na maioria das sementes, alternando lados', { skip }, (t) => {
  const { wins } = series('dificil', 'facil', 12, t);
  assert.ok(wins >= 9, `${wins}/12`);
});

test('Difícil vence Médio e Médio vence Fácil mais do que perde', { skip }, (t) => {
  assert.ok(series('dificil', 'medio', 12, t).wins >= 7);
  assert.ok(series('medio', 'facil', 12, t).wins >= 7);
});

test('a IA compra tropas durante a partida, em todos os níveis', { skip }, () => {
  for (const level of ['facil', 'medio', 'dificil']) {
    const game = createGame({ seed: 3 });
    const ai = createAI({ team: 'blue', difficulty: level, seed: 3 });
    let bought = 0;
    for (let i = 0; i < 1200; i++) {
      for (const c of ai.update(game.getView('blue'), DT)) {
        const ok = game.command('blue', c);
        if (c.type === 'buy') { assert.ok(ok, 'só compra o que pode'); bought++; }
      }
      game.step(DT);
      game.drainEvents();
    }
    assert.ok(bought >= 2, `${level}: ${bought}`);
  }
});

test('anti-trapaça: mover inimigo escondido não muda os comandos da IA', { skip }, () => {
  const game = createGame({ seed: 5, aspect: 1.3 });
  const ai = createAI({ team: 'blue', difficulty: 'medio', seed: 1 });
  for (let i = 0; i < 240 && !game.state.winner; i++) {
    for (const c of createAiOnce(game)) game.command('red', c);
    for (const c of ai.update(game.getView('blue'), DT)) game.command('blue', c);
    game.step(DT);
  }
  const probe = () => {
    const a = createAI({ team: 'red', difficulty: 'dificil', seed: 3 });
    return a.update(game.getView('red'), 1);
  };
  const before = probe();
  const view = game.getView('red');
  const visible = new Set(view.enemies.map((e) => e.id));
  const hidden = game.state.units.filter((u) => u.team === 'blue' && !visible.has(u.id));
  assert.ok(hidden.length > 0, 'precisa haver inimigo escondido');
  for (const u of hidden) {
    // move para outro ponto que o vermelho também não vê
    const { length, width } = game.state.terrain;
    let moved = false;
    for (let z = length / 2 - 4; z > -length / 2 && !moved; z -= 7) {
      for (let x = -width / 2 + 4; x < width / 2 && !moved; x += 7) {
        if (!view.isVisible(x, z)) { u.x = x; u.z = z; u.hp = u.hp / 2; moved = true; }
      }
    }
  }
  assert.deepEqual(probe(), before);
});

const redAIs = new WeakMap();
function createAiOnce(game) {
  if (!redAIs.has(game)) redAIs.set(game, createAI({ team: 'red', difficulty: 'medio', seed: 2 }));
  return redAIs.get(game).update(game.getView('red'), DT);
}
