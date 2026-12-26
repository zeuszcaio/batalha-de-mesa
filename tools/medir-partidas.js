// Mede a duração de partidas IA x IA sem gráficos: node tools/medir-partidas.js [sementes] [metaDePontos]
import { createGame } from '../src/sim/game.js';
import { createAI } from '../src/ai/ai.js';
import { CONFIG } from '../src/core/config.js';

const n = Number(process.argv[2] ?? 8);
if (process.argv[3]) CONFIG.scoreGoal = Number(process.argv[3]);
for (const [blue, red] of [['facil', 'facil'], ['medio', 'medio'], ['dificil', 'dificil'], ['dificil', 'facil'], ['medio', 'facil'], ['dificil', 'medio']]) {
  const times = [];
  let strong = 0;
  for (let seed = 1; seed <= n; seed++) {
    const game = createGame({ seed, aspect: [0.7, 1, 1.3, 2][seed % 4] });
    const swap = seed % 2 === 0;
    const lv = swap ? { blue: red, red: blue } : { blue, red };
    const ais = { blue: createAI({ team: 'blue', difficulty: lv.blue, seed }), red: createAI({ team: 'red', difficulty: lv.red, seed: seed + 1000 }) };
    while (!game.state.winner && game.state.time < 2400) {
      for (const t of seed % 2 ? ['blue', 'red'] : ['red', 'blue']) for (const c of ais[t].update(game.getView(t), 0.25)) game.command(t, c);
      game.step(0.25);
      game.drainEvents();
    }
    times.push(game.state.time / 60);
    if (game.state.winner === (swap ? 'red' : 'blue')) strong++;
  }
  times.sort((a, b) => a - b);
  console.log(`${blue} x ${red}: 1º venceu ${strong}/${n}; minutos mín ${times[0].toFixed(1)} mediana ${times[n >> 1].toFixed(1)} máx ${times[n - 1].toFixed(1)}`);
}
