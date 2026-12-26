// Partidas completas sem gráficos, com os dois lados seguindo uma política simples: ir ao objetivo.
// Uso: node test/sim-balance.helper.js [quantidade de sementes]
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';
import { createGame } from '../src/sim/game.js';
import { createRng } from '../src/sim/rng.js';
import { TEAMS } from '../src/core/config.js';

export function playMatch({ seed, aspect = 1.3, maxMinutes = 40, regroup = 0 }) {
  const game = createGame({ seed, aspect });
  const rng = createRng(seed + 99);
  let ticks = 0;
  let spent = 0;
  let worst = 0;
  let deaths = 0;
  let peak = 0;
  while (!game.state.winner && game.state.time < maxMinutes * 60) {
    if (ticks % 40 === 0) {
      for (const team of TEAMS) {
        const view = game.getView(team);
        const idle = view.own.filter((u) => !u.order && Math.hypot(u.x, u.z) > 8);
        // Com reagrupamento, quem está longe espera juntar "regroup" unidades antes de avançar.
        const far = view.own.filter((u) => Math.hypot(u.x, u.z) > 30);
        const ready = view.own.length - far.length >= 6 || far.length >= regroup;
        const side = team === 'blue' ? 1 : -1;
        if (idle.length) {
          const z = ready ? rng.range(-4, 4) : side * 45;
          game.command(team, { type: 'move', unitIds: idle.map((u) => u.id), x: rng.range(-4, 4), z });
        }
      }
    }
    const start = performance.now();
    game.step(0.05);
    const ms = performance.now() - start;
    spent += ms;
    if (ms > worst) worst = ms;
    ticks++;
    peak = Math.max(peak, game.state.units.length);
    for (const e of game.drainEvents()) if (e.type === 'death') deaths++;
  }
  return {
    seed,
    aspect,
    winner: game.state.winner,
    minutes: game.state.time / 60,
    score: { blue: Math.round(game.state.score.blue), red: Math.round(game.state.score.red) },
    deaths,
    peak,
    msPerStep: spent / ticks,
    worstMs: worst,
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const n = Number(process.argv[2] ?? 16);
  const aspects = [0.7, 1, 1.3, 2];
  const regroup = Number(process.argv[3] ?? 0);
  const results = [];
  for (let i = 0; i < n; i++) results.push(playMatch({ seed: i + 1, aspect: aspects[i % 4], regroup }));
  console.table(results.map((r) => ({ ...r, score: `${r.score.blue}x${r.score.red}` })));
  const mins = results.map((r) => r.minutes).sort((a, b) => a - b);
  console.log('minutos: min', mins[0].toFixed(1), 'mediana', mins[n >> 1].toFixed(1), 'max', mins[n - 1].toFixed(1));
  console.log('vitórias azul', results.filter((r) => r.winner === 'blue').length, 'vermelho', results.filter((r) => r.winner === 'red').length);
}
