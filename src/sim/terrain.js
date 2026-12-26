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
  const wantedHills = rng.int(3, 5);
  let placed = 0;
  for (let i = 0; i < 200 && placed < wantedHills; i++) {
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
  terrain.heightAt = (x, z) => {
    let y = 0;
    for (let i = 0; i < hills.length; i++) {
      const m = hills[i];
      const dx = x - m.x;
      const dz = z - m.z;
      const q = 1 - (dx * dx + dz * dz) / (m.r * m.r);
      if (q > 0) y += m.h * q * q;
    }
    return y;
  };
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
