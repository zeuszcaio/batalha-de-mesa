// Geração do mapa: tudo o que é sorteado sai em pares, girados 180° em torno do centro.
import { CONFIG } from '../core/config.js';
import { createRng } from './rng.js';

export const mirror = (p) => ({ ...p, x: -p.x, z: -p.z });

export function mapDimensions(aspect) {
  const a = Math.min(CONFIG.maxAspect, Math.max(CONFIG.minAspect, Number.isFinite(aspect) ? aspect : 1.3));
  return { width: CONFIG.mapSide / Math.sqrt(a), length: CONFIG.mapSide * Math.sqrt(a) };
}

export function distToSegment(px, pz, ax, az, bx, bz) {
  const dx = bx - ax;
  const dz = bz - az;
  const l2 = dx * dx + dz * dz;
  let t = l2 > 0 ? ((px - ax) * dx + (pz - az) * dz) / l2 : 0;
  t = t < 0 ? 0 : t > 1 ? 1 : t;
  return Math.hypot(px - ax - dx * t, pz - az - dz * t);
}

function deepFreeze(o) {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.values(o).forEach(deepFreeze);
    Object.freeze(o);
  }
  return o;
}

const smooth = (a, b, v) => {
  const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a);
  return t * t * (3 - 2 * t);
};

// Ruído de valor com semente (0..1).
function valueNoise(seed) {
  const hash = (i, j) => {
    let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(seed | 0, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1103515245);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  };
  return (x, z) => {
    const i = Math.floor(x), j = Math.floor(z);
    let u = x - i, v = z - j;
    u = u * u * (3 - 2 * u);
    v = v * v * (3 - 2 * v);
    const a = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u;
    const b = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u;
    return a + (b - a) * v;
  };
}

// Relevo detalhado amostrado numa grade de ~1 u (heightAt fica barato): ondulações, sulcos de erosão
// nas encostas e estradas afundadas. Tudo é simétrico por giro de 180° e determinístico.
function heightField(terrain, seed) {
  const { width, length, hills, roads, bases, objective } = terrain;
  const noise = valueNoise(seed ^ 0x51ab);
  const fbm = (x, z) => noise(x, z) * 0.57 + noise(x * 2.1 + 31, z * 2.1 + 17) * 0.29 + noise(x * 4.3 + 7, z * 4.3 + 53) * 0.14;
  // versão simétrica de um ruído: mistura suave entre o ponto e o seu espelho perto do meio
  const sym = (x, z, scale) => {
    const w = smooth(-7, 7, z);
    return (w < 1 ? fbm(x / scale, z / scale) * (1 - w) : 0) + (w > 0 ? fbm(-x / scale, -z / scale) * w : 0);
  };

  function sample(x, z) {
    // áreas planas: bases e praça do objetivo
    const flat = smooth(objective.r, objective.r + 9, Math.hypot(x, z))
      * smooth(bases.blue.r, bases.blue.r + 8, Math.hypot(x, z - bases.blue.z))
      * smooth(bases.red.r, bases.red.r + 8, Math.hypot(x, z - bases.red.z));
    let y = (sym(x, z, 11) - 0.5) * 1.1 * flat;
    let warp = null, rough = 0;
    for (let i = 0; i < hills.length; i++) {
      const m = hills[i];
      const dx = x - m.x, dz = z - m.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > m.r * m.r * 1.6) continue;
      if (warp === null) { warp = 1 + (sym(x, z, 9) - 0.5) * 0.7; rough = sym(x, z, 4.5) - 0.5; }
      const q = 1 - (d2 * warp) / (m.r * m.r);
      if (q <= 0) continue;
      // par (original, espelhado): o espelhado usa o ângulo girado, então os sulcos coincidem
      const flip = i & 1 ? -1 : 1;
      const d = Math.sqrt(d2) || 1;
      const cx = (dx * flip) / d, cz = (dz * flip) / d;
      const bend = noise(d * 0.16 + (i >> 1) * 9, 3.5) * 1.4;
      const gully = 1 - Math.abs(2 * noise(cx * 4.2 + bend + (i >> 1) * 23, cz * 4.2 + d * 0.05) - 1);
      const g2 = gully * gully;
      const slopeZone = smooth(0.02, 0.35, 1 - q);
      y += m.h * q * q * (1 - 0.42 * g2 * g2 * slopeZone) + rough * m.h * 0.2 * q;
    }
    // estrada afundada no solo
    let edge = Infinity;
    for (const road of roads) {
      const p = road.points;
      for (let i = 1; i < p.length; i++) {
        const e = distToSegment(x, z, p[i - 1].x, p[i - 1].z, p[i].x, p[i].z) - road.width / 2;
        if (e < edge) edge = e;
      }
    }
    if (edge < 2.4) {
      const cut = 1 - smooth(-0.6, 2.4, edge);
      // o leito é mais liso que o terreno em volta
      y -= cut * (0.3 + 0.45 * flat) + cut * (sym(x, z, 11) - 0.5) * 0.6 * flat;
    }
    return y;
  }

  const nx = Math.ceil(width) + 1, nz = Math.ceil(length) + 1;
  const sx = width / (nx - 1), sz = length / (nz - 1);
  const data = new Float32Array(nx * nz);
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const k = j * nx + i, o = nx * nz - 1 - k; // nó espelhado
      data[k] = o < k ? data[o] : sample(i * sx - width / 2, j * sz - length / 2);
    }
  }
  return (x, z) => {
    let fx = (x + width / 2) / sx, fz = (z + length / 2) / sz;
    fx = fx < 0 ? 0 : fx > nx - 1.0001 ? nx - 1.0001 : fx;
    fz = fz < 0 ? 0 : fz > nz - 1.0001 ? nz - 1.0001 : fz;
    const i = fx | 0, j = fz | 0, k = j * nx + i;
    const tx = fx - i, tz = fz - j;
    const a = data[k] + (data[k + 1] - data[k]) * tx;
    const b = data[k + nx] + (data[k + nx + 1] - data[k + nx]) * tx;
    return a + (b - a) * tz;
  };
}

export function createTerrain({ seed = 1, aspect = 1.3 } = {}) {
  const rng = createRng((seed ^ 0x5eed7e11) >>> 0);
  const { width, length } = mapDimensions(aspect);
  const hw = width / 2;
  const hl = length / 2;
  const bases = {
    blue: { x: 0, z: hl - 12, r: 10 },
    red: { x: 0, z: -(hl - 12), r: 10 },
  };
  const objective = { x: 0, z: 0, r: CONFIG.objectiveRadius };
  const nearBase = (x, z, margin) =>
    Math.hypot(x, z - bases.blue.z) < bases.blue.r + margin || Math.hypot(x, z - bases.red.z) < bases.red.r + margin;

  // Morros: sorteados na metade vermelha e espelhados.
  const hills = [];
  // quantidade proporcional à área (160 u de lado = 3 a 5 pares), com teto
  const wantedHills = Math.round(rng.int(3, 5) * Math.min(2.4, Math.max(1, (width * length) / 25600)));
  let placed = 0;
  for (let i = 0; i < 600 && placed < wantedHills; i++) {
    const r = rng.range(13, 24);
    const hill = { x: rng.range(-hw + 8, hw - 8), z: rng.range(-hl + 10, -4), r, h: rng.range(3, 8) };
    if (Math.hypot(hill.x, hill.z) < r + 8) continue;
    if (nearBase(hill.x, hill.z, r * 0.8)) continue;
    if (hills.some((o) => Math.hypot(o.x - hill.x, o.z - hill.z) < (o.r + r) * 0.8)) continue;
    hills.push(hill, mirror(hill));
    placed++;
  }

  // Cobertura: um par perto do objetivo (centro jogável) e o resto espalhado.
  const cover = [];
  const kinds = ['forest', 'ruins', 'rocks'];
  const radiusOf = (kind) => (kind === 'forest' ? rng.range(6, 11) : kind === 'ruins' ? rng.range(4.5, 7) : rng.range(3.5, 6));
  const addPair = (c) => cover.push(c, mirror(c));
  const nearAngle = rng.range(0, Math.PI);
  const nearDist = rng.range(15, 19);
  addPair({ x: Math.cos(nearAngle) * nearDist, z: Math.sin(nearAngle) * nearDist, r: rng.range(4.5, 6), kind: 'ruins' });
  const flankAngle = nearAngle + Math.PI / 2;
  const flankDist = rng.range(20, 26);
  addPair({ x: Math.cos(flankAngle) * flankDist, z: Math.sin(flankAngle) * flankDist, r: rng.range(4, 5.5), kind: 'rocks' });
  const wantedCover = Math.round((width * length) / 3400) + 1;
  placed = 0;
  for (let i = 0; i < 300 && placed < wantedCover; i++) {
    const kind = kinds[placed % 3];
    const r = radiusOf(kind);
    const c = { x: rng.range(-hw + r, hw - r), z: rng.range(-hl + r + 4, -r * 0.5), r, kind };
    if (Math.hypot(c.x, c.z) < objective.r + r + 2) continue;
    if (nearBase(c.x, c.z, r + 2)) continue;
    if (cover.some((o) => Math.hypot(o.x - c.x, o.z - c.z) < o.r + r + 3)) continue;
    addPair(c);
    placed++;
  }

  // Estradas: a principal liga as bases passando pelo centro; a secundária cruza o mapa.
  const bend = { x: rng.range(-hw * 0.4, hw * 0.4), z: bases.red.z * rng.range(0.45, 0.6) };
  const main = [{ x: 0, z: bases.red.z }, bend, { x: 0, z: 0 }, mirror(bend), { x: 0, z: bases.blue.z }];
  const side = { x: -hw * 0.55, z: rng.range(-hl * 0.2, hl * 0.2) };
  const cross = [
    { x: -hw, z: side.z * 1.4 },
    side,
    { x: 0, z: 0 },
    mirror(side),
    { x: hw, z: -side.z * 1.4 },
  ];
  const roads = [
    { points: main, width: 4 },
    { points: cross, width: 3 },
  ];

  const terrain = { width, length, seed, hills, cover, roads, bases, objective };
  deepFreezeData(terrain);
  terrain.heightAt = heightField(terrain, seed);
  return Object.freeze(terrain);
}

function deepFreezeData(terrain) {
  for (const key of ['hills', 'cover', 'roads', 'bases', 'objective']) deepFreeze(terrain[key]);
}

export function coverAt(terrain, x, z) {
  const list = terrain.cover;
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    const dx = x - c.x;
    const dz = z - c.z;
    if (dx * dx + dz * dz <= c.r * c.r) return c.kind;
  }
  return null;
}

export function onRoad(terrain, x, z) {
  for (const road of terrain.roads) {
    const p = road.points;
    for (let i = 1; i < p.length; i++) {
      if (distToSegment(x, z, p[i - 1].x, p[i - 1].z, p[i].x, p[i].z) <= road.width / 2) return true;
    }
  }
  return false;
}
