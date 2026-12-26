// Grades pré-calculadas do terreno (relevo, velocidade) e busca de caminho A*.
import { CONFIG } from '../core/config.js';
import { coverAt, onRoad } from './terrain.js';

const HEIGHT_CELL = 2;
const NAV_CELL = 3;
const HEURISTIC_WEIGHT = 1.3;  // A* um pouco guloso: visita bem menos células no mapa grande
const PATH_CACHE = 16;         // caminhos recentes, reaproveitados por colegas de grupo

export function createGrid(terrain) {
  const hw = terrain.width / 2;
  const hl = terrain.length / 2;

  // Relevo amostrado, para linha de visão barata.
  const hx = Math.ceil(terrain.width / HEIGHT_CELL) + 2;
  const hz = Math.ceil(terrain.length / HEIGHT_CELL) + 2;
  const heights = new Float32Array(hx * hz);
  for (let j = 0; j < hz; j++) {
    for (let i = 0; i < hx; i++) heights[j * hx + i] = terrain.heightAt(i * HEIGHT_CELL - hw, j * HEIGHT_CELL - hl);
  }
  function height(x, z) {
    let fx = (x + hw) / HEIGHT_CELL;
    let fz = (z + hl) / HEIGHT_CELL;
    fx = fx < 0 ? 0 : fx > hx - 1.001 ? hx - 1.001 : fx;
    fz = fz < 0 ? 0 : fz > hz - 1.001 ? hz - 1.001 : fz;
    const i = fx | 0;
    const j = fz | 0;
    const tx = fx - i;
    const tz = fz - j;
    const k = j * hx + i;
    const a = heights[k] + (heights[k + 1] - heights[k]) * tx;
    const b = heights[k + hx] + (heights[k + hx + 1] - heights[k + hx]) * tx;
    return a + (b - a) * tz;
  }

  /** Há linha de visão entre dois pontos (alturas absolutas)? Morros bloqueiam. */
  function lineOfSight(x0, z0, y0, x1, z1, y1) {
    const dx = x1 - x0;
    const dz = z1 - z0;
    const n = Math.ceil(Math.sqrt(dx * dx + dz * dz) / 2.5);
    for (let s = 1; s < n; s++) {
      const t = s / n;
      if (height(x0 + dx * t, z0 + dz * t) > y0 + (y1 - y0) * t) return false;
    }
    return true;
  }

  // Grade de navegação: multiplicador de velocidade por tipo.
  const nx = Math.ceil(terrain.width / NAV_CELL);
  const nz = Math.ceil(terrain.length / NAV_CELL);
  const size = nx * nz;
  const speed = { infantry: new Float32Array(size), tank: new Float32Array(size) };
  const cost = { infantry: new Float32Array(size), tank: new Float32Array(size) };
  const cellX = (i) => -hw + (i + 0.5) * (terrain.width / nx);
  const cellZ = (j) => -hl + (j + 0.5) * (terrain.length / nz);
  const sx = terrain.width / nx;
  const sz = terrain.length / nz;
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = cellX(i);
      const z = cellZ(j);
      const slope = Math.hypot(height(x + 1.5, z) - height(x - 1.5, z), height(x, z + 1.5) - height(x, z - 1.5)) / 3;
      const road = onRoad(terrain, x, z);
      const kind = coverAt(terrain, x, z);
      for (const type of ['infantry', 'tank']) {
        let v = 1;
        if (kind === 'forest') v = CONFIG.forestSpeed[type];
        else if (kind) v = CONFIG.roughSpeed[type];
        if (road) v = CONFIG.roadSpeed;
        speed[type][j * nx + i] = v;
        cost[type][j * nx + i] = (1 + slope * (type === 'tank' ? 3 : 2)) / v;
      }
    }
  }

  const toCell = (x, z) => {
    let i = Math.floor((x + hw) / sx);
    let j = Math.floor((z + hl) / sz);
    i = i < 0 ? 0 : i >= nx ? nx - 1 : i;
    j = j < 0 ? 0 : j >= nz ? nz - 1 : j;
    return j * nx + i;
  };
  const speedFactor = (type, x, z) => speed[type][toCell(x, z)];

  // Custo de ir em linha reta (usado para atalhar o caminho).
  function lineCost(type, ax, az, bx, bz) {
    const d = Math.hypot(bx - ax, bz - az);
    const n = Math.max(1, Math.ceil(d / 2));
    let total = 0;
    for (let s = 0; s < n; s++) {
      const t = (s + 0.5) / n;
      total += cost[type][toCell(ax + (bx - ax) * t, az + (bz - az) * t)];
    }
    return (total / n) * d;
  }

  const g = new Float64Array(size);
  const came = new Int32Array(size);
  const seen = new Uint32Array(size);
  const closed = new Uint32Array(size);
  const heapId = [];
  const heapF = [];
  let stamp = 0;

  function push(id, f) {
    let i = heapId.length;
    heapId.push(id);
    heapF.push(f);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (heapF[p] <= f) break;
      heapId[i] = heapId[p];
      heapF[i] = heapF[p];
      i = p;
    }
    heapId[i] = id;
    heapF[i] = f;
  }
  function pop() {
    const top = heapId[0];
    const id = heapId.pop();
    const f = heapF.pop();
    const n = heapId.length;
    if (n > 0) {
      let i = 0;
      for (;;) {
        let c = i * 2 + 1;
        if (c >= n) break;
        if (c + 1 < n && heapF[c + 1] < heapF[c]) c++;
        if (heapF[c] >= f) break;
        heapId[i] = heapId[c];
        heapF[i] = heapF[c];
        i = c;
      }
      heapId[i] = id;
      heapF[i] = f;
    }
    return top;
  }

  const recent = [];
  let recentAt = 0;

  /** Lista de pontos {x,z} do início (exclusivo) até o destino (inclusivo). */
  function findPath(type, ax, az, bx, bz) {
    const goal = { x: bx, z: bz };
    const straight = Math.hypot(bx - ax, bz - az);
    const minCost = 1 / CONFIG.roadSpeed;
    if (straight < NAV_CELL * 2 || lineCost(type, ax, az, bx, bz) <= straight * 1.02) return [goal];
    // Quem sai de perto e vai para perto usa o mesmo caminho, só com o fim trocado.
    for (const r of recent) {
      if (r.type === type && Math.hypot(r.ax - ax, r.az - az) < 6 && Math.hypot(r.bx - bx, r.bz - bz) < 9) {
        return [...r.path.slice(0, -1), goal];
      }
    }
    const start = toCell(ax, az);
    const end = toCell(bx, bz);
    const ei = end % nx;
    const ej = (end / nx) | 0;
    const c = cost[type];
    stamp++;
    heapId.length = 0;
    heapF.length = 0;
    g[start] = 0;
    seen[start] = stamp;
    came[start] = -1;
    push(start, 0);
    while (heapId.length) {
      const id = pop();
      if (id === end) break;
      if (closed[id] === stamp) continue;
      closed[id] = stamp;
      const i = id % nx;
      const j = (id / nx) | 0;
      for (let dj = -1; dj <= 1; dj++) {
        const jj = j + dj;
        if (jj < 0 || jj >= nz) continue;
        for (let di = -1; di <= 1; di++) {
          const ii = i + di;
          if ((!di && !dj) || ii < 0 || ii >= nx) continue;
          const next = jj * nx + ii;
          if (closed[next] === stamp) continue;
          const step = (di && dj ? Math.SQRT2 : 1) * NAV_CELL;
          const total = g[id] + step * (c[id] + c[next]) * 0.5;
          if (seen[next] === stamp && g[next] <= total) continue;
          seen[next] = stamp;
          g[next] = total;
          came[next] = id;
          const ax2 = Math.abs(ii - ei);
          const az2 = Math.abs(jj - ej);
          const h = (Math.max(ax2, az2) + (Math.SQRT2 - 1) * Math.min(ax2, az2)) * NAV_CELL * minCost * HEURISTIC_WEIGHT;
          push(next, total + h);
        }
      }
    }
    if (seen[end] !== stamp) return [goal];
    const cells = [];
    for (let id = came[end]; id >= 0 && id !== start; id = came[id]) cells.push(id);
    cells.reverse();
    const points = cells.map((id) => ({ x: cellX(id % nx), z: cellZ((id / nx) | 0), g: g[id] }));
    points.push({ ...goal, g: g[end] });
    // Atalhos: pula pontos quando a reta não custa mais que o caminho na grade.
    const path = [];
    let from = { x: ax, z: az, g: 0 };
    let k = 0;
    while (k < points.length) {
      let best = k;
      for (let m = k + 1; m < points.length && m <= k + 14; m++) {
        if (lineCost(type, from.x, from.z, points[m].x, points[m].z) <= (points[m].g - from.g) * 1.03) best = m;
      }
      from = points[best];
      path.push({ x: from.x, z: from.z });
      k = best + 1;
    }
    if (path.length > 1) recent[recentAt++ % PATH_CACHE] = { type, ax, az, bx, bz, path };
    return path;
  }

  return { height, lineOfSight, speedFactor, findPath };
}
