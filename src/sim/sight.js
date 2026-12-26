// Névoa de guerra: quais inimigos cada time enxerga e quais pontos do chão estão à vista.
import { CONFIG } from '../core/config.js';
import { coverAt } from './terrain.js';

export const TARGET_HEIGHT = { infantry: 1.3, tank: 2.0 };
const FOG_CELL = 4;

/** Retrato dos observadores de um time num instante. isVisible é calculado sob demanda e guardado por célula. */
export function createSnapshot(terrain, grid, units, team) {
  const observers = [];
  for (const u of units) {
    if (u.team !== team) continue;
    const c = CONFIG[u.type];
    observers.push({ x: u.x, z: u.z, sight: c.sight, y: grid.height(u.x, u.z) + c.eye });
  }
  const hw = terrain.width / 2;
  const hl = terrain.length / 2;
  const nx = Math.ceil(terrain.width / FOG_CELL);
  const nz = Math.ceil(terrain.length / FOG_CELL);
  let cache = null; // 0 = não calculado, 1 = oculto, 2 = visível

  function isVisible(x, z) {
    if (!(x >= -hw && x <= hw && z >= -hl && z <= hl)) return false;
    const i = Math.min(nx - 1, Math.floor((x + hw) / FOG_CELL));
    const j = Math.min(nz - 1, Math.floor((z + hl) / FOG_CELL));
    cache ??= new Uint8Array(nx * nz);
    const k = j * nx + i;
    if (cache[k] === 0) {
      const cx = (i + 0.5) * FOG_CELL - hw;
      const cz = (j + 0.5) * FOG_CELL - hl;
      const y = grid.height(cx, cz) + 1;
      cache[k] = sees(grid, observers, cx, cz, y, 1) ? 2 : 1;
    }
    return cache[k] === 2;
  }
  return { isVisible, observers };
}

// `observers.last` é quem viu o ponto anterior: pontos vizinhos quase sempre são vistos pelo mesmo,
// o que evita percorrer a lista toda (importa com mapa grande e muitas unidades).
function sees(grid, observers, x, z, y, factor) {
  const first = observers.last ?? 0;
  for (let n = -1; n < observers.length; n++) {
    const i = n < 0 ? first : n;
    const o = observers[i];
    if (!o || (n >= 0 && i === first)) continue;
    const dx = x - o.x;
    const dz = z - o.z;
    const r = o.sight * factor;
    if (dx * dx + dz * dz <= r * r && grid.lineOfSight(o.x, o.z, o.y, x, z, y)) {
      observers.last = i;
      return true;
    }
  }
  return false;
}

/** Ids das unidades inimigas que o time enxerga agora. */
export function visibleEnemies(terrain, grid, units, team, snapshot) {
  const ids = new Set();
  for (const u of units) {
    if (u.team === team) continue;
    // Quem está dentro da floresta só é visto de mais perto.
    const factor = coverAt(terrain, u.x, u.z) === 'forest' ? CONFIG.forestConcealment : 1;
    const y = grid.height(u.x, u.z) + TARGET_HEIGHT[u.type];
    if (sees(grid, snapshot.observers, u.x, u.z, y, factor)) ids.add(u.id);
  }
  return ids;
}
