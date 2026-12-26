// Utilidades dos testes: montar cenários pequenos movendo unidades à mão.
export const run = (game, seconds) => {
  const events = [];
  for (let i = 0; i < Math.round(seconds / 0.05); i++) {
    game.step(0.05);
    events.push(...game.drainEvents());
  }
  return events;
};

/** Mantém só as unidades escolhidas (as outras morrem no próximo passo) e reposiciona as que ficam. */
export function scenario(game, list) {
  const chosen = [];
  for (const [team, type, x, z] of list) {
    const u = game.state.units.find((o) => o.team === team && o.type === type && !chosen.includes(o));
    Object.assign(u, { x, z });
    chosen.push(u);
  }
  for (const u of game.state.units) if (!chosen.includes(u)) u.hp = 0;
  game.step(0.2);
  game.drainEvents();
  return chosen;
}
